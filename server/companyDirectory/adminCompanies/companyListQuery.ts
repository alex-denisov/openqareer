import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { readInWorker } from '../../data/readInWorker';
import { ADMIN_VACANCY_PAGE_BYTE_BUDGET } from '../../vacancies/adminVacancyPage';
import {
  LINK_STATE_CODES,
  PROBLEM_STATES,
  SOURCE_RANK_NONE,
  SOURCE_TYPES,
  stateRank,
  worstState,
  type LinkStateCode,
  type SourceType,
} from './linkState';
import { ensureSummarySchema } from './summarySchema';

/**
 * B817 stage 1: the filtered, sorted, cursor-paged company list. It reads only
 * `company_admin_summary` (in a worker thread), never the pool.
 */
const SOURCE_SORTS = SOURCE_TYPES.flatMap((t) => [t, `${t}_desc`] as const);
export const COMPANY_SORTS = ['vacancies', 'demand', 'checked', ...SOURCE_SORTS] as const;
export type CompanySort = (typeof COMPANY_SORTS)[number];

/** The three views of the list: everything, companies with at least one source, those whose source needs a human. */
export const COMPANY_VIEWS = ['all', 'reviewed', 'problem'] as const;
export type CompanyView = (typeof COMPANY_VIEWS)[number];

export interface CompanyListFilters {
  readonly view?: CompanyView;
  /** `type:status` pairs (status: a link state, `none` or `problem`); all pairs must hold. */
  readonly source?: readonly string[];
  readonly q?: string;
  readonly hasLink?: readonly string[];
  readonly noLink?: readonly string[];
  /** `type:state` pairs, `any` as the type matches every link. */
  readonly linkState?: readonly string[];
  readonly ats?: string;
  readonly addedBy?: string;
  readonly emptyField?: readonly string[];
  readonly suspiciousName?: boolean;
  readonly possibleDuplicate?: boolean;
  readonly hasDemand?: boolean;
  /** B817 stage 4: a link of the company waits for, is in, or has just had a review. */
  readonly inReview?: boolean;
}

export interface CompanyListInput extends CompanyListFilters {
  readonly sort: CompanySort;
  readonly limit: number;
  readonly cursor?: string;
}

export interface SourceCell {
  /** `null` = the company has no link of this type. */
  readonly code: LinkStateCode | null;
  /** `null` while the summary row of the older release has not been recomputed. */
  readonly vacancies: number | null;
}

export interface CompanyListItem {
  readonly sources: Readonly<Record<SourceType, SourceCell>>;
  readonly companyKey: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly vacancies: number;
  readonly demand: number;
  readonly linkTypes: readonly string[];
  readonly linkStates: readonly string[];
  readonly worstState: string | null;
  readonly bestState: string | null;
  readonly emptyFields: readonly string[];
  readonly suspicious: readonly string[];
  readonly possibleDuplicate: boolean;
  readonly lastCheckedAt: number | null;
  readonly computedAt: number;
}

export interface CompanyListPage {
  readonly items: readonly CompanyListItem[];
  readonly nextCursor: string | null;
  /** Matching rows; sent with the first page only. */
  readonly total: number | null;
}

interface SummaryRecord {
  company_key: string;
  name: string;
  aliases: string;
  vacancies: number;
  demand: number;
  link_types: string;
  link_states: string;
  source_vacancies: string;
  worst_state: string | null;
  best_state: string | null;
  empty_fields: string;
  suspicious: string;
  is_duplicate: number;
  last_checked_at: number | null;
  computed_at: number;
  sort_value: number;
}

const SOURCE_SORT_EXPR = Object.fromEntries(
  SOURCE_TYPES.flatMap((t) => [
    [t, { expr: `src_${t}`, desc: false }],
    [`${t}_desc`, { expr: `src_${t}`, desc: true }],
  ]),
) as Readonly<Record<(typeof SOURCE_SORTS)[number], { expr: string; desc: boolean }>>;

const SORT_EXPR: Readonly<Record<CompanySort, { expr: string; desc: boolean }>> = {
  ...SOURCE_SORT_EXPR,
  vacancies: { expr: 'vacancies', desc: true },
  demand: { expr: 'demand', desc: true },
  // Longest unchecked first; never checked is the oldest.
  checked: { expr: 'COALESCE(last_checked_at, 0)', desc: false },
};

const TOKEN = /^[a-z0-9_-]{1,40}$/;

export function encodeListCursor(value: number, key: string): string {
  return Buffer.from(JSON.stringify({ n: value, key }), 'utf8').toString('base64url');
}

export function decodeListCursor(raw: string): { n: number; key: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      n?: unknown;
      key?: unknown;
    };
    if (typeof parsed.n !== 'number' || !Number.isFinite(parsed.n)) return null;
    if (typeof parsed.key !== 'string' || parsed.key.length === 0 || parsed.key.length > 300)
      return null;
    return { n: parsed.n, key: parsed.key };
  } catch {
    return null;
  }
}

function likeEscape(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function listLike(
  column: string,
  tokens: readonly string[],
  negate = false,
): { sql: string; params: SQLInputValue[] }[] {
  return tokens
    .filter((t) => TOKEN.test(t))
    .map((t) => ({
      sql: `${column} ${negate ? 'NOT LIKE' : 'LIKE'} ? ESCAPE '\\'`,
      params: [`%,${likeEscape(t)},%`],
    }));
}

function stateClauses(pairs: readonly string[]): { sql: string; params: SQLInputValue[] }[] {
  return pairs.flatMap((pair) => {
    const [type, state, ...rest] = pair.split(':');
    if (rest.length > 0 || !type || !state || !TOKEN.test(type) || !TOKEN.test(state)) return [];
    const pattern = type === 'any' ? `%:${state},%` : `%,${type}:${state},%`;
    return [{ sql: "link_states LIKE ? ESCAPE '\\'", params: [pattern] }];
  });
}

const SOURCE_COLUMN: Readonly<Record<SourceType, string>> = {
  site: 'src_site',
  ats: 'src_ats',
  hh: 'src_hh',
  linkedin: 'src_linkedin',
};

/** `ats:unreachable` → `src_ats = 3`; `site:none` → `src_site = 11`; `hh:problem` → `src_hh IN (…)`. */
function sourceClauses(pairs: readonly string[]): { sql: string; params: SQLInputValue[] }[] {
  return pairs.flatMap((pair) => {
    const [type, status, ...rest] = pair.split(':');
    const column = SOURCE_COLUMN[type as SourceType];
    if (rest.length > 0 || !column || !status) return [];
    if (status === 'none') return [{ sql: `${column} = ?`, params: [SOURCE_RANK_NONE] }];
    if (status === 'problem') {
      const ranks = PROBLEM_STATES.map(stateRank);
      return [{ sql: `${column} IN (${ranks.map(() => '?').join(',')})`, params: ranks }];
    }
    if (!(LINK_STATE_CODES as readonly string[]).includes(status)) return [];
    return [{ sql: `${column} = ?`, params: [stateRank(status as LinkStateCode)] }];
  });
}

export function buildFilterWhere(f: CompanyListFilters): {
  clauses: string[];
  params: SQLInputValue[];
} {
  const parts: { sql: string; params: SQLInputValue[] }[] = [];
  const q = f.q?.trim().toLowerCase();
  if (q) parts.push({ sql: "search_text LIKE ? ESCAPE '\\'", params: [`%${likeEscape(q)}%`] });
  if (f.view === 'reviewed') parts.push({ sql: 'is_reviewed = 1', params: [] });
  if (f.view === 'problem') parts.push({ sql: 'has_problem = 1', params: [] });
  parts.push(...sourceClauses(f.source ?? []));
  parts.push(...listLike('link_types', f.hasLink ?? []));
  parts.push(...listLike('link_types', f.noLink ?? [], true));
  parts.push(...stateClauses(f.linkState ?? []));
  if (f.ats) parts.push(...listLike('ats_providers', [f.ats.toLowerCase()]));
  if (f.addedBy) parts.push(...listLike('added_by', [f.addedBy]));
  parts.push(...listLike('empty_fields', f.emptyField ?? []));
  if (f.suspiciousName) parts.push({ sql: "suspicious <> ','", params: [] });
  if (f.possibleDuplicate) parts.push({ sql: 'is_duplicate = 1', params: [] });
  if (f.hasDemand) parts.push({ sql: 'demand > 0', params: [] });
  if (f.inReview)
    parts.push({
      sql: "company_key IN (SELECT company_key FROM link_review_queue WHERE state IN ('queued','in_work','done'))",
      params: [],
    });
  return { clauses: parts.map((p) => p.sql), params: parts.flatMap((p) => p.params) };
}

const split = (value: string): string[] => value.split(',').filter(Boolean);

function sourceCells(row: SummaryRecord): Readonly<Record<SourceType, SourceCell>> {
  const states = split(row.link_states).map((pair) => pair.split(':') as [string, string]);
  const counts = new Map(
    split(row.source_vacancies).map((pair) => {
      const [type, n] = pair.split(':');
      return [type, Number(n)] as const;
    }),
  );
  const cell = (type: SourceType): SourceCell => ({
    code: worstState(states.filter(([t]) => t === type).map(([, s]) => s as LinkStateCode)),
    vacancies: counts.get(type) ?? null,
  });
  return { site: cell('site'), ats: cell('ats'), hh: cell('hh'), linkedin: cell('linkedin') };
}

function toItem(row: SummaryRecord): CompanyListItem {
  return {
    sources: sourceCells(row),
    companyKey: row.company_key,
    name: row.name,
    aliases: row.aliases ? row.aliases.split('|') : [],
    vacancies: row.vacancies,
    demand: row.demand,
    linkTypes: split(row.link_types),
    linkStates: split(row.link_states),
    worstState: row.worst_state,
    bestState: row.best_state,
    emptyFields: split(row.empty_fields),
    suspicious: split(row.suspicious),
    possibleDuplicate: row.is_duplicate === 1,
    lastCheckedAt: row.last_checked_at,
    computedAt: row.computed_at,
  };
}

function fitBudget(rows: readonly SummaryRecord[]): {
  items: CompanyListItem[];
  last: SummaryRecord | undefined;
} {
  const items: CompanyListItem[] = [];
  let size = 2;
  for (const row of rows) {
    const item = toItem(row);
    const cost = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
    // The admin proxy cuts bodies near 20 KB (INC-032); one oversized row still goes out so the list advances.
    if (items.length > 0 && size + cost > ADMIN_VACANCY_PAGE_BYTE_BUDGET) break;
    items.push(item);
    size += cost;
  }
  return { items, last: rows[items.length - 1] };
}

export interface CompanyListFreshness {
  readonly companies: number;
  readonly computedAt: number | null;
  readonly reviewed: number;
  readonly problem: number;
  readonly pending: number;
}

export class CompanyListQuery {
  constructor(private readonly database: DatabaseSync) {
    // Idempotent: a read-only worker connection must find the table even before the first summary pass.
    ensureSummarySchema(database);
  }

  async list(input: CompanyListInput): Promise<CompanyListPage> {
    const cursor = input.cursor === undefined ? null : decodeListCursor(input.cursor);
    if (input.cursor !== undefined && !cursor) throw new Error('invalid_cursor');
    const { clauses, params } = buildFilterWhere(input);
    const sort = SORT_EXPR[input.sort];
    const where = [...clauses];
    const pageParams = [...params];
    if (cursor) {
      where.push(
        `(${sort.expr} ${sort.desc ? '<' : '>'} ? OR (${sort.expr} = ? AND company_key > ?))`,
      );
      pageParams.push(cursor.n, cursor.n, cursor.key);
    }
    const sql = `SELECT *, ${sort.expr} AS sort_value FROM company_admin_summary
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY sort_value ${sort.desc ? 'DESC' : 'ASC'}, company_key ASC LIMIT ?`;
    const rows = await readInWorker<SummaryRecord>(this.database, sql, [
      ...pageParams,
      input.limit + 1,
    ]);
    const { items, last } = fitBudget(rows.slice(0, input.limit));
    const hasMore = rows.length > items.length;
    const total = cursor ? null : await this.count(clauses, params);
    return {
      items,
      nextCursor: hasMore && last ? encodeListCursor(last.sort_value, last.company_key) : null,
      total,
    };
  }

  private async count(
    clauses: readonly string[],
    params: readonly SQLInputValue[],
  ): Promise<number> {
    const sql = `SELECT COUNT(*) AS n FROM company_admin_summary ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}`;
    const rows = await readInWorker<{ n: number }>(this.database, sql, params);
    return rows[0]?.n ?? 0;
  }

  /**
   * Companies in the summary, the latest recompute time and the view counters, all from the
   * summary itself. `pending` = rows of an older release not yet rewritten (their source
   * columns are still empty, so filters by source cannot see them).
   */
  async freshness(): Promise<CompanyListFreshness> {
    const rows = await readInWorker<{
      n: number;
      t: number | null;
      reviewed: number | null;
      problem: number | null;
      pending: number | null;
    }>(
      this.database,
      `SELECT COUNT(*) AS n, MAX(computed_at) AS t, SUM(is_reviewed) AS reviewed,
              SUM(has_problem) AS problem, SUM(source_vacancies = '') AS pending
       FROM company_admin_summary`,
    );
    const row = rows[0];
    return {
      companies: row?.n ?? 0,
      computedAt: row?.t ?? null,
      reviewed: row?.reviewed ?? 0,
      problem: row?.problem ?? 0,
      pending: row?.pending ?? 0,
    };
  }
}
