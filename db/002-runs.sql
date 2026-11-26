CREATE TABLE IF NOT EXISTS agent_runs (
 id uuid PRIMARY KEY, case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed','interrupted')),
 started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 input_tokens integer NOT NULL DEFAULT 0, output_tokens integer NOT NULL DEFAULT 0,
 step_count integer NOT NULL DEFAULT 0, error text);
CREATE INDEX IF NOT EXISTS agent_runs_case ON agent_runs(case_id,started_at DESC);
ALTER TABLE events ADD COLUMN IF NOT EXISTS run_id uuid REFERENCES agent_runs(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS events_run ON events(run_id,id);
