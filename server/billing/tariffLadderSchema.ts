/**
 * Лестница тарифов (03.12.2026): только новые таблицы, миграция идемпотентна.
 * `billing_ladder_events` — счётчики ручных расчётов процента (Free) и платных расчётов подбора;
 * `candidate_role_changes` — даты смены роли подбора (Free меняет раз в календарный месяц).
 */
export const MIGRATION_TARIFF_LADDER = `
CREATE TABLE IF NOT EXISTS billing_ladder_events (
  candidate_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual_fit', 'fit_calculation')),
  period_started_at TEXT NOT NULL,
  unit_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, kind, period_started_at, unit_key)
) STRICT;

CREATE TABLE IF NOT EXISTS candidate_role_changes (
  candidate_id TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, changed_at)
) STRICT;

CREATE TABLE IF NOT EXISTS automation_guard_events (
  candidate_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS automation_guard_events_candidate
  ON automation_guard_events(candidate_id, created_at);
`;
