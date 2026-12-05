import type { UnifiedVacancy, VacancySourceConfig } from '../domain/unifiedVacancy';
import { extractSemanticHtmlJobs } from './genericCorporateSiteAdapter';
import { atsBoardContract, normalizeAtsBoard, type AtsProvider } from './atsBoardAdapters';
import { avatureBoardParts } from './atsBoardExternalProviders';
import { isPublicHost, resolvesPublic } from '../connectors/publicHost';
import { readBoundedJson, readBoundedText } from '../connectors/readBoundedJson';
import { asArray, numeric, record, text } from './jsonVacancyRecord';
import { withAtsRequest } from './atsRequestPacing';
import { RobotsPolicyLoader } from './robotsPolicyLoader';
import { withRequestTimeout } from './requestTimeout';
import { decodeMokaPayload } from './mokahrTransport';

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; openqareer/1.0; +https://openqareer.com)',
} as const;
const ATS_API_TIMEOUT_MS = 45_000;
const MAX_ATS_JSON_BYTES = 5_000_000;
const MAX_ATS_TEXT_BYTES = 2_000_000;
const MAX_ROBOTS_BYTES = 256_000;
const MAX_MOKAHR_ROWS = 2_000;
const MAX_AVATURE_ROWS = 2_500;
const MAX_AVATURE_PAGES = 50;
const ATS_ROBOTS = new RobotsPolicyLoader({
  fetchRobots: async (url) => {
    try {
      await assertAtsUrlPublic(url);
      const response = await fetch(url, {
        headers: { 'User-Agent': 'OpenQareerBot/1.0 (+https://openqareer.com)' },
        signal: AbortSignal.timeout(8_000),
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) return { status: 0, body: null };
      return { status: response.status, body: await readBoundedText(response, MAX_ROBOTS_BYTES) };
    } catch {
      return { status: 0, body: null };
    }
  },
});

async function assertAtsRobotsAllowed(url: string): Promise<void> {
  await assertAtsUrlPublic(url);
  const policy = await ATS_ROBOTS.policyFor(url);
  if (policy.verdict !== 'allowed') {
    throw new Error(`vacancy_source_robots_${policy.verdict}: ${url}`);
  }
  // Resolve again after awaiting robots so a DNS change cannot redirect the data request.
  await assertAtsUrlPublic(url);
}

async function assertAtsUrlPublic(value: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('vacancy_source_host_not_public');
  }
  if (!isPublicHost(url) || !(await resolvesPublic(url.hostname))) {
    throw new Error('vacancy_source_host_not_public');
  }
}

const GEM_LIST_QUERY =
  'query JobBoardList($boardId: String!) { oatsExternalJobPostings(boardId: $boardId) { jobPostings { id extId title locations { name city isoCountry isRemote } job { department { name } locationType employmentType } } } }';
const GEM_DETAIL_QUERY =
  'query D($boardId:String!,$extId:String!){ oatsExternalJobPosting(boardId:$boardId, extId:$extId){ id extId title descriptionHtml firstPublishedTsSec locations{name city isoCountry isRemote} job{ requisitionId teamDisplayName employmentType locationType department{name} } jobPostSectionHtml{introHtml outroHtml} } }';

interface AtsJsonRequest {
  readonly method?: 'GET' | 'POST';
  readonly body?: Record<string, unknown>;
  readonly headers?: Readonly<Record<string, string>>;
}

function unreachable(response: Response): Error {
  return Object.assign(new Error(`vacancy_source_unreachable: ${response.status}`), {
    statusCode: response.status,
    headers: response.headers,
  });
}

async function fetchAtsJson(
  provider: AtsProvider,
  url: string,
  options: AtsJsonRequest = {},
): Promise<{ payload: unknown; observedAt: string }> {
  const method = options.method ?? 'GET';
  const request = async () => {
    await assertAtsRobotsAllowed(url);
    return withRequestTimeout(ATS_API_TIMEOUT_MS, async (signal) => {
      await assertAtsUrlPublic(url);
      const response = await fetch(url, {
        method,
        headers: {
          ...FETCH_HEADERS,
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          ...options.headers,
        },
        ...(method === 'POST' ? { body: JSON.stringify(options.body ?? {}) } : {}),
        signal,
        redirect: 'manual',
      });
      if (!response.ok) throw unreachable(response);
      return readBoundedJson(response, MAX_ATS_JSON_BYTES);
    });
  };
  const payload = await withAtsRequest(provider, request);
  return { payload, observedAt: new Date().toISOString() };
}

async function fetchAtsText(
  provider: AtsProvider,
  url: string,
): Promise<{ body: string; observedAt: string }> {
  const request = async () => {
    await assertAtsRobotsAllowed(url);
    return withRequestTimeout(ATS_API_TIMEOUT_MS, async (signal) => {
      await assertAtsUrlPublic(url);
      const response = await fetch(url, {
        headers: { ...FETCH_HEADERS, Accept: 'text/html,application/xhtml+xml' },
        signal,
        redirect: 'manual',
      });
      if (!response.ok) throw unreachable(response);
      return readBoundedText(response, MAX_ATS_TEXT_BYTES);
    });
  };
  const body = await withAtsRequest(provider, request);
  return { body, observedAt: new Date().toISOString() };
}

/** Rotate one bounded detail window per source instead of repeating its first IDs forever. */
const detailCursor = new Map<string, number>();

function rotatingDetails<T>(
  sourceId: string,
  items: readonly T[],
  idOf: (item: T) => string,
  limit: number,
): T[] {
  const ordered = items
    .map((item) => ({ item, id: idOf(item) }))
    .filter((entry) => entry.id.length > 0)
    .sort((left, right) => left.id.localeCompare(right.id));
  if (ordered.length <= limit) return ordered.map((entry) => entry.item);
  const start = (detailCursor.get(sourceId) ?? 0) % ordered.length;
  const selected = Array.from(
    { length: limit },
    (_, index) => ordered[(start + index) % ordered.length]!,
  );
  detailCursor.set(sourceId, (start + limit) % ordered.length);
  return selected.map((entry) => entry.item);
}

function gemPostings(payload: unknown): unknown[] {
  const listings = record(record(record(payload).data).oatsExternalJobPostings);
  const postings = asArray(listings.jobPostings);
  if (!postings || (asArray(record(payload).errors)?.length ?? 0) > 0) {
    throw new Error('vacancy_source_payload_unreadable');
  }
  return postings;
}

async function fetchGemDetail(
  board: string,
  posting: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const extId = text(posting.extId);
  if (!extId) return null;
  try {
    const response = await fetchAtsJson('gem', atsBoardContract('gem').endpoint(board), {
      method: 'POST',
      body: {
        operationName: 'D',
        variables: { boardId: board, extId },
        query: GEM_DETAIL_QUERY,
      },
      headers: {
        Origin: 'https://jobs.gem.com',
        Referer: `https://jobs.gem.com/${encodeURIComponent(board)}`,
      },
    });
    if ((asArray(record(response.payload).errors)?.length ?? 0) > 0) return null;
    const detail = record(record(record(response.payload).data).oatsExternalJobPosting);
    return text(detail.extId) || text(detail.id) ? detail : null;
  } catch (error) {
    const status = (error as Error & { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return null;
    throw error;
  }
}

export async function fetchGemBoard(
  source: VacancySourceConfig,
  board: string,
): Promise<UnifiedVacancy[]> {
  const contract = atsBoardContract('gem');
  const list = await fetchAtsJson('gem', contract.endpoint(board), {
    method: 'POST',
    body: {
      operationName: 'JobBoardList',
      variables: { boardId: board },
      query: GEM_LIST_QUERY,
    },
    headers: {
      Origin: 'https://jobs.gem.com',
      Referer: `https://jobs.gem.com/${encodeURIComponent(board)}`,
    },
  });
  const postings = gemPostings(list.payload);
  const limit = contract.maxDetailRequestsPerSync ?? 25;
  const selected = rotatingDetails(source.id, postings, (item) => text(record(item).extId), limit);
  const details = new Map<string, Record<string, unknown>>();
  for (const item of selected) {
    const posting = record(item);
    const detail = await fetchGemDetail(board, posting);
    if (detail) details.set(text(posting.extId), detail);
  }
  const merged = postings.map((item) => ({
    ...record(item),
    ...(details.get(text(record(item).extId)) ?? {}),
  }));
  return normalizeAtsBoard(
    source.id,
    { data: { oatsExternalJobPostings: { jobPostings: merged } } },
    { observedAt: list.observedAt, sourceName: source.name, sourceUrl: contract.boardUrl(board) },
  );
}

function ripplingPostings(payload: unknown): unknown[] {
  const postings = asArray(payload) ?? asArray(record(payload).jobs);
  if (!postings) throw new Error('vacancy_source_payload_unreadable');
  return postings;
}

async function fetchRipplingDetail(url: string): Promise<Record<string, unknown> | null> {
  try {
    const detail = await fetchAtsJson('rippling', url);
    const posting = record(detail.payload);
    return text(posting.uuid) ? posting : null;
  } catch (error) {
    const status = (error as Error & { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return null;
    throw error;
  }
}

export async function fetchRipplingBoard(
  source: VacancySourceConfig,
  board: string,
): Promise<UnifiedVacancy[]> {
  const contract = atsBoardContract('rippling');
  const base = contract.endpoint(board);
  const list = await fetchAtsJson('rippling', base);
  const postings = ripplingPostings(list.payload);
  const limit = contract.maxDetailRequestsPerSync ?? 25;
  const selected = rotatingDetails(source.id, postings, (item) => text(record(item).uuid), limit);
  const details = new Map<string, Record<string, unknown>>();
  for (const item of selected) {
    const uuid = text(record(item).uuid);
    const detail = await fetchRipplingDetail(`${base}/${encodeURIComponent(uuid)}`);
    if (detail) details.set(uuid, detail);
  }
  const merged = postings.map((item) => ({
    ...record(item),
    ...(details.get(text(record(item).uuid)) ?? {}),
  }));
  return normalizeAtsBoard(source.id, merged, {
    observedAt: list.observedAt,
    sourceName: source.name,
    sourceUrl: contract.boardUrl(board),
  });
}

function splitBoard(board: string): [string, string] | null {
  try {
    const [tenant, site, ...rest] = decodeURIComponent(board).split('/');
    return tenant && site && rest.length === 0 ? [tenant, site] : null;
  } catch {
    return null;
  }
}

async function fetchMokaPage(
  orgId: string,
  siteId: string,
  offset: number,
): Promise<{ payload: unknown; observedAt: string }> {
  const url = atsBoardContract('mokahr').endpoint(`${orgId}/${siteId}`);
  const payload = await withAtsRequest('mokahr', async () => {
    await assertAtsRobotsAllowed(url);
    return withRequestTimeout(ATS_API_TIMEOUT_MS, async (signal) => {
      await assertAtsUrlPublic(url);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...FETCH_HEADERS,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          orgId,
          siteId,
          locale: 'en-US',
          limit: 50,
          offset,
          needStat: true,
        }),
        signal,
        redirect: 'manual',
      });
      if (!response.ok) throw unreachable(response);
      const parsed = decodeMokaPayload(await readBoundedText(response, MAX_ATS_JSON_BYTES));
      if (record(parsed).success !== true) {
        throw new Error(
          `vacancy_source_upstream_rejected: MokaHR code ${text(record(parsed).code)}`,
        );
      }
      return parsed;
    });
  });
  return { payload, observedAt: new Date().toISOString() };
}

export async function fetchMokaHRBoard(
  source: VacancySourceConfig,
  board: string,
): Promise<UnifiedVacancy[]> {
  const parsed = splitBoard(board);
  if (!parsed || !/^\d+$/.test(parsed[1]))
    throw new Error('vacancy_source_slug_unreadable: MokaHR needs org/site');
  const [orgId, siteId] = parsed;
  const first = await fetchMokaPage(orgId, siteId, 0);
  const data = record(record(first.payload).data);
  const firstJobs = asArray(data.jobs);
  const total = numeric(record(data.jobStats).total);
  if (!firstJobs || total === undefined) throw new Error('vacancy_source_payload_unreadable');
  if (total > MAX_MOKAHR_ROWS) {
    throw new Error(
      `vacancy_source_board_limit: MokaHR has ${total} jobs, limit is ${MAX_MOKAHR_ROWS}`,
    );
  }
  const jobs = [...firstJobs];
  let offset = jobs.length;
  while (offset < total) {
    const page = await fetchMokaPage(orgId, siteId, offset);
    const next = asArray(record(record(page.payload).data).jobs);
    if (!next || next.length === 0)
      throw new Error('vacancy_source_incomplete_snapshot: MokaHR pagination ended early');
    jobs.push(...next);
    offset += next.length;
  }
  if (jobs.length < total)
    throw new Error('vacancy_source_incomplete_snapshot: MokaHR total mismatch');
  const unique = new Map<string, unknown>();
  for (const item of jobs) {
    const id = text(record(item).id);
    if (id) unique.set(id, item);
  }
  if (unique.size < total)
    throw new Error('vacancy_source_incomplete_snapshot: MokaHR duplicate IDs while paging');
  return normalizeAtsBoard(
    source.id,
    { data: { jobs: [...unique.values()] } },
    {
      observedAt: first.observedAt,
      sourceName: source.name,
      sourceUrl: atsBoardContract('mokahr').boardUrl(board),
    },
  );
}

function avatureTotal(html: string): number | undefined {
  const legend = /class=['"][^'"]*list-controls__text__legend[^'"]*['"][^>]*>([\s\S]*?)<\//i.exec(
    html,
  )?.[1];
  if (!legend) return undefined;
  const plain = legend
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match =
    /\bof\s+([\d,]+)\s+results?\b/i.exec(plain) ?? /\b([\d,]+)\s+results?\b/i.exec(plain);
  if (!match?.[1]) return undefined;
  const total = Number(match[1].replaceAll(',', ''));
  return Number.isSafeInteger(total) && total >= 0 ? total : undefined;
}

function avatureNext(html: string): boolean {
  return /paginationNextLink/i.test(html);
}

function avatureJobs(html: string, pageUrl: string): unknown[] {
  const host = new URL(pageUrl).hostname.toLowerCase();
  const extracted = extractSemanticHtmlJobs(html, pageUrl);
  const jobs = new Map<string, unknown>();
  for (const item of extracted) {
    try {
      const url = new URL(item.url);
      if (url.hostname.toLowerCase() !== host || !/\/jobdetail\/job\/\d+/i.test(url.pathname))
        continue;
      const id = /\/JobDetail\/[^/]+\/(\d+)/i.exec(url.pathname)?.[1];
      if (id) jobs.set(id, { ...item, externalId: id });
    } catch {
      continue;
    }
  }
  return [...jobs.values()];
}

async function collectAvatureJobs(base: string): Promise<{ jobs: unknown[]; observedAt: string }> {
  const all = new Map<string, unknown>();
  let offset = 0;
  let total: number | undefined;
  let observedAt = new Date().toISOString();
  for (let page = 0; page < MAX_AVATURE_PAGES; page += 1) {
    const url = new URL(base);
    if (offset > 0) url.searchParams.set('jobOffset', String(offset));
    const response = await fetchAtsText('avature', url.toString());
    if (page === 0) observedAt = response.observedAt;
    const parsedTotal = avatureTotal(response.body);
    if (parsedTotal !== undefined) total = parsedTotal;
    const current = avatureJobs(response.body, url.toString());
    const hadNext = avatureNext(response.body);
    if (current.length === 0) {
      if (total === 0) return { jobs: [], observedAt };
      throw new Error('vacancy_source_payload_unreadable: Avature job links were not recognized');
    }
    let fresh = 0;
    for (const job of current) {
      const id = text(record(job).externalId);
      if (!all.has(id)) fresh += 1;
      all.set(id, job);
    }
    offset += current.length;
    if (total !== undefined && total > MAX_AVATURE_ROWS) {
      throw new Error(
        `vacancy_source_board_limit: Avature has ${total} jobs, limit is ${MAX_AVATURE_ROWS}`,
      );
    }
    if (all.size >= MAX_AVATURE_ROWS) {
      throw new Error(`vacancy_source_board_limit: Avature exceeded ${MAX_AVATURE_ROWS} jobs`);
    }
    if (total !== undefined && all.size >= total) break;
    if (!hadNext) {
      if (total !== undefined && all.size < total) {
        throw new Error('vacancy_source_incomplete_snapshot: Avature pagination ended early');
      }
      break;
    }
    if (fresh === 0) throw new Error('vacancy_source_incomplete_snapshot: Avature repeated a page');
    if (page === MAX_AVATURE_PAGES - 1) {
      throw new Error(`vacancy_source_board_limit: Avature exceeded ${MAX_AVATURE_PAGES} pages`);
    }
  }
  return { jobs: [...all.values()], observedAt };
}

export async function fetchAvatureBoard(
  source: VacancySourceConfig,
  board: string,
): Promise<UnifiedVacancy[]> {
  const parts = avatureBoardParts(board);
  if (!parts)
    throw new Error('vacancy_source_slug_unreadable: Avature needs an avature.net portal');
  const base = `https://${parts[0]}/${parts[1]}/SearchJobs`;
  const collected = await collectAvatureJobs(base);
  return normalizeAtsBoard(source.id, collected.jobs, {
    observedAt: collected.observedAt,
    sourceName: source.name,
    sourceUrl: atsBoardContract('avature').boardUrl(board),
  });
}
