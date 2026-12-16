CREATE TABLE anki_practice_sessions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 scope text NOT NULL,
 practice_date date NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','grading','succeeded','failed','abandoned')),
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 submitted_at timestamptz,
 finished_at timestamptz,
 UNIQUE(user_id,id)
);
CREATE UNIQUE INDEX anki_practice_active ON anki_practice_sessions(user_id,scope) WHERE status='active';
CREATE INDEX anki_practice_history ON anki_practice_sessions(user_id,created_at DESC);
CREATE TABLE anki_practice_answers (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 session_id uuid NOT NULL,
 card_id uuid NOT NULL,
 position integer NOT NULL,
 card_snapshot jsonb NOT NULL,
 learner_answer text NOT NULL DEFAULT '',
 revision integer NOT NULL DEFAULT 0,
 completed boolean NOT NULL DEFAULT false,
 check_id uuid REFERENCES anki_ai_checks(id) ON DELETE SET NULL,
 grading_error text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(user_id,session_id) REFERENCES anki_practice_sessions(user_id,id) ON DELETE CASCADE,
 UNIQUE(session_id,card_id),
 UNIQUE(session_id,position)
);
-- Snapshots survive card deletion so a submitted paper remains complete.
ALTER TABLE anki_ai_checks ADD COLUMN kind text NOT NULL DEFAULT 'check' CHECK(kind IN ('check','practice'));
ALTER TABLE anki_ai_checks ADD COLUMN learner_answer_snapshot text;
ALTER TABLE anki_ai_checks ADD COLUMN practice_answer_id uuid REFERENCES anki_practice_answers(id) ON DELETE SET NULL;
ALTER TABLE anki_ai_checks ADD COLUMN answer_revision integer;
DROP INDEX anki_ai_checks_active;
CREATE UNIQUE INDEX anki_ai_checks_active ON anki_ai_checks(user_id,card_id) WHERE kind='check' AND status IN ('queued','running');
CREATE UNIQUE INDEX anki_practice_check_revision ON anki_ai_checks(practice_answer_id,answer_revision) WHERE kind='practice' AND status IN ('queued','running','succeeded');
