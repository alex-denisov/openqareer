import type { AtsProviderContract } from './atsBoardAdapters';

/** One path segment stores the provider host and tenant path as an encoded pair. */
export function externalBoardParts(board: string): [string, string] | null {
  try {
    const [host, path, ...rest] = decodeURIComponent(board).split('/');
    return host && path && rest.length === 0 ? [host.toLowerCase(), path] : null;
  } catch {
    return null;
  }
}

const AVATURE_PORTAL_RESERVED = /^(?:jobdetail|searchjobs|error)$/i;
const AVATURE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+avature\.net$/i;

export function avatureBoardParts(board: string): [string, string] | null {
  const parts = externalBoardParts(board);
  if (!parts) return null;
  const [host, portal] = parts;
  if (
    !AVATURE_HOST.test(host) ||
    host === 'www.avature.net' ||
    !/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(portal) ||
    AVATURE_PORTAL_RESERVED.test(portal)
  ) {
    return null;
  }
  return parts;
}

export function mokahrBoardParts(board: string): [string, string] | null {
  const parts = externalBoardParts(board);
  return parts && /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(parts[0]) && /^\d+$/.test(parts[1])
    ? parts
    : null;
}

export const EXTERNAL_ATS_PROVIDERS: readonly AtsProviderContract[] = [
  {
    provider: 'gem',
    name: 'Gem',
    endpoint: () => 'https://jobs.gem.com/api/public/graphql',
    boardUrl: (board) => `https://jobs.gem.com/${encodeURIComponent(board)}`,
    crawlPermission: 'allowed',
    robotsNote:
      'jobs.gem.com/robots.txt returned 404; public GraphQL list/detail returned 200 for retool on 2026-12-05. Requests are paced and the exact endpoint remains subject to runtime robots evaluation.',
    measuredAt: '2026-12-05',
    refreshIntervalMinutes: 720,
    maxDetailRequestsPerSync: 25,
    minRequestIntervalMs: 1_000,
  },
  {
    provider: 'rippling',
    name: 'Rippling',
    endpoint: (board) =>
      `https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(board)}/jobs`,
    boardUrl: (board) => `https://ats.rippling.com/${encodeURIComponent(board)}/jobs`,
    crawlPermission: 'allowed',
    robotsNote:
      'api.rippling.com/robots.txt returned 404; public list/detail returned 200 for boom-supersonic on 2026-12-05. Requests are paced and the exact endpoint remains subject to runtime robots evaluation.',
    measuredAt: '2026-12-05',
    refreshIntervalMinutes: 720,
    maxDetailRequestsPerSync: 25,
    minRequestIntervalMs: 1_000,
  },
  {
    provider: 'avature',
    name: 'Avature',
    endpoint: (board) => {
      const parts = avatureBoardParts(board);
      if (!parts) return 'https://invalid.avature.net/invalid/SearchJobs';
      return `https://${parts[0]}/${parts[1]}/SearchJobs`;
    },
    boardUrl: (board) => {
      const parts = avatureBoardParts(board);
      return parts ? `https://${parts[0]}/${parts[1]}` : 'https://invalid.avature.net/';
    },
    crawlPermission: 'allowed',
    robotsNote:
      'MIT openings-mcp uses public GET /SearchJobs. Sample one800flowers.avature.net/robots.txt allows /careersmarketplace but disallows other paths; the adapter reads only the permitted board-list endpoint and never fetches blocked detail pages. Runtime robots evaluation checks each board URL.',
    measuredAt: '2026-12-05',
    refreshIntervalMinutes: 720,
    minRequestIntervalMs: 1_000,
  },
  {
    provider: 'mokahr',
    name: 'MokaHR',
    endpoint: () => 'https://app.mokahr.com/api/outer/ats-apply/website/jobs/v2',
    boardUrl: (board) => {
      const parts = mokahrBoardParts(board);
      return parts
        ? `https://app.mokahr.com/social-recruitment/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`
        : 'https://app.mokahr.com/';
    },
    crawlPermission: 'allowed',
    robotsNote:
      'app.mokahr.com/robots.txt disallows several named career pages but not the public /api/outer/ats-apply/website/jobs/v2 endpoint. The high-flyer/140576 list endpoint returned HTTP 200 on 2026-12-05; runtime robots evaluation remains enabled.',
    measuredAt: '2026-12-05',
    refreshIntervalMinutes: 720,
    minRequestIntervalMs: 1_000,
  },
];
