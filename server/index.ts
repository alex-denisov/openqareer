import { buildApp } from './app';
import { DatabaseSync } from 'node:sqlite';
import { candidateFlagLookup, queueDueRaises } from './candidate/hhRaiseQueue';
import { SqliteHhRaiseRepository } from './candidate/sqliteHhRaiseRepository';
import { captureCpuProfileOnSignal } from './observability/cpuProfileOnSignal';
import { readServerConfig } from './config';
import { scheduleLandingStatsRefresh } from './landing/landingStatsSchedule';
import { scheduleCurrencyRatesRefresh } from './currency/cbrRatesSchedule';
import { scheduleCatalogSitemapRefresh } from './seo/catalogSitemapSchedule';
import { buildCoachProvider } from './providers/coachProviderFactory';
import { buildResumeStructurer } from './providers/resumeStructurer';
import { buildRoleNamer } from './providers/roleNamer';
import { buildCampaignRoleModel } from './providers/campaignRoleModel';
import { buildSkillQuizModel } from './providers/skillQuizModel';
import { buildSkillNameTranslator } from './providers/skillNameTranslator';
import {
  buildContactMessageWriter,
  buildEnabledCoverLetterWriter,
  COVER_LETTER_VERTEX_TIMEOUT_MS,
} from './providers/coverLetterWriter';
import { buildExperienceFactRewriter } from './providers/experienceFactRewriter';
import { BudgetedCoachProvider } from './providers/budgetedCoachProvider';
import { MeteredCoachProvider } from './providers/meteredCoachProvider';
import { SqliteCoachCallJournal } from './data/sqliteCoachCallJournal';
import { HygienicCoachProvider } from './providers/hygienicCoachProvider';
import { PrivacyAwareCoachProvider } from './providers/privacyAwareCoachProvider';
import { CareerOrchestrator } from './orchestration/careerOrchestrator';
import { CoachProviderRoleAgent } from './orchestration/coachProviderRoleAgent';
import type {
  ResilientCoachProviderOptions,
  TimedRoutingAttempt,
} from './providers/resilientCoachProvider';
import type { ProviderUsage } from './providers/coachProvider';
import { StructuredStageCoachProvider } from './providers/structuredStageCoachProvider';
import { createBulkLlmRuntime } from './providers/bulkLlmRuntime';
import { meteredVertexFetchFor } from './providers/meteredVertexFetch';
import { buildCoachChainProvider } from './providers/modelChains';
import { VERTEX_CHAT_TIMEOUTS_MS } from './providers/vertexChatTimeouts';
import { SqliteCandidateStore } from './data/sqliteCandidateStore';
import { readSmmConfig, startSmmAssistant } from './smm/smmRuntime';
import { AuthService } from './auth/authService';
import { buildEmailVerificationSender } from './auth/emailVerificationEmail';
import { buildAppSignInNotifier } from './auth/appSignInEmail';
import { buildPasskeyAddedNotifier } from './auth/passkeyAddedEmail';
import { buildPasswordResetNotifier } from './auth/passwordResetEmail';
import { searchHhVacancies } from './connectors/hhVacancySearch';
import { searchRemotiveVacancies } from './connectors/remotiveVacancySearch';
import { composeVacancyEngine } from './vacancies/composeVacancyEngine';
import { VacancyIntelligenceService } from './vacancies/vacancyIntelligenceService';
import { CareerCommandConnectorRouter } from './connectors/careerCommandConnectorRouter';
import { HhConnector } from './connectors/hh/hhConnector';
import { readProcessHeap } from './vacancies/memoryGuard';
import { SqliteRoleNamingCache } from './data/sqliteRoleNamingCache';
import { SqliteRecruiterContactsRepository } from './data/sqliteRecruiterContactsRepository';
import { SqliteCandidateReputationRepository } from './data/sqliteCandidateReputationRepository';
import { SqliteSearchConsentRepository } from './data/sqliteSearchConsentRepository';
import { SqliteCompanyDirectoryRepository } from './data/sqliteCompanyDirectoryRepository';
import { buildRecruiterVacancyInput } from './outreach/recruiterIntelligenceInput';
import { runRecruiterIntelligenceJobs } from './outreach/recruiterIntelligenceWorker';
import { SqliteLinkedinPoolRepository } from './linkedinPool/sqliteLinkedinPoolRepository';
import { LinkedinRemoteLoginService } from './linkedinPool/linkedinRemoteLogin';
import { persistRemoteLogin } from './linkedinPool/linkedinRemoteLoginPersistence';
import { launchLinkedinPersistentContext } from './linkedinPool/linkedinPersistentContext';
import { linkedinProfileDirectory } from './linkedinPool/linkedinProfileDirectory';
import { playwrightModuleSpecifier } from './linkedinPool/playwrightModule';
import { FOREIGN_COMMIT_GRACE_MS } from './data/sqliteSnapshotMemo';
import { MatchedPoolPrecompute } from './vacancies/matchedPoolPrecompute';
import { labelledTimer } from './observability/backgroundSteps';
import { backfillApplicationDescriptions } from './data/applicationDescriptionBackfill';
import { applySqliteBusyTimeout } from './data/sqliteBusyTimeout';
import { SealedText } from './data/sealedText';
import { snapshotWithFullerDescription } from './routes/applicationVacancyText';
import { openVacancyDemandStore } from './vacancies/vacancyDemandStore';

const config = readServerConfig(process.env);
const candidateStore = new SqliteCandidateStore({
  databasePath: config.databasePath,
  encryptionKey: config.dataEncryptionKey,
  snapshotForeignCommitGraceMs: FOREIGN_COMMIT_GRACE_MS,
});
const authService = new AuthService({
  databasePath: config.databasePath,
  emailMxCheckBypassDomains: config.emailMxCheckBypassDomains,
  emailVerificationRequired: config.emailVerificationRequired,
  emailVerificationHashKey: config.dataEncryptionKey,
  emailVerificationFixedCode: config.emailVerificationFixedCode,
  onEmailVerification: buildEmailVerificationSender({
    apiKey: config.accountEmail?.apiKey,
    from: config.accountEmail?.from,
    environment: process.env.NODE_ENV,
    writeDevelopmentCode: (line) => process.stderr.write(line),
  }),
  ...(config.accountEmail
    ? {
        onPasswordReset: buildPasswordResetNotifier({
          apiKey: config.accountEmail.apiKey,
          from: config.accountEmail.from,
          publicBaseUrl: config.accountEmail.publicBaseUrl,
        }),
        onPasskeyAdded: buildPasskeyAddedNotifier({
          apiKey: config.accountEmail.apiKey,
          from: config.accountEmail.from,
          publicBaseUrl: config.accountEmail.publicBaseUrl,
        }),
        onAppSignIn: buildAppSignInNotifier({
          apiKey: config.accountEmail.apiKey,
          from: config.accountEmail.from,
          publicBaseUrl: config.accountEmail.publicBaseUrl,
        }),
      }
    : {}),
});
await authService.seedAccounts(config.seedAccounts, candidateStore);
// Цепочка консультанта названа в коде (B580, решение владельца 29.10):
// deepseek-v4.1-flash-1017 → deepseek-v4.1-flash → luna. Обоим классам данных — одна цепочка;
// очередь из `OPENQAREER_PERSONAL_AI_*` и `OPENQAREER_SYNTHETIC_AI_*` консультант не читает.
const buildCoachQueue = (onAttempts: ResilientCoachProviderOptions['onAttempts']) =>
  buildCoachChainProvider({
    credentials: config.providerCredentials ?? {},
    onAttempts,
    buildStage: (route, timeoutMs) =>
      buildCoachProvider({
        ...route,
        folderId: config.yandexFolderId,
        cloudflareGateway: config.cloudflareGateway,
        timeoutMs,
      }),
  });

// Время каждой ступени хода — в журнал сервера: без него 140 с хода не
// раскладывались по ступеням (28.10). Только провайдер, модель, статус и мс;
// с B580 — ещё токены и цена ответившей ступени, без содержания хода.
const logRouteAttempts =
  (dataClass: 'personal' | 'synthetic') =>
  (attempts: readonly TimedRoutingAttempt[], usage?: ProviderUsage) =>
    process.stdout.write(
      `${JSON.stringify({ level: 30, time: Date.now(), msg: 'coach-route-attempts', dataClass, attempts, ...(usage ? { usage } : {}) })}\n`,
    );
const personalDataProvider = buildCoachQueue(logRouteAttempts('personal'));
const syntheticDataProvider = buildCoachQueue(logRouteAttempts('synthetic'));
// Структурные шаги проверки навыков начинают со связки воркера процента (B564):
// очередь коуча отвечала им 156–372 с при тайм-ауте сервера 190 с.
const bulkLlmRuntime = createBulkLlmRuntime({ databasePath: config.databasePath });
// Состав входа и счётчики каждого вызова роли — без содержания хода (H0, B-H0).
const coachCallJournal = new SqliteCoachCallJournal(config.databasePath);
const routedProvider = new HygienicCoachProvider({
  // Ни один ответ модели не доходит до кандидата с невидимыми метками: чистка
  // стоит там, где сходятся все ступени очереди моделей (B210).
  inner: new StructuredStageCoachProvider({
    bulk: bulkLlmRuntime.client,
    // Структурные шаги идут мимо бюджета: им нужен весь контекст.
    fallback: new BudgetedCoachProvider({
      inner: new MeteredCoachProvider({
        sink: coachCallJournal.record,
        inner: new PrivacyAwareCoachProvider({
          personalDataProvider,
          syntheticDataProvider,
        }),
      }),
    }),
  }),
});
const coachProvider = new CareerOrchestrator({
  roleAgent: new CoachProviderRoleAgent({ provider: routedProvider }),
});
const vacancyIntelligenceService = new VacancyIntelligenceService({
  store: candidateStore,
  connectors: {
    hh: searchHhVacancies,
    remotive: searchRemotiveVacancies,
  },
  maxBatchSize: 5,
});
const careerCommandExecutor = new CareerCommandConnectorRouter({
  hh: new HhConnector(),
});
// Движок пула собирается той же фабрикой, что и у обслуживателя (B230):
// HTTP только читает пул, пополняет его отдельный процесс `maintenance.mjs`.
// Полная пересборка кластеров здесь запрещена — в кучу HTTP она не входит.
const vacancyEngine = composeVacancyEngine({
  databasePath: config.databasePath,
  recluster: { mode: 'off' },
  matchMode: config.matchMode,
});
const { engine: multiSourceEngine, hhCrawlSettings } = vacancyEngine;
const matchedPoolPrecompute = new MatchedPoolPrecompute({
  candidateStore,
  engine: multiSourceEngine,
});
// Роли кандидатов — запросы к площадкам: обслуживатель читает их из этой таблицы.
const vacancyDemand = openVacancyDemandStore(config.databasePath);
const roleNamingCache = new SqliteRoleNamingCache({
  databasePath: config.databasePath,
  encryptionKey: config.dataEncryptionKey,
});
const recruiterContactsRepo = new SqliteRecruiterContactsRepository({
  databasePath: config.databasePath,
});
const candidateReputationRepo = new SqliteCandidateReputationRepository({
  databasePath: config.databasePath,
  encryptionKey: config.dataEncryptionKey,
});
const searchConsentRepo = new SqliteSearchConsentRepository({
  databasePath: config.databasePath,
});
const companyDirectoryRepo = new SqliteCompanyDirectoryRepository({
  databasePath: config.databasePath,
  encryptionKey: config.dataEncryptionKey,
});
const linkedinPool = new SqliteLinkedinPoolRepository({
  databasePath: config.databasePath,
  encryptionKey: config.dataEncryptionKey,
  runtimeRoot: config.linkedinRuntimeRoot,
});
// B373: вход в LinkedIn в браузере сервера; Chromium запускается только по запросу админа.
const linkedinRemoteLogin = new LinkedinRemoteLoginService({
  profileDirectoryFor: (accountId) => linkedinProfileDirectory(config.databasePath, accountId),
  launchContext: async (profileDirectory, timezone) => {
    const { chromium } = await import(playwrightModuleSpecifier());
    return launchLinkedinPersistentContext(chromium, profileDirectory, { timezone });
  },
  onSignedIn: (accountId, cookies, actor) =>
    persistRemoteLogin(linkedinPool, accountId, cookies, actor),
  log: {
    info: (fields, message) => app.log.info(fields, message),
    warn: (fields, message) => app.log.warn(fields, message),
  },
});
// SMM-агент владельца (09.11): только на проде, где задан OPENQAREER_SMM_ENABLED=1.
// B732: обновления своего чата он получает с общего вебхука бота, опроса Bot API нет.
const smmConfig = process.env.OPENQAREER_SMM_ENABLED === '1' ? readSmmConfig(process.env) : null;
const smmAssistant = smmConfig
  ? startSmmAssistant({
      databasePath: config.databasePath,
      config: smmConfig,
      getResumeCandidate: (candidateId) => candidateStore.getResumeCandidate(candidateId),
      log: (event, detail = {}) =>
        process.stdout.write(
          `${JSON.stringify({ level: 30, time: Date.now(), msg: event, ...detail })}\n`,
        ),
    })
  : null;
const app = await buildApp({
  ...(smmAssistant ? { smmTelegram: smmAssistant } : {}),
  config,
  coachProvider,
  bulkLlmRuntime,
  candidateStore,
  authService,
  vacancyIntelligenceService,
  multiSourceVacancyEngine: multiSourceEngine,
  hhCrawlSettings,
  recruiterContactsRepo,
  candidateReputationRepo,
  searchConsentRepo,
  companyDirectoryRepo,
  linkedinPool,
  linkedinRemoteLogin,
  matchedPoolPrecompute,
  vacancyDemand,
  runtimeMemory: () => {
    const heap = readProcessHeap();
    return {
      // Опросы живут в обслуживателе (B230): у HTTP-процесса паузы нет.
      ingestPaused: false,
      heapUsedMb: Math.round(heap.heapUsedBytes / (1024 * 1024)),
      heapLimitMb: Math.round(heap.heapLimitBytes / (1024 * 1024)),
      poolSize: multiSourceEngine.poolSize,
      recluster: multiSourceEngine.reclusterStats,
    };
  },
  careerCommandExecutor,
  resumeStructurer: buildResumeStructurer({
    providerCredentials: config.providerCredentials,
  }),
  // Пункты резюме из фактов беседы; в журнал — только модель и причина отказа.
  experienceFactRewriter: buildExperienceFactRewriter({
    providerCredentials: config.providerCredentials,
    vertex: config.vertex,
    vertexFetch: meteredVertexFetchFor(
      config.vertex,
      config.databasePath,
      'experienceBullets',
      VERTEX_CHAT_TIMEOUTS_MS.experienceBullets,
    ),
    onStageFailure: (model, error) =>
      process.stdout.write(
        `${JSON.stringify({ level: 40, time: Date.now(), msg: 'experience-fact-rewrite-stage-failed', model, reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' })}\n`,
      ),
  }),
  roleNamer: buildRoleNamer({
    providerCredentials: config.providerCredentials,
    vertex: config.vertex,
    vertexFetch: meteredVertexFetchFor(config.vertex, config.databasePath, 'roleNames'),
    // Названные роли переживают рестарт: без хранилища каждый деплой снова звал
    // модель и упирался в исчерпанную бесплатную квоту (INC-035, B191).
    cacheStore: roleNamingCache,
  }),
  campaignRoleModel: buildCampaignRoleModel({
    providerCredentials: config.providerCredentials,
    vertex: config.vertex,
    vertexFetch: meteredVertexFetchFor(config.vertex, config.databasePath, 'campaignRoles'),
  }),
  // B734: русские названия навыков проверки роли — та же дешёвая цепочка, что у квиза.
  skillNameTranslator: buildSkillNameTranslator({
    providerCredentials: config.providerCredentials,
  }),
  // В журнал: какая ступень ответила на вопросы квиза и за сколько.
  skillQuizModel: buildSkillQuizModel({
    providerCredentials: config.providerCredentials,
    onStage: (event) =>
      process.stdout.write(
        `${JSON.stringify({ level: event.outcome === 'answered' ? 30 : 40, time: Date.now(), msg: 'skill-quiz-stage', ...event })}\n`,
      ),
  }),
  // Письмо пишет модель по своей цепочке, шаблон остаётся запасом (B266, пункт 7).
  coverLetterWriter: buildEnabledCoverLetterWriter({
    providerCredentials: config.providerCredentials,
    vertex: config.vertex,
    vertexFetch: meteredVertexFetchFor(
      config.vertex,
      config.databasePath,
      'coverLetters',
      COVER_LETTER_VERTEX_TIMEOUT_MS,
    ),
  }),
  // B753: сообщение знакомому и рекрутёру — своя цепочка, GLM первым, без Vertex.
  contactMessageWriter: buildContactMessageWriter({
    providerCredentials: config.providerCredentials,
  }),
  serveStatic: process.env.NODE_ENV === 'production',
});
matchedPoolPrecompute.setLogger(app.log);
authService.setLogger(app.log);

let vacancyRefreshTimer: NodeJS.Timeout | undefined;
let recruiterIntelligenceTimer: NodeJS.Timeout | undefined;
let documentRetentionTimer: NodeJS.Timeout | undefined;
let retentionSweepTimer: NodeJS.Timeout | undefined;
let matchedPoolPrecomputeTimer: NodeJS.Timeout | undefined;
let hhRaiseQueueTimer: NodeJS.Timeout | undefined;
let linkedinPoolSessionExpiryTimer: NodeJS.Timeout | undefined;
let linkedinPoolSessionExpiryRetryTimer: NodeJS.Timeout | undefined;

function runVacancyRefresh(): void {
  void vacancyIntelligenceService
    .runDue()
    .then((result) => {
      if (result.claimed > 0) {
        app.log.info(result, 'vacancy-refresh-completed');
      }
    })
    .catch((error: unknown) => {
      app.log.error(
        { errorName: error instanceof Error ? error.name : 'UnknownError' },
        'vacancy-refresh-failed',
      );
    });
}

function runRecruiterIntelligence(): void {
  void runRecruiterIntelligenceJobs({
    repository: recruiterContactsRepo,
    resolveVacancy: (vacancyId) => buildRecruiterVacancyInput(vacancyId, { multiSourceEngine }),
    maxJobs: 1,
    linkedinPool,
    openWeb: { apiKey: config.exaApiKey },
  })
    .then((result) => {
      if (result.claimed > 0) app.log.info(result, 'recruiter-intelligence-completed');
    })
    .catch((error: unknown) => {
      // The SQLite message and code name the cause (locked, busy, schema);
      // they carry no candidate data (B266: 273 failures a day, cause unseen).
      app.log.error(
        {
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorCode: (error as { code?: unknown } | null)?.code,
          errorMessage: error instanceof Error ? error.message.slice(0, 200) : undefined,
        },
        'recruiter-intelligence-failed',
      );
    });
}

// Опросы площадок, живость ссылок и проекция каталога с B230 живут в
// `server/maintenance.ts`: у HTTP-процесса нет ни таймеров, ни памяти на них.

function runDocumentRetentionPurge(): void {
  try {
    const purged = candidateStore.purgeExpiredDocuments(new Date().toISOString(), 100);
    if (purged > 0) {
      app.log.info({ purged }, 'document-retention-purge-completed');
    }
  } catch (error) {
    app.log.error(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'document-retention-purge-failed',
    );
  }
}

/**
 * B195 / PRB-014 — опубликованные сроки хранения соблюдаются кодом: согласие
 * живёт три года с прекращения договора, журнал безопасности — 12 месяцев.
 * Числа берутся из `RETENTION_POLICIES`, то есть из того же места, что и текст
 * политики.
 */
function runRetentionSweep(): void {
  try {
    const purged = authService.purgeExpiredRetention(new Date().toISOString());
    if (purged.consents > 0 || purged.securityLog > 0) {
      app.log.info(purged, 'retention-sweep-completed');
    }
  } catch (error) {
    app.log.error(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'retention-sweep-failed',
    );
  }
}

/** B635: раз за запуск — описание вакансии старым откликам, пока она в пуле. */
async function runApplicationDescriptionBackfill(): Promise<void> {
  const database = new DatabaseSync(config.databasePath);
  try {
    applySqliteBusyTimeout(database);
    const result = await backfillApplicationDescriptions({
      database,
      sealedText: new SealedText(config.dataEncryptionKey),
      enrich: (clusterId, snapshot) =>
        snapshotWithFullerDescription(vacancyEngine.engine, clusterId, snapshot),
      pause: () => new Promise((resolve) => setTimeout(resolve, 50).unref()),
    });
    app.log.info({ ...result }, 'application-description-backfill-completed');
  } catch (error) {
    app.log.error(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'application-description-backfill-failed',
    );
  } finally {
    database.close();
  }
}

function runLinkedinPoolSessionExpiryPurge(): void {
  try {
    const purged = linkedinPool.purgeExpiredSessionCookies();
    if (purged > 0) app.log.info({ purged }, 'linkedin-pool-session-expiry-purge-completed');
    if (linkedinPoolSessionExpiryRetryTimer) {
      clearTimeout(linkedinPoolSessionExpiryRetryTimer);
      linkedinPoolSessionExpiryRetryTimer = undefined;
    }
  } catch (error) {
    app.log.error(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'linkedin-pool-session-expiry-purge-failed',
    );
    if (!linkedinPoolSessionExpiryRetryTimer) {
      linkedinPoolSessionExpiryRetryTimer = setTimeout(() => {
        linkedinPoolSessionExpiryRetryTimer = undefined;
        runLinkedinPoolSessionExpiryPurge();
      }, 60_000);
      linkedinPoolSessionExpiryRetryTimer.unref();
    }
  }
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutdown-started');
  if (vacancyRefreshTimer) clearInterval(vacancyRefreshTimer);
  if (recruiterIntelligenceTimer) clearInterval(recruiterIntelligenceTimer);
  if (documentRetentionTimer) clearInterval(documentRetentionTimer);
  if (retentionSweepTimer) clearInterval(retentionSweepTimer);
  if (hhRaiseQueueTimer) clearInterval(hhRaiseQueueTimer);
  if (matchedPoolPrecomputeTimer) clearInterval(matchedPoolPrecomputeTimer);
  if (linkedinPoolSessionExpiryTimer) clearInterval(linkedinPoolSessionExpiryTimer);
  if (linkedinPoolSessionExpiryRetryTimer) clearTimeout(linkedinPoolSessionExpiryRetryTimer);
  await linkedinRemoteLogin.shutdown();
  await app.close();
  bulkLlmRuntime.close();
  candidateStore.close();
  authService.close();
  vacancyEngine.close();
  recruiterContactsRepo.close();
  candidateReputationRepo.close();
  searchConsentRepo.close();
  companyDirectoryRepo.close();
  linkedinPool.close();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
captureCpuProfileOnSignal((fields, message) => app.log.info(fields, message));

try {
  await app.listen({ host: config.host, port: config.port });
  // B535: the landing's pool numbers, one primary-key read every 5 minutes.
  const scheduleLog = {
    info: (details: Record<string, unknown>, message: string) => app.log.info(details, message),
    error: (details: Record<string, unknown>, message: string) => app.log.error(details, message),
  };
  // B776: periodic web work under its own name, so a stall is not blamed on a catalog page waiting behind it.
  const webStep = (name: string, run: () => unknown) =>
    labelledTimer(name, run, (error) =>
      app.log.error(
        { step: name, errorName: error instanceof Error ? error.name : 'UnknownError' },
        'web-step-failed',
      ),
    );
  scheduleLandingStatsRefresh(config.databasePath, scheduleLog);
  scheduleCurrencyRatesRefresh(config.databasePath, scheduleLog);
  // Sitemap files written by the maintenance process; the HTTP path reads memory only.
  scheduleCatalogSitemapRefresh(config.databasePath, scheduleLog);
  // Сервер слушает и отвечает на /health мгновенно (<10 мс). Пул читается
  // из базы постранично, пополняет его обслуживатель (B230) — на этом цикле
  // событий ни восстановления, ни сведения, ни опросов нет.
  setTimeout(() => {
    app.log.info(
      { mode: 'lazy-read', clusters: 'deferred', sourceSync: 'maintenance-process' },
      'vacancy-pool-ready',
    );
    webStep('web:document-retention', runDocumentRetentionPurge)();
    webStep('web:retention-sweep', runRetentionSweep)();
  }, 30_000)?.unref();
  // После окна здоровья выкатки.
  setTimeout(() => void runApplicationDescriptionBackfill(), 90_000).unref();
  // Первый semantic-read не платит за создание отдельного SQLite-процесса.
  // Это только запуск reader: данные и SQL остаются запросом кандидата, а
  // HTTP уже слушает, когда OS начинает создавать дочерний процесс.
  setImmediate(
    webStep('web:match-reader-start', () => vacancyEngine.pool.warmMatchReader()),
  ).unref();
  // Снимки считаются через тот же изолированный reader, но до первого
  // кандидатского запроса и далее без параллельного дискового шквала.
  setImmediate(() => {
    void matchedPoolPrecompute.run();
  }).unref();
  matchedPoolPrecomputeTimer = setInterval(
    () => {
      void matchedPoolPrecompute.run();
    },
    5 * 60 * 1_000,
  );
  matchedPoolPrecomputeTimer.unref();
  vacancyRefreshTimer = setInterval(
    webStep('web:vacancy-refresh', runVacancyRefresh),
    5 * 60 * 1_000,
  );
  vacancyRefreshTimer.unref();
  recruiterIntelligenceTimer = setInterval(
    webStep('web:recruiter-intelligence', runRecruiterIntelligence),
    5_000,
  );
  recruiterIntelligenceTimer.unref();
  documentRetentionTimer = setInterval(
    webStep('web:document-retention', runDocumentRetentionPurge),
    5 * 60 * 1_000,
  );
  documentRetentionTimer.unref();
  // Сроки измеряются годами и месяцами, поэтому час — достаточная частота.
  retentionSweepTimer = setInterval(
    webStep('web:retention-sweep', runRetentionSweep),
    60 * 60 * 1_000,
  );
  retentionSweepTimer.unref();
  // B699: только ставит поднятия резюме в очередь кандидатам с флагом; в hh не ходит.
  // Включается OPENQAREER_HH_AUTO_RAISE=1 после первого живого подъёма, показанного оркестратору.
  if (process.env.OPENQAREER_HH_AUTO_RAISE === '1') {
    const hhRaiseRepository = new SqliteHhRaiseRepository({ databasePath: config.databasePath });
    const hhRaiseFlag = candidateFlagLookup(
      new DatabaseSync(config.databasePath, { readOnly: true }),
      config,
    );
    hhRaiseQueueTimer = setInterval(
      webStep('web:hh-raise-queue', () => {
        try {
          queueDueRaises(hhRaiseRepository, new Date(), hhRaiseFlag);
        } catch (error) {
          app.log.error(
            { errorName: error instanceof Error ? error.name : 'UnknownError' },
            'hh-raise-queue-failed',
          );
        }
      }),
      60_000,
    );
    hhRaiseQueueTimer.unref();
  }
  // Expired LinkedIn bearer cookies are removed at most fifteen minutes after li_at expiry.
  linkedinPoolSessionExpiryTimer = setInterval(
    webStep('web:linkedin-session-purge', runLinkedinPoolSessionExpiryPurge),
    15 * 60 * 1_000,
  );
  linkedinPoolSessionExpiryTimer.unref();
} catch (error) {
  app.log.fatal(
    { errorName: error instanceof Error ? error.name : 'UnknownError' },
    'server-start-failed',
  );
  process.exit(1);
}
