import type { DatabaseSync } from 'node:sqlite';
import type { CurationHooks } from './companyCuration';

/**
 * B817 stage 2: what an admin edit asks the background to do. Everything goes
 * through the database — the HTTP process and the maintenance worker have
 * separate engines and share nothing else.
 */
export function curationQueues(_db: DatabaseSync): CurationHooks {
  return {};
}
