import { profilePhotoReader } from './routes/authorRoutes';
import { queuePrecomputedSelectionFit } from './routes/precomputedSelectionFit';
import { warmRoleSnapshots } from './routes/roleSnapshotWarm';
import { warmMatchedList } from './routes/matchedListWarm';
import { rebuildCampaignRoles } from './vacancies/rebuildCampaignRoles';
import { backfillRoleTitlesRu } from './routes/careerRoleTitleRuBackfill';
import { registerEventLoopWatch } from './observability/eventLoopWatch';
import { redactRequestUrlForLogs } from './observability/redactRequestUrl';
import { registerReportedSeoBotObservability } from './observability/reportedSeoBots';
import { SqliteSalaryEstimateReader } from './vacancies/openqareerSalary/salaryEstimateReader';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import type { ServerConfig } from './config';
import type { CandidateStore } from './data/candidateStore';
import type { HhVacancySample } from './connectors/hhVacancySearch';
import { searchHhVacancies } from './connectors/hhVacancySearch';
import { searchRemotiveVacancies } from './connectors/remotiveVacancySearch';
import {
  importProfileUrl as importPublicProfileUrl,
  type ProfileUrlImportResult,
} from './connectors/profileUrlImport';
import { CareerCommandDispatcher } from './orchestration/careerCommandDispatcher';
import type { ConnectorExecutor } from './connectors/connectorHarness';
import type { CoachProvider } from './providers/coachProvider';
import type { ResumeStructurer } from './providers/resumeStructurer';
import { roleTitleTranslatorOf, type RoleNamer } from './providers/roleNamer';
import { RoleNamingFailureLog } from './providers/roleNamingFailureLog';
import { COVER_LETTER_VERTEX_TIMEOUT_MS, type CoverLetterWriter } from './providers/coverLetterWriter';
import type { SessionAuth } from './auth/authService';
import type { VacancySample } from './domain/vacancy';
import { MultiSourceVacancyEngine } from './vacancies/multiSourceVacancyEngine';
import { VacancyIntelligenceService } from './vacancies/vacancyIntelligenceService';
import { buildMultiSourceFetcher } from './vacancies/multiSourceFetcher';
import type { RouteDeps } from './routes/deps';
import { UploadStaging } from './data/uploadStaging';
import { DOCUMENT_MAX_BYTES } from '../shared/fileLimits';
import { registerAdminRoutes } from './routes/adminRoutes';
import { registerAuthRoutes } from './routes/authRoutes';
import { registerCandidateRoutes } from './routes/candidateRoutes';
import { registerCareerCommandRoutes } from './routes/careerCommandRoutes';
import { registerCoachRoutes } from './routes/coachRoutes';
import { registerConnectorRoutes } from './routes/connectorRoutes';
import { registerVacancyRoutes } from './routes/vacancyRoutes';
import { registerCompanyRoutes } from './routes/companiesRoute';
import { registerVacancyCatalogRoutes } from './routes/vacancyCatalogRoutes';
import { registerDesktopDownloadRoutes } from './routes/desktopDownloadRoutes';
import { registerErrorHandler, registerStaticDelivery } from './routes/runtime';
import { SqliteRecruiterContactsRepository } from './data/sqliteRecruiterContactsRepository';
import { SqliteCandidateReputationRepository } from './data/sqliteCandidateReputationRepository';
import { SqliteSearchConsentRepository } from './data/sqliteSearchConsentRepository';
import { SqliteCapabilityConsentStore } from './auth/capabilityConsentStore';
import { SqliteAccountDeletionStore } from './auth/accountDeletionStore';
import { SqliteNetworkIndexRepository } from './data/sqliteNetworkIndexRepository';
import { SqliteCompanyDirectoryRepository } from './data/sqliteCompanyDirectoryRepository';
import { registerReputationAuditRoutes } from './routes/reputationAuditRoutes';
import { registerCandidateFootprintRoutes } from './routes/candidateFootprintRoutes';
import { registerSearchConsentRoutes } from './routes/searchConsentRoutes';
import { registerCapabilityConsentRoutes } from './routes/capabilityConsentRoutes';
import { SqliteCandidateActionRepository } from './candidate/sqliteCandidateActionRepository';
import { CandidateActionExecutor } from './candidate/candidateActionExecutor';
import { registerCandidateActionRoutes } from './routes/candidateActionRoutes';
import {
  registerCandidateDraftRoutes,
  type CandidateDraftRouteDeps,
} from './routes/candidateDraftRoutes';
import { registerB640LinkedinJournalRoutes } from './routes/b640LinkedinJournalRoutes';
import { registerB640LinkedinQueueRoutes } from './routes/b640LinkedinQueueRoutes';
import { registerB640LinkedinProfileRoutes } from './routes/b640LinkedinProfileRoutes';
import { registerB640FeedPostRoutes } from './routes/b640FeedPostRoutes';
import { registerB640LinkedinDraftVariantRoutes } from './routes/b640LinkedinDraftVariantRoutes';
import { SqliteCandidateDraftRepository } from './candidate/sqliteCandidateDraftRepository';
import {
  buildLinkedinDraftWriter,
  type LinkedinDraftWriter,
} from './providers/linkedinDraftWriter';
import { buildAdaptationStepsWriter, type AdaptationStepsWriter } from './providers/adaptationStepsWriter';
import { SqliteTitleParseStore } from './vacancies/titleParse/sqliteTitleParseStore';
import { SqliteCandidateCompanyWantsRepository } from './data/sqliteCandidateCompanyWantsRepository';
import { registerCandidateCompanyRoutes } from './routes/candidateCompanyRoutes';
import type { RobokassaGateway } from './billing/robokassaGateway';
import { SqliteBillingRepository } from './billing/sqliteBillingRepository';
import { registerBillingRoutes } from './billing/billingRoutes';
import { registerQuotaRoutes } from './billing/quotaRoutes';
import { registerTariffFeatureGuard } from './routes/tariffFeatureGuard';
import { installRateLimitPolicy } from './routes/rateLimitPolicy';
import { authenticateSession } from './routes/helpers';
import { createRobokassaGateway } from './billing/robokassaProtocol';
import { runDueBillingRenewals } from './billing/renewalRunner';
import { sendBillingRenewalReminder } from './billing/billingReminderEmail';

import { createBulkLlmRuntime } from './providers/bulkLlmRuntime';
import { buildGoalTaskSuggester } from './providers/goalTaskSuggester';
import { buildKpiExtractor } from './providers/kpiExtractor';
import { meteredVertexFetchFor } from './providers/meteredVertexFetch';
import { currentVacancyFitProfileValidator } from './domain/vacancyFitProfileStamp';
import { VacancyMechanicsRuntime } from './domain/vacancyMechanicsRuntime';
import { registerVacancyFitRoutes } from './routes/vacancyFitRoutes';
import { registerRoleLimit } from './routes/campaignContext';
import { registerBulkLlmSpendRoutes } from './routes/bulkLlmSpendRoutes';
import { storedHhVacancySample } from './vacancies/storedHhVacancySample';

interface BuildAppOptions {
  bulkLlmRuntime?: RouteDeps['bulkLlmRuntime'];
  config: ServerConfig;
  coachProvider: CoachProvider;
  candidateStore: CandidateStore;
  authService: SessionAuth;
  robokassaGateway?: RobokassaGateway;
  billingRepository?: SqliteBillingRepository;
  serveStatic?: boolean;
  searchVacancies?: (input: { text: string; perPage?: number }) => Promise<HhVacancySample>;
  /** Срез из собственного обхода hh; по умолчанию — пул движка вакансий (29.10). */
  searchStoredVacancies?: (input: { text: string; perPage?: number }) => Promise<HhVacancySample>;
  searchRemotive?: (input: { text: string; perPage?: number }) => Promise<VacancySample>;
  importProfile?: (url: string) => Promise<ProfileUrlImportResult>;
  careerCommandExecutor?: ConnectorExecutor;
  vacancyIntelligenceService?: VacancyIntelligenceService;
  multiSourceVacancyEngine?: MultiSourceVacancyEngine;
  hhCrawlSettings?: import('./vacancies/hhCrawlSettings').HhCrawlSettingsStore;
  /** Память и пауза опросов — админский маршрут, сторож памяти (B220). */
  runtimeMemory?: RouteDeps['runtimeMemory'];
  /** B732: обновления SMM-чата с общего вебхука бота. */
  smmTelegram?: RouteDeps['smmTelegram'];
  /** Absent when no provider credential is configured; the rules parser runs alone. */
  resumeStructurer?: ResumeStructurer;
  experienceFactRewriter?: RouteDeps['experienceFactRewriter'];
  kpiExtractor?: RouteDeps['kpiExtractor'];
  goalTaskSuggester?: RouteDeps['goalTaskSuggester'];
  roleNamer?: RoleNamer;
  campaignRoleModel?: RouteDeps['campaignRoleModel'];
  /** Вопросы квиза по навыку профиля (блок A, пакет 3); нет ключей — квиза нет. */
  skillQuizModel?: RouteDeps['skillQuizModel'];
  /** B734: русские названия навыков проверки роли. */
  skillNameTranslator?: RouteDeps['skillNameTranslator'];
  coverLetterWriter?: CoverLetterWriter;
  /** B753: сообщение знакомому и рекрутёру — своя цепочка (GLM первым). */
  contactMessageWriter?: CoverLetterWriter;
  /** B642: Whisper для записей собеседований; без подстановки — OpenRouter. */
  recordingTranscriber?: RouteDeps['recordingTranscriber'];
  /** B751: разбор интервью; без подстановки — цепочка письма. */
  interviewDebriefWriter?: RouteDeps['interviewDebriefWriter'];
  interviewAnswerJudge?: RouteDeps['interviewAnswerJudge'];
  adaptationStepsWriter?: AdaptationStepsWriter;
  linkedinDraftWriter?: LinkedinDraftWriter;
  candidateDraftRepository?: SqliteCandidateDraftRepository;
  /** Инъекция нужна тестам; в runtime стор открывает общую базу пула. */
  titleParseStore?: SqliteTitleParseStore;
  recruiterContactsRepo?: SqliteRecruiterContactsRepository;
  candidateReputationRepo?: SqliteCandidateReputationRepository;
  searchConsentRepo?: SqliteSearchConsentRepository;
  capabilityConsentStore?: SqliteCapabilityConsentStore;
  accountDeletionStore?: SqliteAccountDeletionStore;
  candidateCompanyWantsRepo?: SqliteCandidateCompanyWantsRepository;
  networkIndexRepo?: SqliteNetworkIndexRepository;
  companyDirectoryRepo?: SqliteCompanyDirectoryRepository;
  /** Test seam for admin address checks (default: real DNS). */
  hostResolver?: RouteDeps['hostResolver'];
  candidateActionRepository?: SqliteCandidateActionRepository;
  candidateActionExecutor?: CandidateActionExecutor;
  linkedinPool?: import('./linkedinPool/sqliteLinkedinPoolRepository').SqliteLinkedinPoolRepository;
  linkedinRemoteLogin?: RouteDeps['linkedinRemoteLogin'];
  matchedPoolPrecompute?: RouteDeps['matchedPoolPrecompute'];
  vacancyDemand?: RouteDeps['vacancyDemand'];
  /** B546: tests inject estimates; runtime reads the table maintenance writes. */
  marketSalaryEstimates?: RouteDeps['marketSalaryEstimates'];

  /**
   * Куда пишет логгер. Прод пишет в stdout, а тест читает то же самое, что
   * увидит оператор: причина молчания ступени называния — часть контракта
   * (INC-035, B186).
   */
  logDestination?: { write(line: string): void };
}

interface AppServices {
  careerCommandDispatcher: CareerCommandDispatcher | null;
  vacancyIntelligence: VacancyIntelligenceService;
  multiSourceEngine: MultiSourceVacancyEngine;
  titleParseStore: SqliteTitleParseStore;
}

function createServices(
  options: Pick<
    BuildAppOptions,
    | 'config'
    | 'candidateStore'
    | 'careerCommandExecutor'
    | 'vacancyIntelligenceService'
    | 'multiSourceVacancyEngine'
    | 'searchVacancies'
    | 'searchRemotive'
    | 'titleParseStore'
  >,
): AppServices {
  const { candidateStore } = options;
  const careerCommandDispatcher = new CareerCommandDispatcher({
    store: candidateStore,
    executor: options.careerCommandExecutor,
  });
  const vacancyIntelligence =
    options.vacancyIntelligenceService ??
    new VacancyIntelligenceService({
      store: candidateStore,
      connectors: {
        hh: options.searchVacancies,
        remotive: options.searchRemotive,
      },
    });
  return {
    careerCommandDispatcher,
    vacancyIntelligence,
    multiSourceEngine:
      options.multiSourceVacancyEngine ??
      new MultiSourceVacancyEngine({
        fetcher: buildMultiSourceFetcher(
          options.searchVacancies ?? searchHhVacancies,
          options.searchRemotive ?? searchRemotiveVacancies,
        ),
      }),
    titleParseStore:
      options.titleParseStore ??
      new SqliteTitleParseStore({ databasePath: options.config.databasePath }),
  };
}

function loggerOptions(
  config: ServerConfig,
  logDestination?: { write(line: string): void },
): NonNullable<FastifyServerOptions['logger']> {
  return {
    level: config.logLevel,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'req.url'],
      censor: (value, path) =>
        path.join('.') === 'req.url' ? redactRequestUrlForLogs(value) : '[REDACTED]',
    },
    ...(logDestination ? { stream: logDestination } : {}),
  };
}

export { redactRequestUrlForLogs };

/** B557: вошедший — действующая сессия или токен кандидата; лимиты частоты его не касаются. */
function signedInCheck(
  config: ServerConfig,
  authService: SessionAuth,
  candidateStore: CandidateStore,
): (request: FastifyRequest) => boolean {
  return (request) => {
    const authorization = request.headers.authorization ?? '';
    const bearer = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
    return (
      (bearer !== '' && candidateStore.authenticate(bearer) !== null) ||
      authenticateSession(request, authService, config) !== null
    );
  };
}

async function registerRateLimits(
  app: FastifyInstance,
  isSignedIn: (request: FastifyRequest) => boolean,
): Promise<void> {
  installRateLimitPolicy(app, { isSignedIn });
  await app.register(rateLimit, { global: false, keyGenerator: (request) => request.ip });
}

/** B755: «Войти в приложение» нельзя вставить в чужую рамку и подсунуть нажатие «Войти». */
function denyFramingOfAppSignIn(url: string, reply: FastifyReply): void {
  if (url !== '/app-sign-in' && !url.startsWith('/app-sign-in?')) return;
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Content-Security-Policy', "frame-ancestors 'none'");
}

async function createFastifyBase(
  config: ServerConfig,
  isSignedIn: (request: FastifyRequest) => boolean,
  logDestination?: { write(line: string): void },
): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: '127.0.0.1',
    logger: loggerOptions(config, logDestination),
    bodyLimit: 256 * 1_024,
    requestTimeout: 190_000,
    // Id кластера — ключ источника с полным адресом вакансии (130+ символов);
    // порог Fastify по умолчанию (100) отвечал 414 на отклик и контакты (PRB-041).
    maxParamLength: 2_048,
  });

  registerReportedSeoBotObservability(app);
  await app.register(cookie);
  await registerRateLimits(app, isSignedIn);
  registerBillingFormParser(app);

  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && config.allowedOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
      reply.header(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Accept, X-Requested-With, X-OpenQareer-Device-Id, X-Recording-Token',
      );
    }
    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  app.addHook('onSend', async (request, reply) => {
    // Cached media (B265 §4) is the one deliberate exception: a candidate's
    // own photo/logo is content-addressed by `mediaId` and safe to keep in
    // the browser cache for a day, unlike every other candidate-scoped API
    // response here.
    if (request.url.startsWith('/api/') && !request.url.startsWith('/api/v1/candidate/media/')) {
      reply.header('Cache-Control', 'no-store');
    }
    denyFramingOfAppSignIn(request.url, reply);
  });

  app.get('/health', async (_request, reply) => {
    reply.type('text/plain').header('Cache-Control', 'no-store');
    return config.release;
  });

  app.get('/api/v1/health', async () => ({
    data: {
      status: 'ok',
      release: config.release,
    },
  }));

  registerEventLoopWatch(app);
  return app;
}

function registerBillingFormParser(app: FastifyInstance): void {
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => done(null, new URLSearchParams(body.toString())),
  );
}

async function registerApiRoutes(
  app: FastifyInstance,
  deps: CandidateDraftRouteDeps,
): Promise<void> {
  registerTariffFeatureGuard(app, deps);
  await registerAdminRoutes(app, deps);
  await registerBulkLlmSpendRoutes(app, deps);
  await registerVacancyFitRoutes(app, deps);
  await registerAuthRoutes(app, deps);
  await registerConnectorRoutes(app, deps);
  await registerCandidateRoutes(app, deps);
  await registerVacancyRoutes(app, deps);
  await registerCoachRoutes(app, deps);
  await registerCareerCommandRoutes(app, deps);
  await registerCompanyRoutes(app);
  // Публичный каталог вакансий: без сессии, HTML собирается на запросе (B209).
  registerVacancyCatalogRoutes(app, deps);
  registerDesktopDownloadRoutes(app, deps);
  registerReputationAuditRoutes(app, deps);
  registerCandidateFootprintRoutes(app, deps);
  registerSearchConsentRoutes(app, deps);
  registerCandidateCompanyRoutes(app, deps);
  registerCapabilityConsentRoutes(app, deps);
  registerCandidateActionRoutes(app, deps);
  registerCandidateDraftRoutes(app, deps);
  registerB640LinkedinQueueRoutes(app, deps);
  registerB640LinkedinProfileRoutes(app, deps);
  registerB640LinkedinJournalRoutes(app, deps);
  registerB640FeedPostRoutes(app, deps);
  registerB640LinkedinDraftVariantRoutes(app, deps);
  registerBillingRoutes(app, deps);
  registerQuotaRoutes(app, deps);
}

/** Аутентификация части реализаций читает кандидатов из того же хранилища. */
function attachCandidateStore(authService: SessionAuth, candidateStore: CandidateStore): void {
  if (authService && 'setCandidateStore' in authService) {
    (authService as { setCandidateStore(s: CandidateStore): void }).setCandidateStore(
      candidateStore,
    );
  }
}

/**
 * Части файла живут только до сборки документа: незаконченная загрузка —
 * это не документ кандидата (INC-031).
 */
function createUploadStaging(): UploadStaging {
  return new UploadStaging({
    maxBytes: Math.ceil(DOCUMENT_MAX_BYTES * 1.4),
    ttlMs: 10 * 60_000,
  });
}

/** Репозитории кандидата: переданные снаружи или созданные на базе сервера. */
function createCandidateRepositories(options: BuildAppOptions) {
  const { config } = options;
  return {
    recruiterContactsRepo:
      options.recruiterContactsRepo ??
      new SqliteRecruiterContactsRepository({ databasePath: config.databasePath }),
    candidateReputationRepo:
      options.candidateReputationRepo ??
      new SqliteCandidateReputationRepository({
        databasePath: config.databasePath,
        encryptionKey: config.dataEncryptionKey,
      }),
    searchConsentRepo:
      options.searchConsentRepo ??
      new SqliteSearchConsentRepository({ databasePath: config.databasePath }),
    capabilityConsentStore:
      options.capabilityConsentStore ??
      new SqliteCapabilityConsentStore({ databasePath: config.databasePath }),
    accountDeletionStore:
      options.accountDeletionStore ??
      new SqliteAccountDeletionStore({ databasePath: config.databasePath }),
    networkIndexRepo:
      options.networkIndexRepo ??
      new SqliteNetworkIndexRepository({ databasePath: config.databasePath }),
    candidateCompanyWantsRepo:
      options.candidateCompanyWantsRepo ??
      new SqliteCandidateCompanyWantsRepository({
        databasePath: config.databasePath,
        encryptionKey: config.dataEncryptionKey,
      }),
    candidateActionRepository:
      options.candidateActionRepository ??
      new SqliteCandidateActionRepository({ databasePath: config.databasePath }),
    companyDirectoryRepo:
      options.companyDirectoryRepo ??
      new SqliteCompanyDirectoryRepository({
        databasePath: config.databasePath,
        encryptionKey: config.dataEncryptionKey,
      }),
  };
}

function storedSampleOf(services: AppServices): RouteDeps['searchStoredVacancies'] {
  return (input) => storedHhVacancySample(services.multiSourceEngine, input);
}

function assembleRouteDeps(
  options: BuildAppOptions,
  services: AppServices,
): CandidateDraftRouteDeps {
  const {
    config,
    authService,
    candidateStore,
    coachProvider,
    importProfile = importPublicProfileUrl,
    resumeStructurer,
    roleNamer,
    campaignRoleModel,
    coverLetterWriter,
    linkedinPool,
    searchVacancies = searchHhVacancies,
    hhCrawlSettings,
    runtimeMemory,
    matchedPoolPrecompute,
  } = options;

  return {
    config,
    authService,
    candidateStore,
    uploadStaging: createUploadStaging(),
    coachProvider,
    ...createBillingRouteDependencies(options, config, candidateStore),
    importProfile,
    resumeStructurer,
    roleNamer,
    campaignRoleModel,
    // d01: шаги плана адаптации — та же цепочка моделей, что у письма.
    coverLetterWriter, contactMessageWriter: options.contactMessageWriter, recordingTranscriber: options.recordingTranscriber, interviewDebriefWriter: options.interviewDebriefWriter, interviewAnswerJudge: options.interviewAnswerJudge, adaptationStepsWriter: options.adaptationStepsWriter ?? createAdaptationStepsWriter(config),
    ...createCandidateRepositories(options),
    ...createCandidateDraftDeps(options),
    ...(options.candidateActionExecutor
      ? { candidateActionExecutor: options.candidateActionExecutor }
      : {}),
    ...(options.billingRepository ? { billingRepository: options.billingRepository } : {}),
    ...(linkedinPool ? { linkedinPool } : {}),
    ...(options.linkedinRemoteLogin ? { linkedinRemoteLogin: options.linkedinRemoteLogin } : {}),
    roleNamingFailures: new RoleNamingFailureLog(),

    searchVacancies,
    searchStoredVacancies: options.searchStoredVacancies ?? storedSampleOf(services),
    ...(hhCrawlSettings ? { hhCrawlSettings } : {}),
    ...(runtimeMemory ? { runtimeMemory } : {}),
    ...(matchedPoolPrecompute ? { matchedPoolPrecompute } : {}),
    ...(options.vacancyDemand ? { vacancyDemand: options.vacancyDemand } : {}), ...(options.smmTelegram ? { smmTelegram: options.smmTelegram } : {}), ...(options.skillNameTranslator ? { skillNameTranslator: options.skillNameTranslator } : {}),
    ...services, hostResolver: options.hostResolver,
  };
}

/** 02.11: the background precompute queues fits too; the runtime is read when a pass runs. */
function withPrecomputedFit<T extends RouteDeps>(deps: T): T {
  deps.matchedPoolPrecompute?.setFitRequester?.((candidateId, snapshot) =>
    queuePrecomputedSelectionFit(deps, candidateId, snapshot),
  );
  const translator = roleTitleTranslatorOf(deps.roleNamer);
  deps.matchedPoolPrecompute?.setCampaignRoleRefresher?.(async (candidateId, log) => {
    await rebuildCampaignRoles(deps, candidateId, { log });
    // B748: старые роли поиска без русского названия — тот же проход, раз за запуск.
    if (!translator) return;
    const written = await backfillRoleTitlesRu({ candidateStore: deps.candidateStore, translator }, candidateId);
    if (written > 0) log({ written }, 'role-titles-ru-backfill');
  });
  deps.matchedPoolPrecompute?.setListWarmer?.(async (candidateId, log) => {
    // List first (B702, prod 24.11): the roles took 97 s of the 2 min before the switch, and the first
    // list opened the stored results itself. «Карьера» has its own stored snapshots since 19.11.
    await warmMatchedList(deps, candidateId, log);
    await warmRoleSnapshots(deps, candidateId, log);
  });
  return deps;
}

/** Лестница 03.12: подбор читает роли со срезом по тарифу кандидата (только при включённом биллинге). */
function registerBillingRoleLimit(
  config: ServerConfig,
  candidateStore: RouteDeps['candidateStore'],
  billing: SqliteBillingRepository | undefined,
): void {
  if (config.billingEnforcement !== true || !billing) return;
  registerRoleLimit(candidateStore, (candidateId) =>
    billing.ladder.roleLimit(candidateId, new Date().toISOString()),
  );
}

function createBillingRouteDependencies(
  options: BuildAppOptions,
  config: ServerConfig,
  candidateStore: RouteDeps['candidateStore'],
): Pick<RouteDeps, 'robokassaGateway' | 'billingRepository'> {
  const robokassaGateway = options.robokassaGateway
    ?? (config.robokassa?.recurringApproved ? createRobokassaGateway(config.robokassa) : undefined);
  const billingRepository = options.billingRepository
    ?? (config.databasePath === ':memory:'
      ? undefined
      : new SqliteBillingRepository({ databasePath: config.databasePath }));
  registerBillingRoleLimit(config, candidateStore, billingRepository);
  return {
    ...(robokassaGateway ? { robokassaGateway } : {}),
    ...(billingRepository ? { billingRepository } : {}),
  };
}

function registerBillingRenewalScheduler(
  app: FastifyInstance,
  config: ServerConfig,
  deps: Pick<RouteDeps, 'billingRepository' | 'robokassaGateway'>,
): () => void {
  const repository = deps.billingRepository;
  const gateway = deps.robokassaGateway;
  if (config.billingEnforcement !== true || !config.robokassa?.recurringApproved || !repository || !gateway) {
    return () => undefined;
  }
  let timer: NodeJS.Timeout | undefined;
  let inFlight = false;
  const run = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const result = await runDueBillingRenewals({
        repository,
        gateway,
        emailVerificationRequired: config.emailVerificationRequired,
        ...(config.accountEmail
          ? { sendReminder: (reminder) => sendBillingRenewalReminder(config.accountEmail!, reminder) }
          : {}),
      });
      if (Object.values(result).some((count) => count > 0)) app.log.info(result, 'billing_renewal_run_completed');
    } catch (error) {
      app.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'billing_renewal_run_failed');
    } finally {
      inFlight = false;
    }
  };
  app.addHook('onReady', async () => {
    void run();
    timer = setInterval(() => void run(), 60_000);
    timer.unref();
  });
  return () => { if (timer) clearInterval(timer); };
}

/** d01: шаги плана из «Что от вас ждут» на цепочке и таймауте Vertex письма. */
function createAdaptationStepsWriter(config: BuildAppOptions['config']): AdaptationStepsWriter {
  return buildAdaptationStepsWriter({
    providerCredentials: config.providerCredentials,
    vertex: config.vertex,
    vertexFetch: meteredVertexFetchFor(
      config.vertex,
      config.databasePath,
      'adaptationSteps',
      COVER_LETTER_VERTEX_TIMEOUT_MS,
    ),
  });
}

function createCandidateDraftDeps(
  options: BuildAppOptions,
): Pick<
  CandidateDraftRouteDeps,
  | 'candidateDraftRepository'
  | 'linkedinDraftWriter'
  | 'skillQuizModel'
  | 'experienceFactRewriter'
  | 'kpiExtractor'
  | 'goalTaskSuggester'
> {
  const { config } = options;
  return {
    skillQuizModel: options.skillQuizModel,
    experienceFactRewriter: options.experienceFactRewriter,
    kpiExtractor:
      options.kpiExtractor ??
      buildKpiExtractor({
        providerCredentials: config.providerCredentials,
        vertex: config.vertex,
        vertexFetch: meteredVertexFetchFor(config.vertex, config.databasePath, 'kpiImport'),
      }),
    goalTaskSuggester:
      options.goalTaskSuggester ??
      buildGoalTaskSuggester({ providerCredentials: config.providerCredentials }),
    candidateDraftRepository:
      options.candidateDraftRepository ??
      new SqliteCandidateDraftRepository({ databasePath: config.databasePath }),
    linkedinDraftWriter:
      options.linkedinDraftWriter ??
      buildLinkedinDraftWriter({
        providerCredentials: config.providerCredentials,
        vertex: config.vertex,
        vertexFetch: meteredVertexFetchFor(config.vertex, config.databasePath, 'linkedinDrafts'),
      }),
  };
}

/** B546: the web server only reads estimates the maintenance process wrote. */
function attachMarketSalaryStore(
  deps: { marketSalaryEstimates?: RouteDeps['marketSalaryEstimates'] },
  options: BuildAppOptions,
): SqliteSalaryEstimateReader | undefined {
  const owned = options.marketSalaryEstimates
    ? undefined
    : new SqliteSalaryEstimateReader(options.config.databasePath);
  deps.marketSalaryEstimates = options.marketSalaryEstimates ?? owned;
  return owned;
}

/** Repositories the app opened itself; ones passed in belong to the caller (tests). */
function closeOwnedCandidateRepos(
  options: Pick<
    BuildAppOptions,
    'candidateCompanyWantsRepo' | 'networkIndexRepo' | 'companyDirectoryRepo' | 'accountDeletionStore'
  >,
  deps: Pick<
    RouteDeps,
    'candidateCompanyWantsRepo' | 'networkIndexRepo' | 'companyDirectoryRepo' | 'accountDeletionStore'
  >,
): void {
  if (!options.candidateCompanyWantsRepo) deps.candidateCompanyWantsRepo?.close();
  if (!options.networkIndexRepo) deps.networkIndexRepo?.close();
  if (!options.companyDirectoryRepo) deps.companyDirectoryRepo?.close();
  if (!options.accountDeletionStore) deps.accountDeletionStore?.close();
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const {
    config,
    candidateStore,
    authService,
    serveStatic = true,
    searchVacancies = searchHhVacancies,
    searchRemotive = searchRemotiveVacancies,
    careerCommandExecutor,
    vacancyIntelligenceService,
    multiSourceVacancyEngine,
    logDestination,
  } = options;
  attachCandidateStore(authService, candidateStore);
  const services = createServices({
    config,
    candidateStore,
    careerCommandExecutor,
    vacancyIntelligenceService,
    multiSourceVacancyEngine,
    searchVacancies,
    searchRemotive,
    titleParseStore: options.titleParseStore,
  });
  const deps = withPrecomputedFit(assembleRouteDeps(options, services));
  deps.vacancyMechanics = new VacancyMechanicsRuntime(config.databasePath, config.dataEncryptionKey, currentVacancyFitProfileValidator(candidateStore));
  deps.bulkLlmRuntime =
    options.bulkLlmRuntime ?? createBulkLlmRuntime({ databasePath: config.databasePath });
  const ownedMarketSalaryEstimates = attachMarketSalaryStore(deps, options);
  const isSignedIn = signedInCheck(config, deps.authService, candidateStore);
  const app = await createFastifyBase(config, isSignedIn, logDestination);
  const stopBillingScheduler = registerBillingRenewalScheduler(app, config, deps);
  app.addHook('onClose', () => {
    stopBillingScheduler();
    deps.vacancyMechanics?.close();
    if (!options.bulkLlmRuntime) deps.bulkLlmRuntime?.close();
    services.titleParseStore.close();
    ownedMarketSalaryEstimates?.close();
    deps.capabilityConsentStore?.close();
    closeOwnedCandidateRepos(options, deps);
    if (!options.candidateDraftRepository) deps.candidateDraftRepository.close();
    if (!options.billingRepository && config.databasePath !== ':memory:') {
      deps.billingRepository?.close();
    }
  });
  await registerApiRoutes(app, deps);
  registerErrorHandler(app);
  await registerStaticDelivery(app, config, serveStatic, isSignedIn, profilePhotoReader(config.databasePath, deps.candidateStore));
  return app;
}
