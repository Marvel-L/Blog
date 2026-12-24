// Package httpapi keeps the browser contract independent of the runtime language.
package httpapi

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/Marvel-L/Blog/packages/server/internal/config"
	"github.com/Marvel-L/Blog/packages/server/internal/deepseek"
	"github.com/Marvel-L/Blog/packages/server/internal/github"
	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

type Persistence interface {
	Ready(context.Context) error
	BeginOAuth(context.Context, string, string) error
	ConsumeOAuth(context.Context, string) (string, error)
	BeginOAuthReturn(context.Context, string, string, string) error
	ConsumeOAuthReturn(context.Context, string) (string, string, error)
	Login(context.Context, github.Identity, string) (string, error)
	RegisterAccount(context.Context, string, string, string) (string, error)
	LoginAccount(context.Context, string, string, string) (string, error)
	BindAccount(context.Context, string, string, string) (string, error)
	BindGitHub(context.Context, github.Identity, string) (string, error)
	BeginOAuthBinding(context.Context, string, string, string, string) error
	ConsumeOAuthAttempt(context.Context, string) (store.OAuthAttempt, error)
	FindUser(context.Context, string) (*store.User, error)
	Logout(context.Context, string) error
	RecordEvents(context.Context, string, []store.Event) (int64, error)
	RecentEvents(context.Context, string) ([]store.RecentEvent, error)
	ReportActivities(context.Context, string, string, string) ([]store.ReportActivity, *time.Time, error)
	Planner(context.Context, string) (store.PlannerSnapshot, error)
	SavePlanner(context.Context, string, int64, string, json.RawMessage, string, bool) (store.PlannerSnapshot, bool, error)
	RestorePlanner(context.Context, string, int64, string, json.RawMessage, string, bool) (store.PlannerSnapshot, bool, error)
	PlannerHistory(context.Context, string) ([]store.PlannerHistoryEntry, error)
	PastPlanner(context.Context, string, int64) (store.PlannerSnapshot, error)
	DailyPlanner(context.Context, string) (store.DailyPlannerSnapshot, error)
	SaveDailyPlanner(context.Context, string, int64, string, json.RawMessage) (store.DailyPlannerSnapshot, bool, error)
	Trend(context.Context, string) (store.TrendSnapshot, error)
	SaveTrend(context.Context, string, int64, string, json.RawMessage) (store.TrendSnapshot, bool, error)
	BeginTrendConnect(context.Context, string, string, string) (string, error)
	ExchangeTrend(context.Context, string, string, string) (string, *store.User, error)
	FindTrendUser(context.Context, string, string) (*store.User, error)
	RevokeTrend(context.Context, string, string) error
	AnkiDashboard(context.Context, string, int) (store.AnkiDashboard, error)
	AnkiActivities(context.Context, string, string, int64) (store.AnkiActivityPage, error)
	CreateAnkiCategory(context.Context, string, string) (store.AnkiCategory, error)
	CreateAnkiDeck(context.Context, string, string, string, ...bool) (store.AnkiDeck, error)
	SetAnkiDeckDailyPractice(context.Context, string, string, bool) (store.AnkiDeck, error)
	SetAnkiCardDailyPractice(context.Context, string, string, bool, int) (store.AnkiCard, error)
	ListAnkiTags(context.Context, string, string) ([]store.AnkiTag, error)
	CreateAnkiTag(context.Context, string, string, string) (store.AnkiTag, error)
	RenameAnkiTag(context.Context, string, string, string, string) (store.AnkiTag, error)
	DeleteAnkiTag(context.Context, string, string, string) error
	ListAnkiCards(context.Context, string, string) ([]store.AnkiCard, error)
	CreateAnkiCard(context.Context, string, string, string, string, ...[]string) (store.AnkiCard, error)
	UpdateAnkiCard(context.Context, string, string, string, string, string, bool, int, ...[]string) (store.AnkiCard, error)
	AnkiQueue(context.Context, string, string) ([]store.AnkiCard, time.Time, error)
	ReviewAnkiCard(context.Context, string, string, int, string, string, *int) (store.AnkiCard, error)
	PracticeAnkiCard(context.Context, string, string, int, string, string) (store.AnkiCard, error)
	AnkiGoal(context.Context, string) (int, error)
	SetAnkiGoal(context.Context, string, int) (int, error)
}
type API struct {
	config                     config.Config
	db                         Persistence
	exchange                   github.Exchange
	sessionCookie, stateCookie string
	limit                      limiter
	aiCipher                   *deepseek.Cipher
}

var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
var uuidPattern = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func New(c config.Config, db Persistence, exchange github.Exchange) http.Handler {
	a := &API{config: c, db: db, exchange: exchange, sessionCookie: "dblog_session_dev", stateCookie: "dblog_oauth_dev", limit: limiter{entries: make(map[string]window)}}
	if c.AIEncryptionKey != "" {
		a.aiCipher, _ = deepseek.NewCipher(c.AIEncryptionKey)
	}
	if c.AIModel == "" {
		a.config.AIModel = "deepseek-flash"
	}
	if c.AIEncryptionKeyID == "" {
		a.config.AIEncryptionKeyID = "v1"
	}
	if c.SecureCookies {
		a.sessionCookie = "__Host-dblog_session"
		a.stateCookie = "__Host-dblog_oauth"
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/health", a.health)
	mux.HandleFunc("GET /api/v1/me", a.me)
	mux.HandleFunc("GET /api/v1/auth/github/start", a.start)
	mux.HandleFunc("GET /api/v1/auth/github/callback", a.callback)
	mux.HandleFunc("POST /api/v1/auth/account/register", a.registerAccount)
	mux.HandleFunc("POST /api/v1/auth/account/login", a.loginAccount)
	mux.HandleFunc("POST /api/v1/auth/account/bind", a.bindAccount)
	mux.HandleFunc("POST /api/v1/auth/github/bind", a.startBinding)
	mux.HandleFunc("POST /api/v1/auth/logout", a.logout)
	mux.HandleFunc("POST /api/v1/events/batch", a.events)
	mux.HandleFunc("GET /api/v1/me/events", a.recent)
	mux.HandleFunc("GET /api/v1/reports", a.reports)
	mux.HandleFunc("GET /api/v1/articles/reading", a.articleReading)
	mux.HandleFunc("PUT /api/v1/articles/reading", a.articleReading)
	mux.HandleFunc("GET /api/v1/love/tasks", a.loveTasks)
	mux.HandleFunc("PUT /api/v1/love/tasks", a.loveTasks)
	// Confession archives derive account ownership exclusively from the session.
	mux.HandleFunc("GET /api/v1/confessions", a.confessions)
	mux.HandleFunc("PUT /api/v1/confessions", a.confessions)
	mux.HandleFunc("GET /api/v1/weekly-journal", a.weeklyJournal)
	mux.HandleFunc("PUT /api/v1/weekly-journal", a.weeklyJournal)
	mux.HandleFunc("GET /api/v1/resume", a.resume)
	mux.HandleFunc("PUT /api/v1/resume", a.resume)
	mux.HandleFunc("GET /api/v1/images", a.images)
	mux.HandleFunc("POST /api/v1/images", a.images)
	mux.HandleFunc("GET /api/v1/images/{id}", a.imageContent)
	mux.HandleFunc("GET /api/v1/planner/dashboard", a.getPlanner)
	mux.HandleFunc("PUT /api/v1/planner/dashboard", a.putPlanner)
	mux.HandleFunc("GET /api/v1/planner/history", a.plannerHistory)
	mux.HandleFunc("GET /api/v1/planner/history/{revision}", a.plannerHistory)
	mux.HandleFunc("PUT /api/v1/planner/restore", a.putPlanner)
	mux.HandleFunc("GET /api/v1/planner/daily", a.dailyPlanner)
	mux.HandleFunc("PUT /api/v1/planner/daily", a.dailyPlanner)
	mux.HandleFunc("GET /api/v1/trend/dashboard", a.getTrend)
	mux.HandleFunc("PUT /api/v1/trend/dashboard", a.putTrend)
	mux.HandleFunc("GET /api/v1/trend/connect", a.connectTrend)
	mux.HandleFunc("POST /api/v1/trend/exchange", a.exchangeTrend)
	mux.HandleFunc("DELETE /api/v1/trend/session", a.revokeTrend)
	mux.HandleFunc("GET /api/v1/anki/dashboard", a.ankiDashboard)
	mux.HandleFunc("GET /api/v1/anki/activity", a.ankiActivity)
	mux.HandleFunc("POST /api/v1/anki/categories", a.ankiCreateCategory)
	mux.HandleFunc("POST /api/v1/anki/decks", a.ankiCreateDeck)
	mux.HandleFunc("PATCH /api/v1/anki/decks/{deckId}/daily-practice", a.ankiDeckDailyPractice)
	mux.HandleFunc("PATCH /api/v1/anki/cards/{cardId}/daily-practice", a.ankiCardDailyPractice)
	mux.HandleFunc("GET /api/v1/anki/decks/{deckId}/tags", a.ankiTagList)
	mux.HandleFunc("POST /api/v1/anki/decks/{deckId}/tags", a.ankiTagCreate)
	mux.HandleFunc("PATCH /api/v1/anki/decks/{deckId}/tags/{tagId}", a.ankiTagRename)
	mux.HandleFunc("DELETE /api/v1/anki/decks/{deckId}/tags/{tagId}", a.ankiTagDelete)
	mux.HandleFunc("GET /api/v1/anki/decks/{deckId}/cards", a.ankiDeckCards)
	mux.HandleFunc("POST /api/v1/anki/decks/{deckId}/cards", a.ankiCreateCard)
	mux.HandleFunc("PATCH /api/v1/anki/cards/{cardId}", a.ankiPatchCard)
	mux.HandleFunc("GET /api/v1/anki/decks/{deckId}/queue", a.ankiQueue)
	mux.HandleFunc("POST /api/v1/anki/reviews", a.ankiReview)
	mux.HandleFunc("POST /api/v1/anki/practice", a.ankiPractice)
	mux.HandleFunc("GET /api/v1/anki/practice-sessions", a.ankiPracticeSessionList)
	mux.HandleFunc("POST /api/v1/anki/practice-sessions", a.ankiPracticeSessionCreate)
	mux.HandleFunc("GET /api/v1/anki/practice-sessions/{sessionId}", a.ankiPracticeSessionGet)
	mux.HandleFunc("PUT /api/v1/anki/practice-sessions/{sessionId}/answers/{answerId}", a.ankiPracticeAnswerSave)
	mux.HandleFunc("POST /api/v1/anki/practice-sessions/{sessionId}/answers/{answerId}/grade", a.ankiPracticeGrade)
	mux.HandleFunc("POST /api/v1/anki/practice-sessions/{sessionId}/complete", a.ankiPracticeGrade)
	mux.HandleFunc("GET /api/v1/anki/cards/{cardId}/practice-scores", a.ankiPracticeCheckList)
	mux.HandleFunc("GET /api/v1/anki/ai/settings", a.ankiAISettings)
	mux.HandleFunc("PUT /api/v1/anki/ai/settings", a.ankiAISetKey)
	mux.HandleFunc("DELETE /api/v1/anki/ai/settings", a.ankiAIDeleteKey)
	mux.HandleFunc("POST /api/v1/anki/cards/{cardId}/ai-checks", a.ankiAICreate)
	mux.HandleFunc("GET /api/v1/anki/cards/{cardId}/ai-checks", a.ankiAIList)
	mux.HandleFunc("GET /api/v1/anki/ai-checks/{checkId}", a.ankiAIGet)
	mux.HandleFunc("DELETE /api/v1/anki/ai-checks/{checkId}", a.ankiAIDelete)
	mux.HandleFunc("PUT /api/v1/anki/goal", a.ankiSetGoal)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// Never log requests or recovered values: URLs and panic values may contain credentials.
		defer func() {
			if recover() != nil {
				failure(w, 503)
			}
		}()
		isCrossOriginSync := strings.HasPrefix(r.URL.Path, "/api/v1/trend/") || strings.HasPrefix(r.URL.Path, "/api/v1/planner/")
		if isCrossOriginSync && !a.trendCORS(w, r) {
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" && r.Method != "OPTIONS" && (len(r.Header.Values("Origin")) != 1 || (!isCrossOriginSync && !c.AllowsAppOrigin(r.Header.Get("Origin")))) {
			respond(w, 403, map[string]string{"code": "origin_mismatch", "error": "当前访问地址与服务端配置不一致，请使用配置的站点地址"})
			return
		}
		ip, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			ip = r.RemoteAddr
		}
		isAuthFlow := r.URL.Path == "/api/v1/auth/github/start" || r.URL.Path == "/api/v1/auth/github/bind" || strings.HasPrefix(r.URL.Path, "/api/v1/auth/account/") || r.URL.Path == "/api/v1/trend/connect" || r.URL.Path == "/api/v1/trend/exchange"
		if !a.limit.allow(ip, isAuthFlow, time.Now()) {
			w.Header().Set("Retry-After", "60")
			respond(w, 429, map[string]string{"code": "rate_limited", "error": "请求过于频繁，请等待 60 秒后重试"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()
		mux.ServeHTTP(w, r.WithContext(ctx))
	})
}
func respond(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if body != nil {
		_ = json.NewEncoder(w).Encode(body)
	}
}
func failure(w http.ResponseWriter, status int) {
	message := "请求无效或过于频繁"
	if status == 503 {
		message = "服务暂时不可用，请稍后重试"
	}
	respond(w, status, map[string]string{"error": message})
}
func (a *API) cookie(w http.ResponseWriter, name, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: "/", HttpOnly: true, Secure: a.config.SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: maxAge})
}
func cookieValue(r *http.Request, name string) string {
	c, err := r.Cookie(name)
	if err != nil {
		return ""
	}
	return c.Value
}
func (a *API) user(r *http.Request) (*store.User, error) {
	token := cookieValue(r, a.sessionCookie)
	if !tokenPattern.MatchString(token) {
		return nil, nil
	}
	return a.db.FindUser(r.Context(), token)
}
func (a *API) health(w http.ResponseWriter, r *http.Request) {
	if a.db.Ready(r.Context()) != nil {
		failure(w, 503)
		return
	}
	respond(w, 200, map[string]string{"status": "ok", "version": "0.3.0"})
}
func (a *API) me(w http.ResponseWriter, r *http.Request) {
	u, err := a.user(r)
	if err != nil {
		failure(w, 503)
		return
	}
	respond(w, 200, map[string]any{"user": u})
}
func (a *API) validOAuthReturn(path string) bool {
	// Only exact application destinations, never arbitrary relative/external redirects.
	return path == "/Blog/anki" || path == "/anki" ||
		path == "/Blog/resume" || path == "/resume" ||
		path == "/Blog/weekly-journal" || path == "/weekly-journal" || a.validTrendReturn(path)
}

func (a *API) start(w http.ResponseWriter, r *http.Request) {
	returnPath := "/Blog/"
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["return_to"]) > 1 {
		failure(w, 400)
		return
	}
	if path := query.Get("return_to"); path != "" {
		if !a.validOAuthReturn(path) {
			failure(w, 400)
			return
		}
		returnPath = path
	}
	state, verifier := store.Secret(), store.Secret()
	if a.db.BeginOAuthReturn(r.Context(), state, verifier, returnPath) != nil {
		failure(w, 503)
		return
	}
	challenge := sha256.Sum256([]byte(verifier))
	params := url.Values{"client_id": {a.config.ClientID}, "redirect_uri": {a.config.Origin + "/api/v1/auth/github/callback"}, "state": {state}, "code_challenge": {base64.RawURLEncoding.EncodeToString(challenge[:])}, "code_challenge_method": {"S256"}}
	a.cookie(w, a.stateCookie, state, 600)
	http.Redirect(w, r, "https://github.com/login/oauth/authorize?"+params.Encode(), 302)
}
func (a *API) authorizationURL(state, verifier string) string {
	challenge := sha256.Sum256([]byte(verifier))
	params := url.Values{"client_id": {a.config.ClientID}, "redirect_uri": {a.config.Origin + "/api/v1/auth/github/callback"}, "state": {state}, "code_challenge": {base64.RawURLEncoding.EncodeToString(challenge[:])}, "code_challenge_method": {"S256"}}
	return "https://github.com/login/oauth/authorize?" + params.Encode()
}
func (a *API) startBinding(w http.ResponseWriter, r *http.Request) {
	u, err := a.user(r)
	if err != nil {
		failure(w, 503)
		return
	}
	if u == nil {
		failure(w, 401)
		return
	}
	if u.GitHubBound {
		accountFailure(w, store.ErrAccountConflict)
		return
	}
	state, verifier := store.Secret(), store.Secret()
	if err = a.db.BeginOAuthBinding(r.Context(), state, verifier, "/Blog/", cookieValue(r, a.sessionCookie)); err != nil {
		accountFailure(w, err)
		return
	}
	a.cookie(w, a.stateCookie, state, 600)
	respond(w, 200, map[string]string{"url": a.authorizationURL(state, verifier)})
}
func (a *API) callback(w http.ResponseWriter, r *http.Request) {
	a.cookie(w, a.stateCookie, "", -1)
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		failure(w, 400)
		return
	}
	state, code := query.Get("state"), query.Get("code")
	browserState := cookieValue(r, a.stateCookie)
	left, right := sha256.Sum256([]byte(state)), sha256.Sum256([]byte(browserState))
	if len(query["state"]) != 1 || !tokenPattern.MatchString(state) || !tokenPattern.MatchString(browserState) || subtle.ConstantTimeCompare(left[:], right[:]) != 1 {
		failure(w, 400)
		return
	}
	attempt, err := a.db.ConsumeOAuthAttempt(r.Context(), state)
	verifier, returnPath := attempt.Verifier, attempt.ReturnPath
	if err != nil {
		failure(w, 503)
		return
	}
	if verifier == "" || (returnPath != "/Blog/" && !a.validOAuthReturn(returnPath)) || len(query["code"]) != 1 || code == "" || len(code) > 512 {
		failure(w, 400)
		return
	}
	if attempt.BindingSessionHash != "" && attempt.BindingSessionHash != store.Hash(cookieValue(r, a.sessionCookie)) {
		failure(w, 400)
		return
	}
	identity, err := a.exchange(r.Context(), code, verifier)
	if err != nil {
		failure(w, 503)
		return
	}
	var token string
	if attempt.BindingSessionHash != "" {
		token, err = a.db.BindGitHub(r.Context(), identity, attempt.BindingSessionHash)
	} else {
		token, err = a.db.Login(r.Context(), identity, cookieValue(r, a.sessionCookie))
	}
	if err != nil {
		accountFailure(w, err)
		return
	}
	a.cookie(w, a.sessionCookie, token, 7*24*3600)
	http.Redirect(w, r, returnPath, 302)
}
func (a *API) logout(w http.ResponseWriter, r *http.Request) {
	if token := cookieValue(r, a.sessionCookie); token != "" {
		if a.db.Logout(r.Context(), token) != nil {
			failure(w, 503)
			return
		}
	}
	a.cookie(w, a.sessionCookie, "", -1)
	w.WriteHeader(204)
}
func (a *API) events(w http.ResponseWriter, r *http.Request) {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		failure(w, 415)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32768)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var raw json.RawMessage
	if err = decoder.Decode(&raw); err == nil {
		var extra any
		err = decoder.Decode(&extra)
		if err == io.EOF {
			err = nil
		} else if err == nil {
			err = errors.New("trailing JSON")
		}
	}
	if err != nil {
		var size *http.MaxBytesError
		if errors.As(err, &size) {
			failure(w, 413)
		} else {
			failure(w, 400)
		}
		return
	}
	events, err := decodeBatch(raw)
	if err != nil {
		failure(w, 400)
		return
	}
	body := struct{ Events []store.Event }{events}

	if len(body.Events) < 1 || len(body.Events) > 20 {
		failure(w, 400)
		return
	}
	now := time.Now()
	for _, e := range body.Events {
		if !uuidPattern.MatchString(e.EventID) || e.Name != "page_view" || !validPath(e.Path) || e.OccurredAt.Before(now.Add(-24*time.Hour)) || e.OccurredAt.After(now.Add(5*time.Minute)) {
			failure(w, 400)
			return
		}
	}
	u, err := a.user(r)
	if err != nil {
		failure(w, 503)
		return
	}
	if u == nil {
		failure(w, 401)
		return
	}
	accepted, err := a.db.RecordEvents(r.Context(), u.ID, body.Events)
	if err != nil {
		failure(w, 503)
		return
	}
	respond(w, 200, map[string]int64{"accepted": accepted})
}
func validPath(path string) bool {
	if !strings.HasPrefix(path, "/Blog/") || !utf8.ValidString(path) || utf8.RuneCountInString(path) > 500 {
		return false
	}
	for _, c := range path {
		if c <= ' ' || c == '?' || c == '#' || c == '\\' {
			return false
		}
	}
	return true
}
func (a *API) recent(w http.ResponseWriter, r *http.Request) {
	u, err := a.user(r)
	if err != nil {
		failure(w, 503)
		return
	}
	if u == nil {
		failure(w, 401)
		return
	}
	events, err := a.db.RecentEvents(r.Context(), u.ID)
	if err != nil {
		failure(w, 503)
		return
	}
	respond(w, 200, map[string]any{"events": events})
}

type window struct {
	expires     time.Time
	total, auth int
}
type limiter struct {
	mu      sync.Mutex
	entries map[string]window
	sweep   time.Time
}

// No proxy headers are trusted. Expired buckets are pruned and allocation is capped.
func (l *limiter) allow(ip string, auth bool, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !now.Before(l.sweep) {
		for k, v := range l.entries {
			if !now.Before(v.expires) {
				delete(l.entries, k)
			}
		}
		l.sweep = now.Add(time.Minute)
	}
	v, exists := l.entries[ip]
	if !exists || !now.Before(v.expires) {
		if !exists && len(l.entries) >= 10000 {
			return false
		}
		v = window{expires: now.Add(time.Minute)}
	}
	v.total++
	if auth {
		v.auth++
	}
	l.entries[ip] = v
	return v.total <= 120 && (!auth || v.auth <= 10)
}

// encoding/json accepts case-insensitive field names by default; the public API
// deliberately permits only the exact browser payload keys.
func decodeBatch(raw json.RawMessage) ([]store.Event, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(raw, &top); err != nil {
		return nil, err
	}
	if len(top) != 1 || top["events"] == nil {
		return nil, errors.New("invalid batch")
	}
	var items []json.RawMessage
	if err := json.Unmarshal(top["events"], &items); err != nil {
		return nil, err
	}
	events := make([]store.Event, 0, len(items))
	for _, item := range items {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(item, &fields); err != nil {
			return nil, err
		}
		if len(fields) != 4 {
			return nil, errors.New("invalid event")
		}
		for _, key := range []string{"eventId", "name", "path", "occurredAt"} {
			if fields[key] == nil || string(fields[key]) == "null" {
				return nil, errors.New("missing event field")
			}
		}
		var event store.Event
		if err := json.Unmarshal(item, &event); err != nil {
			return nil, err
		}
		events = append(events, event)
	}
	return events, nil
}
