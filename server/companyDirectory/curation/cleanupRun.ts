import { appendFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { AUTO_ACTOR, SAFE_KINDS, countByKind, scanNames } from './cleanupScan';
import { decideProposals, refreshProposals, BATCH_MAX } from './cleanupProposals';
import type { CompanyCuration } from './companyCuration';

/**
 * B817: the name clean-up as a server command (host, over SSH), because the admin
 * screen is the owner's login only. It writes through the same edit layer as the
 * screen (`CompanyCuration.editFields`), so every change is logged, reversible and
 * protects hand-edited names. Nothing here touches vacancies or candidate data directly.
 */
export interface RunOptions {
  /** Directory rows scanned per portion. */
  readonly portion: number;
  /** Pause after each applied portion. */
  readonly pauseMs: number;
  /** Stop (not fail) when the 1-minute load average is above this. 0 = no check. */
  readonly maxLoad: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly load: () => number;
  readonly log: (line: string) => void;
}

export const defaultRunOptions = (o: Partial<RunOptions> = {}): RunOptions => ({
  portion: 200,
  pauseMs: 1500,
  maxLoad: 0,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  load: () => 0,
  log: () => undefined,
  ...o,
});

export interface ReportResult {
  readonly counts: Record<string, number>;
  readonly total: number;
  readonly nextKey: string | null;
}

/** «Было → станет» for the whole directory into an NDJSON file; reads only. */
export function writeReport(db: DatabaseSync, file: string, opts: RunOptions): ReportResult {
  writeFileSync(file, '');
  let afterKey = '';
  const counts: Record<string, number> = {};
  for (;;) {
    const page = scanNames(db, { afterKey, limit: 5000, scanMax: 50_000 });
    const lines = page.items.map((i) => JSON.stringify(i)).join('\n');
    if (lines) appendFileSync(file, `${lines}\n`);
    for (const [k, v] of Object.entries(countByKind(page.items))) counts[k] = (counts[k] ?? 0) + v;
    opts.log(`report: scanned to ${page.nextKey ?? 'end'}, items so far ${sum(counts)}`);
    if (page.nextKey === null) return { counts, total: sum(counts), nextKey: null };
    afterKey = page.nextKey;
  }
}

const sum = (c: Record<string, number>): number => Object.values(c).reduce((a, b) => a + b, 0);

export interface ApplyResult {
  readonly applied: number;
  readonly failed: number;
  readonly stoppedByLoad: boolean;
  readonly nextKey: string | null;
}

/** Applies the safe kinds in small portions with pauses; resumable by `afterKey`. */
export async function applySafeBatches(
  db: DatabaseSync,
  curation: CompanyCuration,
  opts: RunOptions,
  start = '',
  limitTotal = Number.POSITIVE_INFINITY,
  skip: ReadonlySet<string> = new Set(),
): Promise<ApplyResult> {
  let afterKey = start;
  let applied = 0;
  let failed = 0;
  while (applied + failed < limitTotal) {
    if (opts.maxLoad > 0 && opts.load() > opts.maxLoad) {
      opts.log(`load ${opts.load()} > ${opts.maxLoad}: stop at ${afterKey}`);
      return { applied, failed, stoppedByLoad: true, nextKey: afterKey };
    }
    const page = scanNames(db, {
      afterKey,
      limit: opts.portion,
      scanMax: opts.portion * 20,
      kinds: SAFE_KINDS,
    });
    for (const item of page.items) {
      if (skip.has(item.companyKey)) continue;
      try {
        curation.editFields(item.companyKey, { name: item.after }, AUTO_ACTOR);
        applied += 1;
      } catch (error) {
        failed += 1;
        opts.log(`failed ${item.companyKey}: ${error instanceof Error ? error.message : 'error'}`);
      }
    }
    opts.log(`apply: applied ${applied}, failed ${failed}, at ${page.nextKey ?? 'end'}`);
    if (page.nextKey === null) return { applied, failed, stoppedByLoad: false, nextKey: null };
    afterKey = page.nextKey;
    await opts.sleep(opts.pauseMs);
  }
  return { applied, failed, stoppedByLoad: false, nextKey: afterKey };
}

/** Fills the proposal table (the screen's «Обновить») until the directory is done. */
export async function refreshAll(db: DatabaseSync, opts: RunOptions, now: number): Promise<number> {
  let afterKey = '';
  let added = 0;
  for (;;) {
    const step = refreshProposals(db, afterKey, now);
    added += step.added;
    opts.log(`proposals: +${step.added}, at ${step.nextKey ?? 'end'}`);
    if (step.nextKey === null) return added;
    afterKey = step.nextKey;
    await opts.sleep(Math.min(opts.pauseMs, 500));
  }
}

export interface MergeDecision {
  readonly source: string;
  readonly target: string;
  /** The target must still carry this name, or the merge is skipped (stale evidence). */
  readonly targetName: string;
}

/** One hand-picked rename; skipped unless the company still carries `from`. */
export interface RenameDecision {
  readonly key: string;
  readonly from: string;
  readonly to: string;
}

/** One brand put under a group; skipped unless the child still carries `childName`. */
export interface ParentDecision {
  readonly child: string;
  readonly childName: string;
  readonly parent: string;
}

export interface Decisions {
  readonly accept?: readonly number[];
  readonly reject?: readonly number[];
  readonly merge?: readonly MergeDecision[];
  readonly rename?: readonly RenameDecision[];
  readonly parent?: readonly ParentDecision[];
}

export function applyDecisions(
  db: DatabaseSync,
  curation: CompanyCuration,
  decisions: Decisions,
  now: number,
): Record<string, number> {
  const tally: Record<string, number> = {};
  const run = (ids: readonly number[] | undefined, decision: 'accept' | 'reject') => {
    for (let i = 0; i < (ids?.length ?? 0); i += BATCH_MAX)
      for (const r of decideProposals(
        db,
        curation,
        ids!.slice(i, i + BATCH_MAX),
        decision,
        AUTO_ACTOR,
        now,
      ))
        tally[r.outcome] = (tally[r.outcome] ?? 0) + 1;
  };
  run(decisions.reject, 'reject');
  run(decisions.accept, 'accept');
  for (const m of decisions.merge ?? []) {
    const row = db
      .prepare('SELECT company_name AS n, status FROM company_directory WHERE company_key = ?')
      .get(m.target) as { n: string; status: string } | undefined;
    if (!row || row.n !== m.targetName || row.status === 'hidden') {
      tally.merge_stale = (tally.merge_stale ?? 0) + 1;
      continue;
    }
    try {
      curation.merge(m.source, m.target, AUTO_ACTOR);
      tally.merged = (tally.merged ?? 0) + 1;
    } catch {
      tally.merge_failed = (tally.merge_failed ?? 0) + 1;
    }
  }
  const nameOf = (key: string): string | null =>
    (
      db
        .prepare('SELECT company_name AS n FROM company_directory WHERE company_key = ?')
        .get(key) as { n: string } | undefined
    )?.n ?? null;
  const guarded = (label: string, ok: boolean, run: () => void): void => {
    if (!ok) {
      tally[`${label}_stale`] = (tally[`${label}_stale`] ?? 0) + 1;
      return;
    }
    try {
      run();
      tally[label] = (tally[label] ?? 0) + 1;
    } catch {
      tally[`${label}_failed`] = (tally[`${label}_failed`] ?? 0) + 1;
    }
  };
  for (const r of decisions.rename ?? [])
    guarded('renamed', nameOf(r.key) === r.from, () =>
      curation.editFields(r.key, { name: r.to }, AUTO_ACTOR),
    );
  for (const c of decisions.parent ?? [])
    guarded('parented', nameOf(c.child) === c.childName && nameOf(c.parent) !== null, () =>
      curation.editFields(c.child, { parentKey: c.parent }, AUTO_ACTOR),
    );
  return tally;
}

/**
 * Undo of the clean-up by the edit log: every not yet reverted edit by the clean-up
 * actor, newest first (the layer only undoes a company's newest edit). `dryRun`
 * lists what would be undone and checks each one is the newest of its company.
 */
export function rollbackCleanup(
  db: DatabaseSync,
  curation: CompanyCuration,
  opts: { dryRun: boolean; sinceEditId?: number; limit?: number },
): { candidates: number; reverted: number; blocked: number } {
  const rows = db
    .prepare(
      `SELECT l.edit_id, l.company_key,
         EXISTS (SELECT 1 FROM company_edit_log n WHERE n.company_key = l.company_key AND n.kind = l.kind
           AND n.field IS l.field AND n.edit_id > l.edit_id AND n.reverted_at IS NULL AND n.actor <> ?) AS newer_by_other
       FROM company_edit_log l
       WHERE l.actor = ? AND l.reverted_at IS NULL AND l.kind <> 'revert' AND l.edit_id >= ?
       ORDER BY l.edit_id DESC LIMIT ?`,
    )
    .all(
      AUTO_ACTOR.name,
      AUTO_ACTOR.name,
      opts.sinceEditId ?? 0,
      opts.limit ?? 1_000_000,
    ) as unknown as { edit_id: number; company_key: string; newer_by_other: number }[];
  let reverted = 0;
  let blocked = 0;
  for (const row of rows) {
    if (row.newer_by_other === 1) {
      blocked += 1;
      continue;
    }
    if (opts.dryRun) continue;
    // A merge's undo also undoes the hide it logged on the source: nothing left to do for that row.
    const open = db
      .prepare('SELECT 1 AS hit FROM company_edit_log WHERE edit_id = ? AND reverted_at IS NULL')
      .get(row.edit_id);
    if (!open) continue;
    try {
      curation.revert(row.company_key, row.edit_id, AUTO_ACTOR);
      reverted += 1;
    } catch {
      blocked += 1;
    }
  }
  return { candidates: rows.length, reverted, blocked };
}

/** Pre-run copy of what the clean-up can change: names and the edit layer, as NDJSON. */
export function writeBackup(db: DatabaseSync, file: string): Record<string, number> {
  writeFileSync(file, '');
  const counts: Record<string, number> = {};
  const dump = (table: string, sql: string): void => {
    const exists = db
      .prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?")
      .get(table);
    if (!exists) return;
    let n = 0;
    for (const row of db.prepare(sql).iterate()) {
      appendFileSync(file, `${JSON.stringify({ t: table, ...row })}\n`);
      n += 1;
    }
    counts[table] = n;
  };
  dump('company_directory', 'SELECT company_key, company_name, status FROM company_directory');
  for (const t of [
    'company_field_override',
    'company_edit_log',
    'company_rename_job',
    'company_alias',
    'company_parent',
    'company_cleanup_proposal',
  ])
    dump(t, `SELECT * FROM ${t}`);
  return counts;
}
