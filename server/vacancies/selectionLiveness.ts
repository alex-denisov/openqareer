import type { DatabaseSync } from 'node:sqlite';
import { readInWorker } from '../data/readInWorker';

/**
 * B797 — сверка живости верха подборок. Прочитанный текст hh больше не запрашивался, поэтому
 * архивная вакансия оставалась в подборке до конца окна в 30 дней (аудит 25.11: 33 из 113).
 * Список подборки пишет сюда свой верх, воркер обслуживания перечитывает карточки понемногу.
 */
export const SELECTION_LIVENESS_TABLE = `
CREATE TABLE IF NOT EXISTS selection_liveness (
  vacancy_id TEXT PRIMARY KEY,
  rank INTEGER NOT NULL,
  requested_ms INTEGER NOT NULL,
  checked_ms INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS selection_liveness_tried (
  vacancy_id TEXT PRIMARY KEY,
  tried_ms INTEGER NOT NULL
) STRICT;
`;

const HH_ID_PREFIX = 'src-hh-search:';
const HOUR_MS = 60 * 60 * 1_000;
/** Мест подборки в одной полосе очереди: верхняя полоса сверяется раньше нижних. */
const RANK_BAND = 50;
/** Верх одной подборки. */
export const SELECTION_LIVENESS_TOP = 200;
/** Записей в одном запросе: строки верха и остальные записи их склеек. */
const LIVENESS_REQUEST_MAX = SELECTION_LIVENESS_TOP * 5;
/** Строка, записанная недавно, повторно не пишется: чтение списка почти всегда обходится чтением. */
export const LIVENESS_REQUEST_FRESH_MS = 3 * 24 * HOUR_MS;
/** Подборка, которую не открывали дольше, больше не сверяется. */
export const LIVENESS_REQUEST_TTL_MS = 14 * 24 * HOUR_MS;
/** Одна вакансия перечитывается не чаще. */
export const LIVENESS_RECHECK_MS = 24 * HOUR_MS;
/** Площадка не ответила о вакансии: она не сверена, следующая попытка такта — через час. */
export const LIVENESS_RETRY_MS = HOUR_MS;
/**
 * Карточек hh и столько же с других площадок за такт (раз в минуту) через общий темп загрузчика hh: верх подборки — за 8 минут
 * (по 5 за такт — 40 минут, прод 25.11). Суточный расход держит `LIVENESS_RECHECK_MS`.
 */
export const LIVENESS_PER_TICK = 25;
/** LinkedIn за такт: гостевой бюджет общий с обходом (900 запросов в час, B622). */
export const LINKEDIN_LIVENESS_PER_TICK = 5;

export function requestSelectionLiveness(
  database: DatabaseSync,
  ids: readonly string[],
  nowMs: number,
): void {
  const top = [...new Set(ids)].slice(0, LIVENESS_REQUEST_MAX);
  if (top.length === 0) return;
  const fresh = new Set(
    (
      database
        .prepare(
          `SELECT vacancy_id AS id FROM selection_liveness
            WHERE requested_ms >= ? AND vacancy_id IN (SELECT value FROM json_each(?))`,
        )
        .all(nowMs - LIVENESS_REQUEST_FRESH_MS, JSON.stringify(top)) as Array<{ id: string }>
    ).map((row) => row.id),
  );
  const rows = top.map((id, rank) => ({ id, rank })).filter((row) => !fresh.has(row.id));
  if (rows.length === 0) return;
  database
    .prepare(
      `INSERT INTO selection_liveness (vacancy_id, rank, requested_ms)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.rank'), ?2 FROM json_each(?1)
        WHERE true
       ON CONFLICT(vacancy_id) DO UPDATE SET rank = min(rank, excluded.rank),
         requested_ms = excluded.requested_ms`,
    )
    .run(JSON.stringify(rows), nowMs);
}

/**
 * Сверенные и снятые с площадки: индекс уже без них, а снимок подборки — ещё нет. `CROSS JOIN`
 * закрепляет обход от короткой очереди: сам планировщик обходил весь пул (прод 25.11: 119 с против 11 мс).
 */
const CLOSED_SELECTION_SQL = `SELECT q.vacancy_id AS id FROM selection_liveness q
         CROSS JOIN vacancy_pool_index i ON i.id = q.vacancy_id AND i.expired = 1`;

export function closedSelection(database: DatabaseSync): ReadonlySet<string> {
  const rows = database.prepare(CLOSED_SELECTION_SQL).all() as Array<{ id: string }>;
  return new Set(rows.map((row) => row.id));
}

/** B702: то же чтение в своём потоке — на веб-потоке оно стоило до 2,7 с при холодном диске. */
export async function closedSelectionOffLoop(database: DatabaseSync): Promise<ReadonlySet<string>> {
  const rows = await readInWorker<{ id: string }>(database, CLOSED_SELECTION_SQL);
  return new Set(rows.map((row) => row.id));
}

/** Сверена за последние сутки. */
export function recentlyChecked(database: DatabaseSync, id: string, nowMs: number): boolean {
  const row = database
    .prepare('SELECT 1 FROM selection_liveness WHERE vacancy_id = ? AND checked_ms >= ?')
    .get(id, nowMs - LIVENESS_RECHECK_MS);
  return row !== undefined;
}

/** Отказ hh и паузу LinkedIn получают все их строки; прочие площадки отвечают каждая за себя. */
function platformOf(id: string): string {
  if (id.startsWith(HH_ID_PREFIX)) return 'hh';
  return id.includes('linkedin') || id.startsWith('src-company-li-') ? 'linkedin' : id;
}

/** Очередь делится по площадкам: у hh, у остальных и у LinkedIn свои строки такта. */
const PLATFORM_SQL = `CASE WHEN q.vacancy_id LIKE '${HH_ID_PREFIX}%' THEN 'hh'
  WHEN q.vacancy_id LIKE '%linkedin%' OR q.vacancy_id LIKE 'src-company-li-%' THEN 'linkedin'
  ELSE 'other' END`;

/**
 * Сначала верх подборки; внутри полосы — ни разу не сверенные по месту, потом самые давние сверки
 * и попытки. У hh и остальных
 * площадок свои `limit` строк: отказ hh не занимает весь такт его же строками. LinkedIn идёт последним
 * и не больше своей доли: слот его бюджета приходится ждать.
 */
export function dueSelectionLiveness(
  database: DatabaseSync,
  limit: number,
  nowMs: number,
): string[] {
  const read = database.prepare(
    `SELECT q.vacancy_id AS id FROM selection_liveness q
       CROSS JOIN vacancy_pool_index i ON i.id = q.vacancy_id AND i.expired = 0
       LEFT JOIN selection_liveness_tried t ON t.vacancy_id = q.vacancy_id
      WHERE q.requested_ms >= ? AND q.checked_ms < ?
        AND coalesce(t.tried_ms, 0) < ?
        AND ${PLATFORM_SQL} = ?
      ORDER BY q.rank / ${RANK_BAND}, max(q.checked_ms, coalesce(t.tried_ms, 0)), q.rank LIMIT ?`,
  );
  const shares = [
    ['hh', limit],
    ['other', limit],
    ['linkedin', Math.min(limit, LINKEDIN_LIVENESS_PER_TICK)],
  ] as const;
  return shares.flatMap(([platform, share]) =>
    (
      read.all(
        nowMs - LIVENESS_REQUEST_TTL_MS,
        nowMs - LIVENESS_RECHECK_MS,
        nowMs - LIVENESS_RETRY_MS,
        platform,
        share,
      ) as Array<{
        id: string;
      }>
    ).map((row) => row.id),
  );
}

/** Запоминает попытку; записи, выпавшие из очереди по сроку, из таблицы уходят. */
export function markSelectionLivenessTried(
  database: DatabaseSync,
  id: string,
  nowMs: number,
): void {
  database
    .prepare(
      `INSERT INTO selection_liveness_tried (vacancy_id, tried_ms) VALUES (?, ?)
       ON CONFLICT(vacancy_id) DO UPDATE SET tried_ms = excluded.tried_ms`,
    )
    .run(id, nowMs);
  database
    .prepare('DELETE FROM selection_liveness_tried WHERE tried_ms < ?')
    .run(nowMs - LIVENESS_REQUEST_TTL_MS);
}

export function markSelectionLivenessChecked(
  database: DatabaseSync,
  id: string,
  nowMs: number,
): void {
  database
    .prepare(
      `INSERT INTO selection_liveness (vacancy_id, rank, requested_ms, checked_ms)
       VALUES (?1, ?2, ?3, ?3)
       ON CONFLICT(vacancy_id) DO UPDATE SET checked_ms = excluded.checked_ms`,
    )
    .run(id, SELECTION_LIVENESS_TOP, nowMs);
  database.prepare('DELETE FROM selection_liveness_tried WHERE vacancy_id = ?').run(id);
}

export interface SelectionLivenessReport {
  readonly checked: number;
  readonly gone: number;
  readonly open: number;
  readonly unknown: number;
  /** Площадка отказала: остальные её строки этого такта не читаются и повторятся, другие идут. */
  readonly blocked?: true;
}

export interface SelectionLivenessSteps {
  due(limit: number): readonly string[];
  check(id: string): Promise<'open' | 'gone' | 'unknown' | 'blocked'>;
  retire(id: string): void;
  markChecked(id: string): void;
  /** Ответа о вакансии нет: запомнить попытку, не отмечая сверенной. */
  markTried(id: string): void;
  stopped(): boolean;
}

export async function runSelectionLiveness(
  steps: SelectionLivenessSteps,
): Promise<SelectionLivenessReport> {
  const counts = { gone: 0, open: 0, unknown: 0 };
  const blocked = new Set<string>();
  const report = () => ({ checked: counts.gone + counts.open + counts.unknown, ...counts });
  for (const id of steps.due(LIVENESS_PER_TICK)) {
    if (steps.stopped()) break;
    const platform = platformOf(id);
    if (blocked.has(platform)) continue;
    const verdict = await steps.check(id);
    if (verdict === 'blocked') {
      blocked.add(platform);
      continue;
    }
    if (verdict === 'gone') steps.retire(id);
    counts[verdict] += 1;
    if (verdict === 'unknown') steps.markTried(id);
    else steps.markChecked(id);
  }
  return blocked.size > 0 ? { ...report(), blocked: true } : report();
}
