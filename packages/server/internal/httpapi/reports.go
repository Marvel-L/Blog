package httpapi

import (
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

type reportBucket struct {
	Date    string         `json:"date"`
	Metrics map[string]int `json:"metrics"`
}

type activityReport struct {
	Period          string                 `json:"period"`
	Anchor          string                 `json:"anchor"`
	Start           string                 `json:"start"`
	End             string                 `json:"end"`
	Today           string                 `json:"today"`
	TimeZone        string                 `json:"timeZone"`
	TrackingSince   *time.Time             `json:"trackingSince"`
	RepositoryOwner bool                   `json:"repositoryOwner"`
	Metrics         map[string]int         `json:"metrics"`
	Buckets         []reportBucket         `json:"buckets"`
	Entries         []store.ReportActivity `json:"entries"`
	DetailTotal     int                    `json:"detailTotal"`
	ActiveDates     []string               `json:"activeDates"`
}

func reportRange(period, anchor string) (time.Time, time.Time, error) {
	day, err := time.Parse("2006-01-02", anchor)
	if err != nil || day.Format("2006-01-02") != anchor || day.Year() < 1970 || day.Year() > 2100 {
		return day, day, errors.New("invalid report date")
	}
	switch period {
	case "week":
		start := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
		return start, start.AddDate(0, 0, 7), nil
	case "month":
		start := time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, time.UTC)
		return start, start.AddDate(0, 1, 0), nil
	case "year":
		start := time.Date(day.Year(), 1, 1, 0, 0, 0, 0, time.UTC)
		return start, start.AddDate(1, 0, 0), nil
	default:
		return day, day, errors.New("invalid report period")
	}
}

func aggregateReport(report *activityReport, activities []store.ReportActivity) {
	report.Metrics = map[string]int{}
	report.Entries = []store.ReportActivity{}
	buckets := map[string]map[string]int{}
	ankiCards, readPosts := map[string]bool{}, map[string]bool{}
	activeDates := map[string]bool{}
	for _, entry := range activities {
		if entry.Date < report.Start || entry.Date > report.End || entry.Date > report.Today ||
			(report.Period == "week" && entry.Precision == "month") {
			continue
		}
		report.Metrics[entry.Metric]++
		if entry.Precision == "day" {
			activeDates[entry.Date] = true
		}
		if entry.Metric == "anki.reviewed" {
			ankiCards[entry.Entity] = true
			report.Metrics["anki."+entry.Rating]++
		}
		if entry.Metric == "reading.completed" {
			readPosts[entry.Entity] = true
		}
		bucket := entry.Date
		if report.Period == "year" {
			bucket = bucket[:7]
		}
		if buckets[bucket] == nil {
			buckets[bucket] = map[string]int{}
		}
		buckets[bucket][entry.Metric]++
		report.Entries = append(report.Entries, entry)
	}
	report.Metrics["anki.unique"] = len(ankiCards)
	report.Metrics["reading.unique"] = len(readPosts)
	report.ActiveDates = []string{}
	for date := range activeDates {
		report.ActiveDates = append(report.ActiveDates, date)
	}
	sort.Strings(report.ActiveDates)
	report.Buckets = []reportBucket{}
	for date, metrics := range buckets {
		report.Buckets = append(report.Buckets, reportBucket{date, metrics})
	}
	sort.Slice(report.Buckets, func(i, j int) bool { return report.Buckets[i].Date < report.Buckets[j].Date })
	sort.Slice(report.Entries, func(i, j int) bool {
		if report.Entries[i].Date == report.Entries[j].Date {
			return report.Entries[i].ID < report.Entries[j].ID
		}
		return report.Entries[i].Date > report.Entries[j].Date
	})
	report.DetailTotal = len(report.Entries)
	// Summaries always include the entire period, regardless of the preview cap.
	if len(report.Entries) > 400 {
		report.Entries = report.Entries[:400]
	}
}

func (a *API) reports(w http.ResponseWriter, r *http.Request) {
	u, err := a.user(r)
	if err != nil {
		failure(w, 503)
		return
	}
	if u == nil {
		failure(w, 401)
		return
	}
	query := r.URL.Query()
	for key, values := range query {
		if (key != "period" && key != "date") || len(values) != 1 {
			failure(w, 400)
			return
		}
	}
	today := store.ShanghaiDate(time.Now())
	period, anchor := query.Get("period"), query.Get("date")
	if period == "" {
		period = "week"
	}
	if anchor == "" {
		anchor = today
	}
	start, end, err := reportRange(period, anchor)
	if err != nil || anchor > today {
		failure(w, 400)
		return
	}
	activities, since, err := a.db.ReportActivities(r.Context(), u.ID, start.Format("2006-01-02"), end.Format("2006-01-02"))
	if err != nil {
		failure(w, 503)
		return
	}
	report := activityReport{
		Period: period, Anchor: anchor, Start: start.Format("2006-01-02"),
		End: end.AddDate(0, 0, -1).Format("2006-01-02"), Today: today, TimeZone: "Asia/Shanghai",
		TrackingSince:   since,
		RepositoryOwner: strings.EqualFold(u.Username, "GzzhM") || strings.EqualFold(u.Login, "GzzhM"),
	}
	aggregateReport(&report, activities)
	respond(w, 200, map[string]any{"user": u, "report": report})
}
