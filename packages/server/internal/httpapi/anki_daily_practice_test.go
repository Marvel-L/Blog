package httpapi

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/Marvel-L/Blog/packages/server/internal/github"
	"github.com/Marvel-L/Blog/packages/server/internal/store"
	"github.com/Marvel-L/Blog/packages/server/migrations"
)

func dailyPracticeFixture(t *testing.T) (*fixture, string, store.AnkiDeck, []store.AnkiCard) {
	t.Helper()
	f := setup(t)
	cookie := f.login(t, "")
	var category store.AnkiCategory
	response := f.anki(t, "POST", "/api/v1/anki/categories", cookie, `{"name":"练习开关"}`)
	requireStatus(t, response, 200)
	decode(t, response.Body.String(), &category)
	var deck store.AnkiDeck
	response = f.anki(t, "POST", "/api/v1/anki/decks", cookie, fmt.Sprintf(`{"categoryId":%q,"name":"大卡片库"}`, category.ID))
	requireStatus(t, response, 200)
	decode(t, response.Body.String(), &deck)
	cards := []store.AnkiCard{}
	for i := 0; i < 2; i++ {
		response = f.anki(t, "POST", "/api/v1/anki/decks/"+deck.ID+"/cards", cookie, fmt.Sprintf(`{"question":"问题%d","answer":"答案%d"}`, i, i))
		requireStatus(t, response, 200)
		var card store.AnkiCard
		decode(t, response.Body.String(), &card)
		cards = append(cards, card)
	}
	return f, cookie, deck, cards
}

func setCardDailyPractice(t *testing.T, f *fixture, cookie string, card store.AnkiCard, enabled bool) store.AnkiCard {
	t.Helper()
	response := f.anki(t, "PATCH", "/api/v1/anki/cards/"+card.ID+"/daily-practice", cookie,
		fmt.Sprintf(`{"dailyPracticeEnabled":%t,"version":%d}`, enabled, card.Version))
	requireStatus(t, response, 200)
	var updated store.AnkiCard
	decode(t, response.Body.String(), &updated)
	return updated
}

func TestAnkiDailyPracticeEligibilityAndFullBrowse(t *testing.T) {
	f, cookie, deck, cards := dailyPracticeFixture(t)
	assertQueue := func(expected int) {
		t.Helper()
		response := f.anki(t, "GET", "/api/v1/anki/decks/"+deck.ID+"/queue", cookie, "")
		requireStatus(t, response, 200)
		var queue struct {
			Cards []store.AnkiCard `json:"cards"`
		}
		decode(t, response.Body.String(), &queue)
		if len(queue.Cards) != expected {
			t.Fatalf("queue has %d cards, want %d", len(queue.Cards), expected)
		}
		response = f.anki(t, "GET", "/api/v1/anki/dashboard", cookie, "")
		requireStatus(t, response, 200)
		var dashboard store.AnkiDashboard
		decode(t, response.Body.String(), &dashboard)
		if len(dashboard.Decks) != 1 || dashboard.Decks[0].Due != expected || dashboard.Decks[0].Total != 2 {
			t.Fatalf("dashboard must count eligible due cards and all stored cards: %+v", dashboard.Decks)
		}
	}
	if !deck.DailyPracticeEnabled || !cards[0].DailyPracticeEnabled || !cards[1].DailyPracticeEnabled {
		t.Fatal("existing create requests must default to enabled")
	}
	assertQueue(2)
	before := cards[0]
	cards[0] = setCardDailyPractice(t, f, cookie, cards[0], false)
	if cards[0].DailyPracticeEnabled || cards[0].Version != before.Version+1 ||
		!cards[0].DueAt.Equal(before.DueAt) || cards[0].Question != before.Question ||
		cards[0].Answer != before.Answer || cards[0].ReviewCount != before.ReviewCount {
		t.Fatal("switch changed content or review progress")
	}
	assertQueue(1)
	// 重试同一目标状态不再推进版本；不同目标不能使用过期版本。
	replayed := setCardDailyPractice(t, f, cookie, before, false)
	if replayed.Version != cards[0].Version {
		t.Fatal("switch retry advanced version")
	}
	requireStatus(t, f.anki(t, "PATCH", "/api/v1/anki/cards/"+before.ID+"/daily-practice", cookie,
		`{"dailyPracticeEnabled":true,"version":1}`), 409)
	deckPath := "/api/v1/anki/decks/" + deck.ID + "/daily-practice"
	requireStatus(t, f.anki(t, "PATCH", deckPath, cookie, `{"dailyPracticeEnabled":false}`), 200)
	assertQueue(0)
	response := f.anki(t, "GET", "/api/v1/anki/decks/"+deck.ID+"/cards", cookie, "")
	requireStatus(t, response, 200)
	var list struct {
		Cards []store.AnkiCard `json:"cards"`
	}
	decode(t, response.Body.String(), &list)
	if len(list.Cards) != 2 || list.Cards[0].DailyPracticeEnabled || !list.Cards[1].DailyPracticeEnabled {
		t.Fatal("full browse must retain every card and its independent switch")
	}
	requireStatus(t, f.anki(t, "PATCH", deckPath, cookie, `{"dailyPracticeEnabled":true}`), 200)
	assertQueue(1)
	cards[0] = setCardDailyPractice(t, f, cookie, cards[0], true)
	assertQueue(2)
}

func TestAnkiDailyPracticeReviewGuardAndManualPractice(t *testing.T) {
	f, cookie, deck, cards := dailyPracticeFixture(t)
	review := func(card store.AnkiCard, key string) string {
		return fmt.Sprintf(`{"cardId":%q,"version":%d,"mutationId":%q,"rating":"correct"}`, card.ID, card.Version, key)
	}
	original := review(cards[1], mustUUID())
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/reviews", cookie, original), 200)
	cards[0] = setCardDailyPractice(t, f, cookie, cards[0], false)
	blocked := review(cards[0], "00000000-0000-4000-8000-000000000021")
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/reviews", cookie, blocked), 409)
	if count(t, f.db, "anki_reviews") != 1 {
		t.Fatal("disabled review wrote history")
	}
	requireStatus(t, f.anki(t, "PATCH", "/api/v1/anki/decks/"+deck.ID+"/daily-practice", cookie, `{"dailyPracticeEnabled":false}`), 200)
	// 已成功的到期评价在关闭后仍可幂等重放。
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/reviews", cookie, original), 200)
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/practice", cookie, blocked), 200)
	if count(t, f.db, "anki_reviews") != 2 {
		t.Fatal("manual practice should still record the disabled card once")
	}
	// 卡片开启、库关闭，也不能直接提交到期评价。
	card := setCardDailyPractice(t, f, cookie, cards[0], false)
	card = setCardDailyPractice(t, f, cookie, card, true)
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/reviews", cookie,
		review(card, "00000000-0000-4000-8000-000000000022")), 409)
}

func TestAnkiDailyPracticeValidationIsolationAndDisabledCreation(t *testing.T) {
	f, cookie, deck, cards := dailyPracticeFixture(t)
	deckPath := "/api/v1/anki/decks/" + deck.ID + "/daily-practice"
	cardPath := "/api/v1/anki/cards/" + cards[0].ID + "/daily-practice"
	for _, body := range []string{`{}`, `{"dailyPracticeEnabled":null}`, `{"dailyPracticeEnabled":"false"}`, `{"dailyPracticeEnabled":0}`, `{"dailyPracticeEnabled":false,"userId":"other"}`} {
		requireStatus(t, f.anki(t, "PATCH", deckPath, cookie, body), 400)
	}
	for _, body := range []string{`{"dailyPracticeEnabled":false}`, `{"dailyPracticeEnabled":false,"version":0}`, `{"dailyPracticeEnabled":null,"version":1}`, `{"dailyPracticeEnabled":false,"version":1,"userId":"other"}`} {
		requireStatus(t, f.anki(t, "PATCH", cardPath, cookie, body), 400)
	}
	requireStatus(t, f.anki(t, "PATCH", deckPath, "", `{"dailyPracticeEnabled":false}`), 401)
	requireStatus(t, f.anki(t, "PATCH", cardPath, "", `{"dailyPracticeEnabled":false,"version":1}`), 401)
	create := fmt.Sprintf(`{"categoryId":%q,"name":"只手动Review","dailyPracticeEnabled":false}`, deck.CategoryID)
	response := f.anki(t, "POST", "/api/v1/anki/decks", cookie, create)
	requireStatus(t, response, 200)
	var disabled store.AnkiDeck
	decode(t, response.Body.String(), &disabled)
	if disabled.DailyPracticeEnabled {
		t.Fatal("cannot create a manual-only deck")
	}
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/decks", cookie,
		fmt.Sprintf(`{"categoryId":%q,"name":"bad","dailyPracticeEnabled":null}`, deck.CategoryID)), 400)
	f.identity = github.Identity{ID: "200", Login: "bob", Name: "Bob"}
	other := f.login(t, "")
	requireStatus(t, f.anki(t, "PATCH", deckPath, other, `{"dailyPracticeEnabled":false}`), 404)
	requireStatus(t, f.anki(t, "PATCH", cardPath, other, `{"dailyPracticeEnabled":false,"version":1}`), 404)
}

func TestAnkiDailyPracticeLiveSessionAndFrozenHistory(t *testing.T) {
	f, cookie, deck, cards := dailyPracticeFixture(t)
	paper := newPaper(t, f, cookie, cards...)
	path := "/api/v1/anki/practice-sessions/" + paper.ID
	cards[0] = setCardDailyPractice(t, f, cookie, cards[0], false)
	active := paperResponse(t, f, cookie, "GET", path, "", 200)
	if active.Items[0].Card.DailyPracticeEnabled || active.Items[0].Card.Version != cards[0].Version ||
		!active.Items[1].Card.DailyPracticeEnabled {
		t.Fatal("active session must expose live card eligibility")
	}
	requireStatus(t, f.anki(t, "PATCH", "/api/v1/anki/decks/"+deck.ID+"/daily-practice", cookie, `{"dailyPracticeEnabled":false}`), 200)
	active = paperResponse(t, f, cookie, "GET", path, "", 200)
	if active.Items[1].Card.DailyPracticeEnabled {
		t.Fatal("active session restored a card from a disabled deck")
	}
	// 完成后的试卷保持创建时的快照，开关不篡改历史。
	exec(t, f.db, `UPDATE anki_practice_sessions SET status='failed'`)
	history := paperResponse(t, f, cookie, "GET", path, "", 200)
	if !history.Items[0].Card.DailyPracticeEnabled || !history.Items[1].Card.DailyPracticeEnabled {
		t.Fatal("switch altered frozen practice history")
	}
}

func TestAnkiDailyPracticeMigrationPreservesOldData(t *testing.T) {
	f, cookie, deck, cards := dailyPracticeFixture(t)
	requireStatus(t, f.anki(t, "POST", "/api/v1/anki/practice", cookie,
		fmt.Sprintf(`{"cardId":%q,"version":1,"mutationId":%q,"rating":"correct"}`, cards[0].ID, mustUUID())), 200)
	response := f.anki(t, "GET", "/api/v1/anki/decks/"+deck.ID+"/cards", cookie, "")
	requireStatus(t, response, 200)
	var before struct {
		Cards []store.AnkiCard `json:"cards"`
	}
	decode(t, response.Body.String(), &before)
	migrationCount := count(t, f.db, "schema_migrations")
	exec(t, f.db, `ALTER TABLE anki_decks DROP COLUMN daily_practice_enabled;
	 ALTER TABLE anki_cards DROP COLUMN daily_practice_enabled;
	 DELETE FROM schema_migrations WHERE name='023_anki_daily_practice.sql'`)
	databaseURL := f.db.Pool.Config().ConnString()
	for i := 0; i < 2; i++ {
		if err := migrations.Run(ctx, databaseURL); err != nil {
			t.Fatal(err)
		}
	}
	response = f.anki(t, "GET", "/api/v1/anki/decks/"+deck.ID+"/cards", cookie, "")
	requireStatus(t, response, 200)
	var after struct {
		Cards []store.AnkiCard `json:"cards"`
	}
	decode(t, response.Body.String(), &after)
	a, _ := json.Marshal(before)
	b, _ := json.Marshal(after)
	if string(a) != string(b) || count(t, f.db, "anki_reviews") != 1 || count(t, f.db, "schema_migrations") != migrationCount {
		t.Fatal("migration changed old content, scheduling, counts or history")
	}
}
