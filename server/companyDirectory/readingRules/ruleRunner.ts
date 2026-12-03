import type { UnifiedVacancy } from '../../domain/unifiedVacancy';
import {
  mapRawJobsToUnified,
  extractJsonLdJobs,
} from '../../vacancies/genericCorporateSiteAdapter';
import { cleanText, resolveUrl, type ExtractedRawJob } from '../../vacancies/corporateHtmlWidgets';
import { gateCorporateVacancies } from '../../vacancies/corporateSourceQuality';
import { fetchPageText, type GuardedFetch } from '../curation/adminUrl';
import { limitTokenRuns } from '../curation/linkCheck';
import { ruleAddress, ruleHostProblem, type ReadingRule } from './ruleTypes';

/**
 * B817 stage 4: the platform's own code runs a reading rule. A model may
 * propose it; only this code decides whether it works. Every address goes
 * through the same guarded reader as «Проверить сейчас» (public hosts only,
 * every redirect hop re-checked, page size capped, no stealth fallback).
 */
export const RULE_READ_TIMEOUT_MS = 15_000;
export const RULE_MAX_JOBS = 500;
export const RULE_MAX_CHILD_SITEMAPS = 5;
export const RULE_MAX_PAGE_TITLES = 25;
export const RULE_SAMPLES = 10;
const TITLE_MAX = 200;

export type RuleFailure = 'unreachable' | 'unparsed' | 'forbidden_host';

export class RuleReadError extends Error {
  constructor(
    readonly failure: RuleFailure,
    message: string,
  ) {
    super(message);
  }
}

export interface RuleReadDeps {
  readonly fetchImpl?: GuardedFetch;
  readonly resolve?: (host: string) => Promise<boolean>;
  readonly timeoutMs?: number;
}

export interface RuleSource {
  readonly id: string;
  readonly name: string;
  /** The link the rule belongs to; the rule may read only its own domain. */
  readonly targetUrl: string;
}

async function readText(url: string, deps: RuleReadDeps): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? RULE_READ_TIMEOUT_MS);
  try {
    const page = await fetchPageText(new URL(url), {
      fetchImpl: deps.fetchImpl,
      resolve: deps.resolve,
      signal: controller.signal,
    });
    if ('error' in page) throw new RuleReadError('unreachable', page.error);
    if (page.status >= 400)
      throw new RuleReadError('unreachable', `Сайт ответил ошибкой (код ${page.status}).`);
    return page.html;
  } catch (error) {
    if (error instanceof RuleReadError) throw error;
    throw new RuleReadError(
      'unreachable',
      controller.signal.aborted
        ? 'Сайт не ответил за отведённое время.'
        : 'Не удалось прочитать адрес.',
    );
  } finally {
    clearTimeout(timer);
  }
}

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Dot path into parsed JSON; own properties and array indexes only. */
export function readPath(value: unknown, path: string): unknown {
  if (path === '') return value;
  let current: unknown = value;
  for (const key of path.split('.')) {
    if (BLOCKED_KEYS.has(key) || current === null || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

function jobsFromJson(
  rule: Extract<ReadingRule, { kind: 'json' }>,
  body: string,
): ExtractedRawJob[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new RuleReadError('unparsed', 'Служебный адрес вернул не JSON.');
  }
  const items = readPath(parsed, rule.itemsPath);
  if (!Array.isArray(items))
    throw new RuleReadError('unparsed', 'В ответе нет списка по указанному пути.');
  const jobs: ExtractedRawJob[] = [];
  for (const item of items.slice(0, RULE_MAX_JOBS)) {
    const title = cleanText(asText(readPath(item, rule.title)));
    const id = rule.id ? asText(readPath(item, rule.id)) : '';
    const linked = rule.url ? asText(readPath(item, rule.url)) : '';
    const raw =
      linked ||
      (rule.urlTemplate && id ? rule.urlTemplate.replace('{id}', encodeURIComponent(id)) : '');
    if (!title || !raw) continue;
    const url = resolveUrl(raw, rule.requestUrl);
    const location = rule.location ? cleanText(asText(readPath(item, rule.location))) : '';
    jobs.push({
      externalId: id || url,
      title,
      url,
      ...(location ? { location } : {}),
      description: title,
    });
  }
  return jobs;
}

const ANCHOR = /<a\b([^>]{0,1500}?)>([\s\S]{0,2000}?)<\/a>/gi;
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const TITLE_ATTR = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function jobsFromList(
  rule: Extract<ReadingRule, { kind: 'html_list' }>,
  html: string,
): ExtractedRawJob[] {
  const page = new URL(rule.pageUrl);
  const jobs = new Map<string, ExtractedRawJob>();
  for (const match of limitTokenRuns(html).matchAll(ANCHOR)) {
    const attrs = match[1] ?? '';
    const href = HREF.exec(attrs);
    const raw = (href?.[1] ?? href?.[2] ?? '').trim();
    if (!raw || raw.startsWith('#') || /^(javascript|mailto|tel):/i.test(raw)) continue;
    const url = resolveUrl(raw, rule.pageUrl);
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const prefixIsPath = rule.hrefPrefix.startsWith('/');
    const subject = prefixIsPath ? parsed.pathname : parsed.href;
    if (!subject.startsWith(rule.hrefPrefix) || subject.length <= rule.hrefPrefix.length) continue;
    if (parsed.href === page.href || rule.hrefExcludes.some((part) => parsed.href.includes(part)))
      continue;
    const attr = TITLE_ATTR.exec(attrs);
    const title = cleanText(
      rule.titleFrom === 'title_attr'
        ? (attr?.[1] ?? attr?.[2] ?? '')
        : (match[2] ?? '').replace(/<[^>]*>/g, ' '),
    );
    if (!title || title.length > TITLE_MAX || jobs.has(parsed.href)) continue;
    jobs.set(parsed.href, {
      externalId: parsed.pathname.split('/').filter(Boolean).pop() ?? parsed.href,
      title,
      url: parsed.href,
      description: title,
    });
    if (jobs.size >= RULE_MAX_JOBS) break;
  }
  return [...jobs.values()];
}

const LOC = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi;

function locs(xml: string): string[] {
  return [...xml.matchAll(LOC)]
    .map((m) => (m[1] ?? '').replace(/&amp;/g, '&').trim())
    .filter(Boolean);
}

/** «senior-qa-engineer-12345» → «Senior qa engineer»: no model, no guess beyond the address. */
export function titleFromSlug(url: string): string {
  let last = '';
  try {
    last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
  } catch {
    return '';
  }
  const words = last
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .split(/[-_+\s]+/)
    .filter((word) => word && !/^\d+$/.test(word) && !/^[0-9a-f]{8,}$/i.test(word));
  const text = words.join(' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

async function titleFromPage(url: string, deps: RuleReadDeps): Promise<string> {
  const html = limitTokenRuns(await readText(url, deps));
  const posting = extractJsonLdJobs(html, url)[0]?.title;
  if (posting) return posting;
  const heading = /<h1\b[^>]*>([\s\S]{0,400}?)<\/h1>/i.exec(html)?.[1];
  return cleanText((heading ?? '').replace(/<[^>]*>/g, ' '));
}

async function jobsFromSitemap(
  rule: Extract<ReadingRule, { kind: 'sitemap' }>,
  deps: RuleReadDeps,
): Promise<ExtractedRawJob[]> {
  const first = await readText(rule.sitemapUrl, deps);
  let urls = locs(first);
  if (/<sitemapindex/i.test(first)) {
    const children = urls.slice(0, RULE_MAX_CHILD_SITEMAPS);
    urls = [];
    for (const child of children) {
      if (ruleHostProblem({ ...rule, sitemapUrl: child }, rule.sitemapUrl)) continue;
      try {
        urls.push(...locs(await readText(child, deps)));
      } catch {
        // one unreadable part does not hide the others
      }
    }
  }
  const wanted = [...new Set(urls.filter((u) => u.includes(rule.urlIncludes)))].slice(
    0,
    RULE_MAX_JOBS,
  );
  const jobs: ExtractedRawJob[] = [];
  let pagesRead = 0;
  for (const url of wanted) {
    let title = rule.titleFrom === 'slug' ? titleFromSlug(url) : '';
    if (rule.titleFrom === 'page') {
      if (pagesRead >= RULE_MAX_PAGE_TITLES) break;
      pagesRead += 1;
      try {
        title = await titleFromPage(url, deps);
      } catch {
        title = '';
      }
    }
    if (title)
      jobs.push({ externalId: url, title: title.slice(0, TITLE_MAX), url, description: title });
  }
  return jobs;
}

export async function readRuleJobs(
  rule: ReadingRule,
  source: RuleSource,
  deps: RuleReadDeps = {},
): Promise<ExtractedRawJob[]> {
  if (ruleHostProblem(rule, source.targetUrl))
    throw new RuleReadError('forbidden_host', 'Правило ведёт на чужой сайт.');
  if (rule.kind === 'sitemap') return jobsFromSitemap(rule, deps);
  const body = await readText(ruleAddress(rule), deps);
  return rule.kind === 'json' ? jobsFromJson(rule, body) : jobsFromList(rule, body);
}

export type RuleVerdict = 'working' | 'empty' | 'unparsed' | 'unreachable';

export interface RuleCheck {
  readonly verdict: RuleVerdict;
  readonly reason: string;
  readonly vacancies: number;
  readonly samples: readonly { readonly title: string; readonly url: string }[];
  readonly checkedAt: number;
}

export interface RuleRun {
  readonly check: RuleCheck;
  readonly kept: readonly UnifiedVacancy[];
}

/** Runs a rule and judges it by the same quality gate the crawler uses. */
export async function runRule(
  rule: ReadingRule,
  source: RuleSource,
  deps: RuleReadDeps & { now?: () => number } = {},
): Promise<RuleRun> {
  const checkedAt = (deps.now ?? Date.now)();
  const fail = (verdict: RuleVerdict, reason: string): RuleRun => ({
    check: { verdict, reason, vacancies: 0, samples: [], checkedAt },
    kept: [],
  });
  let jobs: ExtractedRawJob[];
  try {
    jobs = await readRuleJobs(rule, source, deps);
  } catch (error) {
    if (!(error instanceof RuleReadError))
      return fail('unreachable', 'Не удалось прочитать адрес правила.');
    return fail(error.failure === 'unreachable' ? 'unreachable' : 'unparsed', error.message);
  }
  if (jobs.length === 0) return fail('empty', 'По правилу не нашлось ни одной вакансии.');
  const vacancies = mapRawJobsToUnified(
    jobs,
    { id: source.id, name: source.name },
    new Date(checkedAt).toISOString(),
  );
  const gate = gateCorporateVacancies(
    vacancies,
    [source.targetUrl, ruleAddress(rule)],
    source.name,
  );
  if (!gate.passed || gate.kept.length === 0)
    return fail(
      'unparsed',
      'Найденное не похоже на вакансии: названия или ссылки не прошли проверку качества.',
    );
  return {
    check: {
      verdict: 'working',
      reason: `По правилу найдено вакансий: ${gate.kept.length}.`,
      vacancies: gate.kept.length,
      samples: gate.kept.slice(0, RULE_SAMPLES).map((v) => ({
        title: v.title.slice(0, TITLE_MAX),
        url: v.provenance.sourceUrl.slice(0, 500),
      })),
      checkedAt,
    },
    kept: gate.kept,
  };
}
