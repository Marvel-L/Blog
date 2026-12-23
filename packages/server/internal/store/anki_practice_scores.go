package store

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"github.com/Marvel-L/Blog/packages/server/internal/deepseek"
	"github.com/jackc/pgx/v5"
)

var ErrPracticeConflict = errors.New("PRACTICE_ANSWER_CONFLICT")
var ErrPracticeClosed = errors.New("PRACTICE_SESSION_CLOSED")

type PracticeAnswer struct {
	ID           string    `json:"id"`
	Card         AnkiCard  `json:"card"`
	Position     int       `json:"position"`
	Answer       string    `json:"answer"`
	Revision     int       `json:"revision"`
	Completed    bool      `json:"completed"`
	Check        *AICheck  `json:"check,omitempty"`
	GradingError *string   `json:"gradingError,omitempty"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type PracticePaperResult struct {
	Score        *int             `json:"score"`
	Grade        string           `json:"grade"`
	Total        int              `json:"total"`
	Graded       int              `json:"graded"`
	Correct      int              `json:"correct"`
	Partial      int              `json:"partial"`
	Wrong        int              `json:"wrong"`
	Failed       int              `json:"failed"`
	Distribution map[string]int   `json:"distribution"`
	Items        []PracticeAnswer `json:"items"`
}

type PracticeSession struct {
	ID          string               `json:"id"`
	Scope       string               `json:"scope"`
	Date        string               `json:"date"`
	Status      string               `json:"status"`
	Items       []PracticeAnswer     `json:"items"`
	Result      *PracticePaperResult `json:"result,omitempty"`
	CreatedAt   time.Time            `json:"createdAt"`
	SubmittedAt *time.Time           `json:"submittedAt,omitempty"`
	FinishedAt  *time.Time           `json:"finishedAt,omitempty"`
}

const practiceColumns = `id::text,scope,practice_date::text,status,result,created_at,submitted_at,finished_at`
const practiceSummaryColumns = `id::text,scope,practice_date::text,status,NULL::jsonb,created_at,submitted_at,finished_at`

func scanPractice(row pgx.Row) (PracticeSession, error) {
	var out PracticeSession
	var raw []byte
	err := row.Scan(&out.ID, &out.Scope, &out.Date, &out.Status, &raw, &out.CreatedAt, &out.SubmittedAt, &out.FinishedAt)
	if err == nil && len(raw) > 0 {
		err = json.Unmarshal(raw, &out.Result)
	}
	out.Items = []PracticeAnswer{}
	return out, err
}

func (s *Store) ListPracticeSessions(ctx context.Context, user, scope string) ([]PracticeSession, error) {
	rows, err := s.Pool.Query(ctx, `SELECT `+practiceSummaryColumns+` FROM anki_practice_sessions WHERE user_id=$1 AND ($2='' OR scope=$2) AND status<>'abandoned' ORDER BY created_at DESC,id DESC LIMIT 30`, user, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PracticeSession{}
	for rows.Next() {
		p, e := scanPractice(rows)
		if e != nil {
			return nil, e
		}
		// History is a lightweight index. Detail preserves the full frozen paper.
		p.Result = nil
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) CreatePracticeSession(ctx context.Context, user, id, scope string, cardIDs []string, fresh bool) (PracticeSession, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return PracticeSession{}, err
	}
	defer tx.Rollback(context.Background())
	if err = lockAnkiUser(ctx, tx, user); err != nil {
		return PracticeSession{}, err
	}
	prior, err := scanPractice(tx.QueryRow(ctx, `SELECT `+practiceColumns+` FROM anki_practice_sessions WHERE user_id=$1 AND id=$2`, user, id))
	if err == nil {
		if prior.Scope != scope {
			return prior, ErrMutationReuse
		}
		if err = tx.Commit(ctx); err != nil {
			return prior, err
		}
		return s.GetPracticeSession(ctx, user, prior.ID)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return prior, err
	}
	prior, err = scanPractice(tx.QueryRow(ctx, `SELECT `+practiceColumns+` FROM anki_practice_sessions WHERE user_id=$1 AND scope=$2 AND status='active'`, user, scope))
	if err == nil && !fresh {
		if err = tx.Commit(ctx); err != nil {
			return prior, err
		}
		return s.GetPracticeSession(ctx, user, prior.ID)
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return prior, err
	}
	if fresh {
		if _, err = tx.Exec(ctx, `UPDATE anki_practice_sessions SET status='abandoned' WHERE user_id=$1 AND scope=$2 AND status='active'`, user, scope); err != nil {
			return prior, err
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO anki_practice_sessions(id,user_id,scope,practice_date) VALUES($1,$2,$3,(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date)`, id, user, scope)
	if err != nil {
		return prior, err
	}
	for i, cardID := range cardIDs {
		card, e := scanCard(tx.QueryRow(ctx, `SELECT `+ankiCardColumns+` FROM anki_cards WHERE user_id=$1 AND id=$2 FOR SHARE`, user, cardID))
		if errors.Is(e, pgx.ErrNoRows) {
			return prior, ErrAnkiNotFound
		}
		if e != nil {
			return prior, e
		}
		raw, e := json.Marshal(card)
		if e != nil {
			return prior, e
		}
		if _, e = tx.Exec(ctx, `INSERT INTO anki_practice_answers(id,user_id,session_id,card_id,position,card_snapshot) VALUES($1,$2,$3,$4,$5,$6::jsonb)`, uuid(), user, id, cardID, i, string(raw)); e != nil {
			return prior, e
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return prior, err
	}
	return s.GetPracticeSession(ctx, user, id)
}

func (s *Store) GetPracticeSession(ctx context.Context, user, id string) (PracticeSession, error) {
	out, err := scanPractice(s.Pool.QueryRow(ctx, `SELECT `+practiceColumns+` FROM anki_practice_sessions WHERE user_id=$1 AND id=$2`, user, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrAnkiNotFound
	}
	if err != nil {
		return out, err
	}
	if out.Result != nil {
		out.Items = out.Result.Items
		return out, nil
	}
	rows, err := s.Pool.Query(ctx, `SELECT a.id::text,a.card_snapshot,a.position,a.learner_answer,a.revision,a.completed,a.check_id::text,a.grading_error,a.updated_at,c.version,
	 c.daily_practice_enabled AND d.daily_practice_enabled
	 FROM anki_practice_answers a LEFT JOIN anki_cards c ON c.id=a.card_id AND c.user_id=a.user_id
	 LEFT JOIN anki_decks d ON d.id=c.deck_id AND d.user_id=c.user_id
	 WHERE a.user_id=$1 AND a.session_id=$2 ORDER BY a.position`, user, id)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	ids := []*string{}
	checkIDs := []string{}
	for rows.Next() {
		var item PracticeAnswer
		var raw []byte
		var checkID *string
		var liveVersion *int
		var dailyPracticeEnabled *bool
		if err = rows.Scan(&item.ID, &raw, &item.Position, &item.Answer, &item.Revision, &item.Completed, &checkID, &item.GradingError, &item.UpdatedAt, &liveVersion, &dailyPracticeEnabled); err != nil {
			return out, err
		}
		if err = json.Unmarshal(raw, &item.Card); err != nil {
			return out, err
		}
		if liveVersion != nil && out.Status == "active" {
			item.Card.Version = *liveVersion
			if dailyPracticeEnabled != nil {
				item.Card.DailyPracticeEnabled = *dailyPracticeEnabled
			}
		}
		out.Items = append(out.Items, item)
		ids = append(ids, checkID)
		if checkID != nil {
			checkIDs = append(checkIDs, *checkID)
		}
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	rows.Close()
	checks := map[string]AICheck{}
	if len(checkIDs) > 0 {
		checkRows, e := s.Pool.Query(ctx, `SELECT `+aiPaperColumns+` FROM anki_ai_checks WHERE user_id=$1 AND id=ANY($2::uuid[]) AND status<>'deleted'`, user, checkIDs)
		if e != nil {
			return out, e
		}
		defer checkRows.Close()
		for checkRows.Next() {
			check, e := scanAI(checkRows)
			if e != nil {
				return out, e
			}
			checks[check.ID] = check
		}
		if e := checkRows.Err(); e != nil {
			return out, e
		}
	}
	for i, checkID := range ids {
		if checkID == nil {
			continue
		}
		check, exists := checks[*checkID]
		if !exists {
			code := "AI_CHECK_DELETED"
			out.Items[i].GradingError = &code
			continue
		}
		out.Items[i].Check = &check
	}
	return out, nil
}

func (s *Store) SavePracticeAnswer(ctx context.Context, user, session, answerID, answer string, revision int, completed bool) (PracticeSession, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return PracticeSession{}, err
	}
	defer tx.Rollback(context.Background())
	var status string
	if err = tx.QueryRow(ctx, `SELECT status FROM anki_practice_sessions WHERE user_id=$1 AND id=$2 FOR UPDATE`, user, session).Scan(&status); errors.Is(err, pgx.ErrNoRows) {
		return PracticeSession{}, ErrAnkiNotFound
	}
	if err != nil {
		return PracticeSession{}, err
	}
	if status != "active" {
		return PracticeSession{}, ErrPracticeClosed
	}
	var old string
	var oldRevision int
	var wasCompleted bool
	err = tx.QueryRow(ctx, `SELECT learner_answer,revision,completed FROM anki_practice_answers WHERE user_id=$1 AND session_id=$2 AND id=$3 FOR UPDATE`, user, session, answerID).Scan(&old, &oldRevision, &wasCompleted)
	if errors.Is(err, pgx.ErrNoRows) {
		return PracticeSession{}, ErrAnkiNotFound
	}
	if err != nil {
		return PracticeSession{}, err
	}
	if old != answer || (completed && !wasCompleted) {
		if oldRevision != revision {
			return PracticeSession{}, ErrPracticeConflict
		}
		_, err = tx.Exec(ctx, `UPDATE anki_practice_answers SET learner_answer=$4,revision=revision+CASE WHEN learner_answer<>$4 THEN 1 ELSE 0 END,completed=completed OR $5,check_id=CASE WHEN learner_answer<>$4 THEN NULL ELSE check_id END,grading_error=NULL,updated_at=clock_timestamp() WHERE user_id=$1 AND session_id=$2 AND id=$3`, user, session, answerID, answer, completed)
		if err != nil {
			return PracticeSession{}, err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return PracticeSession{}, err
	}
	return s.GetPracticeSession(ctx, user, session)
}

// enqueuePracticeCheck runs under the owning session lock. Repeated manual or
// whole-paper requests reuse the same immutable answer revision.
func enqueuePracticeCheck(ctx context.Context, tx pgx.Tx, user, answerID, model string, keyVersion int64, retry bool) error {
	var cardID, answer string
	var raw []byte
	var revision int
	var checkID *string
	if err := tx.QueryRow(ctx, `SELECT card_id::text,card_snapshot,learner_answer,revision,check_id::text FROM anki_practice_answers WHERE user_id=$1 AND id=$2 FOR UPDATE`, user, answerID).Scan(&cardID, &raw, &answer, &revision, &checkID); err != nil {
		return err
	}
	if checkID != nil {
		var status string
		if err := tx.QueryRow(ctx, `SELECT status FROM anki_ai_checks WHERE user_id=$1 AND id=$2`, user, *checkID).Scan(&status); err != nil {
			return err
		}
		if !retry || status == "queued" || status == "running" || status == "succeeded" {
			return nil
		}
	}
	var card AnkiCard
	if err := json.Unmarshal(raw, &card); err != nil {
		return err
	}
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM anki_cards WHERE user_id=$1 AND id=$2)`, user, cardID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		_, err := tx.Exec(ctx, `UPDATE anki_practice_answers SET grading_error='CARD_DELETED',updated_at=clock_timestamp() WHERE user_id=$1 AND id=$2`, user, answerID)
		return err
	}
	id := uuid()
	_, err := tx.Exec(ctx, `INSERT INTO anki_ai_checks(id,user_id,card_id,card_version,deck_id_snapshot,question_snapshot,answer_snapshot,system_prompt_snapshot,user_prompt_snapshot,prompt_version,model_requested,key_version,status,kind,learner_answer_snapshot,practice_answer_id,answer_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'queued','practice',$13,$14,$15)`, id, user, card.ID, card.Version, card.DeckID, card.Question, card.Answer, deepseek.PracticeSystemPrompt, deepseek.PracticeUserPrompt(card.Question, card.Answer, answer), deepseek.PracticePromptVersion, model, keyVersion, answer, answerID, revision)
	if err != nil {
		return err
	}
	// Blank answers receive a deterministic zero, without an upstream request.
	if strings.TrimSpace(answer) == "" {
		result := deepseek.Result{Score: 0, Summary: "D · 错误：本题未作答。", Strengths: []string{}, Issues: []string{"未作答，无法证明已掌握本题。"}, Suggestions: []string{"请先尝试回忆并写出答案，再对照参考答案复习。"}}
		value, _ := json.Marshal(result)
		if _, err = tx.Exec(ctx, `UPDATE anki_ai_checks SET status='succeeded',result=$2::jsonb,score=0,assistant_content=$2,finished_at=clock_timestamp() WHERE id=$1`, id, string(value)); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `UPDATE anki_practice_answers SET check_id=$3,grading_error=NULL,updated_at=clock_timestamp() WHERE user_id=$1 AND id=$2`, user, answerID, id)
	return err
}

func (s *Store) GradePracticeSession(ctx context.Context, user, session, answerID, model string) (PracticeSession, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return PracticeSession{}, err
	}
	defer tx.Rollback(context.Background())
	if err = lockAnkiUser(ctx, tx, user); err != nil {
		return PracticeSession{}, err
	}
	var status string
	err = tx.QueryRow(ctx, `SELECT status FROM anki_practice_sessions WHERE user_id=$1 AND id=$2 FOR UPDATE`, user, session).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return PracticeSession{}, ErrAnkiNotFound
	}
	if err != nil {
		return PracticeSession{}, err
	}
	retry := status == "failed" && answerID == ""
	if status != "active" && !retry {
		if answerID != "" {
			return PracticeSession{}, ErrPracticeClosed
		}
		if err = tx.Commit(ctx); err != nil {
			return PracticeSession{}, err
		}
		return s.GetPracticeSession(ctx, user, session)
	}
	var keyVersion int64
	err = tx.QueryRow(ctx, `SELECT version FROM anki_ai_settings WHERE user_id=$1 AND api_key_ciphertext IS NOT NULL`, user).Scan(&keyVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return PracticeSession{}, ErrAINotConfigured
	}
	if err != nil {
		return PracticeSession{}, err
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM anki_practice_answers WHERE user_id=$1 AND session_id=$2 AND ($3='' OR id::text=$3) ORDER BY position`, user, session, answerID)
	if err != nil {
		return PracticeSession{}, err
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return PracticeSession{}, err
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return PracticeSession{}, err
	}
	if len(ids) == 0 {
		return PracticeSession{}, ErrAnkiNotFound
	}
	for _, id := range ids {
		if err = enqueuePracticeCheck(ctx, tx, user, id, model, keyVersion, retry || answerID != ""); err != nil {
			return PracticeSession{}, err
		}
	}
	if answerID == "" {
		_, err = tx.Exec(ctx, `UPDATE anki_practice_sessions SET status='grading',result=NULL,finished_at=NULL,submitted_at=clock_timestamp() WHERE user_id=$1 AND id=$2`, user, session)
		if err != nil {
			return PracticeSession{}, err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return PracticeSession{}, err
	}
	if err = s.FinalizePracticeSessions(ctx); err != nil {
		return PracticeSession{}, err
	}
	return s.GetPracticeSession(ctx, user, session)
}

func aggregatePractice(items []PracticeAnswer) (PracticePaperResult, bool) {
	out := PracticePaperResult{Total: len(items), Items: items, Distribution: map[string]int{"S": 0, "A": 0, "B": 0, "C": 0, "D": 0}}
	sum := 0
	for _, item := range items {
		if item.Check != nil && (item.Check.Status == "queued" || item.Check.Status == "running") {
			return out, false
		}
		if item.Check == nil || item.Check.Status != "succeeded" || item.Check.Score == nil {
			out.Failed++
			continue
		}
		score := *item.Check.Score
		sum += score
		out.Graded++
		out.Distribution[deepseek.PracticeGrade(score)]++
		if score >= 80 {
			out.Correct++
		} else if score >= 60 {
			out.Partial++
		} else {
			out.Wrong++
		}
	}
	if out.Total > 0 && out.Failed == 0 {
		score := int(math.Round(float64(sum) / float64(out.Total)))
		out.Score = &score
		out.Grade = deepseek.PracticeGrade(score)
	}
	return out, true
}

// Called by the durable AI worker even when the browser is closed. A frozen
// result contains every question and its own score; failed grades stay explicit.
func (s *Store) FinalizePracticeSessions(ctx context.Context) error {
	rows, err := s.Pool.Query(ctx, `SELECT p.user_id::text,p.id::text FROM anki_practice_sessions p WHERE p.status='grading' AND NOT EXISTS(SELECT 1 FROM anki_practice_answers a JOIN anki_ai_checks c ON c.id=a.check_id WHERE a.session_id=p.id AND c.status IN ('queued','running')) ORDER BY p.submitted_at LIMIT 100`)
	if err != nil {
		return err
	}
	type target struct{ user, id string }
	targets := []target{}
	for rows.Next() {
		var t target
		if err = rows.Scan(&t.user, &t.id); err != nil {
			rows.Close()
			return err
		}
		targets = append(targets, t)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, t := range targets {
		p, e := s.GetPracticeSession(ctx, t.user, t.id)
		if e != nil {
			return e
		}
		if p.Status != "grading" {
			continue
		}
		result, done := aggregatePractice(p.Items)
		if !done {
			continue
		}
		raw, e := json.Marshal(result)
		if e != nil {
			return e
		}
		status := "succeeded"
		if result.Failed > 0 {
			status = "failed"
		}
		if _, e = s.Pool.Exec(ctx, `UPDATE anki_practice_sessions SET status=$3,result=$4::jsonb,finished_at=clock_timestamp() WHERE user_id=$1 AND id=$2 AND status='grading' AND submitted_at=$5`, t.user, t.id, status, string(raw), p.SubmittedAt); e != nil {
			return e
		}
	}
	return nil
}
