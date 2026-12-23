package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

func (s *Store) SetAnkiDeckDailyPractice(ctx context.Context, userID, deckID string, enabled bool) (AnkiDeck, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return AnkiDeck{}, err
	}
	defer tx.Rollback(context.Background())
	if err = lockAnkiUser(ctx, tx, userID); err != nil {
		return AnkiDeck{}, err
	}
	var deck AnkiDeck
	err = tx.QueryRow(ctx, `UPDATE anki_decks SET daily_practice_enabled=$3
	 WHERE id=$1 AND user_id=$2 RETURNING id::text,category_id::text,name,daily_practice_enabled`,
		deckID, userID, enabled).Scan(&deck.ID, &deck.CategoryID, &deck.Name, &deck.DailyPracticeEnabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return deck, ErrAnkiNotFound
	}
	if err != nil {
		return deck, err
	}
	return deck, tx.Commit(ctx)
}

func (s *Store) SetAnkiCardDailyPractice(ctx context.Context, userID, cardID string, enabled bool, version int) (AnkiCard, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return AnkiCard{}, err
	}
	defer tx.Rollback(context.Background())
	if err = lockAnkiUser(ctx, tx, userID); err != nil {
		return AnkiCard{}, err
	}
	card, err := scanCard(tx.QueryRow(ctx, `SELECT `+ankiCardColumns+` FROM anki_cards WHERE id=$1 AND user_id=$2 FOR UPDATE`, cardID, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return card, ErrAnkiNotFound
	}
	if err != nil {
		return card, err
	}
	// 同一目标状态可安全重试；不同状态仍受卡片版本保护。
	if card.DailyPracticeEnabled == enabled {
		return card, tx.Commit(ctx)
	}
	if card.Version != version {
		return card, ErrAnkiVersion
	}
	card, err = scanCard(tx.QueryRow(ctx, `UPDATE anki_cards SET daily_practice_enabled=$3,version=version+1
	 WHERE id=$1 AND user_id=$2 RETURNING `+ankiCardColumns, cardID, userID, enabled))
	if err != nil {
		return card, err
	}
	return card, tx.Commit(ctx)
}
