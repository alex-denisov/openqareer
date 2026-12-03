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
/** The four sources a company is judged by (`other` links exist but are not a column). */
export const SOURCE_TYPES = ['site', 'ats', 'hh', 'linkedin'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const COMPANY_VIEWS = ['all', 'reviewed', 'problem'] as const;
export type CompanyView = (typeof COMPANY_VIEWS)[number];
export const COMPANY_SORT_KEYS = [
  'vacancies',
  'demand',
  'checked',
  ...SOURCE_TYPES.flatMap((t) => [t, `${t}_desc`] as const),
] as const;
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

/** One source in a filter: a link state, no link, or any state that needs a human; '' = no filter. */
export type SourceStatus = LinkStateCode | 'none' | 'problem';
export type SourceFilters = Readonly<Record<SourceType, SourceStatus | ''>>;
export const NO_SOURCE_FILTERS: SourceFilters = { site: '', ats: '', hh: '', linkedin: '' };

export interface CompanyListFilters {
  readonly q: string;
  readonly view: CompanyView;
  readonly sources: SourceFilters;
  readonly ats: string;
  readonly emptyField: string;
  readonly suspiciousName: boolean;
  readonly possibleDuplicate: boolean;
  readonly hasDemand: boolean;
  readonly inReview: boolean;
  readonly sort: CompanySortKey;
}

export const EMPTY_FILTERS: CompanyListFilters = {
  q: '',
  view: 'all',
  sources: NO_SOURCE_FILTERS,
  ats: '',
  emptyField: '',
  suspiciousName: false,
  possibleDuplicate: false,
  hasDemand: false,
  inReview: false,
  sort: 'vacancies',
};

export interface SourceCell {
  /** `null` = the company has no link of this type. */
  readonly code: LinkStateCode | null;
  /** `null` while the summary row has not been recomputed since the release. */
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
  readonly worstState: LinkStateCode | null;
  readonly bestState: LinkStateCode | null;
  readonly emptyFields: readonly string[];
  readonly suspicious: readonly string[];
  readonly possibleDuplicate: boolean;
  readonly lastCheckedAt: number | null;
  readonly computedAt: number;
}

/** View counters, read from the summary. `pending` = rows whose source columns are not computed yet. */
export interface CompanyListFreshness {
  readonly companies: number;
  readonly computedAt: number | null;
  readonly reviewed: number;
  readonly problem: number;
  readonly pending: number;
}

export interface CompanyListPage {
  readonly items: readonly CompanyListItem[];
  readonly nextCursor: string | null;
  readonly total: number | null;
  readonly freshness: CompanyListFreshness | null;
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
  readonly polled: boolean;
  readonly comment: string | null;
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
  readonly notes: string | null;
  readonly aliases: readonly string[];
  readonly parentKey: string | null;
  readonly divisions?: readonly string[];
  readonly children?: readonly { readonly key: string; readonly name: string }[];
  readonly edits: readonly CardEdit[];
  readonly rename: {
    readonly status: string;
    readonly phase: string;
    readonly rowsDone: number;
    readonly oldName: string;
    readonly newName: string;
    readonly updatedAt: number;
  } | null;
  readonly visibility: { readonly open: number; readonly hiddenTotal: number };
}

export interface CompanyCardData {
  readonly curation: CardCuration;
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
  if (filters.view !== 'all') params.set('view', filters.view);
  const pairs = SOURCE_TYPES.flatMap((t) =>
    filters.sources[t] ? [`${t}:${filters.sources[t]}`] : [],
  );
  if (pairs.length > 0) params.set('source', pairs.join(','));
  const ats = filters.ats.trim().toLowerCase();
  if (ats) params.set('ats', ats);
  if (filters.emptyField) params.set('emptyField', filters.emptyField);
  if (filters.suspiciousName) params.set('suspiciousName', '1');
  if (filters.possibleDuplicate) params.set('possibleDuplicate', '1');
  if (filters.hasDemand) params.set('hasDemand', '1');
  if (filters.inReview) params.set('inReview', '1');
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

/** B817 stage 2: edits. Every call returns the plain-Russian server message on refusal (CoachApiError). */
export interface CompanyPatch {
  readonly name?: string;
  readonly aliases?: readonly string[];
  readonly divisions?: readonly string[];
  readonly labelOnly?: boolean;
  readonly parentKey?: string | null;
  readonly websiteUrl?: string | null;
  readonly industry?: string | null;
  readonly domainGroup?: string | null;
  readonly geo?: string | null;
  readonly linkedinOrgId?: string | null;
  readonly status?: 'active' | 'hidden';
  readonly notes?: string | null;
}

export interface LinkCheckResult {
  readonly verdict: LinkStateCode;
  readonly label: string;
  readonly reason: string;
  readonly vacancies: number;
  readonly samples: readonly { title: string; url: string }[];
  readonly platform: string | null;
  readonly boardId: string | null;
}

const BASE = '/api/v1/admin/directory';
const enc = encodeURIComponent;

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await apiFetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return readData<T>(response);
}

export const patchCompany = (key: string, patch: CompanyPatch) =>
  send<{ changed: { field: string; editId: number }[] }>(
    'PATCH',
    `${BASE}/companies/${enc(key)}`,
    patch,
  );

export const addCompanyLink = (
  key: string,
  link: { type: LinkType; url: string; polled?: boolean; comment?: string | null },
) => send<{ placementId: string }>('POST', `${BASE}/companies/${enc(key)}/links`, link);

export const patchCompanyLink = (
  key: string,
  placementId: string,
  patch: { url?: string; type?: LinkType; polled?: boolean; comment?: string | null },
) => send<unknown>('PATCH', `${BASE}/companies/${enc(key)}/links/${enc(placementId)}`, patch);

export const deleteCompanyLink = (key: string, placementId: string) =>
  send<unknown>('DELETE', `${BASE}/companies/${enc(key)}/links/${enc(placementId)}`);

export const revertCompanyEdit = (key: string, editId: number) =>
  send<unknown>('POST', `${BASE}/companies/${enc(key)}/edits/${editId}/revert`, {});

export const checkLinkNow = (url: string, type?: LinkType) =>
  send<LinkCheckResult>('POST', `${BASE}/links/check`, { url, ...(type ? { type } : {}) });

/** B817 stage 3: name clean-up, proposals and merge. */
export type CleanupKind =
  | 'safe'
  | 'slug_agree'
  | 'slug_single'
  | 'slug_conflict'
  | 'slug_cased'
  | 'held'
  | 'short'
  | 'collision';
export interface CleanupItem {
  readonly companyKey: string;
  readonly before: string;
  readonly after: string;
  readonly kind: CleanupKind;
  readonly alternatives: readonly string[];
  readonly note?: string;
}
export interface CleanupReportPage {
  readonly items: readonly CleanupItem[];
  readonly counts: Readonly<Record<CleanupKind, number>>;
  readonly nextKey: string | null;
  readonly scanned: number;
  readonly written: boolean;
}
export type ProposalKind = 'rename' | 'merge' | 'group' | 'legal';
export interface Proposal {
  readonly id: number;
  readonly kind: ProposalKind;
  readonly companyKey: string;
  readonly targetKey: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
}
export interface ProposalPage {
  readonly items: readonly Proposal[];
  readonly total: number;
  readonly counts: Readonly<Record<ProposalKind, number>>;
}
export interface DecisionResult {
  readonly id: number;
  readonly outcome: 'accepted' | 'rejected' | 'stale' | 'failed' | 'missing';
  readonly message?: string;
}

export async function getCleanupReport(
  afterKey: string,
  countOnly = false,
): Promise<CleanupReportPage> {
  const params = new URLSearchParams({ afterKey, limit: '50', countOnly: countOnly ? '1' : '0' });
  return readData<CleanupReportPage>(await apiFetch(`${BASE}/cleanup/report?${params.toString()}`));
}

export const applySafeCleanup = (afterKey: string) =>
  send<{ applied: number; failed: number; nextKey: string | null }>(
    'POST',
    `${BASE}/cleanup/apply-safe`,
    {
      afterKey,
      limit: 50,
      confirm: true,
    },
  );

export const refreshProposals = (afterKey: string) =>
  send<{ added: number; nextKey: string | null }>('POST', `${BASE}/cleanup/proposals/refresh`, {
    afterKey,
  });

export async function getProposals(kind?: ProposalKind, offset = 0): Promise<ProposalPage> {
  const params = new URLSearchParams({ offset: String(offset), limit: '50' });
  if (kind) params.set('kind', kind);
  return readData<ProposalPage>(await apiFetch(`${BASE}/cleanup/proposals?${params.toString()}`));
}

export const decideProposals = (ids: readonly number[], decision: 'accept' | 'reject') =>
  send<{ results: DecisionResult[] }>('POST', `${BASE}/cleanup/proposals/decide`, {
    ids,
    decision,
  });

export const mergeCompany = (key: string, intoKey: string) =>
  send<{ editId: number }>('POST', `${BASE}/companies/${enc(key)}/merge`, { intoKey });

/** B817 stage 4: review of a hard link and the rule the platform found for it. */
export interface ReviewSample {
  readonly title: string;
  readonly url: string;
}
export interface ReviewView {
  readonly queue: {
    readonly state: 'queued' | 'in_work' | 'done' | 'confirmed' | 'failed';
    readonly label: string;
    readonly comment: string | null;
    readonly attempts: number;
    readonly lastReason: string | null;
  } | null;
  readonly rule: {
    readonly status: 'proposed' | 'active' | 'rejected' | 'degraded';
    readonly plain: string;
    readonly check: {
      readonly verdict: string;
      readonly reason: string;
      readonly vacancies: number;
      readonly samples: readonly ReviewSample[];
    } | null;
  } | null;
  readonly log: readonly { at: number; kind: string; detail: string }[];
}

const reviewPath = (key: string, placementId: string) =>
  `${BASE}/companies/${enc(key)}/links/${enc(placementId)}/review`;

export const getLinkReview = (key: string, placementId: string) =>
  send<ReviewView>('GET', reviewPath(key, placementId));

export const handOverLink = (key: string, placementId: string, comment: string) =>
  send<ReviewView>('POST', reviewPath(key, placementId), comment.trim() ? { comment } : {});

export const answerLinkReview = (
  key: string,
  placementId: string,
  verdict: 'right' | 'wrong',
  comment: string,
) =>
  send<ReviewView>('POST', `${reviewPath(key, placementId)}/answer`, {
    verdict,
    ...(comment.trim() ? { comment } : {}),
  });
