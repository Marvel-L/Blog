package store

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type ReportActivity struct {
	ID         string `json:"id"`
	Metric     string `json:"metric"`
	Date       string `json:"date"`
	Precision  string `json:"precision"`
	Title      string `json:"title"`
	Href       string `json:"href"`
	Historical bool   `json:"historical"`
	Active     bool   `json:"-"`
	Entity     string `json:"-"`
	Rating     string `json:"rating,omitempty"`
}

type reportEntity struct {
	title, href, created, completed, content string
	precision                                string
}

// State has already passed the module's strict validator. Decode only the
// business fields; selection, timestamps and editor settings are not edits.
func reportEntities(source string, raw json.RawMessage, historical bool, day string) (map[string]reportEntity, error) {
	out := map[string]reportEntity{}
	if len(raw) == 0 || string(raw) == "null" {
		return out, nil
	}
	module := strings.Split(source, ":")[0]
	switch module {
	case "planner_monthly":
		var state struct {
			Months map[string][]struct {
				ID, Text, CompletedMonth, Category, Priority string
				Completed                                    bool
			}
		}
		if err := json.Unmarshal(raw, &state); err != nil {
			return nil, err
		}
		months := make([]string, 0, len(state.Months))
		for month := range state.Months {
			months = append(months, month)
		}
		sort.Strings(months)
		for _, month := range months {
			for _, task := range state.Months[month] {
				e, exists := out[task.ID]
				if !exists {
					e = reportEntity{title: task.Text, href: "/planner", created: day, precision: "day",
						content: task.Text + "\n" + task.Category + "\n" + task.Priority}
					if historical {
						e.created, e.precision = month+"-01", "month"
					}
				}
				// Carryover entries share the original ID. Count the task once.
				if task.Completed {
					e.completed = task.CompletedMonth
					if e.completed == "" {
						e.completed = month
					}
					e.completed += "-01"
				}
				out[task.ID] = e
			}
		}
	case "planner_daily":
		var state struct {
			Tasks []struct{ ID, Text, Date, CompletedOn, Note, Priority string }
		}
		if err := json.Unmarshal(raw, &state); err != nil {
			return nil, err
		}
		for _, task := range state.Tasks {
			created := day
			if historical {
				created = task.Date
			}
			out[task.ID] = reportEntity{title: task.Text, href: "/planner", created: created,
				completed: task.CompletedOn, precision: "day", content: task.Text + "\n" + task.Note + "\n" + task.Priority}
		}
	case "trend":
		var state struct {
			Categories []struct {
				ID, Name string
				Items    []json.RawMessage
			}
		}
		if err := json.Unmarshal(raw, &state); err != nil {
			return nil, err
		}
		for _, category := range state.Categories {
			for _, rawItem := range category.Items {
				var item struct{ ID, Name string }
				if err := json.Unmarshal(rawItem, &item); err != nil {
					return nil, err
				}
				if strings.TrimSpace(item.Name) == "" {
					continue
				}
				created := day
				if historical {
					created = "" // Older Trend items have no creation date.
				}
				out[category.ID+"/"+item.ID] = reportEntity{title: category.Name + " · " + item.Name,
					href: "/trend", created: created, precision: "day", content: canonicalReportJSON(rawItem)}
			}
		}
	case "drafts":
		var state struct {
			Version   int
			Markdown  string
			Comments  json.RawMessage
			Documents []struct {
				ID, Title, PackageName string
				Content                json.RawMessage
			}
		}
		if err := json.Unmarshal(raw, &state); err != nil {
			return nil, err
		}
		created := day
		if historical {
			created = ""
		}
		if state.Version == 1 {
			content, _ := json.Marshal(struct {
				Version  int             `json:"version"`
				Markdown string          `json:"markdown"`
				Comments json.RawMessage `json:"comments,omitempty"`
			}{1, state.Markdown, state.Comments})
			out["00000000-0000-4000-8000-000000000019"] = reportEntity{
				title: "我的简历", href: "/resume", created: created, precision: "day", content: "我的简历\n\n" + canonicalReportJSON(content)}
		} else {
			for _, doc := range state.Documents {
				out[doc.ID] = reportEntity{title: doc.Title, href: "/resume?document=" + doc.ID,
					created: created, precision: "day", content: doc.Title + "\n" + doc.PackageName + "\n" + canonicalReportJSON(doc.Content)}
			}
		}
	case "journal":
		var state struct {
			Days []struct {
				Date, Content string
				Thoughts      []struct{ ID, Content, CreatedAt string }
			}
		}
		if err := json.Unmarshal(raw, &state); err != nil {
			return nil, err
		}
		for _, entry := range state.Days {
			href := "/weekly-journal?week=" + strings.TrimPrefix(source, "journal:")
			if strings.TrimSpace(entry.Content) != "" {
				created := day
				if historical {
					created = entry.Date
				}
				out[entry.Date] = reportEntity{title: entry.Date + " 周记", href: href,
					created: created, precision: "day", content: entry.Content}
			}
			for _, thought := range entry.Thoughts {
				created := day
				if historical {
					if at, err := time.Parse(time.RFC3339Nano, thought.CreatedAt); err == nil {
						created = ShanghaiDate(at)
					} else {
						created = ""
					}
				}
				out["thought:"+thought.ID] = reportEntity{title: thought.Content, href: href,
					created: created, precision: "day", content: thought.Content}
			}
		}
	default:
		return nil, fmt.Errorf("unknown report source")
	}
	return out, nil
}

func reportChanges(source string, before, after json.RawMessage, mutation, day string, historical bool) ([]ReportActivity, error) {
	old, err := reportEntities(source, before, historical, day)
	if err != nil {
		return nil, err
	}
	next, err := reportEntities(source, after, historical, day)
	if err != nil {
		return nil, err
	}
	module := strings.Split(source, ":")[0]
	result := []ReportActivity{}
	add := func(id, action, date, precision string, entity reportEntity, active bool) {
		key := action + ":" + id
		if action == "edited" {
			key += ":" + mutation
		}
		metricModule := module
		if strings.HasPrefix(id, "thought:") {
			metricModule = "thoughts"
		}
		title := []rune(strings.TrimSpace(entity.title))
		if len(title) > 240 {
			title = append(title[:239], '…')
		}
		result = append(result, ReportActivity{ID: source + ":" + key, Entity: key,
			Metric: metricModule + "." + action, Date: date, Precision: precision,
			Title: string(title), Href: entity.href, Historical: historical, Active: active})
	}
	for id, entity := range next {
		previous, exists := old[id]
		if !exists && entity.created != "" {
			add(id, "created", entity.created, entity.precision, entity, true)
		} else if exists && previous.content != entity.content && !historical {
			// JSONB key order and whitespace are not document/content changes.
			var a, b any
			same := json.Unmarshal([]byte(previous.content), &a) == nil &&
				json.Unmarshal([]byte(entity.content), &b) == nil && jsonEqual(a, b)
			if !same {
				add(id, "edited", day, "day", entity, true)
			}
		}
		if entity.completed != "" && (!exists || previous.completed == "" || previous.completed != entity.completed) {
			date, precision := entity.completed, "day"
			if module == "planner_monthly" {
				date = day
				if historical {
					date, precision = entity.completed, "month"
				}
			}
			add(id, "completed", date, precision, entity, true)
		} else if exists && previous.completed != "" && entity.completed == "" {
			add(id, "completed", day, "day", entity, false)
		}
	}
	return result, nil
}

func jsonEqual(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

func canonicalReportJSON(raw json.RawMessage) string {
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return string(raw)
	}
	data, _ := json.Marshal(value)
	return string(data)
}

// Called after the version/receipt checks, before overwriting the snapshot.
// An activity failure rolls the entire business save back.
func recordReportChanges(ctx context.Context, tx pgx.Tx, userID, source string, before, after json.RawMessage, mutation string) error {
	var at time.Time
	if err := tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&at); err != nil {
		return err
	}
	changes, err := reportChanges(source, before, after, mutation, ShanghaiDate(at), false)
	if err != nil {
		return err
	}
	for _, entry := range changes {
		update := "DO NOTHING"
		if strings.HasPrefix(entry.Entity, "completed:") {
			update = `DO UPDATE SET activity_date=EXCLUDED.activity_date,title=EXCLUDED.title,
			 href=EXCLUDED.href,active=EXCLUDED.active,recorded_at=EXCLUDED.recorded_at`
		}
		if _, err := tx.Exec(ctx, `INSERT INTO account_activity(user_id,source,event_key,metric,activity_date,title,href,active)
		 VALUES($1,$2,$3,$4,$5::date,$6,$7,$8) ON CONFLICT(user_id,source,event_key) `+update,
			userID, source, entry.Entity, entry.Metric, entry.Date, entry.Title, entry.Href, entry.Active); err != nil {
			return err
		}
	}
	return nil
}
