import {
  PROBLEM_STATES,
  SOURCE_RANK_NONE,
  SOURCE_TYPES,
  bestState,
  stateRank,
  worstState,
  type SourceType,
} from './linkState';
import type { CompanyLink, DirectoryFields } from './companyLinks';
import { duplicateKeyOf, suspiciousNameReasons } from './nameFlags';

/** B817 stage 1: the pure part of the summary job: directory fields + links → one row. */
export const EMPTY_FIELDS = [
  'website',
  'careers',
  'ats',
  'linkedin_id',
  'industry',
  'countries',
] as const;
export type EmptyField = (typeof EMPTY_FIELDS)[number];

export interface SummaryRow {
  readonly companyKey: string;
  readonly name: string;
  readonly nameKey: string;
  readonly aliases: string;
  readonly searchText: string;
  readonly vacancies: number;
  readonly demand: number;
  readonly linkTypes: string;
  readonly linkStates: string;
  readonly atsProviders: string;
  readonly worstState: string | null;
  readonly bestState: string | null;
  readonly emptyFields: string;
  readonly suspicious: string;
  readonly addedBy: string;
  readonly lastCheckedAt: number | null;
  readonly computedAt: number;
  /** B817 stage 3b: worst-state rank per source (see `stateRank`), `,site:12,ats:0,` vacancies, view flags. */
  readonly sourceRanks: Readonly<Record<SourceType, number>>;
  readonly sourceVacancies: string;
  readonly isReviewed: boolean;
  readonly hasProblem: boolean;
}

const wrap = (items: readonly string[]): string =>
  items.length === 0 ? ',' : `,${[...new Set(items)].join(',')},`;
const blank = (value: string | null): boolean => value === null || value.trim() === '';

function emptyFieldsOf(dir: DirectoryFields, links: readonly CompanyLink[]): EmptyField[] {
  const missing: EmptyField[] = [];
  if (blank(dir.websiteUrl)) missing.push('website');
  if (blank(dir.careersUrl) && !links.some((l) => l.type === 'site' && l.url))
    missing.push('careers');
  if ((blank(dir.atsProvider) || blank(dir.atsSlug)) && !links.some((l) => l.type === 'ats'))
    missing.push('ats');
  if (blank(dir.linkedinOrgId)) missing.push('linkedin_id');
  if (blank(dir.industry)) missing.push('industry');
  if (blank(dir.geo)) missing.push('countries');
  return missing;
}

function sourceCells(links: readonly CompanyLink[]) {
  const ranks = {} as Record<SourceType, number>;
  const vacancies: string[] = [];
  let reviewed = false;
  let problem = false;
  for (const type of SOURCE_TYPES) {
    const own = links.filter((l) => l.type === type);
    const worst = worstState(own.map((l) => l.state.code));
    ranks[type] = worst ? stateRank(worst) : SOURCE_RANK_NONE;
    vacancies.push(`${type}:${own.reduce((sum, l) => sum + l.vacancies, 0)}`);
    reviewed ||= own.length > 0;
    problem ||= own.some((l) => PROBLEM_STATES.includes(l.state.code));
  }
  return { ranks, vacancies: wrap(vacancies), reviewed, problem };
}

/** Search terms of an address: the host and the whole address without the scheme, so a pasted link finds its company. */
function addressTerms(url: string | null): string[] {
  if (!url) return [];
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const full = `${host}${parsed.pathname}${parsed.search}`.replace(/\/$/, '').toLowerCase();
    return full === host ? [host] : [host, full];
  } catch {
    return [];
  }
}

export function buildSummaryRow(
  dir: DirectoryFields,
  links: readonly CompanyLink[],
  extra: { readonly boardlessVacancies: number; readonly demand: number; readonly now: number },
): SummaryRow {
  const states = links.map((l) => l.state.code);
  const checked = links.map((l) => l.lastCheckedAt).filter((t): t is number => t !== null);
  const providers = links.flatMap((l) => (l.type === 'ats' && l.platform ? [l.platform] : []));
  const addresses = [dir.websiteUrl, dir.careersUrl, ...links.map((l) => l.url)].flatMap(
    addressTerms,
  );
  const cells = sourceCells(links);
  return {
    companyKey: dir.companyKey,
    name: dir.name,
    nameKey: duplicateKeyOf(dir.name),
    aliases: '',
    searchText: [dir.name, dir.companyKey, ...addresses].join(' ').toLowerCase(),
    vacancies: links.reduce((sum, l) => sum + l.vacancies, 0) + extra.boardlessVacancies,
    demand: extra.demand,
    linkTypes: wrap(links.map((l) => l.type)),
    linkStates: wrap(links.map((l) => `${l.type}:${l.state.code}`)),
    atsProviders: wrap([...providers, ...(dir.atsProvider ? [dir.atsProvider] : [])]),
    worstState: worstState(states),
    bestState: bestState(states),
    emptyFields: wrap(emptyFieldsOf(dir, links)),
    suspicious: wrap(suspiciousNameReasons(dir.name, dir.companyKey)),
    addedBy: wrap(links.map((l) => l.addedBy)),
    lastCheckedAt: checked.length > 0 ? Math.max(...checked) : null,
    computedAt: extra.now,
    sourceRanks: cells.ranks,
    sourceVacancies: cells.vacancies,
    isReviewed: cells.reviewed,
    hasProblem: cells.problem,
  };
}
