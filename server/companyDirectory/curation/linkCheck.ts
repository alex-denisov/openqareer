import { checkGenericCorporateSite } from '../../vacancies/genericCorporateSiteAdapter';
import type { VacancySourceConfig } from '../../domain/unifiedVacancy';
import { LINK_STATE_LABELS, type LinkStateCode } from '../adminCompanies/linkState';
import type { LinkType } from '../adminCompanies/companyLinks';
import { checkAdminUrl, detectLink, fetchGuarded, type GuardedFetch } from './adminUrl';

/**
 * B817 stage 2: «Проверить сейчас». Reads an address the way the crawler would
 * (the same adapters), without touching the pool, and says in plain words what
 * it found. Works before the link is saved. Bounded: timeout, page size, answer
 * size, and a per-admin rate limit.
 */
export const CHECK_TIMEOUT_MS = 15_000;
export const CHECK_MAX_PAGE_BYTES = 1_500_000;
export const CHECK_SAMPLES = 10;
const TITLE_MAX = 200;
const URL_MAX = 500;

export interface CheckSample {
  readonly title: string;
  readonly url: string;
}

export interface LinkCheckResult {
  readonly verdict: LinkStateCode;
  readonly label: string;
  readonly reason: string;
  readonly vacancies: number;
  readonly samples: readonly CheckSample[];
  readonly platform: string | null;
  readonly boardId: string | null;
  readonly type: LinkType;
  readonly checkedAt: number;
}

export interface LinkCheckDeps {
  readonly fetchImpl?: GuardedFetch;
  readonly resolve?: (host: string) => Promise<boolean>;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

function result(
  verdict: LinkStateCode,
  reason: string,
  base: Pick<LinkCheckResult, 'platform' | 'boardId' | 'type' | 'checkedAt'>,
  vacancies = 0,
  samples: readonly CheckSample[] = [],
): LinkCheckResult {
  return { verdict, label: LINK_STATE_LABELS[verdict], reason, vacancies, samples, ...base };
}

async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < CHECK_MAX_PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, CHECK_MAX_PAGE_BYTES));
}

interface Page {
  readonly status: number;
  readonly html: string;
}

async function loadPage(url: URL, deps: LinkCheckDeps, signal: AbortSignal): Promise<Page | { error: string }> {
  const fetched = await fetchGuarded(url, {
    fetchImpl: deps.fetchImpl ?? ((target, init) => fetch(target, init)),
    signal,
    resolve: deps.resolve,
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; OpenQareerBot/1.0)', accept: 'text/html,application/json,*/*' },
  });
  if (!fetched.ok) return { error: fetched.reason };
  const html = fetched.response.status < 400 ? await readCapped(fetched.response) : '';
  if (fetched.response.status >= 400) await fetched.response.body?.cancel().catch(() => undefined);
  return { status: fetched.response.status, html };
}

function unreachableReason(status: number): string {
  if (status === 401 || status === 403) return 'Сайт отказал в доступе (код ' + status + '). Возможно, нужен вход или он закрывает роботов.';
  if (status === 429) return 'Сайт просит подождать: слишком много запросов (код 429). Повторите позже.';
  return 'Сайт ответил ошибкой (код ' + status + '). Повторите позже.';
}

/**
 * The embedded-ATS detector backtracks badly on long runs of word characters
 * (32 KB of «x» takes 3 s), and this runs in the HTTP process. Minified blobs
 * and base64 are never vacancy text, so runs are cut to a safe length.
 */
export function limitTokenRuns(html: string): string {
  return html.replace(/[A-Za-z0-9_-]{100,}/g, (run) => run.slice(0, 100));
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export async function checkLinkNow(
  rawUrl: string,
  chosenType: LinkType | undefined,
  deps: LinkCheckDeps = {},
): Promise<LinkCheckResult | { rejected: string }> {
  const checked = await checkAdminUrl(rawUrl, deps.resolve);
  if (!checked.ok) return { rejected: checked.reason };
  const detected = detectLink(checked.url);
  const type = chosenType ?? detected.type;
  const checkedAt = (deps.now ?? Date.now)();
  const base = { platform: detected.platform, boardId: detected.boardId, type, checkedAt };
  if (type === 'hh') return result('not_polled', 'Ссылка на hh.ru справочная: вакансии hh приходят общим обходом.', base);
  if (type === 'linkedin') {
    const ok = detected.boardId && /^\d+$/.test(detected.boardId);
    return result('not_polled', ok ? 'LinkedIn читается по ID организации, адрес сохранится как справочный.' : 'Для чтения LinkedIn нужен числовой ID организации.', base);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? CHECK_TIMEOUT_MS);
  try {
    return await readSite(checked.url, base, deps, controller.signal);
  } catch {
    const timedOut = controller.signal.aborted;
    const why = timedOut ? 'Сайт не ответил за отведённое время.' : 'Не удалось прочитать страницу.';
    return result('unreachable', why, base);
  } finally {
    clearTimeout(timer);
  }
}

async function readSite(url: URL, base: Pick<LinkCheckResult, 'platform' | 'boardId' | 'type' | 'checkedAt'>, deps: LinkCheckDeps, signal: AbortSignal): Promise<LinkCheckResult> {
  const page = await loadPage(url, deps, signal);
  if ('error' in page) return result('unreachable', page.error, base);
  if (page.status === 404 || page.status === 410) return result('closed', 'Страница не найдена (код ' + page.status + '). Замените адрес.', base);
  if (page.status >= 400) return result('unreachable', unreachableReason(page.status), base);
  const source = {
    id: 'check-now',
    name: new URL(url).hostname.replace(/^www\./, ''),
    type: 'career_site',
    targetUrl: url.href,
    enabled: true,
    refreshIntervalMinutes: 720,
    itemsFoundTotal: 0,
    itemsActiveTotal: 0,
  } as VacancySourceConfig;
  const read = await checkGenericCorporateSite(source, async () => limitTokenRuns(page.html));
  const kept = read.quality.kept;
  if (read.vacancies.length === 0) {
    return read.scriptPage
      ? result('unparsed', 'Страница открылась, но список вакансий рисуется скриптом: платформа его не извлекла.', base)
      : result('empty', 'Страница открылась, но вакансий на ней не нашли. Проверьте адрес.', base);
  }
  if (!read.quality.passed) {
    return result('unparsed', 'Страница открылась, вакансии найдены, но не прошли проверку качества (названия или ссылки не похожи на вакансии).', base);
  }
  const samples = kept.slice(0, CHECK_SAMPLES).map((v) => ({ title: clip(v.title, TITLE_MAX), url: clip(v.sourceUrl ?? '', URL_MAX) }));
  return result('working', `Страница прочитана: найдено вакансий — ${kept.length}.`, base, kept.length, samples);
}

/** At most `max` checks per key per window; the caller keeps one instance. */
export class CheckRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max = 6,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const at = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => at - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    this.hits.set(key, [...recent, at]);
    return true;
  }
}
