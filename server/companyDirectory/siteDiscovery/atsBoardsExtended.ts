import type { BoardCandidate, DiscoveredProvider } from './atsBoards';
import { RobotsPolicyLoader } from '../../vacancies/robotsPolicyLoader';
import { decodeMokaPayload } from '../../vacancies/mokahrTransport';
import { withAtsRequest } from '../../vacancies/atsRequestPacing';
import { avatureBoardParts } from '../../vacancies/atsBoardExternalProviders';
import { isPublicHost, resolvesPublic } from '../../connectors/publicHost';
import { readBoundedText } from '../../connectors/readBoundedJson';

export type ExtendedDiscoveredProvider = Extract<
  DiscoveredProvider,
  'gem' | 'rippling' | 'avature' | 'mokahr'
>;

const ROBOTS_LOADERS = new WeakMap<typeof fetch, RobotsPolicyLoader>();
const MAX_ATS_DISCOVERY_BYTES = 2_000_000;
const MAX_ROBOTS_BYTES = 256_000;
const GEM_LIST_QUERY =
  'query JobBoardList($boardId: String!) { oatsExternalJobPostings(boardId: $boardId) { jobPostings { id extId } } }';

export function isExtendedProvider(
  provider: DiscoveredProvider,
): provider is ExtendedDiscoveredProvider {
  return ['gem', 'rippling', 'avature', 'mokahr'].includes(provider);
}

export function extendedBoardApi(candidate: BoardCandidate): string {
  const slug = encodeURIComponent(candidate.slug);
  switch (candidate.provider as ExtendedDiscoveredProvider) {
    case 'gem':
      return 'https://jobs.gem.com/api/public/graphql';
    case 'rippling':
      return `https://api.rippling.com/platform/api/ats/v1/board/${slug}/jobs`;
    case 'mokahr':
      return 'https://app.mokahr.com/api/outer/ats-apply/website/jobs/v2';
    case 'avature': {
      const parts = avatureBoardParts(candidate.slug);
      return parts
        ? `https://${parts[0]}/${parts[1]}/SearchJobs`
        : 'https://invalid.avature.net/invalid/SearchJobs';
    }
  }
}

function avatureCount(body: string): number {
  const legend = /class=['"][^'"]*list-controls__text__legend[^'"]*['"][^>]*>([\s\S]*?)<\//i.exec(
    body,
  )?.[1];
  if (!legend) return -1;
  const plain = legend
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match =
    /\bof\s+([\d,]+)\s+results?\b/i.exec(plain) ?? /\b([\d,]+)\s+results?\b/i.exec(plain);
  if (!match?.[1]) return -1;
  const total = Number(match[1].replaceAll(',', ''));
  return Number.isSafeInteger(total) && total >= 0 ? total : -1;
}

export function countExtendedJobs(provider: ExtendedDiscoveredProvider, body: string): number {
  if (provider === 'avature') return avatureCount(body);
  try {
    if (provider === 'gem') {
      const payload = JSON.parse(body) as {
        data?: { oatsExternalJobPostings?: { jobPostings?: unknown[] } };
      };
      const jobs = payload.data?.oatsExternalJobPostings?.jobPostings;
      return Array.isArray(jobs) ? jobs.length : -1;
    }
    if (provider === 'rippling') {
      const payload = JSON.parse(body) as unknown;
      if (Array.isArray(payload)) return payload.length;
      const jobs = (payload as { jobs?: unknown[] } | null)?.jobs;
      return Array.isArray(jobs) ? jobs.length : -1;
    }
    const payload = decodeMokaPayload(body) as {
      success?: unknown;
      data?: { jobStats?: { total?: unknown } };
    };
    const total = payload.data?.jobStats?.total;
    return payload.success === true && typeof total === 'number' ? total : -1;
  } catch {
    return -1;
  }
}

function robotsFor(fetchImpl: typeof fetch): RobotsPolicyLoader {
  let loader = ROBOTS_LOADERS.get(fetchImpl);
  if (!loader) {
    loader = new RobotsPolicyLoader({
      fetchRobots: async (url) => {
        try {
          const parsed = new URL(url);
          if (!isPublicHost(parsed) || !(await resolvesPublic(parsed.hostname)))
            return { status: 0, body: null };
          const response = await fetchImpl(url, {
            headers: { 'user-agent': 'OpenQareerBot/1.0 (+https://openqareer.com)' },
            signal: AbortSignal.timeout(8_000),
            redirect: 'manual',
          });
          if (response.status >= 300 && response.status < 400) return { status: 0, body: null };
          return {
            status: response.status,
            body: await readBoundedText(response, MAX_ROBOTS_BYTES),
          };
        } catch {
          return { status: 0, body: null };
        }
      },
    });
    ROBOTS_LOADERS.set(fetchImpl, loader);
  }
  return loader;
}

function unreachable(response: Response): Error {
  return Object.assign(new Error(`vacancy_source_unreachable: ${response.status}`), {
    statusCode: response.status,
    headers: response.headers,
  });
}

async function requestText(
  provider: ExtendedDiscoveredProvider,
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!isPublicHost(parsed) || !(await resolvesPublic(parsed.hostname))) return null;
  if ((await robotsFor(fetchImpl).policyFor(url)).verdict !== 'allowed') return null;
  if (!(await resolvesPublic(parsed.hostname))) return null;
  return withAtsRequest(provider, async () => {
    if (!(await resolvesPublic(parsed.hostname))) return '';
    const response = await fetchImpl(url, {
      ...init,
      headers: {
        'user-agent': 'OpenQareerBot/1.0 (+https://openqareer.com)',
        accept: provider === 'avature' ? 'text/html,application/xhtml+xml' : 'application/json',
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    if (response.status !== 200) throw unreachable(response);
    return readBoundedText(response, MAX_ATS_DISCOVERY_BYTES);
  });
}

async function countGemBoard(
  candidate: BoardCandidate,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<number> {
  const body = await requestText('gem', extendedBoardApi(candidate), fetchImpl, timeoutMs, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://jobs.gem.com',
      Referer: `https://jobs.gem.com/${encodeURIComponent(candidate.slug)}`,
    },
    body: JSON.stringify({
      operationName: 'JobBoardList',
      variables: { boardId: candidate.slug },
      query: GEM_LIST_QUERY,
    }),
  });
  return body ? countExtendedJobs('gem', body) : -1;
}

async function countMokaBoard(
  candidate: BoardCandidate,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<number> {
  let parts: string[];
  try {
    parts = decodeURIComponent(candidate.slug).split('/');
  } catch {
    return -1;
  }
  if (parts.length !== 2 || !/^\d+$/.test(parts[1] ?? '')) return -1;
  const body = await requestText('mokahr', extendedBoardApi(candidate), fetchImpl, timeoutMs, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orgId: parts[0],
      siteId: parts[1],
      locale: 'en-US',
      limit: 1,
      offset: 0,
      needStat: true,
    }),
  });
  return body ? countExtendedJobs('mokahr', body) : -1;
}

export async function boardJobsExtended(
  candidate: BoardCandidate,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<number> {
  if (!isExtendedProvider(candidate.provider)) return -1;
  try {
    if (candidate.provider === 'gem') return countGemBoard(candidate, fetchImpl, timeoutMs);
    if (candidate.provider === 'mokahr') return countMokaBoard(candidate, fetchImpl, timeoutMs);
    const body = await requestText(
      candidate.provider,
      extendedBoardApi(candidate),
      fetchImpl,
      timeoutMs,
    );
    return body ? countExtendedJobs(candidate.provider, body) : -1;
  } catch {
    return -1;
  }
}
