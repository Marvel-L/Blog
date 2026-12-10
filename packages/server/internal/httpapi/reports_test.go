package httpapi

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

func TestReportPeriodBoundaries(t *testing.T) {
	for _, item := range []struct{ period, date, start, end string }{
		{"week", "2027-01-01", "2026-12-28", "2027-01-04"},
		{"week", "2026-12-06", "2026-11-30", "2026-12-07"},
		{"month", "2024-02-29", "2024-02-01", "2024-03-01"},
		{"year", "2024-12-31", "2024-01-01", "2025-01-01"},
	} {
		start, end, err := reportRange(item.period, item.date)
		if err != nil || start.Format("2006-01-02") != item.start || end.Format("2006-01-02") != item.end {
			t.Fatalf("range %s %s: %s %s %v", item.period, item.date, start, end, err)
		}
	}
	for _, item := range []struct{ period, date string }{{"day", "2026-12-10"}, {"month", "2026-02-29"}, {"year", "1969-12-31"}, {"week", "2101-01-01"}} {
		if _, _, err := reportRange(item.period, item.date); err == nil {
			t.Fatal("invalid range accepted")
		}
	}
}

func TestReportAggregationUniqueCardsPreviewAndMonthPrecision(t *testing.T) {
	report := activityReport{Period: "week", Start: "2026-12-07", End: "2026-12-13", Today: "2026-12-10"}
	activities := []store.ReportActivity{
		{ID: "legacy", Metric: "planner_monthly.completed", Date: "2026-12-01", Precision: "month"},
		{ID: "future", Metric: "reading.completed", Date: "2026-12-12", Precision: "day", Entity: "future"},
		{ID: "read", Metric: "reading.completed", Date: "2026-12-08", Precision: "day", Entity: "post"},
	}
	for i := 0; i < 450; i++ {
		activities = append(activities, store.ReportActivity{Metric: "anki.reviewed", Date: "2026-12-08", Precision: "day", Entity: "same-card", Rating: "correct"})
	}
	aggregateReport(&report, activities)
	if report.Metrics["anki.reviewed"] != 450 || report.Metrics["anki.unique"] != 1 || report.Metrics["anki.correct"] != 450 ||
		report.Metrics["reading.unique"] != 1 || report.Metrics["planner_monthly.completed"] != 0 ||
		len(report.Entries) != 400 || report.DetailTotal != 451 || len(report.ActiveDates) != 1 {
		t.Fatal("incorrect totals, deduplication or preview cap", report.Metrics, report.DetailTotal)
	}
}

func reportResponse(t *testing.T, w *httptest.ResponseRecorder) activityReport {
	t.Helper()
	requireStatus(t, w, 200)
	var response struct{ Report activityReport }
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	return response.Report
}

func TestReportsPersistenceIsolationReplayAndUndo(t *testing.T) {
	f := setup(t)
	cookie := f.login(t, "")
	user, err := f.db.FindUser(ctx, strings.TrimPrefix(cookie, "__Host-dblog_session="))
	if err != nil || user == nil {
		t.Fatal("missing user", err)
	}
	now := time.Now()
	day := store.ShanghaiDate(now)
	path := "/api/v1/reports?period=month&date=" + day
	requireStatus(t, f.request("GET", path, "", "", ""), 401)
	for _, query := range []string{"?period=day", "?date=2026-02-30", "?user_id=another", "?period=week&period=month", "?date=2100-12-31"} {
		requireStatus(t, f.request("GET", "/api/v1/reports"+query, cookie, "", ""), 400)
	}
	state := `{"version":1,"tasks":[{"id":"a","text":"报告任务","date":"` + day + `","note":"","priority":"normal","scheduledFor":null,"completedOn":"` + day + `"}]}`
	mutation := "11111111-1111-4111-8111-111111111111"
	for i := 0; i < 2; i++ {
		_, conflict, err := f.db.SaveDailyPlanner(ctx, user.ID, 0, mutation, json.RawMessage(state))
		if err != nil || conflict {
			t.Fatal("save/replay failed", err, conflict)
		}
	}
	report := reportResponse(t, f.request("GET", path, cookie, "", ""))
	if report.Metrics["planner_daily.created"] != 1 || report.Metrics["planner_daily.completed"] != 1 || report.RepositoryOwner {
		t.Fatal("replay inflated the report", report.Metrics)
	}
	undone := strings.Replace(state, `"completedOn":"`+day+`"`, `"completedOn":null`, 1)
	if _, _, err = f.db.SaveDailyPlanner(ctx, user.ID, 1, "22222222-2222-4222-8222-222222222222", json.RawMessage(undone)); err != nil {
		t.Fatal(err)
	}
	report = reportResponse(t, f.request("GET", path, cookie, "", ""))
	if report.Metrics["planner_daily.completed"] != 0 || report.Metrics["planner_daily.created"] != 1 {
		t.Fatal("undone task still counted as completed")
	}
	// Deleting a task must not erase its original creation event.
	if _, _, err = f.db.SaveDailyPlanner(ctx, user.ID, 2, "33333333-3333-4333-8333-333333333333", json.RawMessage(`{"version":1,"tasks":[]}`)); err != nil {
		t.Fatal(err)
	}
	report = reportResponse(t, f.request("GET", path, cookie, "", ""))
	if report.Metrics["planner_daily.created"] != 1 {
		t.Fatal("deletion erased history")
	}
	f.identity.ID, f.identity.Login = "200", "bob"
	other := f.login(t, "")
	report = reportResponse(t, f.request("GET", path, other, "", ""))
	if len(report.Entries) != 0 || report.Metrics["planner_daily.created"] != 0 {
		t.Fatal("another account's report leaked")
	}
	requireStatus(t, f.request("POST", "/api/v1/auth/logout", cookie, "", cfg.Origin), 204)
	requireStatus(t, f.request("GET", path, cookie, "", ""), 401)
}

func TestReportsBaselineMaskAndAtomicRollback(t *testing.T) {
	f := setup(t)
	cookie := f.login(t, "")
	user, _ := f.db.FindUser(ctx, strings.TrimPrefix(cookie, "__Host-dblog_session="))
	day := store.ShanghaiDate(time.Now())
	baseline := `{"version":1,"tasks":[{"id":"old","text":"历史任务","date":"2026-01-02","completedOn":"2026-01-03"}]}`
	if _, err := f.db.Pool.Exec(ctx, `INSERT INTO activity_report_baselines(user_id,source,state) VALUES($1,'planner_daily',$2::jsonb)`, user.ID, baseline); err != nil {
		t.Fatal(err)
	}
	entries, _, err := f.db.ReportActivities(ctx, user.ID, "2026-01-01", "2026-02-01")
	if err != nil || len(entries) != 2 {
		t.Fatal("dated baseline not recovered", err, entries)
	}
	if _, err = f.db.Pool.Exec(ctx, `INSERT INTO account_activity(user_id,source,event_key,metric,activity_date,title,href,active)
	 VALUES($1,'planner_daily','completed:old','planner_daily.completed',$2,'历史任务','/planner',false)`, user.ID, day); err != nil {
		t.Fatal(err)
	}
	entries, _, err = f.db.ReportActivities(ctx, user.ID, "2026-01-01", "2026-02-01")
	if err != nil || len(entries) != 1 || entries[0].Metric != "planner_daily.created" {
		t.Fatal("cross-period undo failed to mask baseline", err, entries)
	}
	if _, err = f.db.Pool.Exec(ctx, `INSERT INTO account_activity(user_id,source,event_key,metric,activity_date,title,href)
	 VALUES($1,'planner_daily','created:old','planner_daily.created',$2,'再次导入','/planner')`, user.ID, day); err != nil {
		t.Fatal(err)
	}
	entries, _, err = f.db.ReportActivities(ctx, user.ID, "2026-01-01", "2026-02-01")
	if err != nil || len(entries) != 1 || entries[0].Date != "2026-01-02" || !entries[0].Historical {
		t.Fatal("reimport moved a recovered creation into a different period", err, entries)
	}
	// Force activity persistence to fail after the business row lock. Neither
	// the new snapshot nor its revision can be committed.
	if _, err = f.db.Pool.Exec(ctx, "ALTER TABLE account_activity ADD CONSTRAINT reject_report_test CHECK (title <> 'reject')"); err != nil {
		t.Fatal(err)
	}
	raw := json.RawMessage(`{"version":1,"tasks":[{"id":"new","text":"reject","date":"` + day + `","note":"","priority":"normal","scheduledFor":null,"completedOn":null}]}`)
	if _, _, err = f.db.SaveDailyPlanner(ctx, user.ID, 0, "11111111-1111-4111-8111-111111111111", raw); err == nil {
		t.Fatal("activity failure was silently accepted")
	}
	snapshot, err := f.db.DailyPlanner(ctx, user.ID)
	if err != nil || snapshot.Revision != 0 || len(snapshot.State) != 0 {
		t.Fatal("business save escaped activity rollback")
	}
}

func TestReportsSystemAccountOwnerAndServiceFailure(t *testing.T) {
	f := setup(t)
	w := f.request("POST", "/api/v1/auth/account/register", "", `{"username":"GzzhM","password":"strong-password-123"}`, cfg.Origin)
	requireStatus(t, w, 200)
	cookie := ""
	for _, c := range w.Result().Cookies() {
		if c.Name == "__Host-dblog_session" {
			cookie = c.Name + "=" + c.Value
		}
	}
	w = f.request("GET", "/api/v1/reports", cookie, "", "")
	report := reportResponse(t, w)
	if !report.RepositoryOwner || w.Header().Get("Cache-Control") != "no-store" || report.TrackingSince == nil {
		t.Fatal("system account owner not resolved by session")
	}
	f.db.Pool.Close()
	w = f.request("GET", "/api/v1/reports", cookie, "", "")
	requireStatus(t, w, 503)
	if strings.Contains(w.Body.String(), "postgres") {
		t.Fatal("database failure leaked infrastructure")
	}
}
