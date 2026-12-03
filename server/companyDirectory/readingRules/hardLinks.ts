import type { DatabaseSync } from 'node:sqlite';
import { AUTO_RETRY_MS, enqueueReview } from './reviewStore';

/**
 * B817 stage 4: links the agent should look at without being asked: the page
 * opens, but the crawler gets no vacancies out of it (empty, not parsed, or
 * unreadable content). Network failures and closed pages are not here: those
 * are not a reading problem.
 */
export const AUTO_ENQUEUE_BATCH = 10;

const HARD_LINKS = `
  SELECT p.source_id AS source_id, p.company_key AS company_key
  FROM company_placement p
  JOIN company_directory d ON d.company_key = p.company_key AND d.status = 'active'
  JOIN vacancy_source_state s ON s.source_id = p.source_id
  LEFT JOIN link_review_queue q ON q.source_id = p.source_id
  LEFT JOIN vacancy_source_switch w ON w.source_id = p.source_id
  WHERE p.type IN ('employer_site', 'other') AND p.source_id IS NOT NULL AND p.url IS NOT NULL
    AND q.source_id IS NULL AND COALESCE(w.polled, 1) = 1
    AND (s.last_error_message LIKE 'corporate_source_quality_failed%'
      OR s.last_error_message LIKE 'vacancy_source_payload_unreadable%'
      OR (s.last_status = 'healthy' AND s.items_active_total = 0 AND s.last_sync_at IS NOT NULL))
  LIMIT ?`;

export function enqueueHardLinks(
  db: DatabaseSync,
  now: number,
  batch = AUTO_ENQUEUE_BATCH,
): number {
  const rows = db.prepare(HARD_LINKS).all(batch) as { source_id: string; company_key: string }[];
  for (const row of rows) {
    enqueueReview(db, {
      sourceId: row.source_id,
      companyKey: row.company_key,
      origin: 'auto',
      comment: 'Страница открывается, но вакансий из неё не получено.',
      now,
    });
  }
  // A link the agent gave up on is tried again after a long pause, never at once.
  const stale = db
    .prepare(
      "SELECT source_id, company_key FROM link_review_queue WHERE state = 'failed' AND origin = 'auto' AND updated_at < ? LIMIT ?",
    )
    .all(now - AUTO_RETRY_MS, batch) as { source_id: string; company_key: string }[];
  for (const row of stale) {
    enqueueReview(db, {
      sourceId: row.source_id,
      companyKey: row.company_key,
      origin: 'auto',
      comment: 'Повторная попытка через две недели.',
      now,
    });
  }
  return rows.length + stale.length;
}
