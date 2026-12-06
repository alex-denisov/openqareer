import { leverSalaryPeriod, recruiteeSalaryPeriod } from '../../shared/vacancySalaryPeriod';
import type { UnifiedVacancy } from '../domain/unifiedVacancy';
import { htmlToFeedText } from '../connectors/feedText';
import {
  asArray,
  buildJsonVacancy,
  firstOf,
  fromEpochMilliseconds,
  fromIso,
  fromLooseDate,
  isUsableVacancy,
  listOf,
  numeric,
  record,
  text,
  UNREADABLE,
  type JsonAdapterContext,
  type JsonRecord,
} from './jsonVacancyRecord';
import {
  JOIN_PAGE_SIZE,
  PAYCOM_PORTAL_BASE,
  PAYLOCITY_BASE,
  readJoin,
  readPaycom,
  readPaylocity,
} from './atsListingReaders';
import { EXTERNAL_ATS_PROVIDERS } from './atsBoardExternalProviders';
import {
  readAvatureBoard,
  readGemBoard,
  readMokaHRBoard,
  readRipplingBoard,
} from './atsBoardExtendedReaders';

/**
 * Текст Lever лежит в трёх местах: вступление, списки («Requirements»,
 * «Responsibilities» — HTML) и заключение. Раньше бралось только вступление,
 * и требования терялись (B535).
 */
function leverText(job: JsonRecord): string {
  const lists = (asArray(job.lists) ?? []).map((item) => {
    const list = record(item);
    const body = htmlToFeedText(text(list.content)).trim();
    return body ? [text(list.text).trim(), body].filter(Boolean).join('\n') : '';
  });
  const parts = [
    text(job.descriptionPlain) || htmlToFeedText(text(job.description)),
    ...lists,
    text(job.additionalPlain) || htmlToFeedText(text(job.additional)),
  ]
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts.join('\n\n') : text(job.text);
}

/**
 * B202 — вакансии прямо с карьерной доски работодателя.
 *
 * Это не шесть новых площадок, а одно семейство: у каждого провайдера один
 * адрес с подстановкой доски компании, поэтому источник называется
 * `ats-<провайдер>-<доска>`, а разбор выбирается по провайдеру. Адреса и формы
 * записей замерены живьём 2026-09-05 с маршрута eu-prod — таблица в тикете
 * B202; ничего здесь не перенесено из памяти агента.
 *
 * Вакансия с такой доски доверенная по построению: работодатель известен, ссылка
 * ведёт к нему, дата настоящая (опорный класс доверия из B200).
 */
export type AtsProvider =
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
  | 'paylocity'
  | 'join'
  | 'paycom'
  | 'gem'
  | 'rippling'
  | 'avature'
  | 'mokahr';

/**
 * Что площадка разрешила словами в своём `robots.txt` на 2026-09-05. Запрет —
 * такой же замер, как и ответ ленты, и он обязан жить в коде, а не в памяти
 * агента: SmartRecruiters отдаёт 4811 вакансий Bosch и при этом запрещает обход
 * всем, кроме `LinkedInBot`.
 */
export type AtsCrawlPermission = 'allowed' | 'robots_forbidden';

export interface AtsProviderContract {
  readonly provider: AtsProvider;
  readonly name: string;
  /** Адрес ленты доски. Подставляется слаг компании у этого провайдера. */
  readonly endpoint: (board: string) => string;
  /** Публичная страница доски — её видит кандидат, не сервер. */
  readonly boardUrl: (board: string) => string;
  readonly crawlPermission: AtsCrawlPermission;
  readonly robotsNote: string;
  readonly measuredAt: string;
  /** Slower public boards can declare a lower polling rate than the default. */
  readonly refreshIntervalMinutes?: number;
  /** Public APIs with per-posting detail calls can bound each source pass. */
  readonly maxDetailRequestsPerSync?: number;
  /** Minimum gap between all requests to this provider host in this process. */
  readonly minRequestIntervalMs?: number;
}

const CORE_ATS_PROVIDERS: readonly AtsProviderContract[] = [
  {
    provider: 'greenhouse',
    name: 'Greenhouse',
    // `content=true` — иначе лента отдаёт вакансии вовсе без текста: карточка
    // выходит с одним названием, а сопоставлять требования не с чем. Замер:
    // `stripe` — 384 343 б без текста и 1 751 831 б с текстом (2026-09-05).
    endpoint: (board) => `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`,
    boardUrl: (board) => `https://boards.greenhouse.io/${board}`,
    crawlPermission: 'allowed',
    robotsNote: 'Disallow только /embed/ — лента разрешена (замер 2026-09-05)',
    measuredAt: '2026-09-05',
  },
  {
    provider: 'lever',
    name: 'Lever',
    endpoint: (board) =>
      board.startsWith('eu-') || board.startsWith('eu/')
        ? `https://api.eu.lever.co/v0/postings/${board.slice(3)}?mode=json`
        : `https://api.lever.co/v0/postings/${board}?mode=json`,
    boardUrl: (board) =>
      board.startsWith('eu-') || board.startsWith('eu/')
        ? `https://jobs.eu.lever.co/${board.slice(3)}`
        : `https://jobs.lever.co/${board}`,
    crawlPermission: 'allowed',
    robotsNote: 'Allow: / при Crawl-delay: 1 (замер 2026-09-05)',
    measuredAt: '2026-09-05',
  },
  {
    provider: 'ashby',
    name: 'Ashby',
    endpoint: (board) => `https://api.ashbyhq.com/posting-api/job-board/${board}`,
    boardUrl: (board) => `https://jobs.ashbyhq.com/${board}`,
    crawlPermission: 'allowed',
    robotsNote: 'robots.txt отвечает Unauthorized — запрета словами нет (замер 2026-09-05)',
    measuredAt: '2026-09-05',
  },
  {
    provider: 'workable',
    name: 'Workable',
    endpoint: (board) => `https://apply.workable.com/api/v1/widget/accounts/${board}?details=true`,
    boardUrl: (board) => `https://apply.workable.com/${board}/`,
    crawlPermission: 'allowed',
    robotsNote: 'Disallow пуст; Content-Signal ai-train=no — учить на содержимом нельзя',
    measuredAt: '2026-09-05',
  },
  {
    provider: 'recruitee',
    name: 'Recruitee',
    endpoint: (board) => `https://${board}.recruitee.com/api/offers/`,
    boardUrl: (board) => `https://${board}.recruitee.com/`,
    crawlPermission: 'allowed',
    robotsNote: 'Disallow: /v/ — /api/offers/ разрешён (замер 2026-09-05)',
    measuredAt: '2026-09-05',
  },
  {
    provider: 'smartrecruiters',
    name: 'SmartRecruiters',
    endpoint: (board) => `https://api.smartrecruiters.com/v1/companies/${board}/postings?limit=100`,
    boardUrl: (board) => `https://jobs.smartrecruiters.com/${board}`,
    crawlPermission: 'allowed',
    robotsNote:
      'robotsOverride владельца: открытый Job Postings API каталога вакансий компаний (замер 2026-09-14)',
    measuredAt: '2026-09-14',
  },
  {
    provider: 'breezy',
    name: 'Breezy HR',
    endpoint: (board) => `https://${board}.breezy.hr/json`,
    boardUrl: (board) => `https://${board}.breezy.hr`,
    crawlPermission: 'allowed',
    robotsNote: 'Публичная JSON-лента вакансий компании (замер 2026-09-14)',
    measuredAt: '2026-09-14',
  },
  {
    provider: 'pinpoint',
    name: 'Pinpoint',
    endpoint: (board) => `https://${board}.pinpointhq.com/postings.json`,
    boardUrl: (board) => `https://${board}.pinpointhq.com`,
    crawlPermission: 'allowed',
    robotsNote: 'Публичная JSON-лента вакансий компании (замер 2026-09-14)',
    measuredAt: '2026-09-14',
  },
  {
    provider: 'personio',
    name: 'Personio',
    endpoint: (board) => `https://${board}.jobs.personio.de/xml`,
    boardUrl: (board) => `https://${board}.jobs.personio.de/`,
    crawlPermission: 'allowed',
    robotsNote: 'robots.txt отсутствует (404), запрета словами нет (замер 2026-09-18)',
    measuredAt: '2026-09-18',
  },
  {
    provider: 'bamboohr',
    name: 'BambooHR',
    endpoint: (board) => `https://${board}.bamboohr.com/careers/list`,
    boardUrl: (board) => `https://${board}.bamboohr.com/careers`,
    crawlPermission: 'allowed',
    robotsNote: 'User-Agent: * с пустым Disallow (замер 2026-11-09, B628)',
    measuredAt: '2026-11-09',
  },
  {
    provider: 'teamtailor',
    name: 'Teamtailor',
    endpoint: (board) => `https://${board}.teamtailor.com/jobs.rss`,
    boardUrl: (board) => `https://${board}.teamtailor.com/jobs`,
    crawlPermission: 'allowed',
    robotsNote:
      'Disallow только /app/, /messages/ и т.п. — /jobs.rss разрешён (замер 2026-11-09, B628)',
    measuredAt: '2026-11-09',
  },
  // B646-5: три провайдера перенесены из freehire (MIT, NOTICE); разбор — atsListingReaders.
  {
    provider: 'paylocity',
    name: 'Paylocity',
    // Доска — GUID компании; весь список одним HTML с window.pageData.Jobs.
    endpoint: (board) => `${PAYLOCITY_BASE}/Recruiting/Jobs/All/${board}`,
    boardUrl: (board) => `${PAYLOCITY_BASE}/Recruiting/Jobs/All/${board}`,
    crawlPermission: 'allowed',
    robotsNote:
      'robots.txt отсутствует (404), запрета словами нет; Cabot Properties — 8 вакансий одной страницей, текст только обрезком (замер 2026-11-11, B646-5)',
    measuredAt: '2026-11-11',
  },
  {
    provider: 'join',
    name: 'JOIN',
    // Доска — числовой id компании; pageSize больше 5 Join отвергает 422.
    endpoint: (board) =>
      `https://join.com/api/public/companies/${board}/jobs?page=1&pageSize=${JOIN_PAGE_SIZE}`,
    boardUrl: (board) => `https://join.com/companies/${board}`,
    crawlPermission: 'allowed',
    robotsNote:
      'Disallow только /*/lp/ — /api/public/ разрешён; Just Hiring (167291) — 2 вакансии, текста в списке нет; лимит частоты ~2 запроса/с (freehire) (замер 2026-11-11, B646-5)',
    measuredAt: '2026-11-11',
  },
  {
    provider: 'paycom',
    name: 'Paycom',
    // Доска — 32-значный ключ клиента; страница портала несёт JWT для API.
    endpoint: (board) => `${PAYCOM_PORTAL_BASE}/${board}/jobs/1`,
    boardUrl: (board) => `${PAYCOM_PORTAL_BASE}/${board}/career-page`,
    crawlPermission: 'robots_forbidden',
    robotsNote:
      'robots.txt хоста API разрешает только /api/ats/job-postings/ и /api/ats/company-name; список /api/ats/job-posting-previews/search под Disallow: / (CHOC — 11 вакансий, замер 2026-11-11, B646-5)',
    measuredAt: '2026-11-11',
  },
];

export const ATS_PROVIDERS: readonly AtsProviderContract[] = [
  ...CORE_ATS_PROVIDERS,
  ...EXTERNAL_ATS_PROVIDERS,
];

const CONTRACTS: Readonly<Record<AtsProvider, AtsProviderContract>> = Object.fromEntries(
  ATS_PROVIDERS.map((contract) => [contract.provider, contract]),
) as Record<AtsProvider, AtsProviderContract>;

const SOURCE_ID_PREFIX = 'ats-';

export function atsBoardSourceId(provider: AtsProvider, board: string): string {
  return `${SOURCE_ID_PREFIX}${provider}-${board}`;
}

export interface AtsBoardRef {
  readonly provider: AtsProvider;
  readonly board: string;
}

/**
 * Слаг доски сам может содержать дефисы (`nova-labs`), поэтому разбор идёт от
 * известного провайдера, а не по первому дефису.
 */
export function parseAtsBoardSourceId(sourceId: string): AtsBoardRef | null {
  if (!sourceId.startsWith(SOURCE_ID_PREFIX)) return null;
  const rest = sourceId.slice(SOURCE_ID_PREFIX.length);
  for (const contract of ATS_PROVIDERS) {
    const head = `${contract.provider}-`;
    if (rest.startsWith(head)) {
      const board = rest.slice(head.length);
      return board.length > 0 ? { provider: contract.provider, board } : null;
    }
  }
  return null;
}

export function atsBoardContract(provider: AtsProvider): AtsProviderContract {
  return CONTRACTS[provider];
}

export function atsBoardEndpoint(provider: AtsProvider, board: string): string {
  return CONTRACTS[provider].endpoint(board);
}

export function hasAtsBoardAdapter(sourceId: string): boolean {
  return parseAtsBoardSourceId(sourceId) !== null;
}

export function normalizeAtsBoard(
  sourceId: string,
  payload: unknown,
  context: JsonAdapterContext,
): UnifiedVacancy[] {
  const ref = parseAtsBoardSourceId(sourceId);
  if (!ref) throw new Error(`vacancy_source_adapter_missing: ${sourceId}`);
  return READERS[ref.provider](payload, context, sourceId, ref.board).filter(isUsableVacancy);
}

type BoardReader = (
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
) => UnifiedVacancy[];

/** Имя работодателя: сначала то, что публикует сама доска, иначе — реестр. */
function employer(published: string, context: JsonAdapterContext, board: string): string {
  return published.trim() || context.sourceName?.trim() || board;
}

const READERS: Readonly<Record<AtsProvider, BoardReader>> = {
  greenhouse: (payload, context, sourceId, board) =>
    listOf(payload, (value) => asArray(record(value).jobs)).map((item) => {
      const job = record(item);
      const offices = asArray(job.offices);
      const officeLocation = firstOf(
        offices?.map((off) => text(record(off).location) || text(record(off).name)),
      );
      const location = text(record(job.location).name) || officeLocation || undefined;
      const departments =
        asArray(job.departments)
          ?.map((dept) => text(record(dept).name))
          .filter(Boolean) ?? [];
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: text(job.id),
        title: text(job.title),
        company: employer(text(job.company_name), context, board),
        location,
        isRemote: /\bremote\b/i.test(location ?? ''),
        description: text(job.content) || text(job.title),
        skills: departments,
        url: text(job.absolute_url),
        publishedAt: fromIso(job.updated_at ?? job.first_published),
      });
    }),

  lever: (payload, context, sourceId, board) =>
    listOf(payload, asArray).map((item) => {
      const job = record(item);
      const categories = record(job.categories);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: text(job.id),
        title: text(job.text),
        // Lever не публикует работодателя в записи вовсе: его называет реестр.
        company: employer('', context, board),
        location: text(categories.location) || undefined,
        isRemote: text(job.workplaceType).toLowerCase() === 'remote',
        description: leverText(job),
        skills: [],
        employmentType: text(categories.commitment) || undefined,
        salary: leverSalary(job.salaryRange),
        url: text(job.hostedUrl) || text(job.applyUrl),
        publishedAt: fromEpochMilliseconds(job.createdAt),
      });
    }),

  ashby: (payload, context, sourceId, board) =>
    listOf(payload, (value) => asArray(record(value).jobs))
      // `isListed: false` — вакансия снята с публичной доски самим работодателем.
      .filter((item) => record(item).isListed !== false)
      .map((item) => {
        const job = record(item);
        return buildJsonVacancy({
          sourceId,
          context,
          externalId: text(job.id),
          title: text(job.title),
          // Ashby тоже не называет работодателя в записи.
          company: employer('', context, board),
          location: text(job.location) || undefined,
          isRemote: job.isRemote === true,
          description: text(job.descriptionPlain) || text(job.descriptionHtml) || text(job.title),
          skills: [],
          employmentType: text(job.employmentType) || undefined,
          url: text(job.jobUrl) || text(job.applyUrl),
          publishedAt: fromIso(job.publishedAt),
        });
      }),

  workable: (payload, context, sourceId, board) => {
    const account = record(payload);
    const accountName = text(account.name);
    return listOf(payload, (value) => asArray(record(value).jobs)).map((item) => {
      const job = record(item);
      const descParts = [text(job.description), text(job.requirements), text(job.benefits)].filter(
        Boolean,
      );
      const description = descParts.join('\n\n') || text(job.title);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: text(job.shortcode),
        title: text(job.title),
        company: employer(accountName, context, board),
        location: placeOf(text(job.city), text(job.country)),
        isRemote: job.telecommuting === true,
        description,
        skills: [],
        employmentType: text(job.employment_type) || undefined,
        experienceLevel: text(job.experience) || undefined,
        url: text(job.url) || text(job.shortlink),
        publishedAt: fromLooseDate(job.published_on ?? job.created_at),
      });
    });
  },

  recruitee: (payload, context, sourceId, board) =>
    listOf(payload, (value) => asArray(record(value).offers)).map((item) => {
      const offer = record(item);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: text(offer.id),
        title: text(offer.title),
        company: employer(text(offer.company_name), context, board),
        location: text(offer.location) || placeOf(text(offer.city), text(offer.country)),
        isRemote: offer.remote === true,
        description: text(offer.description) || text(offer.title),
        skills: [],
        salary: recruiteeSalary(offer.salary),
        url: text(offer.careers_url) || text(offer.careers_apply_url),
        publishedAt: fromLooseDate(offer.published_at ?? offer.created_at),
      });
    }),

  smartrecruiters: (payload, context, sourceId, board) =>
    listOf(payload, (value) => asArray(record(value).content)).map((item) => {
      const posting = record(item);
      const location = record(posting.location);
      const id = text(posting.id);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: id,
        title: text(posting.name),
        company: employer(text(record(posting.company).name), context, board),
        location: text(location.fullLocation) || text(location.city) || undefined,
        isRemote: location.remote === true,
        // Список постингов не содержит текста вакансии — за ним нужен второй
        // запрос на карточку. Пока его нет, описанием остаётся само название:
        // придумывать содержание запрещено (B161).
        description: text(posting.name),
        skills: [],
        employmentType: text(record(posting.typeOfEmployment).label) || undefined,
        experienceLevel: text(record(posting.experienceLevel).label) || undefined,
        url: `https://jobs.smartrecruiters.com/${board}/${id}`,
        publishedAt: fromIso(posting.releasedDate),
      });
    }),

  breezy: (payload, context, sourceId, board) =>
    listOf(payload, (value) => asArray(value) ?? asArray(record(value).jobs)).map((item) => {
      const job = record(item);
      const loc = record(job.location);
      const location =
        text(job.location) ||
        text(loc.name) ||
        placeOf(text(loc.city), text(loc.country)) ||
        undefined;
      const isRemote =
        loc.is_remote === true ||
        job.is_remote === true ||
        job.telecommuting === true ||
        /\bremote\b/i.test(location ?? '');
      const typeRecord = record(job.type);
      const employmentType = text(typeRecord.name) || text(job.type) || undefined;
      const id = text(job.id);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: id,
        title: text(job.name) || text(job.title),
        company: employer(text(record(job.company).name) || text(job.company), context, board),
        location,
        isRemote,
        description:
          text(job.description) || text(job.description_plain) || text(job.name) || text(job.title),
        skills: [],
        employmentType,
        url: text(job.url) || `https://${board}.breezy.hr/p/${id}`,
        publishedAt: fromLooseDate(
          job.published_date ?? job.published_at ?? job.updated_at ?? job.created_at,
        ),
      });
    }),

  pinpoint: (payload, context, sourceId, board) =>
    listOf(payload, (value) => asArray(record(value).data) ?? asArray(value)).map((item) => {
      const job = record(item);
      const loc = record(job.location);
      const location =
        text(job.location) ||
        text(loc.name) ||
        placeOf(text(loc.city), text(loc.country)) ||
        undefined;
      const isRemote =
        loc.remote === true ||
        loc.is_remote === true ||
        job.is_remote === true ||
        /\bremote\b/i.test(location ?? '');
      const typeRecord = record(job.employment_type);
      const employmentType =
        text(typeRecord.name) ||
        text(job.employment_type) ||
        text(record(job.type).name) ||
        text(job.type) ||
        undefined;
      const id = text(job.id);
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: id,
        title: text(job.title) || text(job.name),
        company: employer(text(record(job.company).name) || text(job.company), context, board),
        location,
        isRemote,
        description:
          text(job.description) || text(job.description_plain) || text(job.title) || text(job.name),
        skills: [],
        employmentType,
        url: text(job.url) || text(job.job_url) || `https://${board}.pinpointhq.com/postings/${id}`,
        publishedAt: fromLooseDate(job.published_at ?? job.created_at ?? job.updated_at),
      });
    }),

  gem: readGemBoard,
  rippling: readRipplingBoard,
  avature: readAvatureBoard,
  mokahr: readMokaHRBoard,

  bamboohr: readBamboohr,
  paylocity: readPaylocity,
  join: readJoin,
  paycom: readPaycom,
  teamtailor: readTeamtailor,
  personio: (payload, context, sourceId, board) => {
    const xml = typeof payload === 'string' ? payload : '';
    if (!/<workzag-jobs\b/i.test(xml)) throw new Error(UNREADABLE);
    return [...xml.matchAll(/<position\b[^>]*>([\s\S]*?)<\/position>/gi)].map((match) => {
      const position = match[1] ?? '';
      const id = xmlTag(position, 'id');
      const title = xmlTag(position, 'name');
      const company = xmlTag(position, 'subcompany') || employer('', context, board);
      const offices = [xmlTag(position, 'office'), ...xmlTags(position, 'office')]
        .map((office) => office.trim())
        .filter((office, index, all) => office.length > 0 && all.indexOf(office) === index);
      const description = [
        xmlTag(position, 'department'),
        xmlTag(position, 'recruitingCategory'),
        xmlTag(position, 'seniority'),
        xmlTag(position, 'yearsOfExperience'),
      ]
        .filter(Boolean)
        .join(' · ');
      return buildJsonVacancy({
        sourceId,
        context,
        externalId: id,
        title,
        company,
        location: offices.join(', ') || undefined,
        isRemote: offices.some((office) => /remote|remotely|удалён/i.test(office)),
        description: description || title,
        skills: [],
        employmentType:
          [xmlTag(position, 'employmentType'), xmlTag(position, 'schedule')]
            .filter(Boolean)
            .join(' · ') || undefined,
        experienceLevel: xmlTag(position, 'seniority') || undefined,
        url: id ? `https://${board}.jobs.personio.de/job/${id}` : '',
        publishedAt: fromIso(xmlTag(position, 'createdAt')),
      });
    });
  },
};

/** Текст из XML, где разметка ещё и экранирована (&lt;p&gt;): декодировать и снять дважды. */
function cleanEscapedHtml(value: string): string {
  return cleanXmlText(
    cleanXmlText(value).replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code)),
    ),
  );
}

function readBamboohr(
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy[] {
  return listOf(payload, (value) => asArray(record(value).result)).map((item) => {
    const job = record(item);
    const place = record(job.atsLocation);
    const legacy = record(job.location);
    const location =
      [
        text(place.city) || text(legacy.city),
        text(place.state) || text(legacy.state),
        text(place.country),
      ]
        .filter(Boolean)
        .join(', ') || undefined;
    const status = text(job.employmentStatusLabel);
    const id = text(job.id);
    return buildJsonVacancy({
      sourceId,
      context,
      externalId: id,
      title: text(job.jobOpeningName),
      company: employer('', context, board),
      location,
      isRemote: job.isRemote === true || /remote/i.test(status),
      description:
        [text(job.departmentLabel), status].filter(Boolean).join(' · ') || text(job.jobOpeningName),
      skills: [],
      employmentType: status || undefined,
      url: id ? `https://${board}.bamboohr.com/careers/${id}` : '',
      // Дата приходит из карточки (bamboohrBoardFetch); без неё — неизвестна.
      publishedAt: fromIso(job.datePosted),
    });
  });
}

function readTeamtailor(
  payload: unknown,
  context: JsonAdapterContext,
  sourceId: string,
  board: string,
): UnifiedVacancy[] {
  const xml = typeof payload === 'string' ? payload : '';
  if (!/<rss\b/i.test(xml)) throw new Error(UNREADABLE);
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((match) => {
    const item = match[1] ?? '';
    const location = [
      xmlTag(item, 'tt:city') || xmlTag(item, 'tt:name'),
      xmlTag(item, 'tt:country'),
    ]
      .filter(Boolean)
      .join(', ');
    const pub = Date.parse(xmlTag(item, 'pubDate'));
    return buildJsonVacancy({
      sourceId,
      context,
      externalId: xmlTag(item, 'guid'),
      title: xmlTag(item, 'title'),
      company: employer('', context, board),
      location: location || undefined,
      isRemote: /fully|remote/i.test(xmlTag(item, 'remoteStatus')),
      description: cleanEscapedHtml(xmlTags(item, 'description')[0] ?? '') || xmlTag(item, 'title'),
      skills: xmlTag(item, 'tt:department') ? [xmlTag(item, 'tt:department')] : [],
      url: xmlTag(item, 'link'),
      publishedAt: fromIso(Number.isFinite(pub) ? new Date(pub).toISOString() : undefined),
    });
  });
}

function xmlTags(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map(
    (match) => cleanXmlText(match[1] ?? ''),
  );
}

function xmlTag(xml: string, tag: string): string {
  return xmlTags(xml, tag)[0] ?? '';
}

function cleanXmlText(value: string): string {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function placeOf(city: string, country: string): string | undefined {
  const parts = [city, country].map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function leverSalary(value: unknown): UnifiedVacancy['salary'] | undefined {
  const salary = rangeSalary(value);
  if (!salary) return undefined;
  const rawPeriod = record(value).interval;
  const period = leverSalaryPeriod(rawPeriod);
  return period && typeof rawPeriod === 'string'
    ? {
        ...salary,
        period,
        periodEvidence: { field: 'lever.salaryRange.interval', value: rawPeriod },
      }
    : salary;
}

/** B803: период назван площадкой. Вилка с периодом без нашей подписи (неделя, день) не берётся. */
function recruiteeSalary(value: unknown): UnifiedVacancy['salary'] | undefined {
  const salary = rangeSalary(value);
  if (!salary) return undefined;
  const rawPeriod = text(record(value).period).trim();
  if (!rawPeriod) return salary;
  const period = recruiteeSalaryPeriod(rawPeriod);
  return period
    ? { ...salary, period, periodEvidence: { field: 'recruitee.salary.period', value: rawPeriod } }
    : undefined;
}

/**
 * Вилка приходит и числами (Lever), и строками (Recruitee). Нулевая вилка у
 * Lever означает «не указана», а не «ноль».
 */
function rangeSalary(value: unknown): UnifiedVacancy['salary'] | undefined {
  const range: JsonRecord = record(value);
  const from = numeric(range.min);
  const to = numeric(range.max);
  const currency = text(range.currency).trim() || undefined;
  if (!from && !to) return undefined;
  return { from: from || undefined, to: to || undefined, currency };
}

export { UNREADABLE as ATS_PAYLOAD_UNREADABLE };
