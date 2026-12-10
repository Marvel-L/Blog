package store

import (
	"context"
	"encoding/json"
	"strings"
	"time"
)

// ReportActivities reads a consistent snapshot across all account modules.
// Anki and reading retain their original event semantics, including repeats.
func (s *Store) ReportActivities(ctx context.Context, userID, start, end string) ([]ReportActivity, *time.Time, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback(context.Background())
	if _, err = tx.Exec(ctx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"); err != nil {
		return nil, nil, err
	}
	entries := map[string]ReportActivity{}
	var since *time.Time
	if err = tx.QueryRow(ctx, "SELECT applied_at FROM schema_migrations WHERE name='021_activity_reports.sql'").Scan(&since); err != nil {
		return nil, nil, err
	}
	rows, err := tx.Query(ctx, "SELECT source,state FROM activity_report_baselines WHERE user_id=$1", userID)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var source string
		var state json.RawMessage
		if err = rows.Scan(&source, &state); err != nil {
			rows.Close()
			return nil, nil, err
		}
		recovered, e := reportChanges(source, nil, state, "", "", true)
		if e != nil {
			rows.Close()
			return nil, nil, e
		}
		for _, entry := range recovered {
			entries[entry.ID] = entry
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, nil, err
	}
	// Include inactive receipts even outside this period to mask undone baseline
	// completions. Durable creation/edits retain their original dates and titles.
	rows, err = tx.Query(ctx, `SELECT source,event_key,metric,activity_date::text,title,href,active
	 FROM account_activity WHERE user_id=$1`, userID)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var source, key string
		entry := ReportActivity{Precision: "day"}
		if err = rows.Scan(&source, &key, &entry.Metric, &entry.Date, &entry.Title, &entry.Href, &entry.Active); err != nil {
			rows.Close()
			return nil, nil, err
		}
		entry.ID = source + ":" + key
		if previous, exists := entries[entry.ID]; exists && previous.Metric == entry.Metric && strings.HasSuffix(entry.Metric, ".created") {
			continue
		}
		entries[entry.ID] = entry
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, nil, err
	}
	result := make([]ReportActivity, 0, len(entries))
	for _, entry := range entries {
		if entry.Active && entry.Date >= start && entry.Date < end {
			result = append(result, entry)
		}
	}
	rows, err = tx.Query(ctx, `SELECT id::text,card_id::text,kind,activity_date::text,
	 COALESCE(question,'历史问题不可用'),COALESCE(rating,''),historical
	 FROM anki_activity WHERE user_id=$1 AND activity_date >= $2::date AND activity_date < $3::date`, userID, start, end)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		entry := ReportActivity{Precision: "day", Active: true, Href: "/anki?view=stats"}
		var kind string
		if err = rows.Scan(&entry.ID, &entry.Entity, &kind, &entry.Date, &entry.Title, &entry.Rating, &entry.Historical); err != nil {
			rows.Close()
			return nil, nil, err
		}
		entry.ID = "anki:" + entry.ID
		entry.Metric = "anki.created"
		if kind == "review" {
			entry.Metric = "anki.reviewed"
		}
		result = append(result, entry)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, nil, err
	}
	rows, err = tx.Query(ctx, `SELECT e->>'id',e->>'postId',e->>'day'
	 FROM article_reading, LATERAL jsonb_array_elements(state->'events') e
	 WHERE user_id=$1 AND e->>'undone'='false' AND e->>'day'>=$2 AND e->>'day'<$3`, userID, start, end)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		entry := ReportActivity{Metric: "reading.completed", Precision: "day", Active: true}
		if err = rows.Scan(&entry.ID, &entry.Entity, &entry.Date); err != nil {
			rows.Close()
			return nil, nil, err
		}
		entry.ID = "reading:" + entry.ID
		entry.Title, entry.Href = entry.Entity, "/post/"+entry.Entity
		result = append(result, entry)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, nil, err
	}
	return result, since, nil
}
