-- Preserve a migration-time snapshot: later edits/deletions must not rewrite
-- the history that can be recovered from existing dated records.
CREATE TABLE activity_report_baselines (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source text NOT NULL,
  state jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, source)
);
INSERT INTO activity_report_baselines(user_id,source,state)
SELECT user_id,'planner_monthly',state FROM monthly_planners
UNION ALL SELECT user_id,'planner_daily',state FROM planner_daily
UNION ALL SELECT user_id,'trend',state FROM trend_dashboards
UNION ALL SELECT user_id,'drafts',state FROM resumes
UNION ALL SELECT user_id,'journal:'||week_start::text,state FROM weekly_journals;

-- Creation keys survive deletion. Completion keys can be replaced by an
-- inactive receipt when undone. Edit keys include the successful mutation.
CREATE TABLE account_activity (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source text NOT NULL,
  event_key text NOT NULL,
  metric text NOT NULL,
  activity_date date NOT NULL,
  title text NOT NULL,
  href text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,source,event_key)
);
CREATE INDEX account_activity_period ON account_activity(user_id,activity_date);
