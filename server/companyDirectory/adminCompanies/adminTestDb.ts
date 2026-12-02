import { DatabaseSync } from 'node:sqlite';
import { PLACEMENT_TABLES } from '../placement/placementSchema';

/** Test-only: the tables the admin company summary reads, in memory. */
export function adminTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE company_directory (company_key TEXT PRIMARY KEY, company_name TEXT NOT NULL,
      website_url TEXT, careers_url TEXT, linkedin_url TEXT, linkedin_org_id TEXT, ats_provider TEXT, ats_slug TEXT,
      status TEXT NOT NULL DEFAULT 'active', geo TEXT, industry TEXT, domain_group TEXT, notes TEXT);
    CREATE TABLE vacancy_source_state (source_id TEXT PRIMARY KEY, last_sync_at TEXT, last_status TEXT,
      last_error_message TEXT, items_found_total INTEGER NOT NULL DEFAULT 0, items_active_total INTEGER NOT NULL DEFAULT 0,
      observations TEXT, sync_requested_at TEXT, sync_started_at TEXT);
    CREATE TABLE vacancy_pool_index (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, published_ms INTEGER,
      observed_ms INTEGER, is_active INTEGER NOT NULL DEFAULT 1, is_remote INTEGER, url TEXT NOT NULL DEFAULT '',
      search_text TEXT NOT NULL DEFAULT '', expired INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE candidate_company_wants (candidate_id TEXT NOT NULL, company_key TEXT NOT NULL, company_name TEXT,
      PRIMARY KEY (candidate_id, company_key));`);
  db.exec(PLACEMENT_TABLES);
  return db;
}
