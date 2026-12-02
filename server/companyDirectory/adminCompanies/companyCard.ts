import type { DatabaseSync } from 'node:sqlite';
import {
  loadCompanyLinks,
  loadDirectoryRows,
  type CompanyLink,
  type DirectoryFields,
} from './companyLinks';
import { suspiciousNameReasons } from './nameFlags';
import { renameProgress, type RenameProgress } from '../curation/renameApply';
import { visibilityProgress, type VisibilityProgress } from '../curation/visibilityJobs';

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

export interface CardEdit {
  readonly editId: number;
  readonly kind: string;
  readonly field: string | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly actor: string;
  readonly at: number;
  readonly reverted: boolean;
}

export interface CardCuration {
  readonly rename: RenameProgress | null;
  readonly visibility: VisibilityProgress;
  readonly notes: string | null;
  readonly aliases: readonly string[];
  readonly parentKey: string | null;
  /** B817 stage 3: brand names of this group (shown to candidates under their own name). */
  readonly divisions: readonly string[];
  /** Child companies linked to this one, with their vacancies. */
  readonly children: readonly { readonly key: string; readonly name: string }[];
  readonly edits: readonly CardEdit[];
}

export interface CompanyCardData {
  readonly company: DirectoryFields & { readonly suspicious: readonly string[] };
  readonly curation: CardCuration;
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

const EDIT_LOG_LIMIT = 30;
const SHORT = 300;

function cut(value: string | null): string | null {
  return value === null ? null : value.slice(0, SHORT);
}

/** B817 stage 3: the brand names of a group and the companies linked under it. */
function readGroup(
  db: DatabaseSync,
  key: string,
): { divisions: string[]; children: { key: string; name: string }[] } {
  const divisions = (
    db
      .prepare(
        "SELECT alias FROM company_alias WHERE company_key = ? AND origin = 'division' ORDER BY alias",
      )
      .all(key) as unknown as { alias: string }[]
  ).map((r) => r.alias);
  const children = db
    .prepare(
      'SELECT cp.company_key AS key, d.company_name AS name FROM company_parent cp JOIN company_directory d ON d.company_key = cp.company_key WHERE cp.parent_key = ? ORDER BY d.company_name LIMIT 50',
    )
    .all(key) as unknown as { key: string; name: string }[];
  return { divisions, children };
}

/** Notes, aliases, parent and the latest edits; link rows carry JSON snapshots, so they are cut. */
export function readCuration(db: DatabaseSync, key: string): CardCuration {
  const notes =
    (
      db.prepare('SELECT notes AS v FROM company_directory WHERE company_key = ?').get(key) as
        { v: string | null } | undefined
    )?.v ?? null;
  const aliases = (
    db
      .prepare('SELECT alias FROM company_alias WHERE company_key = ? ORDER BY alias')
      .all(key) as unknown as { alias: string }[]
  ).map((r) => r.alias);
  const parent =
    (
      db.prepare('SELECT parent_key AS v FROM company_parent WHERE company_key = ?').get(key) as
        { v: string } | undefined
    )?.v ?? null;
  const { divisions, children } = readGroup(db, key);
  const rows = db
    .prepare(
      'SELECT edit_id, kind, field, before_value, after_value, actor, created_at, reverted_at FROM company_edit_log WHERE company_key = ? ORDER BY edit_id DESC LIMIT ?',
    )
    .all(key, EDIT_LOG_LIMIT) as unknown as Record<string, string | number | null>[];
  const edits = rows.map((r) => ({
    editId: Number(r.edit_id),
    kind: String(r.kind),
    field: (r.field as string | null) ?? null,
    before: String(r.kind).startsWith('link_') ? null : cut(r.before_value as string | null),
    after: String(r.kind).startsWith('link_') ? null : cut(r.after_value as string | null),
    actor: String(r.actor),
    at: Number(r.created_at),
    reverted: r.reverted_at !== null,
  }));
  return {
    notes,
    aliases,
    parentKey: parent,
    divisions,
    children,
    edits,
    rename: renameProgress(db, key),
    visibility: visibilityProgress(db, key),
  };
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
      curation: readCuration(this.database, companyKey),
      links: withSamples,
      computedAt: now,
    };
  }
}
