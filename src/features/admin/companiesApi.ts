import { apiFetch, readData } from '../coach/apiClient';

/** B817 stage 1: GET /api/v1/admin/directory/companies{,/:companyKey}. */
export const COMPANIES_PAGE_SIZE = 50;

export const LINK_TYPES = ['site', 'ats', 'linkedin', 'hh', 'other'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export const EMPTY_FIELD_KEYS = [
  'website',
  'careers',
  'ats',
  'linkedin_id',
  'industry',
  'countries',
] as const;
export const COMPANY_SORT_KEYS = ['vacancies', 'demand', 'checked'] as const;
export type CompanySortKey = (typeof COMPANY_SORT_KEYS)[number];

export const LINK_STATE_CODES = [
  'waiting',
  'checking',
  'working',
  'empty',
  'unparsed',
  'unreachable',
  'closed',
  'paused',
  'disabled',
  'not_polled',
] as const;
export type LinkStateCode = (typeof LINK_STATE_CODES)[number];

export interface CompanyListFilters {
  readonly q: string;
  readonly linkType: LinkType | '';
  readonly linkMode: 'any' | 'has' | 'none' | 'state';
  readonly linkState: LinkStateCode | '';
  readonly ats: string;
  readonly emptyField: string;
  readonly suspiciousName: boolean;
  readonly possibleDuplicate: boolean;
  readonly hasDemand: boolean;
  readonly sort: CompanySortKey;
}

export const EMPTY_FILTERS: CompanyListFilters = {
  q: '',
  linkType: '',
  linkMode: 'any',
  linkState: '',
  ats: '',
  emptyField: '',
  suspiciousName: false,
  possibleDuplicate: false,
  hasDemand: false,
  sort: 'vacancies',
};

export interface CompanyListItem {
  readonly companyKey: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly vacancies: number;
  readonly demand: number;
  readonly linkTypes: readonly string[];
  readonly linkStates: readonly string[];
  readonly worstState: LinkStateCode | null;
  readonly bestState: LinkStateCode | null;
  readonly emptyFields: readonly string[];
  readonly suspicious: readonly string[];
  readonly possibleDuplicate: boolean;
  readonly lastCheckedAt: number | null;
  readonly computedAt: number;
}

export interface CompanyListPage {
  readonly items: readonly CompanyListItem[];
  readonly nextCursor: string | null;
  readonly total: number | null;
  readonly freshness: { companies: number; computedAt: number | null } | null;
}

export interface SampleVacancy {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface CardLink {
  readonly type: LinkType;
  readonly placementId: string;
  readonly sourceId: string | null;
  readonly url: string | null;
  readonly platform: string | null;
  readonly boardId: string | null;
  readonly state: {
    code: LinkStateCode;
    label: string;
    reason: string | null;
    detail: string | null;
  };
  readonly vacancies: number;
  readonly lastCheckedAt: number | null;
  readonly lastSuccessAt: number | null;
  readonly nextCheckAt: number | null;
  readonly addedBy: string;
  readonly samples: readonly SampleVacancy[];
}

export interface CompanyCardData {
  readonly company: {
    readonly companyKey: string;
    readonly name: string;
    readonly status: string;
    readonly websiteUrl: string | null;
    readonly careersUrl: string | null;
    readonly linkedinUrl: string | null;
    readonly linkedinOrgId: string | null;
    readonly industry: string | null;
    readonly geo: string | null;
    readonly domainGroup: string | null;
    readonly suspicious: readonly string[];
  };
  readonly links: readonly CardLink[];
  readonly computedAt: number;
}

/** Pure: filters → query string (without the cursor). */
export function filtersToParams(filters: CompanyListFilters): URLSearchParams {
  const params = new URLSearchParams({ limit: String(COMPANIES_PAGE_SIZE), sort: filters.sort });
  const q = filters.q.trim();
  if (q) params.set('q', q);
  if (filters.linkType && filters.linkMode === 'has') params.set('hasLink', filters.linkType);
  if (filters.linkType && filters.linkMode === 'none') params.set('noLink', filters.linkType);
  if (filters.linkMode === 'state' && filters.linkState) {
    params.set('linkState', `${filters.linkType || 'any'}:${filters.linkState}`);
  }
  const ats = filters.ats.trim().toLowerCase();
  if (ats) params.set('ats', ats);
  if (filters.emptyField) params.set('emptyField', filters.emptyField);
  if (filters.suspiciousName) params.set('suspiciousName', '1');
  if (filters.possibleDuplicate) params.set('possibleDuplicate', '1');
  if (filters.hasDemand) params.set('hasDemand', '1');
  return params;
}

export async function getCompanies(
  input: { filters: CompanyListFilters; cursor: string | null },
  signal?: AbortSignal,
): Promise<CompanyListPage> {
  const params = filtersToParams(input.filters);
  if (input.cursor) params.set('cursor', input.cursor);
  const response = await apiFetch(
    `/api/v1/admin/directory/companies?${params.toString()}`,
    signal ? { signal } : {},
  );
  return readData<CompanyListPage>(response);
}

export async function getCompanyCard(
  companyKey: string,
  signal?: AbortSignal,
): Promise<CompanyCardData> {
  const response = await apiFetch(
    `/api/v1/admin/directory/companies/${encodeURIComponent(companyKey)}`,
    signal ? { signal } : {},
  );
  return readData<CompanyCardData>(response);
}
