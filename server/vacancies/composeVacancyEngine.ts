import { DatabaseRuleRuntime } from '../companyDirectory/readingRules/ruleRuntime';
import { readRolloutPlacementBoards } from './placementBoardRollout';
import { abortableSleep } from './abortableSleep';
import { readVerifiedRequestedAts } from './verifiedRequestedAts';
import { readAdminRequestedSource, readAdminSources } from './adminLinkSources';
import { SwitchedOffCache, readSwitchedOffSources } from './switchedOffSources';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteBusyTimeout } from '../data/sqliteBusyTimeout';
import { readLinkedinPoolJobs } from './linkedinPoolSource';
import type { SourceReading } from './multiSourceVacancyEngine';
import { currentFanDemand } from './jobspyFan';
import { searchHhVacancies } from '../connectors/hhVacancySearch';
import { searchRemotiveVacancies } from '../connectors/remotiveVacancySearch';
import { HhCrawlCoordinator } from './hhCrawlCoordinator';
import { createHhCrawlSettings, type SqliteHhCrawlSettings } from './hhCrawlSettings';
import { buildHhPageFetcher, type HhFetchEvent } from './hhSearchTransport';
import type { HhSearchTransport } from './hhSearchFetcher';
import { HhTextRateController } from './hhTextRate';
import { createLinkedinLivenessProbe } from './linkedinGuestLiveness';
import { HhVacancyDescriptionLoader } from './hhVacancyDescription';
import { createHttpLinkProbe } from './linkLivenessProbe';
import {
  buildMultiSourceFetcher,
  fetchRobotsTxt,
  type MultiSourceFetcherDeps,
} from './multiSourceFetcher';
import type { LinkProbe } from './linkLivenessProbe';
import {
  MultiSourceVacancyEngine,
  type ReclusterMode,
  type SourceFetcher,
} from './multiSourceVacancyEngine';
import type { LinkedinGuestBudget } from './linkedinGuestBudget';
import type { VacancySourceConfig } from '../domain/unifiedVacancy';
import { planCompanyChannels, readDirectoryCompanies } from './companyDirectorySources';
import { DEFAULT_VACANCY_SOURCES, type RegisteredVacancySource } from './defaultVacancySources';
import { RobotsPolicyLoader, type RobotsFetcher } from './robotsPolicyLoader';
import { SqliteVacancyPoolStore, type PoolWriteEvent } from './sqliteVacancyPoolStore';
import type { RenderScriptPage } from './scriptPageRenderer';

export interface ComposedVacancyEngine {
  readonly engine: MultiSourceVacancyEngine;
  readonly pool: SqliteVacancyPoolStore;
  readonly hhCrawlSettings: SqliteHhCrawlSettings;
  readonly hhCrawlCoordinator: HhCrawlCoordinator;
  close(): void;
}

export interface ComposeVacancyEngineOptions {
  readonly databasePath: string;
  readonly registerRequestedAts?: boolean;
  /** Подмена сети в тестах: по умолчанию — настоящие площадки, robots и ссылки. */
  readonly fetcher?: SourceFetcher;
  readonly fetchRobots?: RobotsFetcher;
  readonly linkProbe?: LinkProbe;
  readonly recluster?: ReclusterMode;
  /** Свидетель транзакций записи пула — журнал обслуживателя (PRB-043 срез 2). */
  readonly onPoolWrite?: (event: PoolWriteEvent) => void;
  /** Каждая прямая выборка hh.ru: время до заголовков, тело, задержка цикла (B756). */
  readonly onHhFetch?: (event: HhFetchEvent) => void;
  /** Прямая выборка hh.ru в своём потоке (B756): строка и замеры приходят сообщением. */
  readonly hhDirect?: HhSearchTransport;
  /** Остановка процесса (B759): обход hh сохраняет курсор по прочитанному и выходит. */
  readonly signal?: AbortSignal;
  /** Ожидание между транзакциями записи кластеров: только у фонового процесса. */
  readonly clusterWritePause?: () => void;
  /** Подбор по смыслу вместо LIKE (B267 S3); по умолчанию старое поведение. */
  readonly matchMode?: 'legacy' | 'semantic';
  /** Общий бюджет гостевого LinkedIn процесса (B622): тот же отдаётся резолверу B621. */
  readonly linkedinBudget?: LinkedinGuestBudget;
  /** B626: fetch для linkedin.com через ротацию Webshare. */
  readonly linkedinFetch?: typeof fetch;
  /** B643: рендер страниц карьеры, нарисованных скриптом; только у фонового процесса. */
  readonly renderScriptPage?: RenderScriptPage;
}

function openPoolJobsDatabase(databasePath: string): DatabaseSync {
  const database = new DatabaseSync(databasePath);
  applySqliteBusyTimeout(database);
  return database;
}

function createPoolJobsReader(databasePath: string, hasVacancy: (id: string) => boolean) {
  let database: DatabaseSync | undefined;
  return {
    read: (): SourceReading => {
      database ??= openPoolJobsDatabase(databasePath);
      return readLinkedinPoolJobs(database, {
        now: new Date(),
        observedAt: new Date().toISOString(),
        hasVacancy,
      });
    },
    close: (): void => database?.close(),
  };
}

/**
 * Реестр с основными каналами компаний справочника (B622). Справочник
 * читается только на чтение; база без таблицы даёт прежний реестр с ярусами.
 */
export function registryWithCompanyChannels(databasePath: string): RegisteredVacancySource[] {
  let companies: ReturnType<typeof readDirectoryCompanies> = [];
  let adminSources: readonly RegisteredVacancySource[] = [];
  try {
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
      companies = [
        ...readDirectoryCompanies(database),
        ...readRolloutPlacementBoards(database, Date.now()),
      ];
      adminSources = readAdminSources(database);
    } finally {
      database.close();
    }
  } catch {
    companies = [];
  }
  const planned = planCompanyChannels(DEFAULT_VACANCY_SOURCES, companies).sources;
  const known = new Set(planned.map((source) => source.id));
  return [...planned, ...adminSources.filter((source) => !known.has(source.id))];
}

/**
 * Одна сборка движка пула для обоих процессов (B230): HTTP отвечает из пула,
 * обслуживатель его пополняет. Раньше всё это жило в `server/index.ts`, и
 * второй процесс неизбежно разошёлся бы с первым по набору площадок или
 * настройкам обхода — а расходятся они молча.
 */
function buildFetcher(
  options: ComposeVacancyEngineOptions,
  hhCrawlCoordinator: HhCrawlCoordinator,
  readLinkedinPoolJobs: NonNullable<MultiSourceFetcherDeps['readLinkedinPoolJobs']>,
) {
  return buildMultiSourceFetcher(searchHhVacancies, searchRemotiveVacancies, hhCrawlCoordinator, {
    readLinkedinPoolJobs,
    ...(options.linkedinBudget ? { linkedinBudget: options.linkedinBudget } : {}),
    ...(options.linkedinFetch ? { linkedinFetch: options.linkedinFetch } : {}),
    ...(options.renderScriptPage ? { renderScriptPage: options.renderScriptPage } : {}),
    // B817 этап 4: правила чтения читает только обслуживатель, он же обходит источники.
    ...(options.registerRequestedAts
      ? { readingRules: new DatabaseRuleRuntime(options.databasePath) }
      : {}),
  });
}

/** B797: объявления LinkedIn сверяет только процесс с гостевым бюджетом. */
function linkedinLiveness({ linkedinBudget, linkedinFetch }: ComposeVacancyEngineOptions) {
  return linkedinBudget
    ? { linkedinProbe: createLinkedinLivenessProbe(linkedinBudget, linkedinFetch) }
    : {};
}

function createDescriptionLoader(transport: ReturnType<typeof buildHhPageFetcher>) {
  return new HhVacancyDescriptionLoader({
    transport,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    // 03.11: адаптивный темп (старт 2/с, потолок 10/с); первый отказ делит его пополам.
    rate: new HhTextRateController(),
  });
}

export function composeVacancyEngine(options: ComposeVacancyEngineOptions): ComposedVacancyEngine {
  const pool = new SqliteVacancyPoolStore({
    databasePath: options.databasePath,
    ...(options.onPoolWrite ? { onWrite: options.onPoolWrite } : {}),
    ...(options.clusterWritePause ? { clusterWritePause: options.clusterWritePause } : {}),
    ...(options.matchMode ? { matchMode: options.matchMode } : {}),
  });
  // Настройки веера обхода hh.ru: набор ролей выбирает владелец, отметка
  // глубокого прохода переживает выкат (B214).
  const hhCrawlSettings = createHhCrawlSettings({ databasePath: options.databasePath });
  const hhPageFetcher = buildHhPageFetcher(process.env, options.onHhFetch, options.hhDirect);
  const hhCrawlCoordinator = new HhCrawlCoordinator(hhCrawlSettings, {
    fetchPage: hhPageFetcher,
    sleep: (ms) => abortableSleep(ms, options.signal),
    ...(options.signal ? { signal: options.signal } : {}),
    // Быстрый проход останавливается на странице, где пул всё уже знает (B219).
    // Движок собирается ниже, поэтому спрашивается через замыкание, а не значением.
    isKnown: (id: string): boolean => engine.hasVacancy(id),
    // Роли кандидатов вне справочника hh ищутся по названию (27.10).
    demandTerms: currentFanDemand,
  });
  // Карточки пула LinkedIn читаются своим соединением и только при опросе источника.
  const poolJobs = createPoolJobsReader(options.databasePath, (id) => engine.hasVacancy(id));
  const engine: MultiSourceVacancyEngine = new MultiSourceVacancyEngine({
    sources: registryWithCompanyChannels(options.databasePath),
    ...(options.registerRequestedAts
      ? {
          loadRequestedSource: (sourceId) =>
            readVerifiedRequestedAts(options.databasePath, sourceId) ??
            readAdminRequestedSource(options.databasePath, sourceId),
        }
      : {}),
    // Во время паузы бюджета LinkedIn-источники не занимают места в волне (B622).
    holdSource: holdForWorker(options),
    fetcher: options.fetcher ?? buildFetcher(options, hhCrawlCoordinator, poolJobs.read),
    pool,
    // Право обхода спрашивается у самой площадки, а не берётся из записи,
    // сделанной когда-то руками; `Crawl-delay` тоже приходит оттуда (B204).
    robots: new RobotsPolicyLoader({ fetchRobots: options.fetchRobots ?? fetchRobotsTxt }),
    // Открывается ли ещё ссылка объявления — отдельное доказательство: лента
    // может отдавать свежие даты у вакансий, которых на сайте уже нет (B200
    // срез 2).
    linkProbe: options.linkProbe ?? createHttpLinkProbe(),
    ...linkedinLiveness(options),
    descriptionLoader: createDescriptionLoader(hhPageFetcher),
    ...(options.recluster ? { recluster: options.recluster } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  // The worker holds sources dynamically (no restart needed to switch one back on); only the HTTP list is set here.
  if (!options.registerRequestedAts) applyPersistedSwitches(engine, options.databasePath);
  return {
    engine,
    pool,
    hhCrawlSettings,
    hhCrawlCoordinator,
    close: () => {
      poolJobs.close();
      pool.close();
      hhCrawlSettings.close();
    },
  };
}

const LINKEDIN_GUEST_SOURCE_ID = 'src-linkedin-guest';

/** B817: the admin's switch-off survives a restart and shows in the list. */
function applyPersistedSwitches(engine: MultiSourceVacancyEngine, databasePath: string): void {
  try {
    for (const id of readSwitchedOffSources(databasePath)) {
      if (engine.getSource(id)) engine.toggleSource(id, false);
    }
  } catch {
    // The list shows the source as on until the next start; the worker's hold does not depend on it.
  }
}

function holdForWorker(options: ComposeVacancyEngineOptions) {
  return holdSwitchedOff(
    options.linkedinBudget ? holdDuringLinkedinPause(options.linkedinBudget) : () => false,
    new SwitchedOffCache(() => readSwitchedOffSources(options.databasePath)),
  );
}

/** B817: a source the admin switched off (or of a hidden company) is not read, in either process. */
export function holdSwitchedOff(
  inner: (source: VacancySourceConfig) => boolean,
  switchedOff: { has(sourceId: string): boolean },
): (source: VacancySourceConfig) => boolean {
  return (source) => switchedOff.has(source.id) || inner(source);
}

export function holdDuringLinkedinPause(
  budget: LinkedinGuestBudget,
): (source: VacancySourceConfig) => boolean {
  return (source) =>
    (Boolean(source.linkedinOrgId) || source.id === LINKEDIN_GUEST_SOURCE_ID) && budget.isPaused();
}
