import type { DatabaseSync } from 'node:sqlite';
import type { CurationHooks } from './companyCuration';

/**
 * B817 stage 2: what an admin edit asks the background to do. Everything goes
 * through the database — the HTTP process and the maintenance worker have
 * separate engines and share nothing else.
 */
function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

/** The existing manual-read queue: the worker reads the source on its next pass, outside the daily batches. */
export function requestSourceRead(db: DatabaseSync, sourceId: string, atIso: string): void {
  if (!tableExists(db, 'vacancy_source_state')) return;
  db.prepare(
    `INSERT INTO vacancy_source_state (source_id, sync_requested_at) VALUES (?, ?)
     ON CONFLICT(source_id) DO UPDATE SET sync_requested_at = excluded.sync_requested_at, sync_started_at = NULL`,
  ).run(sourceId, atIso);
}

export function curationQueues(db: DatabaseSync, now: () => number = Date.now): CurationHooks {
  return {
    linkChanged: (_key, link, polled) => {
      if (polled && link.sourceId) requestSourceRead(db, link.sourceId, new Date(now()).toISOString());
    },
  };
}
