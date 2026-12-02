import { resolveRenamedCompany } from '../domain/companyAliases';
import { UNKNOWN_PUBLISHED_AT } from './jsonVacancyRecord';
import { isAtsBoardSourceId } from './atsSourceId';
import { sourceKind } from './poolLiveness';
import { withTextSalary } from './textSalary';
import { periodOfEvidence } from '../../shared/vacancySalaryPeriod';
import type {
  UnifiedVacancy,
  VacancyCluster,
  VacancyProvenance,
  VacancySalary,
} from '../domain/unifiedVacancy';
import { createHash } from 'node:crypto';
import { normalizeTextForComparison } from './vacancyFingerprint';
import { runSteps, type Steps } from './yieldingSteps';

const ATS_URL_REGEX =
  /(https?:\/\/(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.lever\.co|api\.eu\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com|[a-z0-9-]+\.recruitee\.com|[a-z0-9-]+\.pinpointhq\.com|[a-z0-9-]+\.myworkdayjobs\.com)\/[^\s"')]+)/i;

export function getSourcePriority(provenance: VacancyProvenance): number {
  // 0. Канал компании в LinkedIn по org_id (B622): основной канал компании без
  // своего сайта и ATS — выше общих площадок, как доска работодателя.
  if (provenance.sourceId.startsWith('src-company-li-')) return 100;

  // 1. Direct employer career sites and ATS boards (Priority: 100)
  // Whether delivered via direct scraping, JSON API, RSS (e.g. company career RSS), or ATS adapter
  if (
    isAtsBoardSourceId(provenance.sourceId) ||
    provenance.sourceType === 'career_site' ||
    provenance.sourceType === 'direct' ||
    provenance.sourceId === 'src-tradingview' ||
    ATS_URL_REGEX.test(provenance.sourceUrl)
  ) {
    return 100;
  }

  // 2. Telegram / Social community channels (Priority: 20)
  // Telegram has lower priority than job boards/aggregators because it is mostly NDA, secondary reposts, grey market, or closed hiring
  if (
    provenance.sourceType === 'telegram' ||
    provenance.sourceId.startsWith('src-tg-') ||
    provenance.sourceId.startsWith('tg-')
  ) {
    return 20;
  }

  // 3. Job Boards and Aggregators (Priority: 50)
  // hh.ru, LinkedIn, Glassdoor, Naukri, Monster, ZipRecruiter, Remotive, WeWorkRemotely, TheMuse, BDJobs, Bayt, Wellfound, etc.
  // All job boards/aggregators are equal: below direct employer sites (100) and above Telegram (20).
  if (
    provenance.sourceType === 'hh' ||
    provenance.sourceType === 'hh_search' ||
    provenance.sourceType === 'browser_session' ||
    provenance.sourceType === 'linkedin_crawler' ||
    provenance.sourceType === 'remotive' ||
    provenance.sourceType === 'json_api' ||
    provenance.sourceType === 'rss'
  ) {
    return 50;
  }

  return 10;
}

function normalizeRoleTitle(title: string): string {
  return title
    .replace(/\b(developer|engineer|разработчик|инженер)\b/gi, 'dev')
    .replace(/\b(golang|go)\b/gi, 'go')
    .replace(/\b(front[- ]?end|фронтенд)\b/gi, 'frontend')
    .replace(/\b(back[- ]?end|бэкенд)\b/gi, 'backend');
}

export function extractAtsLink(text?: string): string | null {
  if (!text) return null;
  const match = ATS_URL_REGEX.exec(text);
  if (!match) return null;
  return match[1]
    .replace(/[?#].*$/, '')
    .replace(/\/$/, '')
    .toLowerCase();
}

export function normalizeUrl(url: string): string {
  return url
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/$/, '')
    .toLowerCase();
}

function tokenize(text: string): Set<string> {
  const words = normalizeTextForComparison(text)
    .split(/\s+/)
    .filter((w) => w.length > 1);
  return new Set(words);
}

function jaccardSimilarity(setA: Set<string>, setB: Set<string>): number {
  if (setA.size === 0 && setB.size === 0) return 1.0;
  if (setA.size === 0 || setB.size === 0) return 0.0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return intersection / union;
}

function cleanCompanyName(company: string): string {
  return normalizeTextForComparison(resolveRenamedCompany(company))
    .replace(/\b(llc|ltd|inc|corp|gmbh|ооо|зао|пао|ип)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Работодатель без юридической формы: «Autodesk, Inc.» и «Autodesk» — одна компания. */
export function companyMatchName(company: string): string {
  return cleanCompanyName(company).replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
}

/** Токены работодателя, как в ключах `company_token` (B230). */
export function companyNameTokens(company: string): string[] {
  return Array.from(tokenize(cleanCompanyName(company)));
}

/**
 * Короче этого общий текст не доказывает одну вакансию: «полный день, офис»
 * повторяется у сотен работодателей.
 */
export const MIN_TEXT_KEY_CHARS = 400;

/**
 * Отпечаток «название + полный текст» (01.11). Одна вакансия COO на hh стояла
 * в подборке двумя карточками: два написания работодателя («Лавка Радости» и
 * «ЛАВКА СЧАСТЬЯ») расходились по токенам, хотя название и текст в 1909 знаков
 * совпадали дословно. Работодатель не участвует в отпечатке намеренно.
 */
export function vacancyTextKey(vacancy: UnifiedVacancy): string | undefined {
  if (vacancy.textKey) return vacancy.textKey;
  const text = normalizeTextForComparison(vacancy.fullDescription ?? vacancy.description ?? '');
  if (text.length < MIN_TEXT_KEY_CHARS) return undefined;
  const title = normalizeTextForComparison(vacancy.title ?? '');
  if (!title) return undefined;
  return createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32);
}

/**
 * Вакансия, разобранная один раз.
 *
 * Сведение сравнивает каждую вакансию с каждым уже собранным кластером, и до
 * B202 это стоило недорого — пул был меньше двух тысяч. С досками
 * работодателей пул вырос до 4836, и повторный разбор строк на каждое
 * сравнение (токенизация названия и работодателя, нормализация ссылки) занял
 * 45 секунд при запуске: прод не успевал ответить на проверку здоровья, и
 * выкат откатывался. Правила сравнения те же — меняется только то, что разбор
 * делается один раз на запись, а не миллионы раз на пару.
 */
export interface PreparedVacancy {
  readonly fingerprint: string;
  /** `vacancyTextKey`: одно название и один полный текст — одна вакансия при любом работодателе. */
  readonly textKey?: string | null;
  readonly url: string;
  readonly atsLink: string | null;
  readonly company: string;
  readonly companyTokens: Set<string>;
  readonly roleTitleTokens: Set<string>;
  readonly normalizedTitle: string;
}

export function prepareVacancy(vacancy: UnifiedVacancy): PreparedVacancy {
  const company = cleanCompanyName(vacancy.company);
  return {
    fingerprint: vacancy.fingerprint,
    textKey: vacancyTextKey(vacancy) ?? null,
    url: normalizeUrl(vacancy.url),
    atsLink: extractAtsLink(vacancy.url) || extractAtsLink(vacancy.description),
    company,
    companyTokens: tokenize(company),
    roleTitleTokens: tokenize(normalizeRoleTitle(vacancy.title)),
    normalizedTitle: normalizeTextForComparison(vacancy.title),
  };
}

export function isDuplicatePrepared(a: PreparedVacancy, b: PreparedVacancy): boolean {
  if (a.fingerprint === b.fingerprint) return true;
  if (a.url && b.url && a.url === b.url) return true;
  if (a.atsLink && b.atsLink && a.atsLink === b.atsLink) return true;
  if (a.textKey && b.textKey && a.textKey === b.textKey) return true;

  if (!a.company || !b.company) return false;

  const exactCompany =
    a.company === b.company || a.company.includes(b.company) || b.company.includes(a.company);
  if (!exactCompany && jaccardSimilarity(a.companyTokens, b.companyTokens) < 0.75) {
    return false;
  }

  if (jaccardSimilarity(a.roleTitleTokens, b.roleTitleTokens) >= 0.45) return true;

  return (
    a.normalizedTitle.includes(b.normalizedTitle) || b.normalizedTitle.includes(a.normalizedTitle)
  );
}

export function isDuplicateVacancy(a: UnifiedVacancy, b: UnifiedVacancy): boolean {
  return isDuplicatePrepared(prepareVacancy(a), prepareVacancy(b));
}

function pickHigherPrioritySource(cluster: VacancyCluster, vacancy: UnifiedVacancy): void {
  const currentCanonical = cluster.sources.reduce(
    (highest, curr) => (getSourcePriority(curr) > getSourcePriority(highest) ? curr : highest),
    cluster.sources[0],
  );
  const newPrio = getSourcePriority(vacancy.provenance);
  const currentPrio = getSourcePriority(currentCanonical);
  if (newPrio > currentPrio) {
    cluster.primaryUrl = vacancy.url;
    cluster.canonicalTitle = vacancy.title;
    cluster.canonicalCompany = vacancy.company;
    if (vacancy.employerIsPerson === true) cluster.employerIsPerson = true;
    else delete cluster.employerIsPerson;
    if ((vacancy.company ?? '').trim()) delete cluster.companyUnspecified;
    else cluster.companyUnspecified = true;
  }
}

function highestPriority(cluster: VacancyCluster): number {
  return Math.max(...cluster.sources.map(getSourcePriority));
}

/** B643-7: ранг размещения при равном приоритете: сайт → ATS → LinkedIn компании → остальное. */
function placementRank(provenance: VacancyProvenance): number {
  const { kind } = sourceKind(provenance.sourceId);
  if (kind === 'employer_site') return 1;
  if (kind === 'ats') return 2;
  if (provenance.sourceId.startsWith('src-company-li-')) return 3;
  return 4;
}

/**
 * B643-7: ссылка карточки ведёт на лучшее размещение работодателя. Меняется
 * только `primaryUrl`: название и компания остаются за прежним правилом, чтобы
 * адрес карточки в каталоге и связи с ролями не сдвинулись.
 */
function pickPrimaryUrl(cluster: VacancyCluster, vacancy: UnifiedVacancy, outranks: boolean): void {
  if (outranks) return; // pickHigherPrioritySource сам переносит ссылку вместе с названием.
  const incoming = getSourcePriority(vacancy.provenance);
  if (incoming < highestPriority(cluster)) return;
  const tier = cluster.sources.filter((source) => getSourcePriority(source) === incoming);
  const best = Math.min(...tier.map(placementRank));
  if (placementRank(vacancy.provenance) < best) cluster.primaryUrl = vacancy.url;
}

function updateClusterLocation(cluster: VacancyCluster, location?: string): void {
  if (!location) return;
  const isGeneric =
    !cluster.canonicalLocation || /remote|удален|worldwide/i.test(cluster.canonicalLocation);
  const newIsSpecific = !/remote|удален|worldwide/i.test(location);
  if (isGeneric && newIsSpecific) {
    cluster.canonicalLocation = location;
  }
}

function hasExplicitSalaryPeriod(salary: VacancySalary): boolean {
  const period = periodOfEvidence(salary.periodEvidence);
  return period !== undefined && period === salary.period;
}

/**
 * The cluster keeps one whole observed salary, never fields assembled across
 * observations. A proven period outranks a closed range: before 26.10 hh.ru rows
 * were stored without `compensation.mode`, and keeping such a range over a newer
 * evidenced one left 11 424 prod clusters out of the salary market (B351).
 * A proven period is never traded for an unproven one, and a closed unproven
 * range is not traded for an open proven one.
 */
function prefersIncomingSalary(
  current: VacancySalary | undefined,
  incoming: VacancySalary,
): boolean {
  if (!current) return true;
  const currentProven = hasExplicitSalaryPeriod(current);
  const incomingProven = hasExplicitSalaryPeriod(incoming);
  if (currentProven !== incomingProven) {
    return incomingProven && (incoming.to !== undefined || current.to === undefined);
  }
  return !current.to && incoming.to !== undefined;
}

/**
 * B803: доска Recruitee перечитывает запись целиком; вилка с неподдержанным периодом
 * (неделя) больше не приходит — прежняя, без периода, снимается. Вилку, которую могла
 * дать другая площадка, и вилку с доказанным периодом повторное чтение не трогает.
 */
function dropsWithdrawnSalary(cluster: VacancyCluster, vacancy: UnifiedVacancy): boolean {
  const { sourceId } = vacancy.provenance;
  return (
    !vacancy.salary &&
    cluster.salary !== undefined &&
    /^(?:ats|src-fh)-recruitee-/.test(sourceId) &&
    !hasExplicitSalaryPeriod(cluster.salary) &&
    cluster.sources.every((source) => source.sourceId === sourceId)
  );
}

export function mergeVacancyIntoCluster(cluster: VacancyCluster, vacancy: UnifiedVacancy): void {
  const existingSourceIndex = cluster.sources.findIndex((source) => {
    if (source.sourceId !== vacancy.provenance.sourceId) return false;
    if (source.externalId && vacancy.provenance.externalId) {
      return source.externalId === vacancy.provenance.externalId;
    }
    return source.sourceUrl === vacancy.provenance.sourceUrl;
  });
  const isNewMembership = existingSourceIndex === -1;
  if (isNewMembership) cluster.vacanciesCount += 1;
  pickPrimaryUrl(cluster, vacancy, getSourcePriority(vacancy.provenance) > highestPriority(cluster));
  pickHigherPrioritySource(cluster, vacancy);
  // A cluster built before the platform's category was read learns it from the
  // re-observation of the same employer (INC-023).
  if (vacancy.employerIsPerson === true && vacancy.company === cluster.canonicalCompany) {
    cluster.employerIsPerson = true;
  }

  if (!cluster.textKey) {
    const textKey = vacancyTextKey(vacancy);
    if (textKey) cluster.textKey = textKey;
  }

  if (existingSourceIndex === -1) {
    cluster.sources.push(vacancy.provenance);
  } else {
    // Re-observation updates provenance and last-seen without creating a new
    // membership. This keeps counts and source buckets stable on every poll.
    cluster.sources[existingSourceIndex] = vacancy.provenance;
  }

  const skillSet = new Set([...cluster.skills, ...vacancy.requiredSkills]);
  cluster.skills = Array.from(skillSet);

  if (vacancy.salary && prefersIncomingSalary(cluster.salary, vacancy.salary)) {
    cluster.salary = vacancy.salary;
  } else if (!isNewMembership && dropsWithdrawnSalary(cluster, vacancy)) {
    // Опрос приносит запись до вилки из её текста: её доска не отзывала.
    cluster.salary = withTextSalary(vacancy).salary;
  }

  updateClusterLocation(cluster, vacancy.location);

  cluster.firstObservedAt = earliestKnown(cluster.firstObservedAt, firstKnownDate(vacancy));
  if (new Date(vacancy.provenance.observedAt) > new Date(cluster.lastSeenAt)) {
    cluster.lastSeenAt = vacancy.provenance.observedAt;
  }
}

/**
 * Вливает кластер-двойник в старший (01.11): текст hh дочитывается после
 * сведения, и две уже записанные карточки узнают друг друга только тогда.
 */
export function absorbCluster(target: VacancyCluster, twin: VacancyCluster): void {
  for (const source of twin.sources) {
    const known = target.sources.some(
      (existing) =>
        existing.sourceId === source.sourceId &&
        (existing.externalId && source.externalId
          ? existing.externalId === source.externalId
          : existing.sourceUrl === source.sourceUrl),
    );
    if (known) continue;
    target.sources.push(source);
    target.vacanciesCount += 1;
  }
  target.skills = Array.from(new Set([...target.skills, ...twin.skills]));
  if (twin.salary && prefersIncomingSalary(target.salary, twin.salary)) target.salary = twin.salary;
  if (!target.textKey && twin.textKey) target.textKey = twin.textKey;
  target.firstObservedAt = earliestKnown(target.firstObservedAt, twin.firstObservedAt);
  if (new Date(twin.lastSeenAt) > new Date(target.lastSeenAt)) target.lastSeenAt = twin.lastSeenAt;
}

/** B797: нулевая дата значит «площадка её не дала» (лента Pinpoint), а не 1970 год. */
function firstKnownDate(vacancy: UnifiedVacancy): string {
  return vacancy.publishedAt === UNKNOWN_PUBLISHED_AT
    ? vacancy.provenance.observedAt
    : vacancy.publishedAt;
}

/** Записанная раньше нулевая дата уступает любой известной. */
function earliestKnown(current: string, next: string): string {
  if (current === UNKNOWN_PUBLISHED_AT) return next;
  if (next === UNKNOWN_PUBLISHED_AT) return current;
  return new Date(next) < new Date(current) ? next : current;
}

export function createClusterFromVacancy(vacancy: UnifiedVacancy): VacancyCluster {
  const textKey = vacancyTextKey(vacancy);
  return {
    id: `cluster-${vacancy.id}`,
    canonicalTitle: vacancy.title,
    canonicalCompany: vacancy.company,
    // B756: пустая компания — явный признак, а не только пустая строка.
    ...((vacancy.company ?? '').trim() ? {} : { companyUnspecified: true as const }),
    ...(vacancy.employerIsPerson === true ? { employerIsPerson: true } : {}),
    canonicalLocation: vacancy.location,
    isRemote: Boolean(vacancy.isRemote),
    ...(vacancy.isRemote && vacancy.remoteScope ? { remoteScope: vacancy.remoteScope } : {}),
    salary: vacancy.salary,
    descriptionSummary: (vacancy.description ?? '').slice(0, 300),
    ...(textKey ? { textKey } : {}),
    skills: [...vacancy.requiredSkills],
    primaryUrl: vacancy.url,
    sources: [vacancy.provenance],
    firstObservedAt: firstKnownDate(vacancy),
    lastSeenAt: vacancy.provenance.observedAt,
    status: vacancy.status,
    vacanciesCount: 1,
  };
}

/**
 * Индекс кандидатов на слияние (B216).
 *
 * До него каждая новая запись сравнивалась с каждым собранным кластером:
 * на 42 462 записях прода это 203 секунды на одну пересборку — при окне
 * проверки здоровья в 20 секунд выкат откатывался, а после каждой волны опроса
 * сервер молчал три минуты (прод 2026-09-14). Правила «одна и та же вакансия»
 * не меняются; меняется только то, с кем вообще есть смысл сравнивать.
 *
 * Два кластера могут совпасть только если у них общий отпечаток, общая
 * ссылка, общая ATS-ссылка, либо общий токен работодателя И общий токен
 * названия (Жаккар ≥ 0,75 по работодателю и ≥ 0,45 по названию без общего
 * токена невозможен). Единственное, что индекс не находит, — вложение строки
 * работодателя без общего токена. На пуле прода 2026-09-14 (42 460 записей,
 * 203 с → 6,5 с) все такие пары были ложными склейками: «ОТР» внутри
 * «Роспотребнадзора», «ФАКТОР» внутри «Лидфактор», «Сбер» внутри
 * «СберЛизинг». Индекс их больше не сводит, и это правильнее старого.
 */
export class ClusterIndex {
  private readonly byFingerprint = new Map<string, number>();
  private readonly byUrl = new Map<string, number[]>();
  private readonly byAtsLink = new Map<string, number[]>();
  private readonly byTextKey = new Map<string, number[]>();
  private readonly byCompanyToken = new Map<string, number[]>();
  private readonly byTitleToken = new Map<string, number[]>();
  private readonly representatives: PreparedVacancy[] = [];

  public add(index: number, prepared: PreparedVacancy): void {
    const previous = this.representatives[index];
    if (previous) this.remove(index, previous);
    this.representatives[index] = prepared;
    this.byFingerprint.set(prepared.fingerprint, index);
    if (prepared.url) push(this.byUrl, prepared.url, index);
    if (prepared.atsLink) push(this.byAtsLink, prepared.atsLink, index);
    if (prepared.textKey) push(this.byTextKey, prepared.textKey, index);
    for (const token of prepared.companyTokens) push(this.byCompanyToken, token, index);
    for (const token of prepared.roleTitleTokens) push(this.byTitleToken, token, index);
  }

  private remove(index: number, prepared: PreparedVacancy): void {
    if (this.byFingerprint.get(prepared.fingerprint) === index) {
      this.byFingerprint.delete(prepared.fingerprint);
    }
    this.removeFromBucket(this.byUrl, prepared.url, index);
    if (prepared.atsLink) this.removeFromBucket(this.byAtsLink, prepared.atsLink, index);
    if (prepared.textKey) this.removeFromBucket(this.byTextKey, prepared.textKey, index);
    for (const token of prepared.companyTokens)
      this.removeFromBucket(this.byCompanyToken, token, index);
    for (const token of prepared.roleTitleTokens)
      this.removeFromBucket(this.byTitleToken, token, index);
  }

  private removeFromBucket(map: Map<string, number[]>, key: string, index: number): void {
    if (!key) return;
    const bucket = map.get(key);
    if (!bucket) return;
    const filtered = bucket.filter((candidate) => candidate !== index);
    if (filtered.length === 0) map.delete(key);
    else map.set(key, filtered);
  }

  /** Индексы кластеров, с которыми запись вообще может совпасть, по возрастанию. */
  public candidates(prepared: PreparedVacancy): number[] {
    const found = new Set<number>();
    const direct = this.byFingerprint.get(prepared.fingerprint);
    if (direct !== undefined) found.add(direct);
    for (const index of this.byUrl.get(prepared.url) ?? []) found.add(index);
    if (prepared.atsLink) {
      for (const index of this.byAtsLink.get(prepared.atsLink) ?? []) found.add(index);
    }
    if (prepared.textKey) {
      for (const index of this.byTextKey.get(prepared.textKey) ?? []) found.add(index);
    }
    for (const index of this.sameCompanyAndTitle(prepared)) found.add(index);
    return Array.from(found).sort((a, b) => a - b);
  }

  /**
   * Пересечение «общий токен работодателя» ∩ «общий токен названия» считается
   * со стороны меньшего множества: у крупного работодателя тысячи вакансий, а
   * токен «engineer» есть у половины пула — обходить большее из них на каждую
   * запись и есть квадрат.
   */
  private sameCompanyAndTitle(prepared: PreparedVacancy): Iterable<number> {
    if (prepared.companyTokens.size === 0 || prepared.roleTitleTokens.size === 0) return [];
    const byCompany = this.union(this.byCompanyToken, prepared.companyTokens);
    if (byCompany.size === 0) return [];
    const titleBucketsSize = this.bucketsSize(this.byTitleToken, prepared.roleTitleTokens);
    if (titleBucketsSize < byCompany.size) {
      const byTitle = this.union(this.byTitleToken, prepared.roleTitleTokens);
      return Array.from(byTitle).filter((index) => byCompany.has(index));
    }
    return Array.from(byCompany).filter((index) =>
      sharesToken(prepared.roleTitleTokens, this.representatives[index]!.roleTitleTokens),
    );
  }

  private union(map: Map<string, number[]>, tokens: Set<string>): Set<number> {
    const result = new Set<number>();
    for (const token of tokens) for (const index of map.get(token) ?? []) result.add(index);
    return result;
  }

  private bucketsSize(map: Map<string, number[]>, tokens: Set<string>): number {
    let total = 0;
    for (const token of tokens) total += map.get(token)?.length ?? 0;
    return total;
  }
}

function sharesToken(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) if (large.has(token)) return true;
  return false;
}

function push(map: Map<string, number[]>, key: string, index: number): void {
  const bucket = map.get(key);
  if (bucket) bucket.push(index);
  else map.set(key, [index]);
}

function addVacancyToClusterIndex(
  vacancy: UnifiedVacancy,
  clusters: VacancyCluster[],
  prepared: PreparedVacancy[],
  index: ClusterIndex,
): void {
  const candidate = prepareVacancy(vacancy);
  const match = index
    .candidates(candidate)
    .find((position) => isDuplicatePrepared(candidate, prepared[position]!));

  if (match !== undefined) {
    mergeVacancyIntoCluster(clusters[match]!, vacancy);
    const representative = prepareCluster(clusters[match]!);
    prepared[match] = representative;
    index.add(match, representative);
  } else {
    const cluster = createClusterFromVacancy(vacancy);
    clusters.push(cluster);
    const representative = prepareCluster(cluster);
    prepared.push(representative);
    index.add(clusters.length - 1, representative);
  }
}

export function clusterVacancies(vacancies: Iterable<UnifiedVacancy>): VacancyCluster[] {
  return runSteps(clusterVacancySteps(vacancies));
}

/** B770: one vacancy per step; 4000 candidates in one piece held the loop up to 2.6 s on prod. */
export function* clusterVacancySteps(vacancies: Iterable<UnifiedVacancy>): Steps<VacancyCluster[]> {
  const clusters: VacancyCluster[] = [];
  const prepared: PreparedVacancy[] = [];
  const index = new ClusterIndex();

  for (const vacancy of vacancies) {
    addVacancyToClusterIndex(vacancy, clusters, prepared, index);
    yield;
  }

  return clusters;
}

export async function clusterVacanciesAsync(
  vacancies: Iterable<UnifiedVacancy>,
  chunkSize = 500,
): Promise<VacancyCluster[]> {
  const clusters: VacancyCluster[] = [];
  const prepared: PreparedVacancy[] = [];
  const index = new ClusterIndex();

  let count = 0;
  for (const vacancy of vacancies) {
    addVacancyToClusterIndex(vacancy, clusters, prepared, index);
    count += 1;
    if (count % chunkSize === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  return clusters;
}

export function prepareCluster(cluster: VacancyCluster): PreparedVacancy {
  const company = cleanCompanyName(cluster.canonicalCompany);
  return {
    fingerprint: cluster.id,
    textKey: cluster.textKey ?? null,
    url: normalizeUrl(cluster.primaryUrl),
    atsLink: extractAtsLink(cluster.primaryUrl) || extractAtsLink(cluster.descriptionSummary),
    company,
    companyTokens: tokenize(company),
    roleTitleTokens: tokenize(normalizeRoleTitle(cluster.canonicalTitle)),
    normalizedTitle: normalizeTextForComparison(cluster.canonicalTitle),
  };
}

export interface IncrementalClusterResult {
  readonly updatedClusters: VacancyCluster[];
  readonly newClusters: VacancyCluster[];
}

export class IncrementalClusterBuilder {
  private readonly clusters: VacancyCluster[];
  private readonly prepared: PreparedVacancy[] = [];
  private readonly index: ClusterIndex = new ClusterIndex();
  private readonly vacancyToCluster = new Map<string, number>();

  constructor(existingClusters: VacancyCluster[] = []) {
    this.clusters = existingClusters;
    for (let i = 0; i < existingClusters.length; i++) {
      const rep = prepareCluster(existingClusters[i]!);
      this.prepared.push(rep);
      this.index.add(i, rep);
      if (existingClusters[i]?.id.startsWith('cluster-')) {
        this.vacancyToCluster.set(existingClusters[i]!.id.slice('cluster-'.length), i);
      }
    }
  }

  public getClusters(): VacancyCluster[] {
    return this.clusters;
  }

  public addVacancies(newVacancies: Iterable<UnifiedVacancy>): IncrementalClusterResult {
    const updatedIndices = new Set<number>();
    const newClusters: VacancyCluster[] = [];
    const initialCount = this.clusters.length;

    for (const vacancy of newVacancies) {
      const directMatch = this.vacancyToCluster.get(vacancy.id);
      if (directMatch !== undefined) {
        const current = this.clusters[directMatch]!;
        if (current.vacanciesCount === 1 && current.id === `cluster-${vacancy.id}`) {
          const replacement = createClusterFromVacancy(vacancy);
          this.clusters[directMatch] = replacement;
          this.prepared[directMatch] = prepareCluster(replacement);
          this.index.add(directMatch, this.prepared[directMatch]!);
        } else {
          mergeVacancyIntoCluster(current, vacancy);
          this.prepared[directMatch] = prepareCluster(current);
          this.index.add(directMatch, this.prepared[directMatch]!);
        }
        if (directMatch < initialCount) updatedIndices.add(directMatch);
        continue;
      }
      const candidate = prepareVacancy(vacancy);
      const match = this.index
        .candidates(candidate)
        .find((position) => isDuplicatePrepared(candidate, this.prepared[position]!));

      if (match !== undefined) {
        mergeVacancyIntoCluster(this.clusters[match]!, vacancy);
        const representative = prepareCluster(this.clusters[match]!);
        this.prepared[match] = representative;
        this.index.add(match, representative);
        this.vacancyToCluster.set(vacancy.id, match);
        if (match < initialCount) {
          updatedIndices.add(match);
        }
      } else {
        const cluster = createClusterFromVacancy(vacancy);
        const newIndex = this.clusters.length;
        this.clusters.push(cluster);
        newClusters.push(cluster);
        const representative = prepareCluster(cluster);
        this.prepared.push(representative);
        this.index.add(newIndex, representative);
        this.vacancyToCluster.set(vacancy.id, newIndex);
      }
    }

    const updatedClusters = Array.from(updatedIndices).map((idx) => this.clusters[idx]!);
    return { updatedClusters, newClusters };
  }
}

export function mergeVacanciesIntoClusters(
  existingClusters: VacancyCluster[],
  newVacancies: Iterable<UnifiedVacancy>,
): IncrementalClusterResult {
  const builder = new IncrementalClusterBuilder(existingClusters);
  return builder.addVacancies(newVacancies);
}

export interface SourceAuthenticityResult {
  readonly originalShare: { readonly counted: number; readonly of: number };
  readonly reprintShare: { readonly counted: number; readonly of: number };
}

function isReprintInCluster(sourceId: string, cluster: VacancyCluster): boolean {
  const fromSource = cluster.sources.find((s) => s.sourceId === sourceId);
  if (!fromSource) return false;

  const isDirect =
    sourceId.startsWith('ats_') ||
    fromSource.sourceType === 'career_site' ||
    fromSource.sourceType === 'direct';
  if (isDirect) return false;

  const hasDirect = cluster.sources.some(
    (s) =>
      s.sourceId !== sourceId &&
      (s.sourceId.startsWith('ats_') ||
        s.sourceType === 'career_site' ||
        s.sourceType === 'direct'),
  );
  if (hasDirect) return true;

  const thisObserved = Date.parse(fromSource.observedAt);
  return cluster.sources.some((s) => {
    if (s.sourceId === sourceId) return false;
    const otherObserved = Date.parse(s.observedAt);
    return (
      !Number.isNaN(otherObserved) &&
      !Number.isNaN(thisObserved) &&
      thisObserved - otherObserved > 3600_000
    );
  });
}

export function calculateSourceAuthenticity(
  sourceId: string,
  clusters: readonly VacancyCluster[],
): SourceAuthenticityResult {
  let total = 0;
  let reprints = 0;

  for (const cluster of clusters) {
    if (cluster.sources.some((s) => s.sourceId === sourceId)) {
      total += 1;
      if (isReprintInCluster(sourceId, cluster)) {
        reprints += 1;
      }
    }
  }

  const originals = total - reprints;
  return {
    originalShare: { counted: originals, of: total },
    reprintShare: { counted: reprints, of: total },
  };
}

/**
 * Ключи кластера для поиска соседей в SQL (B230).
 *
 * `ClusterIndex` держит пять словарей в куче — по отпечатку, ссылке,
 * ATS-ссылке, токенам работодателя и токенам названия. Те же ключи, положенные
 * в таблицу `vacancy_cluster_keys`, позволяют брать из базы только кластеры,
 * с которыми партия новых записей вообще может совпасть, — вместо всех
 * 380 000. Правила склейки не меняются: меняется только, откуда берутся
 * соседи. Шестой вид, `member`, — то, по чему запись находит свой кластер при
 * снятии с площадки: `externalId` и `sourceUrl` каждого источника.
 */
export type ClusterKeyKind =
  'fingerprint' | 'url' | 'ats' | 'text' | 'company_token' | 'title_token' | 'member';

export interface ClusterKey {
  readonly kind: ClusterKeyKind;
  readonly key: string;
}

export function clusterKeys(cluster: VacancyCluster): ClusterKey[] {
  const prepared = prepareCluster(cluster);
  const keys: ClusterKey[] = [{ kind: 'fingerprint', key: prepared.fingerprint }];
  if (prepared.url) keys.push({ kind: 'url', key: prepared.url });
  if (prepared.atsLink) keys.push({ kind: 'ats', key: prepared.atsLink });
  if (prepared.textKey) keys.push({ kind: 'text', key: prepared.textKey });
  for (const token of prepared.companyTokens) keys.push({ kind: 'company_token', key: token });
  for (const token of prepared.roleTitleTokens) keys.push({ kind: 'title_token', key: token });
  // Членство — только по источникам: основатель тоже лежит в `sources`, а
  // после снятия его id в имени кластера не должен находить кластер.
  const members = sourceMemberKeys(cluster.sources);
  for (const member of members) keys.push({ kind: 'member', key: member });
  return keys;
}

/**
 * Чем запись ищет соседей: прямые ключи (любое совпадение — сосед) и две
 * группы токенов, из которых сосед обязан задеть по одному из каждой — ровно
 * как `ClusterIndex.sameCompanyAndTitle`.
 */
export interface VacancyClusterLookup {
  readonly direct: readonly ClusterKey[];
  readonly companyTokens: readonly string[];
  readonly titleTokens: readonly string[];
}

export function vacancyClusterLookup(vacancy: UnifiedVacancy): VacancyClusterLookup {
  const prepared = prepareVacancy(vacancy);
  const direct: ClusterKey[] = [{ kind: 'fingerprint', key: prepared.fingerprint }];
  if (prepared.url) direct.push({ kind: 'url', key: prepared.url });
  if (prepared.atsLink) direct.push({ kind: 'ats', key: prepared.atsLink });
  if (prepared.textKey) direct.push({ kind: 'text', key: prepared.textKey });
  for (const member of memberKeysOf(vacancy)) direct.push({ kind: 'member', key: member });
  const legacy = legacyMemberKeyOf(vacancy);
  if (legacy) direct.push({ kind: 'member', key: legacy });
  return {
    direct,
    companyTokens: Array.from(prepared.companyTokens),
    titleTokens: Array.from(prepared.roleTitleTokens),
  };
}

/**
 * Чем запись находит свой кластер: id, ссылка, пара «площадка:внешний id»,
 * `sourceUrl`. Голый внешний id не ключ (B752): у VK и у Oracle-тенанта
 * бывает одна и та же 55418.
 */
export interface VacancyMemberRef {
  readonly id: string;
  readonly url?: string;
  readonly provenance?: {
    readonly sourceId?: string;
    readonly externalId?: string;
    readonly sourceUrl?: string;
  };
}

/** Ключ члена по внешнему id — только вместе с площадкой (B752). */
export function sourceMemberKey(source: {
  readonly sourceId?: string;
  readonly externalId?: string;
}): string | undefined {
  return source.sourceId && source.externalId
    ? `${source.sourceId}:${source.externalId}`
    : undefined;
}

/** Ключи членства кластера: пары источников и их `sourceUrl`. */
export function sourceMemberKeys(
  sources: readonly { readonly sourceId?: string; readonly externalId?: string; readonly sourceUrl?: string }[],
): Set<string> {
  const members = new Set<string>();
  for (const source of sources) {
    const scoped = sourceMemberKey(source);
    if (scoped) members.add(scoped);
    if (source.sourceUrl) members.add(source.sourceUrl);
  }
  return members;
}

/**
 * Голый внешний id из строк до B752: по нему ищут, пока разбиение кластеров
 * не переписало ключи, но склеивают только с источником той же площадки.
 */
export function legacyMemberKeyOf(vacancy: VacancyMemberRef): string | undefined {
  return vacancy.provenance?.sourceId ? vacancy.provenance.externalId : undefined;
}

export function memberKeysOf(vacancy: VacancyMemberRef): string[] {
  const keys = new Set<string>([vacancy.id]);
  if (vacancy.url) keys.add(vacancy.url);
  const scoped = vacancy.provenance ? sourceMemberKey(vacancy.provenance) : undefined;
  if (scoped) keys.add(scoped);
  if (vacancy.provenance?.sourceUrl) keys.add(vacancy.provenance.sourceUrl);
  return Array.from(keys);
}

/**
 * Представитель кластера — то, что `prepareCluster` даёт по JSON, в компактной
 * строке колонки `vacancy_clusters.representative`. Партия сравнивается с
 * кандидатами по представителям, а кластер целиком читается только для того,
 * с кем запись совпала (B230).
 */
export interface ClusterRepresentative {
  readonly clusterId: string;
  readonly prepared: PreparedVacancy;
  readonly members: ReadonlySet<string>;
}

interface SerializedRepresentative {
  readonly f: string;
  readonly u: string;
  readonly a: string | null;
  readonly x?: string;
  readonly c: string;
  readonly t: string;
  readonly ct: readonly string[];
  readonly tt: readonly string[];
  readonly m: readonly string[];
}

export function serializeRepresentative(cluster: VacancyCluster): string {
  const prepared = prepareCluster(cluster);
  const members = sourceMemberKeys(cluster.sources);
  const serialized: SerializedRepresentative = {
    f: prepared.fingerprint,
    u: prepared.url,
    a: prepared.atsLink,
    ...(prepared.textKey ? { x: prepared.textKey } : {}),
    c: prepared.company,
    t: prepared.normalizedTitle,
    ct: Array.from(prepared.companyTokens),
    tt: Array.from(prepared.roleTitleTokens),
    m: Array.from(members),
  };
  return JSON.stringify(serialized);
}

export function parseRepresentative(
  clusterId: string,
  serialized: string,
): ClusterRepresentative | undefined {
  try {
    const raw = JSON.parse(serialized) as SerializedRepresentative;
    if (!raw || typeof raw.f !== 'string') return undefined;
    return {
      clusterId,
      prepared: {
        fingerprint: raw.f,
        url: raw.u ?? '',
        atsLink: raw.a ?? null,
        textKey: raw.x ?? null,
        company: raw.c ?? '',
        normalizedTitle: raw.t ?? '',
        companyTokens: new Set(raw.ct ?? []),
        roleTitleTokens: new Set(raw.tt ?? []),
      },
      members: new Set(raw.m ?? []),
    };
  } catch {
    return undefined;
  }
}
