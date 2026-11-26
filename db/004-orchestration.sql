ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'single';
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS route_reason text;
