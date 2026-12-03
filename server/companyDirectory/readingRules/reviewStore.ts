import type { DatabaseSync } from 'node:sqlite';
import { describeRule, parseRule, type ReadingRule } from './ruleTypes';
import type { RuleCheck } from './ruleRunner';

/**
 * B817 stage 4: the review queue and the stored rules. Everything goes through
 * the database: the HTTP process (owner's buttons) and the maintenance worker
 * (the agent) share nothing else.
 */
export const REVIEW_STATES = ['queued', 'in_work', 'done', 'confirmed', 'failed'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

export const REVIEW_LABELS: Readonly<Record<ReviewState, string>> = {
  queued: 'В очереди на разбор',
  in_work: 'Разбирается',
  done: 'Правило найдено, ждёт вашего ответа',
  confirmed: 'Правило подтверждено',
  failed: 'Разобрать не удалось',
};

export type RuleStatus = 'proposed' | 'active' | 'rejected' | 'degraded';
export type ReviewOrigin = 'owner' | 'auto';

/** Attempts per link before the agent stops and says why. */
export const MAX_ATTEMPTS = 3;
/** Consecutive runs without vacancies before an active rule is taken out of service. */
export const DEGRADE_AFTER = 2;
/** A claim nobody finished is taken back after this long. */
export const CLAIM_STALE_MS = 30 * 60_000;
/** A failed automatic entry may be tried again after this long. */
export const AUTO_RETRY_MS = 14 * 24 * 3_600_000;
const COMMENT_MAX = 1000;
const LOG_LIMIT = 30;

export interface ReviewItem {
  readonly sourceId: string;
  readonly companyKey: string;
  readonly state: ReviewState;
  readonly origin: ReviewOrigin;
  readonly comment: string | null;
  readonly attempts: number;
  readonly lastReason: string | null;
  readonly enqueuedAt: number;
  readonly updatedAt: number;
}

export interface StoredRule {
  readonly sourceId: string;
  readonly rule: ReadingRule;
  readonly status: RuleStatus;
  readonly plain: string;
  readonly check: RuleCheck | null;
  readonly proposedBy: string;
  readonly failStreak: number;
  readonly updatedAt: number;
}

export interface ReviewLogEntry {
  readonly at: number;
  readonly kind: string;
  readonly detail: string;
}

export interface ReviewView {
  readonly queue: (ReviewItem & { readonly label: string }) | null;
  readonly rule: StoredRule | null;
  readonly log: readonly ReviewLogEntry[];
}

type Row = Record<string, string | number | null>;

export function logReview(
  db: DatabaseSync,
  sourceId: string,
  kind: string,
  detail: string,
  now: number,
): void {
  db.prepare('INSERT INTO link_review_log (source_id, at, kind, detail) VALUES (?, ?, ?, ?)').run(
    sourceId,
    now,
    kind,
    detail.slice(0, 500),
  );
}

function toItem(row: Row): ReviewItem {
  return {
    sourceId: row.source_id as string,
    companyKey: row.company_key as string,
    state: row.state as ReviewState,
    origin: row.origin as ReviewOrigin,
    comment: (row.comment as string | null) ?? null,
    attempts: row.attempts as number,
    lastReason: (row.last_reason as string | null) ?? null,
    enqueuedAt: row.enqueued_at as number,
    updatedAt: row.updated_at as number,
  };
}

function toRule(row: Row): StoredRule | null {
  let raw: unknown;
  try {
    raw = JSON.parse(row.rule_json as string);
  } catch {
    return null;
  }
  const rule = parseRule(raw);
  if (!rule) return null;
  let check: RuleCheck | null = null;
  try {
    check = row.check_json ? (JSON.parse(row.check_json as string) as RuleCheck) : null;
  } catch {
    check = null;
  }
  return {
    sourceId: row.source_id as string,
    rule,
    status: row.status as RuleStatus,
    plain: row.plain as string,
    check,
    proposedBy: row.proposed_by as string,
    failStreak: row.fail_streak as number,
    updatedAt: row.updated_at as number,
  };
}

export function readReviewItem(db: DatabaseSync, sourceId: string): ReviewItem | null {
  const row = db.prepare('SELECT * FROM link_review_queue WHERE source_id = ?').get(sourceId) as
    Row | undefined;
  return row ? toItem(row) : null;
}

export function readStoredRule(db: DatabaseSync, sourceId: string): StoredRule | null {
  const row = db.prepare('SELECT * FROM link_reading_rule WHERE source_id = ?').get(sourceId) as
    Row | undefined;
  return row ? toRule(row) : null;
}

export function readReview(db: DatabaseSync, sourceId: string): ReviewView {
  const item = readReviewItem(db, sourceId);
  const log = db
    .prepare(
      'SELECT at, kind, detail FROM link_review_log WHERE source_id = ? ORDER BY log_id DESC LIMIT ?',
    )
    .all(sourceId, LOG_LIMIT) as unknown as ReviewLogEntry[];
  return {
    queue: item ? { ...item, label: REVIEW_LABELS[item.state] } : null,
    rule: readStoredRule(db, sourceId),
    log,
  };
}

const clip = (text: string | null | undefined): string | null => {
  const value = (text ?? '').trim().slice(0, COMMENT_MAX);
  return value === '' ? null : value;
};

/** The link goes (back) to the queue. The owner's hand-over also takes any rule out of service. */
export function enqueueReview(
  db: DatabaseSync,
  input: {
    sourceId: string;
    companyKey: string;
    origin: ReviewOrigin;
    comment?: string | null;
    now: number;
  },
): void {
  const { sourceId, companyKey, origin, now } = input;
  const comment = clip(input.comment);
  db.prepare(
    `INSERT INTO link_review_queue (source_id, company_key, state, origin, comment, attempts, enqueued_at, updated_at)
     VALUES (?, ?, 'queued', ?, ?, 0, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET state = 'queued', origin = excluded.origin,
       comment = excluded.comment, attempts = 0, last_reason = NULL, claimed_at = NULL,
       company_key = excluded.company_key, enqueued_at = excluded.enqueued_at, updated_at = excluded.updated_at`,
  ).run(sourceId, companyKey, origin, comment, now, now);
  if (origin === 'owner')
    db.prepare(
      "UPDATE link_reading_rule SET status = 'rejected', updated_at = ? WHERE source_id = ? AND status IN ('active','proposed')",
    ).run(now, sourceId);
  logReview(
    db,
    sourceId,
    origin === 'owner' ? 'handover' : 'auto_enqueue',
    comment ?? 'без комментария',
    now,
  );
}

/** Takes the oldest waiting link, or one whose claim went stale. */
export function claimNextReview(db: DatabaseSync, now: number): ReviewItem | null {
  const row = db
    .prepare(
      `SELECT * FROM link_review_queue
       WHERE attempts < ? AND (state = 'queued' OR (state = 'in_work' AND claimed_at < ?))
       ORDER BY (origin = 'owner') DESC, enqueued_at LIMIT 1`,
    )
    .get(MAX_ATTEMPTS, now - CLAIM_STALE_MS) as Row | undefined;
  if (!row) return null;
  db.prepare(
    "UPDATE link_review_queue SET state = 'in_work', claimed_at = ?, attempts = attempts + 1, updated_at = ? WHERE source_id = ?",
  ).run(now, now, row.source_id as string);
  logReview(
    db,
    row.source_id as string,
    'claimed',
    `попытка ${(row.attempts as number) + 1} из ${MAX_ATTEMPTS}`,
    now,
  );
  return readReviewItem(db, row.source_id as string);
}

export function saveRule(
  db: DatabaseSync,
  input: {
    sourceId: string;
    companyKey: string;
    rule: ReadingRule;
    status: RuleStatus;
    check: RuleCheck;
    by: string;
    now: number;
  },
): void {
  const ok = input.check.verdict === 'working';
  db.prepare(
    `INSERT INTO link_reading_rule (source_id, company_key, rule_json, status, plain, check_json, proposed_by, fail_streak,
       last_ok_at, last_ok_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET rule_json = excluded.rule_json, status = excluded.status, plain = excluded.plain,
       check_json = excluded.check_json, proposed_by = excluded.proposed_by, fail_streak = 0,
       last_ok_at = excluded.last_ok_at, last_ok_count = excluded.last_ok_count, updated_at = excluded.updated_at`,
  ).run(
    input.sourceId,
    input.companyKey,
    JSON.stringify(input.rule),
    input.status,
    describeRule(input.rule),
    JSON.stringify(input.check),
    input.by,
    ok ? input.now : null,
    ok ? input.check.vacancies : null,
    input.now,
    input.now,
  );
}

export function finishReview(
  db: DatabaseSync,
  sourceId: string,
  state: ReviewState,
  reason: string | null,
  now: number,
): void {
  db.prepare(
    'UPDATE link_review_queue SET state = ?, last_reason = ?, claimed_at = NULL, updated_at = ? WHERE source_id = ?',
  ).run(state, reason, now, sourceId);
}

/** An attempt that found nothing usable: back to the queue while attempts remain, else «не удалось». */
export function failAttempt(
  db: DatabaseSync,
  sourceId: string,
  reason: string,
  now: number,
): ReviewState {
  const item = readReviewItem(db, sourceId);
  const state: ReviewState = item && item.attempts < MAX_ATTEMPTS ? 'queued' : 'failed';
  finishReview(db, sourceId, state, reason, now);
  logReview(db, sourceId, state === 'failed' ? 'failed' : 'attempt_failed', reason, now);
  return state;
}

/** The owner's answer on a rule: «верно» keeps it, «неверно» takes it out of service and queues the link again with the comment. */
export function ownerVerdict(
  db: DatabaseSync,
  sourceId: string,
  verdict: 'right' | 'wrong',
  comment: string | null,
  now: number,
): boolean {
  const item = readReviewItem(db, sourceId);
  const rule = readStoredRule(db, sourceId);
  if (!item || !rule) return false;
  if (verdict === 'right') {
    finishReview(db, sourceId, 'confirmed', null, now);
    logReview(db, sourceId, 'owner_right', 'Владелец подтвердил правило.', now);
    return true;
  }
  db.prepare(
    "UPDATE link_reading_rule SET status = 'rejected', updated_at = ? WHERE source_id = ?",
  ).run(now, sourceId);
  enqueueReview(db, { sourceId, companyKey: item.companyKey, origin: 'owner', comment, now });
  logReview(db, sourceId, 'owner_wrong', clip(comment) ?? 'без комментария', now);
  return true;
}

/** Rules the crawler runs. */
export function readActiveRule(db: DatabaseSync, sourceId: string): StoredRule | null {
  const stored = readStoredRule(db, sourceId);
  return stored && stored.status === 'active' ? stored : null;
}

export function activeRuleSources(db: DatabaseSync): Map<string, StoredRule> {
  const rows = db.prepare("SELECT * FROM link_reading_rule WHERE status = 'active'").all() as Row[];
  const map = new Map<string, StoredRule>();
  for (const row of rows) {
    const stored = toRule(row);
    if (stored) map.set(stored.sourceId, stored);
  }
  return map;
}

/**
 * One crawl pass by the rule. A good pass clears the streak; a pass without
 * vacancies counts, and after `DEGRADE_AFTER` in a row the rule leaves service
 * and the link returns to the queue by itself.
 */
export function noteRuleRun(
  db: DatabaseSync,
  sourceId: string,
  outcome: { ok: true; vacancies: number } | { ok: false; reason: string },
  now: number,
): 'ok' | 'failing' | 'degraded' {
  if (outcome.ok) {
    db.prepare(
      'UPDATE link_reading_rule SET fail_streak = 0, last_ok_at = ?, last_ok_count = ? WHERE source_id = ?',
    ).run(now, outcome.vacancies, sourceId);
    return 'ok';
  }
  const rule = readStoredRule(db, sourceId);
  if (!rule) return 'failing';
  const streak = rule.failStreak + 1;
  if (streak < DEGRADE_AFTER) {
    db.prepare('UPDATE link_reading_rule SET fail_streak = ? WHERE source_id = ?').run(
      streak,
      sourceId,
    );
    logReview(db, sourceId, 'rule_failing', outcome.reason, now);
    return 'failing';
  }
  db.prepare(
    "UPDATE link_reading_rule SET status = 'degraded', fail_streak = ?, updated_at = ? WHERE source_id = ?",
  ).run(streak, now, sourceId);
  const companyKey =
    readReviewItem(db, sourceId)?.companyKey ??
    ((
      db
        .prepare('SELECT company_key FROM link_reading_rule WHERE source_id = ?')
        .get(sourceId) as Row
    ).company_key as string);
  enqueueReview(db, {
    sourceId,
    companyKey,
    origin: 'auto',
    comment: `Правило перестало давать вакансии: ${outcome.reason}`,
    now,
  });
  logReview(db, sourceId, 'degraded', outcome.reason, now);
  return 'degraded';
}

export function degradedRuleExists(db: DatabaseSync, sourceId: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 AS hit FROM link_reading_rule WHERE source_id = ? AND status = 'degraded'")
      .get(sourceId),
  );
}
