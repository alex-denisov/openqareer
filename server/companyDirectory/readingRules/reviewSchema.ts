/**
 * B817 stage 4: tables of the review queue and the reading rules. Applied with
 * the rest of the curation layer (idempotent), so the HTTP process, the
 * maintenance worker and the list query all see the same tables.
 */
export const REVIEW_TABLES = `
CREATE TABLE IF NOT EXISTS link_review_queue (
  source_id TEXT PRIMARY KEY,
  company_key TEXT NOT NULL,
  state TEXT NOT NULL,
  origin TEXT NOT NULL,
  comment TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_reason TEXT,
  enqueued_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  claimed_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS link_review_queue_state ON link_review_queue(state, enqueued_at);
CREATE INDEX IF NOT EXISTS link_review_queue_company ON link_review_queue(company_key);
CREATE TABLE IF NOT EXISTS link_reading_rule (
  source_id TEXT PRIMARY KEY,
  company_key TEXT NOT NULL,
  rule_json TEXT NOT NULL,
  status TEXT NOT NULL,
  plain TEXT NOT NULL,
  check_json TEXT,
  proposed_by TEXT NOT NULL,
  fail_streak INTEGER NOT NULL DEFAULT 0,
  last_ok_at INTEGER,
  last_ok_count INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS link_review_log (
  log_id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS link_review_log_source ON link_review_log(source_id, log_id);
CREATE TABLE IF NOT EXISTS link_review_budget (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro_usd INTEGER NOT NULL DEFAULT 0
) STRICT;
`;
