import type { DatabaseSync } from 'node:sqlite';

/**
 * B817 stage 2: the new company name reaches vacancies that are already
 * collected, in small portions. Phases: the pool rows of the company's own
 * sources (payload and search text), then the clusters and public catalog rows
 * that carry the old name. Aggregator vacancies keep the employer's own wording
 * and are linked to the company through its other names.
 */
export interface RenameStep {
  readonly done: boolean;
  readonly processed: number;
}

const POOL_CHUNK = 100;
const CLUSTER_SCAN = 4000;
const CLUSTER_ROWS_MAX = 40;

interface JobRow {
  job_id: number;
  company_key: string;
  old_name: string;
  new_name: string;
  phase: string;
  pool_cursor: number;
  cluster_cursor: number;
  rows_done: number;
}

export function enqueueRename(db: DatabaseSync, companyKey: string, oldName: string, newName: string, now: number): number {
  db.prepare("UPDATE company_rename_job SET status = 'superseded', finished_at = ?1, updated_at = ?1 WHERE company_key = ?2 AND status IN ('pending','running')").run(now, companyKey);
  const result = db
    .prepare('INSERT INTO company_rename_job (company_key, old_name, new_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(companyKey, oldName, newName, now, now);
  return Number(result.lastInsertRowid);
}

function ownSources(db: DatabaseSync, companyKey: string): string[] {
  const rows = db
    .prepare("SELECT source_id FROM company_placement WHERE company_key = ? AND source_id IS NOT NULL AND type <> 'aggregator'")
    .all(companyKey) as unknown as { source_id: string }[];
  return [...new Set([...rows.map((r) => r.source_id), `src-company-site-${companyKey}`, `src-company-li-${companyKey}`])];
}

function poolStep(db: DatabaseSync, job: JobRow): number {
  const sources = JSON.stringify(ownSources(db, job.company_key));
  const rows = db
    .prepare(
      `SELECT rowid AS rid, id FROM vacancy_pool WHERE rowid > ? AND source_id IN (SELECT value FROM json_each(?))
       ORDER BY rowid LIMIT ?`,
    )
    .all(job.pool_cursor, sources, POOL_CHUNK) as unknown as { rid: number; id: string }[];
  const fix = db.prepare("UPDATE vacancy_pool SET payload = json_set(payload, '$.company', ?1) WHERE id = ?2 AND json_extract(payload, '$.company') IS NOT ?1");
  const index = db.prepare('UPDATE vacancy_pool_index SET search_text = replace(search_text, ?1, ?2) WHERE id = ?3');
  const from = job.old_name.toLowerCase();
  const to = job.new_name.toLowerCase();
  for (const row of rows) {
    fix.run(job.new_name, row.id);
    if (from) index.run(from, to, row.id);
  }
  const cursor = rows.length > 0 ? rows[rows.length - 1].rid : job.pool_cursor;
  db.prepare("UPDATE company_rename_job SET pool_cursor = ?, rows_done = rows_done + ?, phase = ?, status = 'running', updated_at = ? WHERE job_id = ?").run(
    cursor,
    rows.length,
    rows.length < POOL_CHUNK ? 'clusters' : 'pool',
    Date.now(),
    job.job_id,
  );
  return rows.length;
}

interface ClusterRow {
  rid: number;
  id: string;
  cluster_json: string;
}

function rewriteCluster(json: string, from: string, to: string): string {
  const cluster = JSON.parse(json) as { canonicalCompany?: string; sources?: { company?: string }[] };
  if (cluster.canonicalCompany?.toLowerCase() === from) cluster.canonicalCompany = to;
  for (const source of cluster.sources ?? []) if (source.company?.toLowerCase() === from) source.company = to;
  return JSON.stringify(cluster);
}

function clusterStep(db: DatabaseSync, job: JobRow): number {
  const last = (db.prepare('SELECT max(rowid) AS m FROM vacancy_clusters').get() as { m: number | null }).m ?? 0;
  const upto = Math.min(job.cluster_cursor + CLUSTER_SCAN, last);
  const from = job.old_name.toLowerCase();
  const rows = db
    .prepare('SELECT rowid AS rid, id, cluster_json FROM vacancy_clusters WHERE rowid > ? AND rowid <= ? AND company = ? COLLATE NOCASE LIMIT ?')
    .all(job.cluster_cursor, upto, job.old_name, CLUSTER_ROWS_MAX) as unknown as ClusterRow[];
  const capped = rows.length === CLUSTER_ROWS_MAX;
  const reached = capped ? rows[rows.length - 1].rid : upto;
  const update = db.prepare('UPDATE vacancy_clusters SET company = ?, cluster_json = ? WHERE rowid = ?');
  const catalog = tableExists(db, 'catalog_entries') ? db.prepare('UPDATE catalog_entries SET company = ? WHERE cluster_id = ?') : null;
  for (const row of rows) {
    update.run(job.new_name, rewriteCluster(row.cluster_json, from, job.new_name), row.rid);
    catalog?.run(job.new_name, row.id);
  }
  const finished = !capped && reached >= last;
  db.prepare('UPDATE company_rename_job SET cluster_cursor = ?, rows_done = rows_done + ?, status = ?, phase = ?, finished_at = ?, updated_at = ? WHERE job_id = ?').run(
    reached,
    rows.length,
    finished ? 'done' : 'running',
    finished ? 'done' : 'clusters',
    finished ? Date.now() : null,
    Date.now(),
    job.job_id,
  );
  return rows.length;
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(name));
}

/** One portion of the oldest unfinished rename; `done` is true when there is nothing left to do. */
export function renameStep(db: DatabaseSync): RenameStep {
  const job = db
    .prepare("SELECT * FROM company_rename_job WHERE status IN ('pending','running') ORDER BY job_id LIMIT 1")
    .get() as unknown as JobRow | undefined;
  if (!job) return { done: true, processed: 0 };
  const tables = ['vacancy_pool', 'vacancy_clusters', 'vacancy_pool_index'].every((t) => tableExists(db, t));
  if (!tables) return { done: true, processed: 0 };
  db.exec('BEGIN IMMEDIATE');
  try {
    const processed = job.phase === 'pool' ? poolStep(db, job) : clusterStep(db, job);
    db.exec('COMMIT');
    return { done: false, processed };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export interface RenameProgress {
  readonly status: string;
  readonly phase: string;
  readonly rowsDone: number;
  readonly oldName: string;
  readonly newName: string;
  readonly updatedAt: number;
}

/** The newest rename of a company, for the card. */
export function renameProgress(db: DatabaseSync, companyKey: string): RenameProgress | null {
  const row = db
    .prepare("SELECT status, phase, rows_done, old_name, new_name, updated_at FROM company_rename_job WHERE company_key = ? AND status <> 'superseded' ORDER BY job_id DESC LIMIT 1")
    .get(companyKey) as unknown as { status: string; phase: string; rows_done: number; old_name: string; new_name: string; updated_at: number } | undefined;
  return row ? { status: row.status, phase: row.phase, rowsDone: row.rows_done, oldName: row.old_name, newName: row.new_name, updatedAt: row.updated_at } : null;
}
