/**
 * Журнал состава входа консультанта (B-H0): по строке на вызов роли, размеры и счётчики,
 * без содержания хода и без id кандидата. Только новая таблица: безопасно для окна выката.
 */
export const MIGRATION_COACH_CALL_METRICS = `
CREATE TABLE IF NOT EXISTS coach_call_metrics (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  turn_key TEXT,
  role TEXT NOT NULL,
  split TEXT,
  purpose TEXT,
  phase TEXT NOT NULL,
  outcome TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  schema_name TEXT,
  schema_in_input INTEGER,
  blocks_json TEXT NOT NULL,
  unknown_keys TEXT,
  estimated_tokens INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cached_input_tokens INTEGER,
  reasoning_tokens INTEGER,
  cost_usd REAL,
  attempts_json TEXT,
  duration_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS coach_call_metrics_created ON coach_call_metrics(created_at);
CREATE INDEX IF NOT EXISTS coach_call_metrics_turn ON coach_call_metrics(turn_key);
`;
