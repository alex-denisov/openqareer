/**
 * B627: ATS boards of a company — found as links on its own pages, checked by
 * the provider's public API. A board counts only when the API lists jobs.
 */
import {
  boardJobsExtended,
  countExtendedJobs,
  extendedBoardApi,
  isExtendedProvider,
} from './atsBoardsExtended';
import { avatureBoardParts, mokahrBoardParts } from '../../vacancies/atsBoardExternalProviders';

export type DiscoveredProvider =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workable'
  | 'recruitee'
  | 'smartrecruiters'
  | 'breezy'
  | 'pinpoint'
  | 'personio'
  | 'bamboohr'
  | 'teamtailor'
  | 'gem'
  | 'rippling'
  | 'avature'
  | 'mokahr';

export interface BoardCandidate {
  readonly provider: DiscoveredProvider;
  readonly slug: string;
}

/**
 * B646: hosts and reserved labels follow freehire `internal/ingest/atsboard`
 * (MIT, Copyright (c) 2026 freehire contributors, see NOTICE) for the providers we poll.
 * The third item prefixes the slug the way our adapter addresses the board.
 */
const LINK_PATTERNS: readonly (readonly [RegExp, DiscoveredProvider, string?])[] = [
  [
    /(?:job-)?boards(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([\w-]+)/gi,
    'greenhouse',
  ],
  [/boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/gi, 'greenhouse'],
  [/jobs\.lever\.co\/([\w.-]+)/gi, 'lever'],
  [/jobs\.eu\.lever\.co\/([\w.-]+)/gi, 'lever', 'eu-'],
  [/jobs\.ashbyhq\.com\/([\w.-]+)/gi, 'ashby'],
  [/apply\.workable\.com\/([\w-]+)/gi, 'workable'],
  [/([\w-]+)\.recruitee\.com/gi, 'recruitee'],
  [/(?:careers|jobs)\.smartrecruiters\.com\/oneclick-ui\/company\/([\w-]+)/gi, 'smartrecruiters'],
  [/(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/gi, 'smartrecruiters'],
  // B643-9: the job-alerts widget names the company only in `dcr_ci` (Smiths Group).
  [/smartrecruiters\.com\/widget\/[^"'\s]*?dcr_ci=([\w-]+)/gi, 'smartrecruiters'],
  [/([\w-]+)\.breezy\.hr/gi, 'breezy'],
  [/([\w-]+)\.pinpointhq\.com/gi, 'pinpoint'],
  [/([\w-]+)\.jobs\.personio\.(?:de|com)/gi, 'personio'],
  [/([\w-]+)\.bamboohr\.com/gi, 'bamboohr'],
  [/([\w-]+)\.teamtailor\.com/gi, 'teamtailor'],
  [/jobs\.gem\.com\/([\w-]+)(?:\/|$)/gi, 'gem'],
  [/ats\.rippling\.com\/(?:[a-z]{2}-[a-z]{2}\/)?([\w-]+)(?:\/jobs)?(?:[/?#]|$)/gi, 'rippling'],
  [
    /app\.mokahr\.com\/(?:social-recruitment|campus_apply|campus-recruitment)\/([\w.-]+\/\d+)/gi,
    'mokahr',
  ],
  [/([\w.-]+\.avature\.net\/(?:[a-z]{2}_[A-Z]{2}\/)?[\w-]+)/gi, 'avature'],
];
// Platform's own hosts and paths, never a tenant (freehire board_platform.go platformLabels).
const NOT_A_SLUG =
  /^(embed|api|www|jobs|careers|app|static|assets|js|css|v1|search|widget|job_board|cdn|oneclick-ui|dashboard|admin|support|help|blog|docs|tt)$/i;
const AVATURE_NON_BOARD_PATH = /^(?:jobdetail|searchjobs|error)$/i;
const MAX_CANDIDATES = 6;

export const PROVIDER_NAMES: ReadonlySet<string> = new Set(LINK_PATTERNS.map(([, p]) => p));

function discoveredSlug(provider: DiscoveredProvider, raw: string, prefix: string): string | null {
  if (!raw || NOT_A_SLUG.test(raw)) return null;
  if (provider === 'avature') {
    try {
      const parts = decodeURIComponent(raw).split('/');
      const path = /^[a-z]{2}_[A-Z]{2}$/i.test(parts[1] ?? '') ? parts[2] : parts[1];
      if (!path || AVATURE_NON_BOARD_PATH.test(path)) return null;
      const board = encodeURIComponent(`${parts[0]}/${path}`);
      return avatureBoardParts(board) ? `${prefix}${board}` : null;
    } catch {
      return null;
    }
  }
  if (provider === 'mokahr') {
    const board = encodeURIComponent(raw);
    return mokahrBoardParts(board) ? `${prefix}${board}` : null;
  }
  return `${prefix}${raw}`;
}

/** Boards linked from page HTML, first seen first, without duplicates. */
export function boardsFromHtml(html: string): readonly BoardCandidate[] {
  const found: BoardCandidate[] = [];
  for (const [pattern, provider, prefix = ''] of LINK_PATTERNS) {
    for (const match of html.matchAll(pattern)) {
      const slug = discoveredSlug(provider, match[1] ?? '', prefix);
      if (!slug) continue;
      if (found.some((c) => c.provider === provider && c.slug.toLowerCase() === slug.toLowerCase()))
        continue;
      found.push({ provider, slug });
    }
  }
  return found.slice(0, MAX_CANDIDATES);
}

const SLUG = /^[\w.-]{2,80}$/;

function validBoardSlug(candidate: BoardCandidate): boolean {
  if (candidate.provider === 'avature') return avatureBoardParts(candidate.slug) !== null;
  if (candidate.provider === 'mokahr') return mokahrBoardParts(candidate.slug) !== null;
  return SLUG.test(candidate.slug);
}

function boardApi(candidate: BoardCandidate): string {
  const s = encodeURIComponent(candidate.slug);
  switch (candidate.provider) {
    case 'greenhouse':
      return `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`;
    case 'lever':
      return candidate.slug.startsWith('eu-')
        ? `https://api.eu.lever.co/v0/postings/${encodeURIComponent(candidate.slug.slice(3))}?mode=json&limit=200`
        : `https://api.lever.co/v0/postings/${s}?mode=json&limit=200`;
    case 'ashby':
      return `https://api.ashbyhq.com/posting-api/job-board/${s}`;
    case 'workable':
      return `https://apply.workable.com/api/v1/widget/accounts/${s}`;
    case 'recruitee':
      return `https://${s}.recruitee.com/api/offers/`;
    case 'smartrecruiters':
      return `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=10`;
    case 'breezy':
      return `https://${s}.breezy.hr/json`;
    case 'pinpoint':
      return `https://${s}.pinpointhq.com/postings.json`;
    case 'personio':
      return `https://${s}.jobs.personio.de/xml`;
    case 'bamboohr':
      return `https://${s}.bamboohr.com/careers/list`;
    case 'teamtailor':
      return `https://${s}.teamtailor.com/jobs.rss`;
  }
  return extendedBoardApi(candidate);
}

/** Number of jobs the board's API lists; -1 when the board does not answer. */
export function countJobs(provider: DiscoveredProvider, body: string): number {
  if (provider === 'personio') return (body.match(/<position>/g) ?? []).length;
  if (provider === 'teamtailor')
    return body.includes('<rss') ? (body.match(/<item>/g) ?? []).length : -1;
  if (isExtendedProvider(provider)) return countExtendedJobs(provider, body);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return -1;
  }
  if (Array.isArray(parsed)) {
    return provider === 'lever' || provider === 'breezy' ? parsed.length : -1;
  }
  const record = (parsed ?? {}) as Record<string, unknown>;
  const list = (key: string) =>
    Array.isArray(record[key]) ? (record[key] as unknown[]).length : -1;
  if (provider === 'recruitee') return list('offers');
  if (provider === 'bamboohr') return list('result');
  if (provider === 'pinpoint') return list('data');
  if (provider === 'smartrecruiters')
    return typeof record.totalFound === 'number' ? record.totalFound : -1;
  return list('jobs');
}

export async function boardJobs(
  candidate: BoardCandidate,
  fetchImpl: typeof fetch,
  timeoutMs = 12_000,
): Promise<number> {
  if (!validBoardSlug(candidate)) return -1;
  if (isExtendedProvider(candidate.provider)) {
    return boardJobsExtended(candidate, fetchImpl, timeoutMs);
  }
  try {
    const response = await fetchImpl(boardApi(candidate), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) return -1;
    return countJobs(candidate.provider, await response.text());
  } catch {
    return -1;
  }
}
