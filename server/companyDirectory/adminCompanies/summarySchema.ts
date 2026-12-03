import type { DatabaseSync } from 'node:sqlite';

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
  computed_at INTEGER NOT NULL,
  src_site INTEGER NOT NULL DEFAULT 0,
  src_ats INTEGER NOT NULL DEFAULT 0,
  src_hh INTEGER NOT NULL DEFAULT 0,
  src_linkedin INTEGER NOT NULL DEFAULT 0,
  source_vacancies TEXT NOT NULL DEFAULT '',
  is_reviewed INTEGER NOT NULL DEFAULT 0,
  has_problem INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX IF NOT EXISTS company_admin_summary_vacancies ON company_admin_summary(vacancies DESC, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_demand ON company_admin_summary(demand DESC, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_name_key ON company_admin_summary(name_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_computed ON company_admin_summary(computed_at);
CREATE INDEX IF NOT EXISTS company_admin_summary_checked ON company_admin_summary(COALESCE(last_checked_at, 0), company_key);
`;

/** B817 stage 3b: columns added after the first release; ADD COLUMN with a default is a metadata-only change. */
const ADDED_COLUMNS: readonly (readonly [string, string])[] = [
  ['src_site', 'INTEGER NOT NULL DEFAULT 0'],
  ['src_ats', 'INTEGER NOT NULL DEFAULT 0'],
  ['src_hh', 'INTEGER NOT NULL DEFAULT 0'],
  ['src_linkedin', 'INTEGER NOT NULL DEFAULT 0'],
  ['source_vacancies', "TEXT NOT NULL DEFAULT ''"],
  ['is_reviewed', 'INTEGER NOT NULL DEFAULT 0'],
  ['has_problem', 'INTEGER NOT NULL DEFAULT 0'],
];

/** Indexes over the new columns; they need the columns to exist, so they run after the migration. */
const STATUS_INDEXES = `
CREATE INDEX IF NOT EXISTS company_admin_summary_src_site ON company_admin_summary(src_site, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_src_ats ON company_admin_summary(src_ats, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_src_hh ON company_admin_summary(src_hh, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_src_linkedin ON company_admin_summary(src_linkedin, company_key);
CREATE INDEX IF NOT EXISTS company_admin_summary_reviewed ON company_admin_summary(vacancies DESC, company_key) WHERE is_reviewed = 1;
CREATE INDEX IF NOT EXISTS company_admin_summary_problem ON company_admin_summary(vacancies DESC, company_key) WHERE has_problem = 1;
`;

/**
 * Idempotent: creates the table, adds missing columns to a table of an older release, then the indexes.
 * Rows of the old release keep rank 0 ("not computed") until the next background pass rewrites them.
 */
export function ensureSummarySchema(db: DatabaseSync): void {
  db.exec(COMPANY_ADMIN_SUMMARY_TABLE);
  const present = new Set(
    (
      db.prepare('PRAGMA table_info(company_admin_summary)').all() as unknown as { name: string }[]
    ).map((c) => c.name),
  );
  for (const [name, ddl] of ADDED_COLUMNS) {
    if (present.has(name)) continue;
    try {
      db.exec(`ALTER TABLE company_admin_summary ADD COLUMN ${name} ${ddl}`);
    } catch (error) {
      // The API and the maintenance worker may both migrate; the loser sees the column already there.
      if (!(error instanceof Error && /duplicate column/i.test(error.message))) throw error;
    }
  }
  db.exec(STATUS_INDEXES);
}
