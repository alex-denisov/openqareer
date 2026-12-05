import { createHash } from 'node:crypto';
import type { UnifiedVacancy } from '../domain/unifiedVacancy';
import { calculateVacancyFingerprint } from '../vacancies/vacancyFingerprint';
import { extractSkillsFromText, parseSalaryText } from './telegramChannelParser';
import { decodeFeedEntities, htmlToFeedText, unwrapCdata } from './feedText';

/**
 * Как эта лента называет работодателя.
 *
 * Формы объявляются площадкой, а не угадываются: «Data Analyst at Scale» —
 * должность целиком, и резать её по « at » только потому, что предлог там
 * встретился, значит выдумать работодателя «Scale».
 *
 *   title-colon-prefix — «Reddit: Director, Privacy Legal» (We Work Remotely)
 *   title-at-suffix    — «Staff Systems Engineer, IT at GitLab» (NoDesk)
 */
export type RssEmployerShape = 'title-colon-prefix' | 'title-at-suffix';

interface RssFeedMeta {
  sourceId: string;
  sourceUrl: string;
  /**
   * Работодатель всей ленты. Ставится только для собственной ленты компании:
   * у агрегатора работодатель свой в каждой записи, и подстановка сюда имени
   * площадки печатала «Himalayas» там, где кандидат ждёт нанимателя.
   */
  companyName?: string;
  employerShape?: RssEmployerShape;
  observedAt: string;
}

/**
 * Тег с именем компании внутри записи — с любым префиксом пространства имён
 * (`himalayasJobs:companyName`) и без него.
 */
const ITEM_COMPANY_TAGS = ['companyName', 'company'] as const;

/** Автор записи — работодатель, если это не адрес почты (Хабр Карьера). */
function authorEmployer(itemXml: string): string | null {
  const author = extractXmlTag(itemXml, '(?:[a-z0-9]+:)?author');
  if (!author) return null;
  const value = decodeFeedEntities(unwrapCdata(author)).trim();
  return value && !value.includes('@') ? value : null;
}

function itemCompanyTag(itemXml: string): string | null {
  for (const tag of ITEM_COMPANY_TAGS) {
    const raw = extractXmlTag(itemXml, `(?:[a-z0-9]+:)?${tag}`);
    if (!raw) continue;
    const value = decodeFeedEntities(unwrapCdata(raw)).trim();
    if (value) return value;
  }
  return null;
}

/**
 * Служебная обёртка Хабр Карьеры: «Требуется «Senior Golang Developer»» и
 * «Требуется «Java Developer eFX» (Москва)». Слово площадки и город в поле
 * должности — не должность; на проде 2026-09-06 их читал каждый кандидат.
 *
 * Город отличается от уточнения должности местом скобок: площадка ставит его
 * **за** кавычками, а уточнение вроде «Java (Т-банк)» живёт внутри них.
 * Гадать по словарю городов не нужно — форма сама всё говорит.
 */
const REQUIRED_TITLE = /^требуется\s+[«"“](.+?)[»"”]\s*(?:\(([^()]+)\))?\s*$/iu;

function unwrapRequiredTitle(title: string): { title: string; location?: string } {
  const match = REQUIRED_TITLE.exec(title.trim());
  if (!match) return { title };
  const place = match[2]?.trim();
  return place ? { title: match[1].trim(), location: place } : { title: match[1].trim() };
}

/**
 * Работодатель и должность из записи. Пустой работодатель — законный исход:
 * `employerLabel` скажет «Работодатель не указан», и это честнее выдуманного
 * имени, по которому вакансию не найти.
 */
function splitEmployer(
  title: string,
  itemXml: string,
  meta: RssFeedMeta,
): { title: string; company: string } {
  const named = itemCompanyTag(itemXml) ?? authorEmployer(itemXml);
  if (named) return { title, company: named };

  if (meta.employerShape === 'title-colon-prefix') {
    const match = /^([^:]{2,60}):\s+(.{3,})$/u.exec(title);
    if (match) return { title: match[2].trim(), company: match[1].trim() };
  }
  if (meta.employerShape === 'title-at-suffix') {
    const match = /^(.{3,})\s+at\s+([^\s].{0,59})$/u.exec(title);
    if (match) return { title: match[1].trim(), company: match[2].trim() };
  }

  return { title, company: meta.companyName ?? '' };
}

/**
 * A public feed is untrusted input. Only absolute HTTP(S) links without
 * credentials may leave the parser; relative item links resolve against the
 * configured feed URL. `sourceUrl` itself is checked before it is used as the
 * fallback for feeds that omit an item link.
 */
function safeHttpUrl(value: string, baseUrl?: string): string | null {
  try {
    const url = baseUrl ? new URL(value.trim(), baseUrl) : new URL(value.trim());
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username.length > 0 ||
      url.password.length > 0
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

function itemUrl(itemXml: string, sourceUrl: string): string | null {
  const rawLink = extractXmlTag(itemXml, 'link');
  if (!rawLink?.trim()) return safeHttpUrl(sourceUrl);

  const decoded = decodeFeedEntities(unwrapCdata(rawLink)).trim();
  return decoded ? safeHttpUrl(decoded, sourceUrl) : safeHttpUrl(sourceUrl);
}

function parseRssItem(itemXml: string, meta: RssFeedMeta): UnifiedVacancy | null {
  const title = extractXmlTag(itemXml, 'title');
  const link = itemUrl(itemXml, meta.sourceUrl);
  const guid = extractXmlTag(itemXml, 'guid') || link || meta.sourceUrl;
  const pubDate = extractXmlTag(itemXml, 'pubDate') || meta.observedAt;
  const description = extractXmlTag(itemXml, 'description');

  if (!title || !description || !link) return null;

  // A feed wraps whichever fields it likes in CDATA. Stripping it only from
  // the description printed `<![CDATA[…]]>` inside the title of every card the
  // candidate saw (found on the B164 prod walk).
  const cleanTitle = decodeFeedEntities(unwrapCdata(title));
  // Feeds like We Work Remotely escape a whole HTML body into the description,
  // so decoding alone would hand the candidate markup (B164 prod walk).
  const cleanDesc = htmlToFeedText(decodeFeedEntities(unwrapCdata(description)));
  const employer = splitEmployer(decodeFeedEntities(unwrapCdata(title)), itemXml, meta);
  const company = employer.company;
  const named = unwrapRequiredTitle(employer.title);
  const isRemote = /remote|удален|anywhere/i.test(cleanDesc) || /remote/i.test(cleanTitle);
  const salary = parseSalaryText(cleanDesc);
  const requiredSkills = extractSkillsFromText(`${cleanTitle} ${cleanDesc}`);

  const fingerprint = calculateVacancyFingerprint({
    title: named.title,
    company,
    description: cleanDesc,
    salaryFrom: salary?.from,
    salaryTo: salary?.to,
    currency: salary?.currency,
  });

  return {
    // A digest, not a prefix. Truncating the escaped guid to 32 characters
    // collapsed every item of a feed whose links share a longer prefix —
    // `https%3A%2F%2Fweworkremotely.com%2F` alone is 35 — so one sync that kept
    // 79 vacancies left exactly one in the pool (found on the B164 prod walk).
    id: `rss-${meta.sourceId}-${createHash('sha256').update(guid, 'utf8').digest('hex').slice(0, 32)}`,
    fingerprint,
    title: named.title,
    company,
    ...(named.location ? { location: named.location } : {}),
    isRemote,
    salary,
    description: cleanDesc,
    requiredSkills,
    url: link,
    provenance: {
      sourceType: 'rss',
      sourceId: meta.sourceId,
      sourceUrl: meta.sourceUrl,
      externalId: guid,
      observedAt: meta.observedAt,
    },
    publishedAt: parseDateSafe(pubDate),
    status: 'active',
  };
}

export function parseRssJobFeed(xml: string, meta: RssFeedMeta): UnifiedVacancy[] {
  const sourceUrl = safeHttpUrl(meta.sourceUrl);
  if (!sourceUrl) throw new Error('rss_source_url_invalid');
  const safeMeta = { ...meta, sourceUrl };
  const vacancies: UnifiedVacancy[] = [];
  const itemPattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  for (const match of xml.matchAll(itemPattern)) {
    const parsed = parseRssItem(match[1], safeMeta);
    if (parsed) vacancies.push(parsed);
  }

  return vacancies;
}

/** `tag` может быть шаблоном пространства имён, поэтому в закрывающем теге тоже. */
function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

function parseDateSafe(raw: string): string {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}
