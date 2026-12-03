/**
 * Журнал использования консультации (ревью 03.12): по строке на завершённый ход, только дописывается.
 * Не зависит от `turns`, которые кандидат удаляет вместе с беседой. Только новая таблица.
 */
export const MIGRATION_CONSULTATION_USAGE = `
CREATE TABLE IF NOT EXISTS consultation_usage_events (
  candidate_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  period_started_at TEXT NOT NULL,
  weight REAL NOT NULL,
  /** Сколько раз под этим ключом завершался ход (повтор после удаления беседы идёт в счёт). */
  uses INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, idempotency_key)
) STRICT;
CREATE INDEX IF NOT EXISTS consultation_usage_period
  ON consultation_usage_events(candidate_id, period_started_at);
CREATE INDEX IF NOT EXISTS consultation_usage_created
  ON consultation_usage_events(candidate_id, created_at);
`;
