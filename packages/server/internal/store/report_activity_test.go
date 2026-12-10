package store

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestReportMonthlyCarryoverAndHistoricalPrecision(t *testing.T) {
	state := json.RawMessage(`{"version":1,"months":{"2026-11":[{"id":"a","text":"跨月任务","completed":true,"completedMonth":"2026-12"}],"2026-12":[{"id":"a","text":"跨月任务","completed":true,"completedMonth":"2026-12"}]}}`)
	entries, err := reportChanges("planner_monthly", nil, state, "", "", true)
	if err != nil || len(entries) != 2 {
		t.Fatalf("carryover counted twice: %v %+v", err, entries)
	}
	dates := map[string]string{}
	for _, entry := range entries {
		dates[entry.Metric] = entry.Date
		if entry.Precision != "month" || !entry.Historical {
			t.Fatal("invented a daily timestamp for monthly history")
		}
	}
	if dates["planner_monthly.created"] != "2026-11-01" || dates["planner_monthly.completed"] != "2026-12-01" {
		t.Fatal(dates)
	}
	undone := json.RawMessage(`{"version":1,"months":{"2026-11":[{"id":"a","text":"跨月任务","completed":false}],"2026-12":[]}}`)
	entries, err = reportChanges("planner_monthly", state, undone, "mutation", "2026-12-10", false)
	if err != nil || len(entries) != 1 || entries[0].Active || entries[0].Entity != "completed:a" {
		t.Fatalf("undo did not mask the original completion: %v %+v", err, entries)
	}
}

func TestReportDraftContentEditsIgnoreTimestampsAndJSONOrder(t *testing.T) {
	before := json.RawMessage(`{"version":2,"documents":[{"id":"a","title":"定稿","content":{"version":1,"markdown":"正文"},"updatedAt":"2026-12-01T12:00:00Z"}]}`)
	after := json.RawMessage(`{"documents":[{"title":"定稿","id":"a","updatedAt":"2026-12-10T12:00:00Z","content":{"markdown":"正文","version":1}}],"version":2}`)
	entries, err := reportChanges("drafts", before, after, "one", "2026-12-10", false)
	if err != nil || len(entries) != 0 {
		t.Fatalf("timestamp-only save became an edit: %v %+v", err, entries)
	}
	changed := json.RawMessage(strings.Replace(string(after), "正文", "新正文", 1))
	entries, err = reportChanges("drafts", after, changed, "two", "2026-12-10", false)
	if err != nil || len(entries) != 1 || entries[0].Metric != "drafts.edited" || !strings.HasSuffix(entries[0].Entity, ":two") {
		t.Fatal(err, entries)
	}
	entries, err = reportChanges("drafts", nil, before, "", "", true)
	if err != nil || len(entries) != 0 {
		t.Fatal("invented historical draft creation dates")
	}
}

func TestReportTrendBlankRowsAndUndatedHistory(t *testing.T) {
	before := json.RawMessage(`{"version":1,"categories":[{"id":"a","name":"饮食","items":[{"id":"b","name":"","price":0}]}]}`)
	after := json.RawMessage(`{"version":1,"categories":[{"id":"a","name":"饮食","items":[{"id":"b","name":"牛奶","price":5}]}]}`)
	entries, err := reportChanges("trend", before, after, "one", "2026-12-10", false)
	if err != nil || len(entries) != 1 || entries[0].Metric != "trend.created" {
		t.Fatal(err, entries)
	}
	entries, err = reportChanges("trend", nil, after, "", "", true)
	if err != nil || len(entries) != 0 {
		t.Fatal("undated historical trend became a new item")
	}
}

func TestReportJournalAndThoughtDates(t *testing.T) {
	state := json.RawMessage(`{"version":1,"days":[{"date":"2026-12-07","content":"今天完成","thoughts":[{"id":"a","content":"随想","createdAt":"2026-12-07T16:30:00Z"}]}]}`)
	entries, err := reportChanges("journal:2026-12-07", nil, state, "", "", true)
	if err != nil || len(entries) != 2 {
		t.Fatal(err, entries)
	}
	for _, entry := range entries {
		if entry.Metric == "thoughts.created" && entry.Date != "2026-12-08" {
			t.Fatal("thought crossed Shanghai midnight incorrectly")
		}
		if entry.Metric == "journal.created" && entry.Date != "2026-12-07" {
			t.Fatal("journal date was not preserved")
		}
	}
}
