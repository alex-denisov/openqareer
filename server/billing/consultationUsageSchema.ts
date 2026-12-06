/**
 * Журнал использования консультации (решение владельца 06.12): по строке на ключ завершённого хода,
 * только дописывается и не зависит от `turns` и бесед, которые кандидат удаляет. Диалог считается по
 * `conversation_id` в журнале: закрытый и удалённый диалог остаётся посчитанным. Только новая таблица.
 */
export const MIGRATION_CONSULTATION_USAGE = `
CREATE TABLE IF NOT EXISTS consultation_usage_events (
  candidate_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  period_started_at TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, idempotency_key)
) STRICT;
CREATE INDEX IF NOT EXISTS consultation_usage_period
  ON consultation_usage_events(candidate_id, period_started_at, conversation_id);
CREATE INDEX IF NOT EXISTS consultation_usage_conversation
  ON consultation_usage_events(candidate_id, conversation_id);
CREATE INDEX IF NOT EXISTS consultation_usage_created
  ON consultation_usage_events(candidate_id, created_at);
`;
