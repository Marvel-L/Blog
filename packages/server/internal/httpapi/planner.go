package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

func (a *API) plannerUser(r *http.Request) (*store.User, error) { return a.trendUser(r) }
func (a *API) monthlyUser(w http.ResponseWriter, r *http.Request) *store.User {
	u, err := a.plannerUser(r)
	if err != nil {
		failure(w, 503)
		return nil
	}
	if u == nil {
		failure(w, 401)
		return nil
	}
	if !requireGitHub(w, u) {
		return nil
	}
	return u
}
func (a *API) getPlanner(w http.ResponseWriter, r *http.Request) {
	u := a.monthlyUser(w, r)
	if u == nil {
		return
	}
	v, err := a.db.Planner(r.Context(), u.ID)
	if err != nil {
		failure(w, 503)
		return
	}
	respond(w, 200, map[string]any{"user": u, "planner": v})
}
func (a *API) putPlanner(w http.ResponseWriter, r *http.Request) {
	u := a.monthlyUser(w, r)
	if u == nil {
		return
	}
	raw, ok := jsonBody(w, r, 3*1024*1024)
	if !ok {
		return
	}
	keys := []string{"baseRevision", "mutationId", "state"}
	save := a.db.SavePlanner
	restoring := r.URL.Path == "/api/v1/planner/restore"
	if restoring {
		keys = append(keys, "expectedUserId")
		save = a.db.RestorePlanner
	}
	m, err := fields(raw, keys...)
	if restoring {
		var expected string
		if json.Unmarshal(m["expectedUserId"], &expected) != nil || expected != u.ID {
			failure(w, 403)
			return
		}
	}
	var base int64
	var mutation string
	markdown, valid := plannerMarkdown(m["state"])
	if err != nil || json.Unmarshal(m["baseRevision"], &base) != nil || base < 0 || base >= 9007199254740991 || json.Unmarshal(m["mutationId"], &mutation) != nil || !uuidPattern.MatchString(mutation) || !valid {
		failure(w, 400)
		return
	}
	v, conflict, err := save(r.Context(), u.ID, base, strings.ToLower(mutation), m["state"], markdown, a.config.PlannerGitHubEnabled())
	if errors.Is(err, store.ErrMutationReuse) {
		failure(w, 400)
		return
	}
	if err != nil {
		failure(w, 503)
		return
	}
	status := 200
	if conflict {
		status = 409
	}
	respond(w, status, map[string]any{"user": u, "planner": v})
}

func (a *API) plannerHistory(w http.ResponseWriter, r *http.Request) {
	u := a.monthlyUser(w, r)
	if u == nil {
		return
	}
	if key := r.PathValue("revision"); key != "" {
		revision, err := strconv.ParseInt(key, 10, 64)
		if err != nil || revision < 1 {
			failure(w, 400)
			return
		}
		v, err := a.db.PastPlanner(r.Context(), u.ID, revision)
		if err != nil {
			failure(w, 503)
		} else if v.Revision == 0 {
			failure(w, 404)
		} else {
			respond(w, 200, map[string]any{"user": u, "planner": v})
		}
		return
	}
	entries, err := a.db.PlannerHistory(r.Context(), u.ID)
	if err != nil {
		failure(w, 503)
		return
	}
	respond(w, 200, map[string]any{"user": u, "entries": entries})
}
