CREATE TABLE monthly_planner_history (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision bigint NOT NULL,
  updated_at timestamptz NOT NULL,
  state jsonb NOT NULL,
  task_count integer NOT NULL,
  PRIMARY KEY (user_id, revision)
);

-- Protect writes from older clients, too. A failed overwrite cannot leave a
-- spurious history entry, and a failed archive cannot clear the live planner.
CREATE FUNCTION archive_monthly_planner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO monthly_planner_history(user_id,revision,updated_at,state,task_count)
    SELECT OLD.user_id, OLD.revision, OLD.updated_at, OLD.state,
      COALESCE(sum(CASE WHEN jsonb_typeof(value)='array' THEN jsonb_array_length(value) ELSE 0 END),0)
      FROM jsonb_each(OLD.state->'months');
  DELETE FROM monthly_planner_history WHERE user_id=OLD.user_id AND revision IN (
    SELECT revision FROM monthly_planner_history WHERE user_id=OLD.user_id
    ORDER BY revision DESC OFFSET 30
  );
  RETURN NEW;
END;
$$;
CREATE TRIGGER monthly_planner_before_overwrite BEFORE UPDATE OF state ON monthly_planners
  FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION archive_monthly_planner();
