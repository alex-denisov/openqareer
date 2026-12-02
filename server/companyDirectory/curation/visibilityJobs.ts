import type { DatabaseSync } from 'node:sqlite';

/**
 * B817 stage 2: vacancies of a switched-off or removed link, and of a hidden
 * company, leave lists and public pages; the reverse action brings them back.
 * The work is a reconcile in small portions: the job compares what should be
 * hidden now with what this job has hidden before (`vacancy_hidden`). Candidate
 * applications and «Хочу» are never touched — they do not live in the pool.
 */
export interface VisibilityOps {
  /** Takes vacancies off the pool index and their clusters; returns how many were taken. */
  retire(refs: readonly { id: string; url: string }[]): number;
  /** Puts them back into the pool index and clusters. */
  reinstate(ids: readonly string[]): number;
}

const PORTION = 50;

interface Job {
  job_id: number;
  company_key: string;
  source_id: string;
}

export function enqueueVisibility(
  db: DatabaseSync,
  companyKey: string,
  sourceId: string | null,
  now: number,
): void {
  const source = sourceId ?? '';
  const pending = db
    .prepare(
      "SELECT job_id FROM vacancy_visibility_job WHERE company_key = ? AND source_id = ? AND status = 'pending'",
    )
    .get(companyKey, source) as { job_id: number } | undefined;
  if (pending) {
    db.prepare('UPDATE vacancy_visibility_job SET updated_at = ? WHERE job_id = ?').run(
      now,
      pending.job_id,
    );
    return;
  }
  db.prepare(
    'INSERT INTO vacancy_visibility_job (company_key, source_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
  ).run(companyKey, source, now, now);
}

function companyHidden(db: DatabaseSync, key: string): boolean {
  const row = db.prepare('SELECT status FROM company_directory WHERE company_key = ?').get(key) as
    { status: string } | undefined;
  return row?.status === 'hidden';
}

/** True when the source must not show vacancies right now. */
export function sourceMustHide(db: DatabaseSync, companyKey: string, sourceId: string): boolean {
  if (companyKey !== '' && companyHidden(db, companyKey)) return true;
  const off = db
    .prepare('SELECT 1 AS hit FROM vacancy_source_switch WHERE source_id = ? AND polled = 0')
    .get(sourceId);
  if (off) return true;
  const placement = db
    .prepare(
      'SELECT p.company_key, a.polled FROM company_placement p LEFT JOIN company_link_admin a ON a.placement_id = p.placement_id WHERE p.source_id = ?',
    )
    .all(sourceId) as unknown as { company_key: string | null; polled: number | null }[];
  if (companyKey !== '' && placement.length === 0 && !sourceId.startsWith('src-company-'))
    return true;
  return placement.length > 0 && placement.every((row) => row.polled === 0);
}

/** Own boards of the company; an aggregator source is shared and never hidden as a whole. */
const OWN_SOURCE = /^(ats-|src-admin-|src-company-|src-fh-)/;

function sourcesOfCompany(db: DatabaseSync, key: string): string[] {
  const own = db
    .prepare(
      "SELECT source_id FROM company_placement WHERE company_key = ? AND source_id IS NOT NULL AND type <> 'aggregator'",
    )
    .all(key) as unknown as { source_id: string }[];
  const hidden = db
    .prepare('SELECT DISTINCT source_id FROM vacancy_hidden WHERE company_key = ?')
    .all(key) as unknown as { source_id: string }[];
  const earlier = hidden.map((r) => r.source_id).filter((id) => OWN_SOURCE.test(id));
  return [
    ...new Set([
      ...own.map((r) => r.source_id),
      `src-company-site-${key}`,
      `src-company-li-${key}`,
      ...earlier,
    ]),
  ];
}

function hideSource(
  db: DatabaseSync,
  ops: VisibilityOps,
  key: string,
  sourceId: string,
  now: number,
): number {
  const rows = db
    .prepare('SELECT id, url FROM vacancy_pool_index WHERE source_id = ? AND expired = 0 LIMIT ?')
    .all(sourceId, PORTION) as unknown as { id: string; url: string }[];
  if (rows.length === 0) return 0;
  // Journal first: a crash between the two steps leaves a harmless entry, never an unrecorded hidden vacancy.
  const mark = db.prepare(
    'INSERT OR REPLACE INTO vacancy_hidden (vacancy_id, company_key, source_id, hidden_at) VALUES (?, ?, ?, ?)',
  );
  for (const row of rows) mark.run(row.id, key, sourceId, now);
  ops.retire(rows);
  return rows.length;
}

/** Aggregator vacancies linked to a hidden company by its name leave too. */
function hideLinked(db: DatabaseSync, ops: VisibilityOps, key: string, now: number): number {
  const rows = db
    .prepare(
      `SELECT i.id, i.url, i.source_id FROM vacancy_company c JOIN vacancy_pool_index i ON i.id = c.vacancy_id
       WHERE c.company_key = ? AND i.expired = 0 LIMIT ?`,
    )
    .all(key, PORTION) as unknown as { id: string; url: string; source_id: string }[];
  if (rows.length === 0) return 0;
  const mark = db.prepare(
    'INSERT OR REPLACE INTO vacancy_hidden (vacancy_id, company_key, source_id, hidden_at) VALUES (?, ?, ?, ?)',
  );
  for (const row of rows) mark.run(row.id, key, row.source_id, now);
  ops.retire(rows);
  return rows.length;
}

function showSource(db: DatabaseSync, ops: VisibilityOps, sourceId: string, key: string): number {
  const rows = db
    .prepare(
      'SELECT vacancy_id FROM vacancy_hidden WHERE source_id = ? AND company_key = ? LIMIT ?',
    )
    .all(sourceId, key, PORTION) as unknown as { vacancy_id: string }[];
  if (rows.length === 0) return 0;
  ops.reinstate(rows.map((r) => r.vacancy_id));
  const drop = db.prepare('DELETE FROM vacancy_hidden WHERE vacancy_id = ?');
  for (const row of rows) drop.run(row.vacancy_id);
  return rows.length;
}

/** Aggregator vacancies hidden with the company come back when it is shown again. */
function showLinked(
  db: DatabaseSync,
  ops: VisibilityOps,
  key: string,
  ownSources: readonly string[],
): number {
  const rows = db
    .prepare(
      `SELECT vacancy_id FROM vacancy_hidden WHERE company_key = ?
         AND source_id NOT IN (SELECT value FROM json_each(?)) LIMIT ?`,
    )
    .all(key, JSON.stringify(ownSources), PORTION) as unknown as { vacancy_id: string }[];
  if (rows.length === 0) return 0;
  ops.reinstate(rows.map((r) => r.vacancy_id));
  const drop = db.prepare('DELETE FROM vacancy_hidden WHERE vacancy_id = ?');
  for (const row of rows) drop.run(row.vacancy_id);
  return rows.length;
}

/** One portion for one job; returns [hidden, shown] counts. */
function reconcile(db: DatabaseSync, ops: VisibilityOps, job: Job, now: number): [number, number] {
  const key = job.company_key;
  const sources = job.source_id !== '' ? [job.source_id] : sourcesOfCompany(db, key);
  let hidden = 0;
  let shown = 0;
  for (const sourceId of sources) {
    if (sourceMustHide(db, key, sourceId)) hidden += hideSource(db, ops, key, sourceId, now);
    else shown += showSource(db, ops, sourceId, key);
    if (hidden + shown >= PORTION) return [hidden, shown];
  }
  if (job.source_id === '' && key !== '') {
    if (companyHidden(db, key)) hidden += hideLinked(db, ops, key, now);
    else shown += showLinked(db, ops, key, sources);
  }
  return [hidden, shown];
}

/** One portion of the oldest open job; `done` when no job is waiting. */
export function visibilityStep(
  db: DatabaseSync,
  ops: VisibilityOps,
  now: () => number = Date.now,
): { done: boolean; processed: number } {
  const hasTables = ['vacancy_pool_index', 'vacancy_company'].every((t) =>
    db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(t),
  );
  if (!hasTables) return { done: true, processed: 0 };
  const job = db
    .prepare(
      "SELECT job_id, company_key, source_id FROM vacancy_visibility_job WHERE status IN ('pending','running') ORDER BY job_id LIMIT 1",
    )
    .get() as unknown as Job | undefined;
  if (!job) return { done: true, processed: 0 };
  // No transaction around `ops`: the engine writes through its own connection and would wait for ours.
  let counts: [number, number];
  try {
    counts = reconcile(db, ops, job, now());
  } catch {
    // Park the broken job so the others still run.
    db.prepare(
      "UPDATE vacancy_visibility_job SET status = 'failed', finished_at = ?1, updated_at = ?1 WHERE job_id = ?2",
    ).run(now(), job.job_id);
    return { done: false, processed: 0 };
  }
  const [hidden, shown] = counts;
  const finished = hidden + shown === 0;
  db.prepare(
    'UPDATE vacancy_visibility_job SET status = ?, hidden_done = hidden_done + ?, shown_done = shown_done + ?, updated_at = ?, finished_at = ? WHERE job_id = ?',
  ).run(finished ? 'done' : 'running', hidden, shown, now(), finished ? now() : null, job.job_id);
  return { done: false, processed: hidden + shown };
}

export interface VisibilityProgress {
  readonly open: number;
  readonly hiddenTotal: number;
}

/** For the card: jobs still open for the company (or its sources) and how many vacancies are hidden by the admin's decision. */
export function visibilityProgress(db: DatabaseSync, companyKey: string): VisibilityProgress {
  const open = db
    .prepare(
      "SELECT COUNT(*) AS n FROM vacancy_visibility_job WHERE company_key = ? AND status IN ('pending','running')",
    )
    .get(companyKey) as { n: number };
  const hidden = db
    .prepare('SELECT COUNT(*) AS n FROM vacancy_hidden WHERE company_key = ?')
    .get(companyKey) as { n: number };
  return { open: open.n, hiddenTotal: hidden.n };
}
