import type { DatabaseSync } from 'node:sqlite';
import { REVIEW_TABLES } from '../readingRules/reviewSchema';

/**
 * B817 stage 2: the admin's edit layer. It lives in the database, not in any
 * importer, so every writer (upsert, freehire, aggregator resolve, site
 * discovery, careers prune, LinkedIn org, sync_remote.cjs) obeys it: SQL
 * triggers put an overridden field back after any write and ignore the
 * re-creation of a rejected link. One choke point instead of nine patches.
 */
export const OVERRIDABLE_COLUMNS = [
  'company_name',
  'website_url',
  'careers_url',
  'linkedin_url',
  'linkedin_org_id',
  'status',
  'geo',
  'industry',
  'domain_group',
  'notes',
] as const;
export type OverridableColumn = (typeof OVERRIDABLE_COLUMNS)[number];

export const CURATION_TABLES = `
CREATE TABLE IF NOT EXISTS company_field_override (
  company_key TEXT NOT NULL,
  field TEXT NOT NULL,
  value TEXT,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (company_key, field)
) STRICT;
CREATE TABLE IF NOT EXISTS company_edit_log (
  edit_id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  field TEXT,
  before_value TEXT,
  after_value TEXT,
  had_override INTEGER NOT NULL DEFAULT 0,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  reverted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS company_edit_log_company ON company_edit_log(company_key, edit_id);
CREATE TABLE IF NOT EXISTS company_link_rejection (
  company_key TEXT NOT NULL,
  url_key TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  placement_id TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (company_key, url_key, provider, slug, placement_id)
) STRICT;
CREATE TABLE IF NOT EXISTS company_alias (
  alias_key TEXT PRIMARY KEY,
  company_key TEXT NOT NULL,
  alias TEXT NOT NULL,
  origin TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS company_alias_company ON company_alias(company_key);
CREATE TABLE IF NOT EXISTS company_parent (
  company_key TEXT PRIMARY KEY,
  parent_key TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS company_link_admin (
  placement_id TEXT PRIMARY KEY,
  company_key TEXT NOT NULL,
  polled INTEGER NOT NULL DEFAULT 1,
  comment TEXT,
  added_by TEXT NOT NULL DEFAULT 'auto',
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS company_link_admin_company ON company_link_admin(company_key);
CREATE TABLE IF NOT EXISTS company_rename_job (
  job_id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_key TEXT NOT NULL,
  old_name TEXT NOT NULL,
  new_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  phase TEXT NOT NULL DEFAULT 'pool',
  pool_cursor INTEGER NOT NULL DEFAULT 0,
  cluster_cursor INTEGER NOT NULL DEFAULT 0,
  rows_done INTEGER NOT NULL DEFAULT 0,
  moved_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS company_rename_job_company ON company_rename_job(company_key, job_id);
CREATE TABLE IF NOT EXISTS vacancy_visibility_job (
  job_id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_key TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  hidden_done INTEGER NOT NULL DEFAULT 0,
  shown_done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS vacancy_visibility_job_status ON vacancy_visibility_job(status, job_id);
CREATE TABLE IF NOT EXISTS vacancy_hidden (
  vacancy_id TEXT PRIMARY KEY,
  company_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  hidden_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS vacancy_hidden_company ON vacancy_hidden(company_key, source_id);
CREATE INDEX IF NOT EXISTS vacancy_hidden_source ON vacancy_hidden(source_id);
CREATE TABLE IF NOT EXISTS vacancy_source_switch (
  source_id TEXT PRIMARY KEY,
  polled INTEGER NOT NULL,
  actor TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
`;

const overrideOf = (column: string, key: string): string =>
  `(SELECT value FROM company_field_override WHERE company_key = ${key} AND field = '${column}')`;
const hasOverride = (column: string, key: string): string =>
  `EXISTS (SELECT 1 FROM company_field_override WHERE company_key = ${key} AND field = '${column}')`;

function restoreTrigger(event: 'INSERT' | 'UPDATE'): string {
  const differs = OVERRIDABLE_COLUMNS.map(
    (c) =>
      `(${hasOverride(c, 'NEW.company_key')} AND NEW.${c} IS NOT ${overrideOf(c, 'NEW.company_key')})`,
  ).join(' OR ');
  const sets = OVERRIDABLE_COLUMNS.map(
    (c) =>
      `${c} = CASE WHEN ${hasOverride(c, 'NEW.company_key')} THEN ${overrideOf(c, 'NEW.company_key')} ELSE ${c} END`,
  ).join(',\n    ');
  return `CREATE TRIGGER IF NOT EXISTS company_directory_keep_overrides_${event.toLowerCase()}
AFTER ${event} ON company_directory
WHEN ${differs}
BEGIN
  UPDATE company_directory SET
    ${sets}
  WHERE company_key = NEW.company_key;
END;`;
}

/** Same normalisation as `urlKeyOf` in TypeScript: lower case, no trailing slash. */
const REJECTED = (
  key: string,
  url: string,
  provider: string,
  slug: string,
  placementId: string,
): string =>
  `EXISTS (SELECT 1 FROM company_link_rejection r WHERE r.company_key = ${key} AND (
     (r.url_key <> '' AND r.url_key = lower(rtrim(trim(coalesce(${url}, '')), '/')))
     OR (r.provider <> '' AND r.provider = coalesce(${provider}, '') AND r.slug = coalesce(${slug}, ''))
     OR (r.placement_id <> '' AND r.placement_id = ${placementId})))`;

export const PLACEMENT_GUARD_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS company_placement_skip_rejected_insert
BEFORE INSERT ON company_placement
WHEN NEW.company_key IS NOT NULL AND ${REJECTED('NEW.company_key', 'NEW.url', 'NEW.provider', 'NEW.slug', 'NEW.placement_id')}
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS company_placement_skip_rejected_update
BEFORE UPDATE ON company_placement
WHEN NEW.company_key IS NOT NULL AND ${REJECTED('NEW.company_key', 'NEW.url', 'NEW.provider', 'NEW.slug', 'NEW.placement_id')}
BEGIN SELECT RAISE(IGNORE); END;`;

const KEEP_ROW = `CREATE TRIGGER IF NOT EXISTS company_directory_keep_edited_rows
BEFORE DELETE ON company_directory
WHEN EXISTS (SELECT 1 FROM company_field_override WHERE company_key = OLD.company_key)
BEGIN SELECT RAISE(IGNORE); END;`;

export function curationLayerSql(): string {
  return [
    CURATION_TABLES,
    REVIEW_TABLES,
    restoreTrigger('INSERT'),
    restoreTrigger('UPDATE'),
    KEEP_ROW,
  ].join('\n');
}

export function placementGuardSql(): string {
  return PLACEMENT_GUARD_TRIGGERS;
}

/** Idempotent. Needs `company_directory`; guards `company_placement` when it exists. */
export function applyCurationLayer(db: DatabaseSync): void {
  db.exec(curationLayerSql());
  const placement = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='company_placement'")
    .get();
  if (placement) db.exec(placementGuardSql());
}

export function urlKeyOf(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}
