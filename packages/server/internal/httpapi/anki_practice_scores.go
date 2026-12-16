package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/Marvel-L/Blog/packages/server/internal/deepseek"
	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

type practicePersistence interface {
	ListPracticeSessions(context.Context, string, string) ([]store.PracticeSession, error)
	CreatePracticeSession(context.Context, string, string, string, []string, bool) (store.PracticeSession, error)
	GetPracticeSession(context.Context, string, string) (store.PracticeSession, error)
	SavePracticeAnswer(context.Context, string, string, string, string, int, bool) (store.PracticeSession, error)
	GradePracticeSession(context.Context, string, string, string, string) (store.PracticeSession, error)
	ListPracticeChecks(context.Context, string, string, int, string) (store.AICheckList, error)
}

func (a *API) practiceStore(w http.ResponseWriter, r *http.Request) (practicePersistence, *store.User, bool) {
	u, ok := a.ankiUser(w, r)
	if !ok {
		return nil, nil, false
	}
	db, ok := a.db.(practicePersistence)
	if !ok {
		aiFailure(w, 503, "PRACTICE_UNAVAILABLE", "练习评分服务暂不可用")
		return nil, nil, false
	}
	return db, u, true
}

func practiceError(w http.ResponseWriter, err error) bool {
	if errors.Is(err, store.ErrPracticeConflict) {
		aiFailure(w, 409, "PRACTICE_ANSWER_CONFLICT", "答案已在其他窗口修改，请刷新后核对；本地输入仍保留")
		return true
	}
	if errors.Is(err, store.ErrPracticeClosed) {
		aiFailure(w, 409, "PRACTICE_SESSION_CLOSED", "本轮已提交，答案不能继续修改")
		return true
	}
	return aiError(w, err)
}

func validPracticeIDs(w http.ResponseWriter, r *http.Request) bool {
	for _, key := range []string{"sessionId", "answerId"} {
		if id := r.PathValue(key); id != "" && !uuidPattern.MatchString(id) {
			aiFailure(w, 400, "REQUEST_INVALID", "练习标识无效")
			return false
		}
	}
	return true
}

func (a *API) ankiPracticeSessionList(w http.ResponseWriter, r *http.Request) {
	db, u, ok := a.practiceStore(w, r)
	if !ok {
		return
	}
	scope := r.URL.Query().Get("scope")
	if len(scope) > 300 || len(r.URL.Query()["scope"]) > 1 {
		aiFailure(w, 400, "REQUEST_INVALID", "练习范围无效")
		return
	}
	list, err := db.ListPracticeSessions(r.Context(), u.ID, scope)
	if practiceError(w, err) {
		return
	}
	respond(w, 200, map[string]any{"sessions": list})
}

func (a *API) ankiPracticeSessionCreate(w http.ResponseWriter, r *http.Request) {
	db, u, ok := a.practiceStore(w, r)
	if !ok {
		return
	}
	raw, ok := jsonBody(w, r, 256*1024)
	if !ok {
		return
	}
	fields, err := deepseek.StrictObject(raw, "id", "scope", "cardIds", "fresh")
	var id, scope string
	var ids []string
	var fresh bool
	if err != nil || json.Unmarshal(fields["id"], &id) != nil || !uuidPattern.MatchString(id) ||
		json.Unmarshal(fields["scope"], &scope) != nil || len(scope) == 0 || len(scope) > 300 ||
		json.Unmarshal(fields["cardIds"], &ids) != nil || len(ids) == 0 || len(ids) > 5000 {
		aiFailure(w, 400, "REQUEST_INVALID", "练习请求无效")
		return
	}
	if f, present := fields["fresh"]; present && json.Unmarshal(f, &fresh) != nil {
		aiFailure(w, 400, "REQUEST_INVALID", "练习请求无效")
		return
	}
	seen := map[string]bool{}
	for i, cardID := range ids {
		cardID = strings.ToLower(cardID)
		if !uuidPattern.MatchString(cardID) || seen[cardID] {
			aiFailure(w, 400, "REQUEST_INVALID", "练习卡片标识无效或重复")
			return
		}
		seen[cardID] = true
		ids[i] = cardID
	}
	p, err := db.CreatePracticeSession(r.Context(), u.ID, strings.ToLower(id), scope, ids, fresh)
	if practiceError(w, err) {
		return
	}
	respond(w, 200, map[string]any{"session": p})
}

func (a *API) ankiPracticeSessionGet(w http.ResponseWriter, r *http.Request) {
	db, u, ok := a.practiceStore(w, r)
	if !ok || !validPracticeIDs(w, r) {
		return
	}
	p, err := db.GetPracticeSession(r.Context(), u.ID, r.PathValue("sessionId"))
	if practiceError(w, err) {
		return
	}
	respond(w, 200, map[string]any{"session": p})
}

func (a *API) ankiPracticeAnswerSave(w http.ResponseWriter, r *http.Request) {
	db, u, ok := a.practiceStore(w, r)
	if !ok || !validPracticeIDs(w, r) {
		return
	}
	raw, ok := jsonBody(w, r, 128*1024)
	if !ok {
		return
	}
	fields, err := deepseek.StrictObject(raw, "answer", "revision", "completed")
	var answer string
	var completed bool
	revision, valid := ankiInt(fields["revision"], 0, 9007199254740990)
	if err != nil || !valid || json.Unmarshal(fields["answer"], &answer) != nil || utf8.RuneCountInString(answer) > 20000 {
		aiFailure(w, 400, "REQUEST_INVALID", "答案应不超过20000字")
		return
	}
	if raw, present := fields["completed"]; present && json.Unmarshal(raw, &completed) != nil {
		aiFailure(w, 400, "REQUEST_INVALID", "答案请求无效")
		return
	}
	p, err := db.SavePracticeAnswer(r.Context(), u.ID, r.PathValue("sessionId"), r.PathValue("answerId"), answer, revision, completed)
	if practiceError(w, err) {
		return
	}
	respond(w, 200, map[string]any{"session": p})
}

func (a *API) ankiPracticeGrade(w http.ResponseWriter, r *http.Request) {
	db, u, ok := a.practiceStore(w, r)
	if !ok || !validPracticeIDs(w, r) {
		return
	}
	if a.aiCipher == nil {
		aiError(w, store.ErrAIUnavailable)
		return
	}
	p, err := db.GradePracticeSession(r.Context(), u.ID, r.PathValue("sessionId"), r.PathValue("answerId"), a.config.AIModel)
	if practiceError(w, err) {
		return
	}
	respond(w, 202, map[string]any{"session": p})
}

func (a *API) ankiPracticeCheckList(w http.ResponseWriter, r *http.Request) {
	db, u, ok := a.practiceStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("cardId")
	if !uuidPattern.MatchString(id) {
		aiFailure(w, 400, "REQUEST_INVALID", "卡片标识无效")
		return
	}
	q := r.URL.Query()
	if len(q["limit"]) > 1 || len(q["cursor"]) > 1 || len(q.Get("cursor")) > 200 {
		aiError(w, store.ErrAICursor)
		return
	}
	limit, err := store.AIPageLimit(q.Get("limit"))
	if aiError(w, err) {
		return
	}
	list, err := db.ListPracticeChecks(r.Context(), u.ID, id, limit, q.Get("cursor"))
	if aiError(w, err) {
		return
	}
	respond(w, 200, list)
}
