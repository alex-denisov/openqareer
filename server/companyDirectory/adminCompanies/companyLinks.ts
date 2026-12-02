import type { DatabaseSync } from 'node:sqlite';
import {
  describeSourceHealth,
  type SourceObservations,
  type SourcePauseReason,
} from '../../vacancies/sourceHealthVerdict';
import { linkState, type LinkState, type LinkStateInput } from './linkState';

/**
 * B817 stage 1: a company's links as the admin sees them. One row per
 * `company_placement` (priority < 4: site, ATS, LinkedIn) plus the hh.ru
 * reference and a LinkedIn row when the directory knows a page but no source
 * reads it. Sync reads by key lists; the maintenance summary job and the card
 * route share it so both show the same state.
 */
export type LinkType = 'site' | 'ats' | 'linkedin' | 'hh' | 'other';

export interface CompanyLink {
  readonly type: LinkType;
  readonly placementId: string;
  readonly sourceId: string | null;
  readonly url: string | null;
  readonly platform: string | null;
  readonly boardId: string | null;
  readonly state: LinkState;
  readonly vacancies: number;
  readonly lastCheckedAt: number | null;
  readonly lastSuccessAt: number | null;
  readonly nextCheckAt: number | null;
  readonly addedBy: 'auto' | 'admin';
  /** Admin switch: does the crawler read this link (default yes). */
  readonly polled: boolean;
  readonly comment: string | null;
}

export interface DirectoryFields {
  readonly companyKey: string;
  readonly name: string;
  readonly status: string;
  readonly websiteUrl: string | null;
  readonly careersUrl: string | null;
  readonly linkedinUrl: string | null;
  readonly linkedinOrgId: string | null;
  readonly atsProvider: string | null;
  readonly atsSlug: string | null;
  readonly industry: string | null;
  readonly geo: string | null;
  readonly domainGroup: string | null;
}

interface PlacementRecord {
  company_key: string;
  placement_id: string;
  type: string;
  provider: string | null;
  slug: string | null;
  url: string | null;
  source_id: string | null;
  health: string | null;
  last_full_read_at: number | null;
  last_checked_at: number | null;
  added_by: string | null;
  polled: number | null;
  comment: string | null;
}

interface StateRecord {
  source_id: string;
  last_sync_at: string | null;
  last_status: string | null;
  last_error_message: string | null;
  items_active_total: number;
  sync_requested_at: string | null;
  sync_started_at: string | null;
  observations: string | null;
}

const IN = (n: number): string => Array(n).fill('?').join(',');

export function loadDirectoryRows(db: DatabaseSync, keys: readonly string[]): DirectoryFields[] {
  if (keys.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT company_key, company_name, status, website_url, careers_url, linkedin_url, linkedin_org_id,
              ats_provider, ats_slug, industry, geo, domain_group
       FROM company_directory WHERE company_key IN (${IN(keys.length)})`,
    )
    .all(...keys) as unknown as Record<string, string | null>[];
  return rows.map((r) => ({
    companyKey: r.company_key as string,
    name: r.company_name as string,
    status: r.status ?? 'active',
    websiteUrl: r.website_url ?? null,
    careersUrl: r.careers_url ?? null,
    linkedinUrl: r.linkedin_url ?? null,
    linkedinOrgId: r.linkedin_org_id ?? null,
    atsProvider: r.ats_provider ?? null,
    atsSlug: r.ats_slug ?? null,
    industry: r.industry ?? null,
    geo: r.geo ?? null,
    domainGroup: r.domain_group ?? null,
  }));
}

function parseObservations(raw: string | null): SourceObservations | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as SourceObservations)
      : null;
  } catch {
    return null;
  }
}

function pauseOf(observations: SourceObservations | null, now: number): SourcePauseReason | null {
  if (!observations) return null;
  try {
    return describeSourceHealth(observations, { addressStatus: 'not_established' }, now).liveness
      .pausedBecause;
  } catch {
    return null;
  }
}

function nextCheckOf(observations: SourceObservations | null, now: number): number | null {
  const until = observations?.schedule?.retryAfterUntilMs;
  return typeof until === 'number' && until > now ? until : null;
}

function linkTypeOf(record: PlacementRecord): LinkType | null {
  if (record.type === 'employer_site') return 'site';
  if (record.type === 'ats') return 'ats';
  if (record.type === 'linkedin') return 'linkedin';
  if (record.type === 'other') return 'other';
  const id = record.source_id ?? '';
  if (record.type === 'aggregator' && (id === 'hh' || id.startsWith('src-hh-'))) return 'hh';
  return null;
}

/** Vacancies of live pool rows per source: an index range count, like the coverage report. */
export function countVacanciesBySource(
  db: DatabaseSync,
  sourceIds: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  if (sourceIds.length === 0) return counts;
  const rows = db
    .prepare(
      `SELECT source_id, COUNT(*) AS n FROM vacancy_pool_index
       WHERE source_id IN (${IN(sourceIds.length)}) AND expired = 0 GROUP BY source_id`,
    )
    .all(...sourceIds) as unknown as { source_id: string; n: number }[];
  for (const row of rows) counts.set(row.source_id, row.n);
  return counts;
}

function loadStates(db: DatabaseSync, sourceIds: readonly string[]): Map<string, StateRecord> {
  if (sourceIds.length === 0) return new Map();
  const rows = db
    .prepare(
      `SELECT source_id, last_sync_at, last_status, last_error_message, items_active_total,
              sync_requested_at, sync_started_at, observations
       FROM vacancy_source_state WHERE source_id IN (${IN(sourceIds.length)})`,
    )
    .all(...sourceIds) as unknown as StateRecord[];
  return new Map(rows.map((row) => [row.source_id, row]));
}

function buildLink(
  record: PlacementRecord,
  type: LinkType,
  state: StateRecord | undefined,
  vacancies: number,
  now: number,
): CompanyLink {
  const polled = type !== 'hh' && record.source_id !== null && state !== undefined;
  const observations = parseObservations(state?.observations ?? null);
  const status = state?.last_status;
  const input: LinkStateInput = {
    sourceId: polled ? record.source_id : null,
    enabled: record.polled !== 0,
    lastStatus: status === 'healthy' || status === 'degraded' || status === 'error' ? status : null,
    lastErrorMessage: state?.last_error_message ?? null,
    lastSyncAt: state?.last_sync_at ?? null,
    itemsActive: vacancies > 0 ? vacancies : (state?.items_active_total ?? 0),
    syncRequestedAt: state?.sync_requested_at ?? null,
    syncStartedAt: state?.sync_started_at ?? null,
    pausedBecause: pauseOf(observations, now),
    now,
  };
  return {
    type,
    placementId: record.placement_id,
    sourceId: record.source_id,
    url: record.url,
    platform: record.provider,
    boardId: record.slug,
    state: linkState(input),
    vacancies: type === 'hh' ? 0 : vacancies,
    lastCheckedAt: record.last_checked_at ?? null,
    lastSuccessAt: record.last_full_read_at ?? null,
    nextCheckAt: nextCheckOf(observations, now),
    addedBy: record.added_by === 'admin' ? 'admin' : 'auto',
    polled: record.polled !== 0,
    comment: record.comment ?? null,
  };
}

function referenceLinkedin(dir: DirectoryFields, now: number): CompanyLink {
  const reason = dir.linkedinOrgId
    ? 'Источник LinkedIn для этой компании ещё не создан.'
    : 'Для чтения нужен числовой ID организации LinkedIn.';
  return {
    type: 'linkedin',
    placementId: `reference:linkedin:${dir.companyKey}`,
    sourceId: null,
    url: dir.linkedinUrl,
    platform: 'linkedin',
    boardId: dir.linkedinOrgId,
    state: {
      ...linkState({
        sourceId: null,
        enabled: true,
        lastStatus: null,
        lastErrorMessage: null,
        lastSyncAt: null,
        itemsActive: 0,
        syncRequestedAt: null,
        syncStartedAt: null,
        pausedBecause: null,
        now,
      }),
      reason,
      detail: null,
    },
    vacancies: 0,
    lastCheckedAt: null,
    lastSuccessAt: null,
    nextCheckAt: null,
    addedBy: 'auto',
    polled: true,
    comment: null,
  };
}

export function loadCompanyLinks(
  db: DatabaseSync,
  directory: readonly DirectoryFields[],
  now: number,
): Map<string, CompanyLink[]> {
  const keys = directory.map((d) => d.companyKey);
  const result = new Map<string, CompanyLink[]>(keys.map((key) => [key, []]));
  if (keys.length === 0) return result;
  const records = db
    .prepare(
      `SELECT p.company_key, p.placement_id, p.type, p.provider, p.slug, p.url, p.source_id, p.health,
              p.last_full_read_at, p.last_checked_at, a.added_by,
              CASE WHEN w.polled = 0 THEN 0 ELSE a.polled END AS polled, a.comment
       FROM company_placement p LEFT JOIN company_link_admin a ON a.placement_id = p.placement_id
         LEFT JOIN vacancy_source_switch w ON w.source_id = p.source_id
       WHERE p.company_key IN (${IN(keys.length)})
       ORDER BY p.company_key, p.priority, p.placement_id`,
    )
    .all(...keys) as unknown as PlacementRecord[];
  const sourceIds = records.flatMap((r) =>
    r.source_id && r.type !== 'aggregator' ? [r.source_id] : [],
  );
  const states = loadStates(db, sourceIds);
  const counts = countVacanciesBySource(db, sourceIds);
  for (const record of records) {
    const type = linkTypeOf(record);
    if (!type) continue;
    const id = record.source_id;
    const link = buildLink(
      record,
      type,
      id ? states.get(id) : undefined,
      id ? (counts.get(id) ?? 0) : 0,
      now,
    );
    result.get(record.company_key)?.push(link);
  }
  for (const dir of directory) {
    const links = result.get(dir.companyKey) ?? [];
    if ((dir.linkedinUrl || dir.linkedinOrgId) && !links.some((l) => l.type === 'linkedin')) {
      links.push(referenceLinkedin(dir, now));
    }
  }
  return result;
}
