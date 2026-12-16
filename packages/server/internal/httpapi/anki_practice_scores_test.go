package httpapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/Marvel-L/Blog/packages/server/internal/deepseek"
	"github.com/Marvel-L/Blog/packages/server/internal/github"
	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

func paperResponse(t *testing.T, f *fixture, cookie, method, path, body string, status int) store.PracticeSession {
	t.Helper()
	response := f.anki(t, method, path, cookie, body)
	requireStatus(t, response, status)
	var out struct {
		Session store.PracticeSession `json:"session"`
	}
	decode(t, response.Body.String(), &out)
	return out.Session
}
func newPaper(t *testing.T, f *fixture, cookie string, cards ...store.AnkiCard) store.PracticeSession {
	t.Helper()
	ids := []string{}
	for _, c := range cards {
		ids = append(ids, c.ID)
	}
	raw, _ := json.Marshal(map[string]any{"id": mustUUID(), "scope": "today", "cardIds": ids})
	return paperResponse(t, f, cookie, "POST", "/api/v1/anki/practice-sessions", string(raw), 200)
}
func savePaperAnswer(t *testing.T, f *fixture, cookie string, paper store.PracticeSession, index int, text string) store.PracticeSession {
	t.Helper()
	item := paper.Items[index]
	raw, _ := json.Marshal(map[string]any{"answer": text, "revision": item.Revision, "completed": true})
	return paperResponse(t, f, cookie, "PUT", "/api/v1/anki/practice-sessions/"+paper.ID+"/answers/"+item.ID, string(raw), 200)
}
func finishPaperJob(t *testing.T, f *fixture, score int, code string) store.AICheck {
	t.Helper()
	job, err := f.db.ClaimAICheck(ctx)
	if err != nil || job == nil {
		t.Fatalf("no job: %v", err)
	}
	var completion *deepseek.Completion
	if code == "" {
		completion = &deepseek.Completion{Content: "完整评分", Model: "fixture", Result: deepseek.Result{Score: score, Summary: "独立阅卷", Strengths: []string{"正确点"}, Issues: []string{}, Suggestions: []string{"修正版回答：完整答案"}}}
	}
	if err = f.db.FinishAICheck(ctx, *job, completion, code); err != nil {
		t.Fatal(err)
	}
	return *job
}

func TestPracticePaperAutosaveIndependentRevisionsAndFullResult(t *testing.T) {
	f, cookie, _ := setupAI(t)
	first := aiCard(t, f, cookie)
	response := f.anki(t, "POST", "/api/v1/anki/decks/"+first.DeckID+"/cards", cookie, `{"question":"另一个问题","answer":"另一个参考答案"}`)
	requireStatus(t, response, 200)
	var second store.AnkiCard
	decode(t, response.Body.String(), &second)
	requireStatus(t, f.anki(t, "PUT", "/api/v1/anki/ai/settings", cookie, `{"apiKey":"test-paper-private-key"}`), 200)
	p := newPaper(t, f, cookie, first, second)
	if len(p.Items) != 2 || p.Date == "" {
		t.Fatal("missing snapshots")
	}
	p = savePaperAnswer(t, f, cookie, p, 0, "我本次的答案")
	path := "/api/v1/anki/practice-sessions/" + p.ID
	p = paperResponse(t, f, cookie, "POST", path+"/answers/"+p.Items[0].ID+"/grade", "", 202)
	check := p.Items[0].Check
	if check == nil || check.Kind != "practice" || check.LearnerAnswer == nil || *check.LearnerAnswer != "我本次的答案" {
		t.Fatal("did not score actual learner answer")
	}
	var owner string
	if err := f.db.Pool.QueryRow(ctx, `SELECT user_id::text FROM anki_practice_sessions WHERE id=$1`, p.ID).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	stored, err := f.db.GetAICheck(ctx, owner, check.ID)
	if err != nil || !strings.Contains(stored.UserPrompt, "我本次的答案") || !strings.Contains(stored.UserPrompt, first.Answer) {
		t.Fatal("did not preserve grading prompt")
	}
	if check.UserPrompt != "" || check.SystemPrompt != "" {
		t.Fatal("paper repeats prompts on every autosave")
	}
	// Newer input has a separate revision while the first job keeps running.
	p = savePaperAnswer(t, f, cookie, p, 0, "修改后的答案")
	old := finishPaperJob(t, f, 45, "")
	p = paperResponse(t, f, cookie, "GET", path, "", 200)
	if p.Items[0].Check != nil || p.Items[0].Answer != "修改后的答案" {
		t.Fatal("late score overwrote latest answer")
	}
	p = savePaperAnswer(t, f, cookie, p, 1, "第二题作答")
	p = paperResponse(t, f, cookie, "POST", path+"/complete", "", 202)
	if p.Status != "grading" || p.Items[0].Check == nil || *p.Items[0].Check.LearnerAnswer != "修改后的答案" {
		t.Fatal("full paper did not enqueue latest answers")
	}
	// Repeated completion never creates duplicate upstream jobs.
	paperResponse(t, f, cookie, "POST", path+"/complete", "", 202)
	var count int
	if err := f.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM anki_ai_checks WHERE kind='practice'`).Scan(&count); err != nil || count != 3 {
		t.Fatalf("duplicate jobs: %d %v", count, err)
	}
	finishPaperJob(t, f, 92, "")
	finishPaperJob(t, f, 74, "")
	if err := f.db.FinalizePracticeSessions(ctx); err != nil {
		t.Fatal(err)
	}
	p = paperResponse(t, f, cookie, "GET", path, "", 200)
	if p.Status != "succeeded" || p.Result == nil || p.Result.Score == nil || *p.Result.Score != 83 ||
		p.Result.Grade != "A" || p.Result.Correct != 1 || p.Result.Partial != 1 || p.Result.Distribution["S"] != 1 {
		t.Fatalf("incorrect aggregate: %+v", p.Result)
	}
	requireStatus(t, f.anki(t, "GET", "/api/v1/anki/cards/"+first.ID+"/practice-scores", cookie, ""), 200)
	history := f.anki(t, "GET", "/api/v1/anki/cards/"+first.ID+"/practice-scores", cookie, "").Body.String()
	if !strings.Contains(history, old.ID) || !strings.Contains(history, `"grade":"S"`) {
		t.Fatal("card lost individual scoring history")
	}
	// AI does not silently change SM-2 or review statistics.
	var version, reviews int
	if err := f.db.Pool.QueryRow(ctx, `SELECT version,review_count FROM anki_cards WHERE id=$1`, first.ID).Scan(&version, &reviews); err != nil || version != first.Version || reviews != 0 {
		t.Fatal("AI changed scheduling")
	}
	// A frozen full paper survives deletion of an individual check.
	requireStatus(t, f.anki(t, "DELETE", "/api/v1/anki/ai-checks/"+p.Items[0].Check.ID, cookie, ""), 204)
	again := paperResponse(t, f, cookie, "GET", path, "", 200)
	if again.Result == nil || *again.Result.Score != 83 || again.Items[0].Check.Result == nil {
		t.Fatal("frozen paper mutated")
	}
}

func TestPracticePaperConflictIsolationResumeAndFailureRetry(t *testing.T) {
	f, cookie, _ := setupAI(t)
	card := aiCard(t, f, cookie)
	requireStatus(t, f.anki(t, "PUT", "/api/v1/anki/ai/settings", cookie, `{"apiKey":"test-paper-key"}`), 200)
	p := newPaper(t, f, cookie, card)
	item := p.Items[0]
	p = savePaperAnswer(t, f, cookie, p, 0, "第一次作答")
	path := "/api/v1/anki/practice-sessions/" + p.ID
	stale := fmt.Sprintf(`{"answer":"其他窗口的旧答案","revision":%d}`, item.Revision)
	requireStatus(t, f.anki(t, "PUT", path+"/answers/"+item.ID, cookie, stale), 409)
	// Replaying the same accepted save is idempotent despite a stale revision.
	same := fmt.Sprintf(`{"answer":"第一次作答","revision":%d,"completed":true}`, item.Revision)
	requireStatus(t, f.anki(t, "PUT", path+"/answers/"+item.ID, cookie, same), 200)
	resumed := newPaper(t, f, cookie, card)
	if resumed.ID != p.ID || resumed.Items[0].Answer != "第一次作答" {
		t.Fatal("active session did not resume")
	}
	p = paperResponse(t, f, cookie, "POST", path+"/complete", "", 202)
	finishPaperJob(t, f, 0, "AI_TIMEOUT")
	if err := f.db.FinalizePracticeSessions(ctx); err != nil {
		t.Fatal(err)
	}
	p = paperResponse(t, f, cookie, "GET", path, "", 200)
	if p.Status != "failed" || p.Result.Score != nil || p.Result.Failed != 1 {
		t.Fatal("failed AI scored as zero")
	}
	p = paperResponse(t, f, cookie, "POST", path+"/complete", "", 202)
	if p.Status != "grading" || p.Items[0].Check.Status != "queued" {
		t.Fatal("explicit failure retry did not enqueue")
	}
	finishPaperJob(t, f, 85, "")
	if err := f.db.FinalizePracticeSessions(ctx); err != nil {
		t.Fatal(err)
	}
	p = paperResponse(t, f, cookie, "GET", path, "", 200)
	if p.Result.Score == nil || *p.Result.Score != 85 {
		t.Fatal("retried paper did not finalize")
	}
	f.identity = github.Identity{ID: "200", Login: "bob", Name: "Bob"}
	bob := f.login(t, "")
	requireStatus(t, f.anki(t, "GET", path, bob, ""), 404)
	requireStatus(t, f.anki(t, "PUT", path+"/answers/"+item.ID, bob, same), 404)
	list := f.anki(t, "GET", "/api/v1/anki/practice-sessions", bob, "")
	requireStatus(t, list, 200)
	if strings.Contains(list.Body.String(), p.ID) {
		t.Fatal("another account read paper")
	}
}

func TestPracticeBlankAnswerAndReuseManualGrade(t *testing.T) {
	f, cookie, _ := setupAI(t)
	card := aiCard(t, f, cookie)
	requireStatus(t, f.anki(t, "PUT", "/api/v1/anki/ai/settings", cookie, `{"apiKey":"test-paper-key"}`), 200)
	p := newPaper(t, f, cookie, card)
	path := "/api/v1/anki/practice-sessions/" + p.ID
	p = paperResponse(t, f, cookie, "POST", path+"/answers/"+p.Items[0].ID+"/grade", "", 202)
	checkID := p.Items[0].Check.ID
	if p.Items[0].Check.Score == nil || *p.Items[0].Check.Score != 0 || p.Items[0].Check.Grade != "D" {
		t.Fatal("blank answer should have deterministic zero")
	}
	p = paperResponse(t, f, cookie, "POST", path+"/complete", "", 202)
	if p.Status != "succeeded" || p.Items[0].Check.ID != checkID || p.Result.Score == nil || *p.Result.Score != 0 {
		t.Fatal("full paper did not reuse manual check")
	}
	requireStatus(t, f.anki(t, "PUT", path+"/answers/"+p.Items[0].ID, cookie, `{"answer":"late","revision":0}`), 409)
}
