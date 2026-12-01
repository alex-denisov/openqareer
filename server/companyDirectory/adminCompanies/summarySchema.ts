/**
 * B817 stage 1: one precomputed row per company that has a source or
 * vacancies. Filters read this table, never the pool. Comma-wrapped list
 * columns (`,site,ats,`) make "has X" a plain LIKE on at most ~84k rows.
 * Idempotent and instant, so the maintenance worker and the API may both run it.
 */
export const COMPANY_ADMIN_SUMMARY_TABLE = `
CREATE TABLE IF NOT EXISTS company_admin_summary (
  company_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL,
  vacancies INTEGER NOT NULL DEFAULT 0,
  demand INTEGER NOT NULL DEFAULT 0,
  link_types TEXT NOT NULL DEFAULT ',',
  link_states TEXT NOT NULL DEFAULT ',',
  ats_providers TEXT NOT NULL DEFAULT ',',
  worst_state TEXT,
  best_state TEXT,
  empty_fields TEXT NOT NULL DEFAULT ',',
  suspicious TEXT NOT NULL DEFAULT ',',
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  added_by TEXT NOT NULL DEFAULT ',auto,',
  last_checked_at INTEGER,
  computed_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS company_admin_summary_vacancies ON company_admin_summary(vacancies DESC, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_demand ON company_admin_summary(demand DESC, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_name_key ON company_admin_summary(name_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_computed ON company_admin_summary(computed_at);
CREATE INDEX IF NOT EXISTS company_admin_summary_checked ON company_admin_summary(COALESCE(last_checked_at, 0), company_key);
`;
