import { UnclusteredCatchUp, type RunUnclusteredCatchUp } from './unclusteredCatchUpStep';
import type { RoleLinkStep } from '../vacancies/titleParse/roleLinkStep';
import type { PlacementBackfillTicker } from '../companyDirectory/placement/placementBackfill';
import type { CareersPruneTicker } from '../companyDirectory/siteDiscovery/careersPrune';
import type { AggregatorCompanyTicker } from '../companyDirectory/placement/aggregatorBackfill';
import { CATALOG_TOTALS_REFRESH_MS } from '../vacancies/matchedCatalogSummary';
import type { VacancySourceConfig } from '../domain/unifiedVacancy';
import { mapWithConcurrency } from '../vacancies/boundedConcurrency';
import type { LinkCheckCensus } from '../vacancies/linkLivenessProbe';
import { MemoryGuard, readProcessHeap, type HeapReading } from '../vacancies/memoryGuard';
import type { LinkedinPoolExecutorReport } from '../linkedinPool/companyPageExecutor';
import type { WorkdayDescriptionReport } from '../vacancies/workdayDescriptions';
import { startSelectionLiveness, type SelectionLivenessEngine } from './selectionLivenessStep';
import type { HhCatalogTextReport } from '../vacancies/hhCatalogText';
import {
  SYNC_BATCH_LIMIT,
  type RequestedSourceSync,
  type SourceSyncOutcome,
} from '../vacancies/multiSourceVacancyEngine';
import { timedStep } from './stepTiming';
import { nextStorePassDelayMs, runStorePass, STORE_PASS_DELAY_MS } from './storePass';
import { guardStep } from './guardStep';
import type { StorePassMark } from './storePassMark';
import type { StorePassOptions } from '../vacancies/storePassSteps';

export { STORE_PASS_MIN_GAP_MS } from './storePass';

/** Тот же контракт, что у `fastify.log`: объект контекста, потом сообщение. */
export interface MaintenanceLog {
  info(context: Record<string, unknown>, message: string): void;
  warn(context: Record<string, unknown>, message: string): void;
  error(context: Record<string, unknown>, message: string): void;
}

/** Ровно то, что обслуживатель просит у движка — остальное ему не нужно. */
export interface MaintenanceEngine extends SelectionLivenessEngine {
  getSources(): VacancySourceConfig[];
  restoreAsync(
    nowMs?: number,
    chunkSize?: number,
    options?: { prune?: boolean; backfill?: boolean },
  ): Promise<{ restored: number }>;
  maintainStoreAsync(
    nowMs?: number,
    shouldStop?: () => boolean,
    options?: StorePassOptions,
  ): Promise<{ backfillWindows: number }>;
  syncSource(sourceId: string): Promise<SourceSyncOutcome>;
  syncDue(nowMs?: number): Promise<SourceSyncOutcome[]>;
  getRequestedSourceSyncs(): RequestedSourceSync[];
  markSourceSyncStarted(request: RequestedSourceSync, startedAt?: string): boolean;
  clearSourceSyncRequest(request: RequestedSourceSync): boolean;
  probeDueLinks(nowMs?: number): Promise<LinkCheckCensus | undefined>;
  probeUnseenEmployerLinks(
    nowMs?: number,
  ): Promise<{ checked: number; gone: number; open: number; unknown: number }>;
  runCatalogMaintenanceStep(chunk?: number): { processed: number; pending: number } | undefined;
  runClusterKeysBackfillStep(chunk?: number): number;
  runDescriptionSkillsStep?(chunk?: number): {
    inspected: number;
    updated: number;
    passFinished: boolean;
  };
  runWorkdayDescriptionStep?(): Promise<WorkdayDescriptionReport>;
  runHhCatalogTextStep?(): Promise<HhCatalogTextReport>;
  runOrphanClusterStep?(chunk?: number): {
    inspected: number;
    removed: number;
    passFinished: boolean;
  };
  runUnclusteredCatchUpStep?: RunUnclusteredCatchUp; // B763: записи пула без кластера
  readonly clusterKeysReady: boolean;
  /** B485: итоги каталога для сводки подборки после сведения пула. */
  refreshCatalogTotals?(observedAt: string): unknown;
  getCatalogTotals?(): { readonly computedAt?: string } | undefined;
  readonly poolSize: number;
  /** B649-4: тот же счёт в своём потоке, для строки памяти раз в минуту. */
  poolSizeInWorker?(): Promise<number>;
}

export interface SyncWaveReport {
  readonly synced: number;
  readonly failed: readonly string[];
  readonly kept: number;
  readonly skipped?: 'stopped' | 'memory' | 'keys';
}

export interface MaintenanceIntervals {
  readonly manualSyncMs: number;
  readonly syncMs: number;
  readonly livenessMs: number;
  readonly catalogMs: number;
  readonly reportMs: number;
  readonly titleParseMs: number;
  readonly titleModelMs: number;
  readonly descriptionSkillsMs?: number;
  readonly workdayDescriptionMs?: number;
  readonly hhCatalogTextMs?: number;
  readonly orphanClustersMs?: number;
  readonly unclusteredCatchUpMs?: number;
  readonly linkedinPoolExecutorMs: number;
  readonly recruiterPurgeMs: number;
  /** Через сколько после старта идёт фоновая чистка пула (B759). */
  readonly storePassDelayMs?: number;
}

export interface MaintenanceLinkedinPoolExecutor {
  runStep(): Promise<LinkedinPoolExecutorReport>;
  stop(): Promise<void> | void;
}

/** Шаг смыслового индекса (B267 S2): одна порция разметки пула правилами. */
export interface TitleParseStep {
  step(chunk: number): {
    scanned: number;
    poolRowsScanned: number;
    backfilled: number;
    newKeys: number;
    pruned: number;
    passFinished: boolean;
  };
  countKeys(): number;
}

const ROLE_LINK_INTERVAL_MS = 60_000;
/** B643-3: размещения компаний — такт раз в 5 с, пока идёт проход. */
const PLACEMENT_INTERVAL_MS = 5_000;
/** B817: portions of the admin's rename / show-hide jobs; a tick is bounded by its own budget. */
const CURATION_INTERVAL_MS = 4_000;

export interface TitleModelStep {
  run(): Promise<{
    batches: number;
    parsed: number;
    refused: number;
    frozen: number;
    callsToday: number;
    dailyCapReached: boolean;
    ms: number;
  }>;
}

/**
 * Сколько `stop()` ждёт текущую волну. Отмену (B759) слышит только обход hh:
 * он сохраняет курсор по прочитанному и выходит. Опросы других площадок
 * её не слышат, и замер 22.11 показал, что 200 с ожидания уходили впустую.
 * Брошенная волна безопасна: выход 0, базы не закрываются, SQLite сам
 * откатит незавершённую транзакцию.
 */
export const DEFAULT_STOP_GRACE_MS = 60_000;

export const DEFAULT_MAINTENANCE_INTERVALS: MaintenanceIntervals = {
  manualSyncMs: 5 * 1_000,
  syncMs: 5 * 60 * 1_000,
  livenessMs: 15 * 60 * 1_000,
  catalogMs: 1_000,
  reportMs: 60 * 1_000,
  titleParseMs: 5 * 1_000,
  titleModelMs: 30 * 1_000,
  descriptionSkillsMs: 10 * 1_000,
  // Такт дочитывания текста (B535): Workday и др. — до двух запросов на хост
  // раз в 20 с, LinkedIn — один раз в 10–20 с случайно; темп держит сам шаг.
  workdayDescriptionMs: 10 * 1_000,
  // До 10 карточек hh за тик при 1 чтении в секунду у загрузчика (B535).
  hhCatalogTextMs: 3 * 1_000,
  // 500 кластеров за 2 с: проход прода (~710 тыс.) ≈ 47 мин, потом час покоя (B535).
  orphanClustersMs: 2 * 1_000,
  unclusteredCatchUpMs: 2 * 1_000,
  linkedinPoolExecutorMs: 30 * 1_000,
  recruiterPurgeMs: 24 * 60 * 60 * 1_000,
  storePassDelayMs: STORE_PASS_DELAY_MS,
};

/** Ключей индекса за шаг разметки: окно O(chunk), одна короткая транзакция. */
export const TITLE_PARSE_STEP_CHUNK = 500;
const TITLE_PARSE_PROGRESS_INTERVAL_MS = 5 * 60 * 1_000;
/** Сколько тик может проходить уже размеченные окна подряд. */
const TITLE_PARSE_IDLE_BUDGET_MS = 300;

/** Как часто таймер проверяет, не пора ли пересчитать итоги каталога (B510). */
const CATALOG_TOTALS_TICK_MS = 60 * 1_000;

/** Столько строк проекции каталога за один такт: одна короткая транзакция. */
export const CATALOG_STEP_CHUNK = 500;

/** Кластеров за один шаг заполнения ключей: ~5 000 строк ключей в транзакции. */
export const CLUSTER_KEYS_STEP_CHUNK = 500;

/** Строк описаний за один шаг извлечения навыков: короткая транзакция (B307). */
export const DESCRIPTION_SKILLS_STEP_CHUNK = 500;

/** Кластеров за шаг очистки сирот: ~50 мс на VM прода по замеру 21.10 (B535). */
export const ORPHAN_CLUSTERS_STEP_CHUNK = 500;
const ORPHAN_CLUSTERS_REST_MS = 60 * 60 * 1_000;

/**
 * Цикл обслуживания пула вакансий (B230, срез 1). Живёт в своём процессе с
 * малой кучей: опрашивает площадки по расписанию, достраивает проекцию
 * каталога тиками, проверяет живость ссылок и раз в минуту пишет в журнал,
 * сколько памяти занял. HTTP-процесс ничего из этого больше не делает.
 *
 * Волны могут пересекаться: обход hh.ru (B219) длится часами, и за это время
 * остальные площадки обязаны опрашиваться — движок сам не запускает одну
 * площадку дважды. На SIGTERM `stop()` ждёт идущие волны не дольше срока и
 * запрещает новые — база закрывается после.
 */
const SKIP_STATUSES: ReadonlySet<string> = new Set([
  'disabled',
  'outside_window',
  'window_skipped',
  'rest_day',
  'daily_limit',
  'no_target',
  'account_not_ready',
]);

/** Имя шага по телу стрелки: `() => this.runCatalogStep()` → `runCatalogStep`. */
function stepName(tick: () => unknown): string {
  return /this\.((?:run|refresh|report)\w+)\(/.exec(String(tick))?.[1] ?? 'step';
}

export class MaintenanceWorker {
  private readonly engine: MaintenanceEngine;
  private readonly log: MaintenanceLog;
  private readonly intervals: MaintenanceIntervals;
  private readonly memoryGuard: MemoryGuard;
  private readonly readHeap: () => HeapReading;
  private readonly timers: NodeJS.Timeout[] = [];
  /** Идущая работа и её имя: остановка называет в журнале, чего не дождалась (B759). */
  private readonly inFlight = new Map<Promise<unknown>, string>();
  private readonly manualInFlight = new Set<string>();
  private readonly titleParse?: TitleParseStep;
  private readonly titleModel?: TitleModelStep;
  private readonly roleLink?: RoleLinkStep;
  private readonly placements?: PlacementBackfillTicker;
  private readonly aggregatorCompanies?: AggregatorCompanyTicker;
  private readonly curationJobs?: { tick(): unknown };
  private readonly careersPrune?: CareersPruneTicker;
  private readonly linkedinPoolExecutor?: MaintenanceLinkedinPoolExecutor;
  /** B626: последний статус пропуска — пишем в журнал только смену причины. */
  private linkedinPoolSkipStatus: string | undefined;
  private readonly purgeRecruiters?: () => number;
  private readonly storePassMark?: StorePassMark;
  private readonly now: () => number;
  private orphanRestUntil = 0;
  private readonly catchUp: UnclusteredCatchUp;
  /** Время последнего расчёта итогов; `undefined`, пока не прочитано из базы. */
  private catalogTotalsAt: number | undefined;
  private catalogTotalsRunning = false;
  private titleModelRunning = false;
  private roleLinkRunning = false;
  private lastTitleModelLogAt = 0;
  private lastTitleParseProgressAt = Date.now();
  private lastTitleParseStepAt = Date.now();
  private lastTitleParseStepMs = 0;
  private titleParsePass = {
    steps: 0,
    poolRowsScanned: 0,
    backfilled: 0,
    newKeys: 0,
    startedAt: Date.now(),
  };
  private stopped = false;
  /** B759: идёт фоновая чистка — второй проход поверх неё не начинается. */
  private storePassRunning = false;

  constructor(options: {
    engine: MaintenanceEngine;
    log: MaintenanceLog;
    intervals?: Partial<MaintenanceIntervals>;
    readHeap?: () => HeapReading;
    titleParse?: TitleParseStep;
    titleModel?: TitleModelStep;
    roleLink?: RoleLinkStep;
    placements?: PlacementBackfillTicker;
    aggregatorCompanies?: AggregatorCompanyTicker;
    curationJobs?: { tick(): unknown };
    careersPrune?: CareersPruneTicker;
    linkedinPoolExecutor?: MaintenanceLinkedinPoolExecutor;
    purgeRecruiters?: () => number;
    storePassMark?: StorePassMark;
    now?: () => number;
  }) {
    this.storePassMark = options.storePassMark;
    this.now = options.now ?? Date.now;
    this.engine = options.engine;
    this.titleParse = options.titleParse;
    this.titleModel = options.titleModel;
    this.roleLink = options.roleLink;
    this.placements = options.placements;
    this.aggregatorCompanies = options.aggregatorCompanies;
    this.curationJobs = options.curationJobs;
    this.careersPrune = options.careersPrune;
    this.linkedinPoolExecutor = options.linkedinPoolExecutor;
    this.purgeRecruiters = options.purgeRecruiters;
    this.log = options.log;
    this.intervals = { ...DEFAULT_MAINTENANCE_INTERVALS, ...options.intervals };
    this.readHeap = options.readHeap ?? readProcessHeap;
    this.memoryGuard = new MemoryGuard(this.readHeap);
    this.catchUp = new UnclusteredCatchUp(this.engine, this.log, this.now, () => this.stopped);
  }

  /**
   * Читает состояние площадок и обрезает пул порциями. С пустым набором
   * площадок `prune` стирает весь пул — такую сборку обслуживатель не
   * принимает вовсе.
   */
  async restore(): Promise<{ restored: number }> {
    if (this.engine.getSources().length === 0) {
      throw new Error('maintenance refuses to restore an engine without sources');
    }
    const startedAt = Date.now();
    // Готовность не ждёт чистки и дочитывания (B649-2): они идут после неё
    // шагами, отпуская цикл событий.
    const result = await this.engine.restoreAsync(Date.now(), 250, {
      prune: false,
      backfill: false,
    });
    this.log.info(
      { restored: result.restored, poolSize: this.engine.poolSize, ms: Date.now() - startedAt },
      'maintenance-restored',
    );
    await this.backfillClusterKeys();
    return result;
  }

  /** Фоновая чистка пула (B759): `stop()` её дожидается, она сама прерывается. */
  private runStorePass(): Promise<void> {
    const pass = runStorePass({
      maintainStoreAsync: (nowMs, shouldStop, options) =>
        this.engine.maintainStoreAsync(nowMs, shouldStop, options),
      ...(this.storePassMark ? { mark: this.storePassMark } : {}),
      stopped: () => this.stopped,
      now: this.now,
      log: this.log,
    });
    return this.track(pass, 'maintenance-store-pass-failed', undefined);
  }

  /**
   * Ключи кластеров должны покрыть все старые кластеры до первой волны: иначе
   * сведение по ключам не найдёт соседей и наплодит дублей (B230). Шаг — одна
   * транзакция, между шагами цикл событий отпускается.
   */
  private async backfillClusterKeys(): Promise<void> {
    if (this.engine.clusterKeysReady) return;
    const startedAt = Date.now();
    let clusters = 0;
    let steps = 0;
    while (!this.stopped) {
      const processed = this.engine.runClusterKeysBackfillStep(CLUSTER_KEYS_STEP_CHUNK);
      if (processed === 0) break;
      clusters += processed;
      steps += 1;
      if (steps % 50 === 0) {
        this.log.info({ clusters, ms: Date.now() - startedAt }, 'cluster-keys-backfill-progress');
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    this.log.info(
      { clusters, ms: Date.now() - startedAt, ready: this.engine.clusterKeysReady },
      'cluster-keys-backfill-finished',
    );
  }

  /** Одна волна опросов: только площадки, у которых подошёл срок. */
  async runSyncWave(): Promise<SyncWaveReport> {
    if (this.stopped) return { synced: 0, failed: [], kept: 0, skipped: 'stopped' };
    if (!this.engine.clusterKeysReady) return { synced: 0, failed: [], kept: 0, skipped: 'keys' };
    const memory = this.memoryGuard.check();
    if (memory.changed) {
      this.log[memory.paused ? 'warn' : 'info'](
        {
          heapUsedMb: memory.heapUsedMb,
          heapLimitMb: memory.heapLimitMb,
          poolSize: this.engine.poolSize,
        },
        memory.paused ? 'multi-source-sync-paused-memory' : 'multi-source-sync-resumed-memory',
      );
    }
    if (memory.paused) return { synced: 0, failed: [], kept: 0, skipped: 'memory' };
    const wave = this.engine.syncDue().then((outcomes) => {
      const report = this.reportWave(outcomes);
      this.refreshCatalogTotals();
      return report;
    });
    return this.track(wave, 'multi-source-sync-failed', { synced: 0, failed: [], kept: 0 });
  }

  /**
   * Итоги каталога (B485): при старте, после волны и по таймеру, не чаще
   * CATALOG_TOTALS_REFRESH_MS. На проде первая волна идёт часами (обход hh),
   * поэтому одной привязки к волне мало (B510).
   */
  refreshCatalogTotals(): void {
    if (this.stopped || typeof this.engine.refreshCatalogTotals !== 'function') return;
    const now = this.now();
    this.catalogTotalsAt ??= this.storedCatalogTotalsAt();
    if (this.catalogTotalsRunning) return;
    if (now - this.catalogTotalsAt < CATALOG_TOTALS_REFRESH_MS) return;
    this.catalogTotalsAt = now;
    this.catalogTotalsRunning = true;
    const startedAt = Date.now();
    const written = (totals: unknown) => {
      this.catalogTotalsRunning = false;
      const clusters = (totals as { clusters?: unknown } | undefined)?.clusters;
      this.log.info(
        { clusters: typeof clusters === 'number' ? clusters : null, ms: Date.now() - startedAt },
        'vacancy-catalog-totals-written',
      );
    };
    const failed = (error: unknown) => {
      this.catalogTotalsRunning = false;
      this.log.warn(
        { reason: error instanceof Error ? error.message : 'unknown' },
        'vacancy-catalog-totals-failed',
      );
    };
    try {
      const totals = this.engine.refreshCatalogTotals(new Date(now).toISOString());
      if (totals instanceof Promise) void totals.then(written, failed);
      else written(totals);
    } catch (error: unknown) {
      failed(error);
    }
  }

  /**
   * Прод 05.11: полный проход по кластерам идёт 30-50 с одним куском, а шёл ещё и
   * после каждого старта. Свежие итоги в базе переживают перезапуск.
   */
  private storedCatalogTotalsAt(): number {
    const computedAt = Date.parse(this.engine.getCatalogTotals?.()?.computedAt ?? '');
    return Number.isFinite(computedAt) ? computedAt : Number.NEGATIVE_INFINITY;
  }

  private reportWave(outcomes: SourceSyncOutcome[]): SyncWaveReport {
    const synced = outcomes.filter((outcome) => outcome.status === 'healthy');
    const failed = outcomes.filter((outcome) => outcome.status === 'error');
    const report = {
      synced: synced.length,
      failed: failed.map((outcome) => outcome.sourceId),
      kept: synced.reduce((sum, outcome) => sum + outcome.kept, 0),
    };
    for (const outcome of failed) {
      this.log.warn({ sourceId: outcome.sourceId, message: outcome.message }, 'source-sync-failed');
    }
    for (const outcome of outcomes) {
      if (outcome.replaceRefused) {
        this.log.warn(
          { sourceId: outcome.sourceId, ...outcome.replaceRefused },
          'pool-slice-replace-refused',
        );
      }
    }
    if (outcomes.length > 0) {
      this.log.info({ ...report, poolSize: this.engine.poolSize }, 'multi-source-sync-completed');
    }
    return report;
  }

  /** Обходит ссылки одной площадки — той, которую проверяли дольше всех (B200). */
  async runLivenessProbe(): Promise<LinkCheckCensus | undefined> {
    if (this.stopped) return undefined;
    const probe = this.engine.probeDueLinks().then(async (census) => {
      if (census) this.log.info({ ...census }, 'vacancy-link-liveness-checked');
      const unseen = await this.engine.probeUnseenEmployerLinks();
      if (unseen.checked > 0) this.log.info({ ...unseen }, 'vacancy-unseen-links-checked');
      return census;
    });
    return this.track(probe, 'vacancy-link-liveness-failed', undefined);
  }

  /** Один такт проекции каталога: короткая транзакция, потом уступить (B229). */
  runCatalogStep(): { processed: number; pending: number } | undefined {
    if (this.stopped) return undefined;
    try {
      const result = this.engine.runCatalogMaintenanceStep(CATALOG_STEP_CHUNK);
      if (result && result.processed > 0) {
        this.log.info({ ...result }, 'vacancy-catalog-maintenance-tick');
      }
      return result;
    } catch (error: unknown) {
      this.log.error({ errorName: errorName(error) }, 'vacancy-catalog-maintenance-failed');
      return undefined;
    }
  }

  /** Один такт обогащения описаний навыками: короткая транзакция, потом уступить (B307). */
  runDescriptionSkillsStep():
    { inspected: number; updated: number; passFinished: boolean } | undefined {
    if (this.stopped) return undefined;
    try {
      const result = this.engine.runDescriptionSkillsStep?.(DESCRIPTION_SKILLS_STEP_CHUNK);
      if (result && result.updated > 0) {
        this.log.info({ ...result }, 'vacancy-description-skills-tick');
      }
      return result;
    } catch (error: unknown) {
      this.log.error({ errorName: errorName(error) }, 'vacancy-description-skills-failed');
      return undefined;
    }
  }

  /** Один такт дочитывания текста Workday: сеть, потом короткие записи (B535). */
  async runWorkdayDescriptionStep(): Promise<WorkdayDescriptionReport | undefined> {
    if (this.stopped || !this.engine.runWorkdayDescriptionStep) return undefined;
    try {
      const report = await this.engine.runWorkdayDescriptionStep();
      if (report.requested > 0) {
        this.log.info({ ...report }, 'vacancy-workday-description-tick');
      }
      return report;
    } catch (error: unknown) {
      this.log.error({ errorName: errorName(error) }, 'vacancy-workday-description-failed');
      return undefined;
    }
  }

  /**
   * Один шаг очистки кластеров и карточек без записей пула (B535): короткая
   * транзакция; после законченного прохода — час покоя.
   */
  runOrphanClusterStep(): void {
    if (this.stopped || !this.engine.runOrphanClusterStep) return;
    if (this.now() < this.orphanRestUntil) return;
    try {
      const result = this.engine.runOrphanClusterStep(ORPHAN_CLUSTERS_STEP_CHUNK);
      if (result.removed > 0) this.log.info({ ...result }, 'vacancy-orphan-clusters-tick');
      if (result.passFinished) this.orphanRestUntil = this.now() + ORPHAN_CLUSTERS_REST_MS;
    } catch (error: unknown) {
      this.log.error({ errorName: errorName(error) }, 'vacancy-orphan-clusters-failed');
    }
  }

  /** Один такт фонового дочитывания текста hh для каталога (B535). */
  async runHhCatalogTextStep(): Promise<HhCatalogTextReport | undefined> {
    if (this.stopped || !this.engine.runHhCatalogTextStep) return undefined;
    try {
      const report = await this.engine.runHhCatalogTextStep();
      const { rateWindow, ...tick } = report;
      if (tick.requested > 0) this.log.info({ ...tick }, 'vacancy-hh-catalog-text-tick');
      if (rateWindow) this.log.info({ ...rateWindow }, 'hh-text-rate');
      return report;
    } catch (error: unknown) {
      this.log.error({ errorName: errorName(error) }, 'vacancy-hh-catalog-text-failed');
      return undefined;
    }
  }

  /**
   * Один шаг разметки пула правилами (B267 S2). Отдельный heartbeat раз в
   * пять минут показывает объём просмотренных индексных строк, включая уже
   * размеченные окна; итог сообщает число уникальных названий для S4.
   */
  runTitleParseStep(): void {
    if (this.stopped || !this.titleParse) return;
    try {
      const startedAt = Date.now();
      const report = this.stepThroughLabelled(this.titleParse, startedAt);
      const stepMs = Date.now() - startedAt;
      this.lastTitleParseStepAt = Date.now();
      this.lastTitleParseStepMs = stepMs;
      const pass = {
        ...this.titleParsePass,
        steps: this.titleParsePass.steps + 1,
        poolRowsScanned: this.titleParsePass.poolRowsScanned + report.poolRowsScanned,
        backfilled: this.titleParsePass.backfilled + report.backfilled,
        newKeys: this.titleParsePass.newKeys + report.newKeys,
      };
      if (report.passFinished) {
        this.log.info(
          {
            ...pass,
            pruned: report.pruned,
            keys: this.titleParse.countKeys(),
            passMs: Date.now() - pass.startedAt,
            stepMs,
          },
          'title-parse-pass-finished',
        );
        this.lastTitleParseProgressAt = Date.now();
        this.titleParsePass = {
          steps: 0,
          poolRowsScanned: 0,
          backfilled: 0,
          newKeys: 0,
          startedAt: Date.now(),
        };
        return;
      }
      this.titleParsePass = pass;
      this.reportTitleParseProgress();
    } catch (error: unknown) {
      this.log.error(
        { errorName: errorName(error), errorMessage: errorMessage(error) },
        'title-parse-step-failed',
      );
    }
  }

  async runLinkedinPoolExecutorStep(): Promise<void> {
    if (this.stopped || !this.linkedinPoolExecutor) return;
    const work = this.linkedinPoolExecutor.runStep().then((result) => {
      this.logLinkedinPoolSkip(result.status);
      if (result.status === 'processed') {
        this.log.info(
          {
            pages: result.pageCount,
            recruiters: result.recruiterCount,
            reason: result.reason,
            notification: result.notification,
          },
          'linkedin-pool-executor-step',
        );
      } else if (result.status === 'needs_reauth' || result.status === 'transient_failure') {
        // Шаг во время паузы после сбоя — не новый сбой; не засоряем журнал каждые 30 с.
        if (result.reason === 'backoff') return;
        this.log.warn(
          {
            status: result.status,
            pages: result.pageCount,
            reason: result.reason,
            notification: result.notification,
          },
          'linkedin-pool-executor-stopped',
        );
      }
    });
    await this.track(work, 'linkedin-pool-executor-failed', undefined);
  }

  private logLinkedinPoolSkip(status: string): void {
    const skip = SKIP_STATUSES.has(status) ? status : undefined;
    if (skip === this.linkedinPoolSkipStatus) return;
    this.linkedinPoolSkipStatus = skip;
    if (skip) this.log.info({ status: skip }, 'linkedin-pool-executor-skipped');
  }

  /** Периодический снимок окон S2, даже если все строки в них уже размечены. */
  reportTitleParseProgress(): void {
    if (this.stopped || !this.titleParse) return;
    const now = Date.now();
    if (now - this.lastTitleParseProgressAt < TITLE_PARSE_PROGRESS_INTERVAL_MS) return;
    this.log.info(
      {
        ...this.titleParsePass,
        lastStepAt: this.lastTitleParseStepAt,
        lastStepMs: this.lastTitleParseStepMs,
      },
      'title-parse-progress',
    );
    this.lastTitleParseProgressAt = now;
  }

  /** Малая партия связи с ролью: одна пачка за такт, пока не упрётся в потолок. */
  async runRoleLinkStep(): Promise<void> {
    if (this.stopped || !this.roleLink || this.roleLinkRunning) return;
    this.roleLinkRunning = true;
    try {
      const report = await this.roleLink.run();
      if (
        report.rules + report.noFunction + report.linked + report.noRole + report.outsideList > 0 ||
        report.failed
      ) {
        this.log.info({ ...report }, 'role-link-step');
      }
    } catch (error: unknown) {
      this.log.error(
        { errorName: errorName(error), errorMessage: errorMessage(error) },
        'role-link-step-failed',
      );
    } finally {
      this.roleLinkRunning = false;
    }
  }

  /** B817: portions of the admin's rename and show/hide jobs. */
  runCurationStep(): void {
    if (this.stopped || !this.curationJobs) return;
    try {
      const report = this.curationJobs.tick();
      if (report) this.log.info({ ...(report as object) }, 'company-curation-step');
    } catch (error: unknown) {
      this.log.error(
        { errorName: errorName(error), errorMessage: errorMessage(error) },
        'company-curation-step-failed',
      );
    }
  }

  /** B643-3: порции размещений в бюджете такта; итог прохода — в журнал. */
  runPlacementStep(): void {
    if (this.stopped || (!this.placements && !this.careersPrune)) return;
    try {
      const report = this.placements?.tick();
      if (report) this.log.info({ ...report }, 'company-placement-pass');
      // B643-8: компания для строк агрегаторов, тот же бюджет такта следом.
      const aggregator = this.aggregatorCompanies?.tick();
      if (aggregator) this.log.info({ ...aggregator }, 'aggregator-company-pass');
      // B643: wrong or closed careers pages leave the directory, same tick budget.
      const pruned = this.careersPrune?.tick();
      if (pruned) this.log.info({ ...pruned }, 'careers-prune-pass');
    } catch (error: unknown) {
      this.log.error(
        { errorName: errorName(error), errorMessage: errorMessage(error) },
        'company-placement-step-failed',
      );
    }
  }

  /** До трёх батчей Vertex; один запуск не пересекается со следующим тиком. */
  async runTitleModelStep(): Promise<void> {
    if (this.stopped || !this.titleModel || this.titleModelRunning) return;
    this.titleModelRunning = true;
    try {
      const report = await this.titleModel.run();
      if (report.dailyCapReached) {
        this.log.info({ callsToday: report.callsToday }, 'title-model-daily-cap-reached');
      }
      const now = Date.now();
      if (this.lastTitleModelLogAt === 0 || now - this.lastTitleModelLogAt >= 60_000) {
        this.log.info({ ...report }, 'title-model-step');
        this.lastTitleModelLogAt = now;
      }
    } catch (error: unknown) {
      this.log.error(
        { errorName: errorName(error), errorMessage: errorMessage(error) },
        'title-model-step-failed',
      );
    } finally {
      this.titleModelRunning = false;
    }
  }

  /**
   * Уже размеченные окна проходятся в том же тике, пока хватает бюджета:
   * после каждого рестарта курсор начинает с начала пула, и без этого
   * холостой проход размеченного диапазона занимал больше часа.
   */
  private stepThroughLabelled(step: TitleParseStep, startedAt: number) {
    let report = step.step(TITLE_PARSE_STEP_CHUNK);
    let poolRowsScanned = report.poolRowsScanned;
    while (
      report.backfilled === 0 &&
      !report.passFinished &&
      Date.now() - startedAt < TITLE_PARSE_IDLE_BUDGET_MS
    ) {
      report = step.step(TITLE_PARSE_STEP_CHUNK);
      poolRowsScanned += report.poolRowsScanned;
    }
    return { ...report, poolRowsScanned };
  }

  /** Раз в минуту — сколько занято: без этого `MemoryMax` срабатывает молча. */
  async reportMemory(): Promise<void> {
    // B649-4 13.11: count(*) по 1,15 млн строк индекса держал цикл до 2,9 с.
    let poolSize: number | null;
    try {
      poolSize = this.engine.poolSizeInWorker
        ? await this.engine.poolSizeInWorker()
        : this.engine.poolSize;
    } catch {
      poolSize = null;
    }
    const heap = this.readHeap();
    this.log.info(
      {
        heapUsedMb: Math.round(heap.heapUsedBytes / (1024 * 1024)),
        heapLimitMb: Math.round(heap.heapLimitBytes / (1024 * 1024)),
        rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        poolSize,
        ingestPaused: this.memoryGuard.isPaused,
      },
      'maintenance-memory',
    );
  }

  async runRecruiterPurgeStep(): Promise<number> {
    if (this.stopped || !this.purgeRecruiters) return 0;
    try {
      let total = 0;
      while (!this.stopped) {
        const deleted = this.purgeRecruiters();
        total += deleted;
        if (deleted < 500) break;
        await new Promise((resolve) => setImmediate(resolve));
      }
      this.log.info({ deleted: total }, 'linkedin-recruiter-retention-purged');
      return total;
    } catch (error: unknown) {
      this.log.error({ errorName: errorName(error) }, 'linkedin-recruiter-retention-failed');
      return 0;
    }
  }

  /** Заводит таймеры; первая волна — сразу, остальное по расписанию. */
  start(): void {
    const every = (ms: number | undefined, tick: () => unknown, name = stepName(tick)) => {
      if (!ms) return;
      const timed = timedStep(name, tick);
      const timer = setInterval(() => guardStep(this.log, name, timed), ms);
      this.timers.push(timer);
    };
    every(this.intervals.manualSyncMs, () => this.runManualSyncWave());
    every(this.intervals.syncMs, () => this.runSyncWave());
    every(this.intervals.livenessMs, () => this.runLivenessProbe());
    every(this.intervals.catalogMs, () => this.runCatalogStep());
    every(this.intervals.descriptionSkillsMs, () => this.runDescriptionSkillsStep());
    every(this.intervals.workdayDescriptionMs, () => this.runWorkdayDescriptionStep());
    every(this.intervals.orphanClustersMs, () => this.runOrphanClusterStep());
    // B763: догон записей без кластера, см. `unclusteredCatchUpStep.ts`.
    every(this.intervals.unclusteredCatchUpMs, () => this.catchUp.run(), 'runUnclusteredCatchUp');
    every(this.intervals.hhCatalogTextMs, () => this.runHhCatalogTextStep());
    this.timers.push(...startSelectionLiveness(this.engine, this.log, () => this.stopped));
    every(this.intervals.reportMs, () => this.reportMemory());
    if (this.purgeRecruiters) {
      every(this.intervals.recruiterPurgeMs, () =>
        this.track(this.runRecruiterPurgeStep(), 'linkedin-recruiter-retention-failed', 0),
      );
      void this.track(this.runRecruiterPurgeStep(), 'linkedin-recruiter-retention-failed', 0);
    }
    every(this.intervals.titleParseMs, () => this.runTitleParseStep());
    every(TITLE_PARSE_PROGRESS_INTERVAL_MS, () => this.reportTitleParseProgress());
    every(this.intervals.titleModelMs, () =>
      this.track(this.runTitleModelStep(), 'title-model-step-failed', undefined),
    );
    every(ROLE_LINK_INTERVAL_MS, () =>
      this.track(this.runRoleLinkStep(), 'role-link-step-failed', undefined),
    );
    if (this.placements || this.careersPrune)
      every(PLACEMENT_INTERVAL_MS, () => this.runPlacementStep());
    if (this.curationJobs) every(CURATION_INTERVAL_MS, () => this.runCurationStep());
    if (this.linkedinPoolExecutor) {
      every(this.intervals.linkedinPoolExecutorMs, () => this.runLinkedinPoolExecutorStep());
    }
    every(CATALOG_TOTALS_TICK_MS, () => this.refreshCatalogTotals());
    const once = (name: string, tick: () => unknown) =>
      guardStep(this.log, name, timedStep(name, tick));
    once('runManualSyncWave', () => this.runManualSyncWave());
    once('runSyncWave', () => this.runSyncWave());
    once('refreshCatalogTotals', () => this.refreshCatalogTotals());
    this.scheduleStorePass();
  }

  /**
   * B759: чистка пула — после первых волн, не на старте, и дальше раз в 6 ч от отметки:
   * без рестарта она тоже идёт. Следующий проход ставится, только когда текущий кончился.
   */
  private scheduleStorePass(
    delayMs = this.intervals.storePassDelayMs ?? STORE_PASS_DELAY_MS,
  ): void {
    if (this.stopped) return;
    const timer = setTimeout(() => {
      const index = this.timers.indexOf(timer);
      if (index >= 0) this.timers.splice(index, 1);
      guardStep(this.log, 'runScheduledStorePass', () => this.runScheduledStorePass());
    }, delayMs);
    this.timers.push(timer);
  }

  private async runScheduledStorePass(): Promise<void> {
    if (this.stopped || this.storePassRunning) return;
    this.storePassRunning = true;
    try {
      await this.runStorePass();
    } finally {
      this.storePassRunning = false;
    }
    const last = this.storePassMark?.lastFinishedMs() ?? null;
    this.scheduleStorePass(nextStorePassDelayMs(last, this.now()));
  }

  /**
   * Выполняет только durable ручные отметки. Отметка очищается сравнением с
   * исходным timestamp, поэтому новый клик во время долгого обхода не теряется.
   */
  async runManualSyncWave(): Promise<SyncWaveReport> {
    if (this.stopped) return { synced: 0, failed: [], kept: 0, skipped: 'stopped' };
    const memory = this.memoryGuard.check();
    if (memory.paused) return { synced: 0, failed: [], kept: 0, skipped: 'memory' };
    const requests = this.engine.getRequestedSourceSyncs().slice(0, SYNC_BATCH_LIMIT);
    if (requests.length === 0) return { synced: 0, failed: [], kept: 0 };

    const work = mapWithConcurrency(requests, SYNC_BATCH_LIMIT, (request) =>
      this.runRequestedSourceSync(request),
    )
      .then((outcomes) =>
        outcomes.filter((outcome): outcome is SourceSyncOutcome => outcome !== undefined),
      )
      .then((outcomes) => {
        const report = this.reportWave(outcomes);
        this.log.info({ ...report }, 'manual-source-sync-completed');
        return report;
      });
    return this.track(work, 'manual-source-sync-failed', { synced: 0, failed: [], kept: 0 });
  }

  private async runRequestedSourceSync(
    request: RequestedSourceSync,
  ): Promise<SourceSyncOutcome | undefined> {
    if (this.manualInFlight.has(request.sourceId)) return undefined;
    this.manualInFlight.add(request.sourceId);
    if (!this.engine.markSourceSyncStarted(request)) {
      this.manualInFlight.delete(request.sourceId);
      return undefined;
    }
    try {
      return await this.engine.syncSource(request.sourceId);
    } catch (error: unknown) {
      this.log.error(
        { sourceId: request.sourceId, errorName: errorName(error) },
        'manual-source-sync-source-failed',
      );
      return {
        sourceId: request.sourceId,
        status: 'error',
        fetched: 0,
        kept: 0,
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      this.engine.clearSourceSyncRequest(request);
      this.manualInFlight.delete(request.sourceId);
    }
  }

  /**
   * Гасит таймеры и ждёт текущую волну, но не дольше `graceMs`: базу
   * закрывать только после. Возвращает, дождались ли.
   */
  async stop(graceMs = DEFAULT_STOP_GRACE_MS): Promise<{ waveFinished: boolean }> {
    this.stopped = true;
    for (const timer of this.timers.splice(0)) clearInterval(timer);
    try {
      await this.linkedinPoolExecutor?.stop();
    } catch (error: unknown) {
      this.log.warn({ errorName: errorName(error) }, 'linkedin-pool-executor-stop-failed');
    }
    if (this.inFlight.size === 0) return { waveFinished: true };
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), graceMs);
    });
    const outcome = await Promise.race([
      Promise.allSettled(Array.from(this.inFlight.keys())).then(() => 'finished' as const),
      deadline,
    ]);
    if (timer) clearTimeout(timer);
    if (outcome === 'timeout') {
      this.log.warn(
        { graceMs, pending: Array.from(this.inFlight.values()) },
        'maintenance-stop-wave-abandoned',
      );
      return { waveFinished: false };
    }
    return { waveFinished: true };
  }

  private track<T>(work: Promise<T>, failureMessage: string, fallback: T): Promise<T> {
    const tracked = work
      .catch((error: unknown) => {
        this.log.error({ errorName: errorName(error) }, failureMessage);
        return fallback;
      })
      .finally(() => {
        this.inFlight.delete(tracked);
      });
    this.inFlight.set(tracked, failureMessage.replace(/-failed$/, ''));
    return tracked;
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

/** Текст ошибки SQLite без данных пула: код и сообщение движка (B266 п.12). */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
}
