-- Preserve historical modes; new runs default to multi-agent orchestration.
ALTER TABLE agent_runs ALTER COLUMN mode SET DEFAULT 'tool';
