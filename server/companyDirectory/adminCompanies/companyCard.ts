import type { DatabaseSync } from 'node:sqlite';
import {
  loadCompanyLinks,
  loadDirectoryRows,
  type CompanyLink,
  type DirectoryFields,
} from './companyLinks';
import { suspiciousNameReasons } from './nameFlags';

/**
 * B817 stage 1: one company's card: directory fields, its links with states,
 * and up to ten sample vacancies per link. Point lookups by key and source id
 * only, so it is cheap enough for the HTTP handler.
 */
export const CARD_SAMPLES_PER_LINK = 10;

export interface SampleVacancy {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface CardLink extends CompanyLink {
  readonly samples: readonly SampleVacancy[];
}

export interface CompanyCardData {
  readonly company: DirectoryFields & { readonly suspicious: readonly string[] };
  readonly links: readonly CardLink[];
  readonly computedAt: number;
}

interface PoolRow {
  id: string;
  url: string;
}

function titleOf(payload: string | undefined): string {
  if (!payload) return '';
  try {
    const parsed = JSON.parse(payload) as { title?: unknown };
    return typeof parsed.title === 'string' ? parsed.title.slice(0, 200) : '';
  } catch {
    return '';
  }
}

function samplesFor(db: DatabaseSync, sourceId: string): SampleVacancy[] {
  const rows = db
    .prepare(
      `SELECT id, url FROM vacancy_pool_index WHERE source_id = ? AND expired = 0
       ORDER BY observed_ms DESC LIMIT ?`,
    )
    .all(sourceId, CARD_SAMPLES_PER_LINK) as unknown as PoolRow[];
  if (rows.length === 0) return [];
  const payloads = db
    .prepare(`SELECT id, payload FROM vacancy_pool WHERE id IN (${rows.map(() => '?').join(',')})`)
    .all(...rows.map((r) => r.id)) as unknown as { id: string; payload: string }[];
  const byId = new Map(payloads.map((p) => [p.id, p.payload]));
  return rows.map((r) => ({ id: r.id, title: titleOf(byId.get(r.id)), url: r.url }));
}

export class CompanyCard {
  constructor(
    private readonly database: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {}

  /** `null` when the key is not in the directory. */
  read(companyKey: string): CompanyCardData | null {
    const [directory] = loadDirectoryRows(this.database, [companyKey]);
    if (!directory) return null;
    const now = this.now();
    const links = loadCompanyLinks(this.database, [directory], now).get(companyKey) ?? [];
    const withSamples = links.map((link) => ({
      ...link,
      samples: link.sourceId && link.vacancies > 0 ? samplesFor(this.database, link.sourceId) : [],
    }));
    return {
      company: {
        ...directory,
        suspicious: suspiciousNameReasons(directory.name, directory.companyKey),
      },
      links: withSamples,
      computedAt: now,
    };
  }
}
