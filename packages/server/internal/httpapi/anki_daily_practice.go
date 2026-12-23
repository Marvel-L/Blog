package httpapi

import "net/http"

func (a *API) ankiDeckDailyPractice(w http.ResponseWriter, r *http.Request) {
	u, ok := a.ankiUser(w, r)
	if !ok {
		return
	}
	deckID := r.PathValue("deckId")
	if !uuidPattern.MatchString(deckID) {
		failure(w, 400)
		return
	}
	raw, ok := jsonBody(w, r, 4096)
	if !ok {
		return
	}
	m, err := fields(raw, "dailyPracticeEnabled")
	if err != nil || !boolean(m["dailyPracticeEnabled"]) {
		failure(w, 400)
		return
	}
	deck, err := a.db.SetAnkiDeckDailyPractice(r.Context(), u.ID, deckID, string(m["dailyPracticeEnabled"]) == "true")
	if ankiError(w, err) {
		return
	}
	respond(w, 200, deck)
}

func (a *API) ankiCardDailyPractice(w http.ResponseWriter, r *http.Request) {
	u, ok := a.ankiUser(w, r)
	if !ok {
		return
	}
	cardID := r.PathValue("cardId")
	if !uuidPattern.MatchString(cardID) {
		failure(w, 400)
		return
	}
	raw, ok := jsonBody(w, r, 4096)
	if !ok {
		return
	}
	m, err := fields(raw, "dailyPracticeEnabled", "version")
	version, valid := ankiInt(m["version"], 1, 9007199254740990)
	if err != nil || !boolean(m["dailyPracticeEnabled"]) || !valid {
		failure(w, 400)
		return
	}
	card, err := a.db.SetAnkiCardDailyPractice(r.Context(), u.ID, cardID, string(m["dailyPracticeEnabled"]) == "true", version)
	if ankiError(w, err) {
		return
	}
	respond(w, 200, card)
}
