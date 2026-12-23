-- 只控制今日练习资格；全量浏览、手动自评及既有排期/历史均保留。
ALTER TABLE anki_decks ADD COLUMN daily_practice_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE anki_cards ADD COLUMN daily_practice_enabled boolean NOT NULL DEFAULT true;
