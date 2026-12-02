import { DatabaseSync } from 'node:sqlite';
import { ATS_PROVIDERS, type AtsProvider } from './atsBoardAdapters';
import { atsBoardSource } from './atsBoardSources';
import type { RegisteredVacancySource } from './defaultVacancySources';

/**
 * B817 stage 2: links the admin added. The maintenance worker loads them by
 * source id when a read is requested (no restart) and at start for the
 * periodic reads. A switched-off link or a hidden company is never loaded.
 */
const SITE_REFRESH_MINUTES = 720;
const KNOWN_PROVIDERS = new Set<string>(ATS_PROVIDERS.map((p) => p.provider));

interface AdminLinkRow {
  readonly company_key: string;
  readonly company_name: string;
  readonly type: string;
  readonly provider: string | null;
  readonly slug: string | null;
  readonly url: string | null;
  readonly source_id: string;
}

const SELECT = `SELECT p.company_key, d.company_name, p.type, p.provider, p.slug, p.url, p.source_id
  FROM company_placement p
  JOIN company_directory d ON d.company_key = p.company_key
  JOIN company_link_admin a ON a.placement_id = p.placement_id
  WHERE p.discovered_by = 'admin' AND p.source_id IS NOT NULL AND a.polled = 1
    AND d.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM vacancy_source_switch w WHERE w.source_id = p.source_id AND w.polled = 0)`;

function toSource(row: AdminLinkRow): RegisteredVacancySource | undefined {
  if (row.type === 'ats' && row.provider && row.slug && KNOWN_PROVIDERS.has(row.provider)) {
    const source = atsBoardSource({
      company: row.company_name,
      provider: row.provider as AtsProvider,
      board: row.slug,
      jobs: 0,
      observedAt: '',
      lists: ['admin'],
    });
    return source.enabled ? { ...source, channelTier: 2, companyKey: row.company_key } : undefined;
  }
  if ((row.type === 'employer_site' || row.type === 'other') && row.url) {
    return {
      id: row.source_id,
      name: row.company_name,
      type: 'career_site',
      accessClass: 'open_web',
      market: 'Вакансии на сайте компании (ссылка администратора)',
      addressStatus: 'live',
      enabled: true,
      targetUrl: row.url,
      refreshIntervalMinutes: SITE_REFRESH_MINUTES,
      itemsFoundTotal: 0,
      itemsActiveTotal: 0,
      channelTier: 1,
      companyKey: row.company_key,
    };
  }
  return undefined;
}

function tablesExist(db: DatabaseSync): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'
         AND name IN ('company_placement', 'company_directory', 'company_link_admin', 'vacancy_source_switch')`,
    )
    .get() as { n: number };
  return row.n === 4;
}

/** One admin link by source id; `undefined` for anything else. */
export function readAdminRequestedSource(
  path: string,
  sourceId: string,
): RegisteredVacancySource | undefined {
  if (!sourceId.startsWith('ats-') && !sourceId.startsWith('src-admin-')) return undefined;
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    if (!tablesExist(database)) return undefined;
    const row = database.prepare(`${SELECT} AND p.source_id = ?`).get(sourceId) as unknown as
      AdminLinkRow | undefined;
    return row ? toSource(row) : undefined;
  } finally {
    database.close();
  }
}

/** All enabled admin links, for the registry built at start. */
export function readAdminSources(database: DatabaseSync): readonly RegisteredVacancySource[] {
  if (!tablesExist(database)) return [];
  const rows = database
    .prepare(`${SELECT} ORDER BY p.source_id LIMIT 5000`)
    .all() as unknown as AdminLinkRow[];
  return rows.flatMap((row) => toSource(row) ?? []);
}
