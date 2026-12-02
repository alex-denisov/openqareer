import type { DatabaseSync } from 'node:sqlite';
import type { CompanyCuration } from './companyCuration';
import type { Actor } from './companyFields';
import {
  looksLikeSlug,
  nameFromVotes,
  safeClean,
  type CleanupRule,
  type NameVote,
} from './nameCleanup';
import { ownSources } from './renameApply';

/**
 * B817 stage 3: the name clean-up report. Reading only: it never writes. The same
 * scan feeds the «было → станет» report, the safe apply and the proposal list.
 */
export const AUTO_ACTOR: Actor = { id: 'auto-cleanup', name: 'автоочистка' };

export type ReportKind = 'safe' | 'slug_agree' | 'slug_single' | 'slug_conflict';
export const SAFE_KINDS: readonly ReportKind[] = ['safe', 'slug_agree'];

export interface ReportItem {
  readonly companyKey: string;
  readonly before: string;
  readonly after: string;
  readonly kind: ReportKind;
  readonly rules: readonly CleanupRule[];
  readonly alternatives: readonly string[];
}

export interface ScanPage {
  readonly items: readonly ReportItem[];
  /** Continue from here; `null` when the directory is done. */
  readonly nextKey: string | null;
  readonly scanned: number;
}

export interface ScanOptions {
  readonly afterKey: string;
  /** Stop after this many matching items. */
  readonly limit: number;
  readonly kinds?: readonly ReportKind[];
  /** Rows read in one call; keeps the request short on a directory of 600k rows. */
  readonly scanMax?: number;
}

const SCAN_PAGE = 2000;
export const SCAN_MAX_DEFAULT = 20_000;
const VOTES_MAX = 20;

interface DirectoryRow {
  company_key: string;
  company_name: string;
  actor: string | null;
  rejected: number;
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(name),
  );
}

/** Names the company's own vacancies carry, most frequent first. */
export function vacancyNameVotes(db: DatabaseSync, companyKey: string): NameVote[] {
  if (!tableExists(db, 'vacancy_pool') || !tableExists(db, 'company_placement')) return [];
  const sources = JSON.stringify(ownSources(db, companyKey));
  const rows = db
    .prepare(
      `SELECT json_extract(payload, '$.company') AS name, count(*) AS count FROM vacancy_pool
       WHERE source_id IN (SELECT value FROM json_each(?)) GROUP BY name ORDER BY count DESC LIMIT ?`,
    )
    .all(sources, VOTES_MAX) as unknown as { name: string | null; count: number }[];
  return rows
    .filter((r): r is { name: string; count: number } => typeof r.name === 'string')
    .map((r) => ({ name: r.name, count: r.count }));
}

function classify(db: DatabaseSync, row: DirectoryRow): ReportItem | null {
  const clean = safeClean(row.company_name);
  if (clean)
    return {
      companyKey: row.company_key,
      before: row.company_name,
      after: clean.after,
      kind: 'safe',
      rules: clean.rules,
      alternatives: [],
    };
  if (!looksLikeSlug(row.company_name, row.company_key)) return null;
  const outcome = nameFromVotes(vacancyNameVotes(db, row.company_key), row.company_key);
  if (outcome.kind === 'none') return null;
  const base = {
    companyKey: row.company_key,
    before: row.company_name,
    after: outcome.name,
    rules: [] as CleanupRule[],
  };
  if (outcome.kind === 'agree') return { ...base, kind: 'slug_agree', alternatives: [] };
  if (outcome.kind === 'single') return { ...base, kind: 'slug_single', alternatives: [] };
  return { ...base, kind: 'slug_conflict', alternatives: outcome.alternatives };
}

/**
 * Companies edited by hand (any override of the name by someone but the clean-up
 * itself) and names whose proposal was rejected are never touched again.
 */
export function scanNames(db: DatabaseSync, options: ScanOptions): ScanPage {
  const wanted = options.kinds ? new Set(options.kinds) : null;
  const scanMax = options.scanMax ?? SCAN_MAX_DEFAULT;
  const hasProposals = tableExists(db, 'company_cleanup_proposal');
  const page = db.prepare(
    `SELECT d.company_key, d.company_name, o.actor AS actor,
       ${
         hasProposals
           ? "EXISTS (SELECT 1 FROM company_cleanup_proposal p WHERE p.company_key = d.company_key AND p.kind = 'rename' AND p.status = 'rejected')"
           : '0'
       } AS rejected
     FROM company_directory d
     LEFT JOIN company_field_override o ON o.company_key = d.company_key AND o.field = 'company_name'
     WHERE d.company_key > ? AND d.status <> 'hidden' ORDER BY d.company_key LIMIT ?`,
  );
  const items: ReportItem[] = [];
  let cursor = options.afterKey;
  let scanned = 0;
  while (scanned < scanMax && items.length < options.limit) {
    const rows = page.all(cursor, SCAN_PAGE) as unknown as DirectoryRow[];
    if (rows.length === 0) return { items, nextKey: null, scanned };
    for (const row of rows) {
      cursor = row.company_key;
      scanned += 1;
      if (row.actor !== null && row.actor !== AUTO_ACTOR.name) continue;
      const item = classify(db, row);
      if (!item || (wanted && !wanted.has(item.kind))) continue;
      if (row.rejected === 1 && !SAFE_KINDS.includes(item.kind)) continue;
      items.push(item);
      if (items.length >= options.limit) return { items, nextKey: cursor, scanned };
    }
  }
  return { items, nextKey: cursor, scanned };
}

export interface ApplyPage {
  readonly applied: number;
  readonly failed: number;
  readonly nextKey: string | null;
}

/**
 * Writes only the safe kinds, one edit per company through the edit layer (so it is
 * logged, reversible and carries the candidate's data). Never called by a report.
 */
export function applySafe(
  db: DatabaseSync,
  curation: CompanyCuration,
  options: { afterKey: string; limit: number },
): ApplyPage {
  const page = scanNames(db, { ...options, kinds: SAFE_KINDS });
  let applied = 0;
  let failed = 0;
  for (const item of page.items) {
    try {
      curation.editFields(item.companyKey, { name: item.after }, AUTO_ACTOR);
      applied += 1;
    } catch {
      failed += 1;
    }
  }
  return { applied, failed, nextKey: page.nextKey };
}

export function countByKind(items: readonly ReportItem[]): Record<ReportKind, number> {
  const counts: Record<ReportKind, number> = {
    safe: 0,
    slug_agree: 0,
    slug_single: 0,
    slug_conflict: 0,
  };
  for (const item of items) counts[item.kind] += 1;
  return counts;
}
