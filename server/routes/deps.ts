import type { SessionAuth } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { CandidateStore } from '../data/candidateStore';
import type { UploadStaging } from '../data/uploadStaging';
import type { HhVacancySample } from '../connectors/hhVacancySearch';
import type { ProfileUrlImportResult } from '../connectors/profileUrlImport';
import type { CareerCommandDispatcher } from '../orchestration/careerCommandDispatcher';
import type { CoachProvider } from '../providers/coachProvider';
import type { ResumeStructurer } from '../providers/resumeStructurer';
import type { RoleNamer } from '../providers/roleNamer';
import type { RoleNamingFailureLog } from '../providers/roleNamingFailureLog';
import type { CoverLetterWriter } from '../providers/coverLetterWriter';
import type { VacancySample } from '../domain/vacancy';
import type { MultiSourceVacancyEngine } from '../vacancies/multiSourceVacancyEngine';
import type { VacancyIntelligenceService } from '../vacancies/vacancyIntelligenceService';
import type { RobokassaGateway } from '../billing/robokassaGateway';
import type { SqliteBillingRepository } from '../billing/sqliteBillingRepository';

export interface RuntimeMemoryReport {
  readonly ingestPaused: boolean;
  readonly heapUsedMb: number;
  readonly heapLimitMb: number;
  readonly poolSize: number;
  /** Сведение: кластеры, сборки, длительность последней, идёт ли сейчас (B221). */
  readonly recluster?: {
    clusters: number;
    /** Записей в очереди на сведение — ноль в режиме `off` (B230). */
    pending: number;
    /** Уловов, сведённых по ключам (B230). */
    keyedClusterings: number;
    rebuilds: number;
    lastReclusterMs: number;
    inFlight: boolean;
  };
}

/** Обработчик обновлений SMM-чата; ошибки он пишет в журнал сам. */
export interface SmmTelegramUpdates {
  readonly chatId: string;
  readonly handle: (update: unknown) => void;
}

export interface RouteDeps {
  /** B732: SMM-чат владельца получает свои обновления с общего вебхука бота. */
  smmTelegram?: SmmTelegramUpdates;
  vacancyMechanics?: import('../domain/vacancyMechanicsRuntime').VacancyMechanicsRuntime;
  bulkLlmRuntime?: import('../providers/bulkLlmRuntime').BulkLlmRuntime;
  /** Черновики LinkedIn: очередь «Сегодня» показывает посты, ждущие одобрения. */
  candidateDraftRepository?: Pick<
    import('../candidate/sqliteCandidateDraftRepository').SqliteCandidateDraftRepository,
    'listRecent'
  >;
  /** Disabled until merchant credentials and recurring approval are configured. */
  robokassaGateway?: RobokassaGateway;
  billingRepository?: SqliteBillingRepository;
  /** Настройки веера обхода hh.ru: набор ролей выбирает владелец (B214). */
  hhCrawlSettings?: import('../vacancies/hhCrawlSettings').HhCrawlSettingsStore;
  /** Память и пауза опросов — только администратору (B220). */
  runtimeMemory?: () => RuntimeMemoryReport;
  config: ServerConfig;
  authService: SessionAuth;
  candidateStore: CandidateStore;
  /** Части файлов, ещё не собранные в документ (INC-031). */
  uploadStaging: UploadStaging;
  coachProvider: CoachProvider;
  careerCommandDispatcher: CareerCommandDispatcher | null;
  vacancyIntelligence: VacancyIntelligenceService;
  multiSourceEngine: MultiSourceVacancyEngine;
  /** Предрасчёт читает пул вне HTTP и получает приоритет после смены кампании. */
  matchedPoolPrecompute?: Pick<
    import('../vacancies/matchedPoolPrecompute').MatchedPoolPrecompute,
    'prioritizeCampaign'
  > &
    Partial<
      Pick<
        import('../vacancies/matchedPoolPrecompute').MatchedPoolPrecompute,
        'refreshCampaign' | 'setFitRequester' | 'setCampaignRoleRefresher' | 'setListWarmer'
      >
    >;
  /** Роли кандидатов — запросы к площадкам вакансий (27.10). */
  vacancyDemand?: import('../vacancies/vacancyDemandStore').VacancyDemandStore;
  searchVacancies: (input: { text: string; perPage?: number }) => Promise<HhVacancySample>;
  /** Тот же срез из собственного обхода hh, когда живой поиск закрыт (29.10). */
  searchStoredVacancies?: (input: { text: string; perPage?: number }) => Promise<HhVacancySample>;
  importProfile: (url: string) => Promise<ProfileUrlImportResult>;
  /** Absent when no provider credential is configured; the rules parser runs alone. */
  resumeStructurer?: ResumeStructurer;
  /** Пункты резюме из фактов беседы (29.10); без ключа блок консультанта не появляется. */
  experienceFactRewriter?: import('../providers/experienceFactRewriter').ExperienceFactRewriter;
  /** B686: разбор KPI для дневника; без ключей и Vertex разбор отвечает отказом. */
  kpiExtractor?: import('../providers/kpiExtractor').KpiExtractor;
  /** B743 · 2: подсказка следующей задачи по цели; без ключей подсказок в карточке цели нет. */
  goalTaskSuggester?: import('../providers/goalTaskSuggester').GoalTaskSuggester;
  /** Роли называет модель по фактам кандидата (B180, срез 1в). */
  roleNamer?: RoleNamer;
  /** Выбирает id авторолей только из переданной онтологии (B267 S5). */
  campaignRoleModel?: import('../vacancies/campaignRoleSet').CampaignRoleModel;
  skillQuizModel?: import('../providers/skillQuizModel').SkillQuizModel;
  /** B734: русские названия навыков проверки роли; без него — названия как в вакансиях. */
  skillNameTranslator?: import('../providers/skillNameTranslator').SkillNameTranslator;
  /** Сопроводительное письмо пишет модель, шаблон — запас (B266, пункт 7). */
  coverLetterWriter?: CoverLetterWriter;
  /** B753: сообщение знакомому и рекрутёру — своя цепочка (GLM первым); нет — писатель письма. */
  contactMessageWriter?: CoverLetterWriter;
  /** B642: расшифровка сегмента записи; нет подстановки — Whisper на OpenRouter. */
  recordingTranscriber?: import('../providers/whisperTranscriber').RecordingTranscriber;
  /** B751: разбор интервью моделью; нет подстановки — цепочка письма без Vertex. */
  interviewDebriefWriter?: import('../providers/interviewDebriefWriter').InterviewDebriefWriter;
  /** B780: оценка критериев ответа тренировки; без подставного — цепочка письма из конфига. */
  interviewAnswerJudge?: import('../providers/interviewAnswerJudge').InterviewAnswerJudge;
  /** d01: шаги плана адаптации из «Что от вас ждут»; нет — план из шаблона. */
  adaptationStepsWriter?: import('../providers/adaptationStepsWriter').AdaptationStepsWriter;
  /** Кеш разбора названий вакансий: модельный результат приоритетнее правил (B267 S6). */
  titleParseStore: Pick<
    import('../vacancies/titleParse/sqliteTitleParseStore').SqliteTitleParseStore,
    'getByKey'
  >;
  /** B546: precomputed market salary estimates, read by primary key. */
  marketSalaryEstimates?: import('../vacancies/marketSalary/attachMarketSalaryEstimates').MarketSalaryEstimateDeps['store'];
  /** Окно последних отказов ступеней называния — для администратора (INC-035). */
  roleNamingFailures: RoleNamingFailureLog;
  searchRemotive?: (input: { text: string; perPage?: number }) => Promise<VacancySample>;
  /** Репозиторий контактов рекрутеров и нанимателей (B223). */
  recruiterContactsRepo?: import('../data/sqliteRecruiterContactsRepository').SqliteRecruiterContactsRepository;
  /** Репозиторий аудита репутации и цифрового следа кандидата (B224). */
  candidateReputationRepo?: import('../data/sqliteCandidateReputationRepository').SqliteCandidateReputationRepository;
  /** Реестр управляемых LinkedIn-сессий; доступен только роли admin (B239). */
  linkedinPool?: import('../linkedinPool/sqliteLinkedinPoolRepository').SqliteLinkedinPoolRepository;
  /** Вход в LinkedIn в браузере сервера; только админ (B373). */
  linkedinRemoteLogin?: import('../linkedinPool/linkedinRemoteLogin').LinkedinRemoteLoginService;
  /** Согласие «Вы в поиске» — единственное видимое кандидату согласие механики B (B263). */
  searchConsentRepo?: import('../data/sqliteSearchConsentRepository').SqliteSearchConsentRepository;
  /** Журнал согласий кандидата на возможности профиля (B263). */
  capabilityConsentStore?: import('../auth/capabilityConsentStore').SqliteCapabilityConsentStore;
  /** Удаление аккаунта с отсрочкой 30 дней (B689). */
  accountDeletionStore?: import('../auth/accountDeletionStore').SqliteAccountDeletionStore;
  /** Shared index of LinkedIn people and member edges, fed only with consent (B561). */
  networkIndexRepo?: import('../data/sqliteNetworkIndexRepository').SqliteNetworkIndexRepository;
  /** Candidate-scoped «Хочу в эту компанию» list and next step (B439). */
  candidateCompanyWantsRepo?: import('../data/sqliteCandidateCompanyWantsRepository').SqliteCandidateCompanyWantsRepository;
  /** Репозиторий квитанций, лимитов и kill-switch действий кандидата (B261). */
  candidateActionRepository?: import('../candidate/sqliteCandidateActionRepository').SqliteCandidateActionRepository;
  /** Исполнитель подтверждённых пакетов действий кандидата (B261). */
  candidateActionExecutor?: import('../candidate/candidateActionExecutor').CandidateActionExecutor;
  /** Справочник компаний с корпоративными сайтами, карьерными страницами и LinkedIn (рефералы / найм). */
  /** Test seam: does this host resolve to public addresses only (default: real DNS). */
  hostResolver?: (host: string) => Promise<boolean>;
  companyDirectoryRepo?: import('../data/sqliteCompanyDirectoryRepository').SqliteCompanyDirectoryRepository;
}
