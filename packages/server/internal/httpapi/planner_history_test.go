package httpapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

func TestMonthlyHistoryRecovery(t *testing.T) {
	f := setup(t)
	const dashboard = "/api/v1/planner/dashboard"
	const history = "/api/v1/planner/history"
	const restore = "/api/v1/planner/restore"
	const original = `{"version":1,"months":{"2026-11":[{"id":"old","text":"旧目标","completed":true,"completedMonth":"2026-12","category":"learning","priority":"high"}]}}`
	const empty = `{"version":1,"months":{}}`
	const first = "11111111-1111-4111-8111-111111111111"
	const second = "22222222-2222-4222-8222-222222222222"
	const third = "33333333-3333-4333-8333-333333333333"
	alice := f.login(t, "")
	w := f.request("PUT", dashboard, alice, dailyBody(0, first, original), cfg.Origin)
	requireStatus(t, w, 200)
	var live struct {
		User    store.User
		Planner store.PlannerSnapshot
	}
	if err := json.Unmarshal(w.Body.Bytes(), &live); err != nil {
		t.Fatal(err)
	}
	clearBody := dailyBody(1, second, empty)
	for range 2 {
		requireStatus(t, f.request("PUT", dashboard, alice, clearBody, cfg.Origin), 200)
	}
	list := f.request("GET", history, alice, "", "")
	requireStatus(t, list, 200)
	var got struct{ Entries []store.PlannerHistoryEntry }
	if err := json.Unmarshal(list.Body.Bytes(), &got); err != nil || len(got.Entries) != 1 || got.Entries[0].Revision != 1 || got.Entries[0].TaskCount != 1 || strings.Contains(list.Body.String(), "旧目标") {
		t.Fatal("invalid history metadata")
	}
	detail := f.request("GET", history+"/1", alice, "", "")
	requireStatus(t, detail, 200)
	if !strings.Contains(detail.Body.String(), "旧目标") || detail.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("missing private preview")
	}
	requireStatus(t, f.request("GET", history, "", "", ""), 401)
	requireStatus(t, f.request("GET", history+"/99", alice, "", ""), 404)
	f.identity.ID, f.identity.Login = "200", "bob"
	bob := f.login(t, "")
	requireStatus(t, f.request("GET", history+"/1", bob, "", ""), 404)
	restoreBody := fmt.Sprintf(`{"expectedUserId":%q,`, live.User.ID) + dailyBody(2, third, original)[1:]
	requireStatus(t, f.request("PUT", restore, bob, restoreBody, cfg.Origin), 403)
	requireStatus(t, f.request("PUT", restore, alice, restoreBody, "https://other.example"), 403)
	requireStatus(t, f.request("PUT", restore, alice, strings.Replace(restoreBody, `"baseRevision":2`, `"baseRevision":1`, 1), cfg.Origin), 409)
	// A restore is not a new round of task completions for today's activity report.
	var activityTime string
	const reportTime = "SELECT max(recorded_at)::text FROM account_activity WHERE source='planner_monthly'"
	if err := f.db.Pool.QueryRow(ctx, reportTime).Scan(&activityTime); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		w = f.request("PUT", restore, alice, restoreBody, cfg.Origin)
		requireStatus(t, w, 200)
		if err := json.Unmarshal(w.Body.Bytes(), &live); err != nil || live.Planner.Revision != 3 {
			t.Fatal("restore did not return the new revision")
		}
		months, valid := decodePlannerState(live.Planner.State)
		if !valid || len(months["2026-11"]) != 1 || months["2026-11"][0].CompletedMonth != "2026-12" {
			t.Fatal("idempotent restore lost monthly state")
		}
	}
	var after string
	if err := f.db.Pool.QueryRow(ctx, reportTime).Scan(&after); err != nil || after != activityTime {
		t.Fatal("restore rewrote activity")
	}
	requireStatus(t, f.request("GET", history+"/2", alice, "", ""), 200)
	// Archive and overwrite must fail together.
	if _, err := f.db.Pool.Exec(ctx, `ALTER TABLE monthly_planner_history ADD CHECK (revision<3)`); err != nil {
		t.Fatal(err)
	}
	requireStatus(t, f.request("PUT", dashboard, alice, dailyBody(3, "44444444-4444-4444-8444-444444444444", empty), cfg.Origin), 503)
	latest, err := f.db.Planner(ctx, live.User.ID)
	if err != nil || latest.Revision != 3 || !strings.Contains(string(latest.State), "旧目标") {
		t.Fatal("failed archive changed live state")
	}
}

func TestMonthlyHistoryBoundedPerUser(t *testing.T) {
	f := setup(t)
	cookie := f.login(t, "")
	var userID string
	for i := 0; i < 33; i++ {
		state := fmt.Sprintf(`{"version":1,"months":{"2026-12":[{"id":"one","text":"目标 %d","completed":false}]}}`, i)
		body := dailyBody(i, fmt.Sprintf("00000000-0000-4000-8000-%012d", i), state)
		w := f.request("PUT", "/api/v1/planner/dashboard", cookie, body, cfg.Origin)
		requireStatus(t, w, 200)
		if i == 0 {
			var result struct{ User store.User }
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			userID = result.User.ID
		}
	}
	entries, err := f.db.PlannerHistory(ctx, userID)
	if err != nil || len(entries) != 30 || entries[0].Revision != 32 || entries[29].Revision != 3 {
		t.Fatal("incorrect history retention")
	}
}
