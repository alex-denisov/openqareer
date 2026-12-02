import { DatabaseSync } from 'node:sqlite';

/**
 * B817 stage 2: sources the admin switched off, or that belong to a hidden
 * company. The state lives in the database because the HTTP process and the
 * maintenance worker have separate engines; the worker re-reads it often.
 */
const SWITCHED_OFF_SQL = `
  SELECT source_id FROM vacancy_source_switch WHERE polled = 0
  UNION
  SELECT p.source_id FROM company_link_admin a JOIN company_placement p ON p.placement_id = a.placement_id
    WHERE a.polled = 0 AND p.source_id IS NOT NULL
  UNION
  SELECT p.source_id FROM company_placement p JOIN company_directory d ON d.company_key = p.company_key
    WHERE d.status = 'hidden' AND p.source_id IS NOT NULL
  UNION
  SELECT 'src-company-site-' || company_key FROM company_directory WHERE status = 'hidden'
  UNION
  SELECT 'src-company-li-' || company_key FROM company_directory WHERE status = 'hidden'`;

/** Throws when the read fails: the caller keeps the last good set instead of treating a lock as «nothing is off». */
export function readSwitchedOffSources(path: string): ReadonlySet<string> {
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(path, { readOnly: true });
    const rows = database.prepare(SWITCHED_OFF_SQL).all() as unknown as { source_id: string }[];
    return new Set(rows.map((row) => row.source_id));
  } finally {
    database?.close();
  }
}

export const SWITCH_CACHE_MS = 30_000;

/** Cached view: one small read per 30 s, not per source per wave. */
export class SwitchedOffCache {
  private ids: ReadonlySet<string> = new Set();
  private readAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly read: () => ReadonlySet<string>,
    private readonly now: () => number = Date.now,
  ) {}

  has(sourceId: string): boolean {
    const at = this.now();
    if (at - this.readAt >= SWITCH_CACHE_MS) {
      try {
        this.ids = this.read();
      } catch {
        // Keep the last good set; retry on the next call after a short pause.
      }
      this.readAt = at;
    }
    return this.ids.has(sourceId);
  }
}
