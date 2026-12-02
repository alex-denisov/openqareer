/**
 * Timers for the sitemap files, mirroring the landing numbers (B535):
 * - Maintenance process: compute and write `catalog_sitemaps` every 30 minutes.
 * - Web server: read those rows and `catalog_listing_history` every 5 minutes
 *   into memory; the HTTP path only ever reads memory.
 */
import { googleIndexingKey } from './googleIndexingSwitch';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteBusyTimeout } from '../data/sqliteBusyTimeout';
import type { OwnerTelegramConfig } from '../notifications/ownerTelegram';
import { admitCardRollout, cardRolloutDailyCap } from './catalogCardRollout';
import { checkIndexCoverage } from './catalogIndexCoverage';
import { heavyRead } from '../maintenance/heavyReads/runHeavyRead';
import { decodeSitemapUrls, type SitemapBuildSummary } from './catalogSitemapWrite';
import { safeMessage } from './safeMessage';
import { CatalogSitemapReader } from './catalogSitemapChanged';
import { labelledTimer } from '../observability/backgroundSteps';
import { nextTurn } from '../data/chunkedRows';
import type { ListingIndexHistory } from './catalogIndexing';
import { listingHistoryKey, readListingHistory } from './catalogListingHistory';
import { createGoogleIndexingNotifier } from './googleIndexing';
import { createIndexNowNotifier } from './indexNow';
import type { SitemapFile } from './sitemapXml';
import {
  ensureMarketReport,
  previousMonth,
  readMarketDashboardExtras,
  readMarketReports,
  refresh2026MarketReports,
} from './marketReport';
import { setMarketDashboardExtras, setMarketReports } from './marketReportSnapshot';

interface SitemapLog {
  info(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

const JOB_FIRST_RUN_MS = 90_000;
const JOB_INTERVAL_MS = 30 * 60_000;
const REFRESH_INTERVAL_MS = 5 * 60_000;

let current: readonly SitemapFile[] | null = null;
let listingHistory: ReadonlyMap<string, ListingIndexHistory> = new Map();

/** Files written by the maintenance process, or null before the first read. */
export function getCatalogSitemaps(): readonly SitemapFile[] | null {
  return current;
}

export function setCatalogSitemaps(next: readonly SitemapFile[] | null): void {
  if (next && next.length > 0) current = next;
}

/** Undefined: the listing was never published, so its path never existed for crawlers. */
export function getListingHistory(place: string, role?: string): ListingIndexHistory | undefined {
  return listingHistory.get(listingHistoryKey(place, role));
}

export function setListingHistory(next: ReadonlyMap<string, ListingIndexHistory>): void {
  listingHistory = next;
}

/** Test seam. */
export function resetCatalogSitemaps(): void {
  current = null;
  listingHistory = new Map();
}

/** Journal fields: the name alone («Error») hid a 12-day outage (24.11). */
export function sitemapFailure(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { errorName: 'UnknownError' };
  const code = (error as { code?: unknown }).code;
  return {
    errorName: error.name,
    ...(typeof code === 'string' ? { errorCode: code } : {}),
    reason: safeMessage(error.message),
  };
}

/** A failed step leaves the set as it is and never stops the sitemap files. */
async function runCardRollout(database: DatabaseSync, log: SitemapLog, now: Date): Promise<void> {
  try {
    const cap = cardRolloutDailyCap(process.env.OPENQAREER_CARD_ROLLOUT_DAILY_CAP);
    const started = Date.now();
    const report = await admitCardRollout(database, now, cap, {
      choose: (quota) =>
        heavyRead(database, 'cardRolloutCandidates', { nowMs: now.getTime(), quota }, log),
    });
    log.info({ ...report, cap, ms: Date.now() - started }, 'catalog-card-rollout');
  } catch (error: unknown) {
    log.error(sitemapFailure(error), 'catalog-card-rollout-failed');
  }
}

/** GEO 09.11 + 27.11: builds finished 2026 months and refreshes current month; failure never stops sitemaps. */
function runMarketReport(database: DatabaseSync, log: SitemapLog, now: Date): void {
  try {
    const started = Date.now();
    const baseWritten = ensureMarketReport(database, now);
    const refreshed = refresh2026MarketReports(database, now);
    if (baseWritten || refreshed > 0)
      log.info(
        { month: previousMonth(now), refreshed, ms: Date.now() - started },
        'market-report-written',
      );
  } catch (error: unknown) {
    log.error(sitemapFailure(error), 'market-report-failed');
  }
}

function logArchive(archive: SitemapBuildSummary['archive'], log: SitemapLog): void {
  if (!archive) return;
  if ('reason' in archive) log.error({ ...archive }, 'catalog-archive-snapshot-failed');
  else log.info({ ...archive }, 'catalog-archive-snapshot');
}

/** Maintenance process only: the listings query groups the whole catalog. */
export function scheduleCatalogSitemapJob(
  database: DatabaseSync,
  log: SitemapLog,
  telegram: OwnerTelegramConfig = {},
): () => void {
  const notifyIndexNow = createIndexNowNotifier(process.env.INDEXNOW_KEY, log);
  const notifyGoogle = createGoogleIndexingNotifier(googleIndexingKey(process.env), log);
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    const started = Date.now();
    try {
      const now = new Date();
      await runCardRollout(database, log, now);
      runMarketReport(database, log, now);
      // B649-3: grouping the catalog held the loop ~40 s; read and written in its own thread.
      const build = await heavyRead(database, 'sitemapsWrite', { nowMs: now.getTime() }, log);
      const { files } = build;
      await checkIndexCoverage({ database, files, telegram, log, now });
      logArchive(build.archive, log);
      const urls = await decodeSitemapUrls(build.urlsJson);
      await notifyIndexNow(database, urls);
      await notifyGoogle(database, urls);
      log.info(
        {
          ms: Date.now() - started,
          files: files.map((file) => `${file.name}:${file.urlCount}`).join(','),
        },
        'catalog-sitemaps-written',
      );
    } catch (error: unknown) {
      log.error({ ...sitemapFailure(error), ms: Date.now() - started }, 'catalog-sitemaps-failed');
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, JOB_FIRST_RUN_MS);
  const every = setInterval(run, JOB_INTERVAL_MS);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

/**
 * Web server: the in-memory set is replaced from a read-only connection. B776: every read is its
 * own turn of the loop (the history is 11 thousand rows, read in portions), and a slow run is
 * never overlapped by the next timer.
 */
export function scheduleCatalogSitemapRefresh(databasePath: string, log: SitemapLog): () => void {
  const sitemaps = new CatalogSitemapReader();
  let running = false;
  const read = async () => {
    if (running) return;
    running = true;
    let database: DatabaseSync | undefined;
    try {
      await nextTurn();
      database = new DatabaseSync(databasePath, { readOnly: true });
      applySqliteBusyTimeout(database);
      setCatalogSitemaps(await sitemaps.readIfChanged(database));
      await nextTurn();
      setListingHistory(await readListingHistory(database));
      await nextTurn();
      setMarketReports(readMarketReports(database));
      setMarketDashboardExtras(await readMarketDashboardExtras(database));
    } catch (error: unknown) {
      log.error(sitemapFailure(error), 'catalog-sitemaps-refresh-failed');
    } finally {
      database?.close();
      running = false;
    }
  };
  const refresh = labelledTimer('web:sitemap-refresh', read, (error) =>
    log.error(sitemapFailure(error), 'catalog-sitemaps-refresh-failed'),
  );
  refresh();
  const every = setInterval(refresh, REFRESH_INTERVAL_MS);
  every.unref();
  return () => clearInterval(every);
}
