import { type ClosedReader, withoutClosedRows } from '../vacancies/closedRows';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import type { FastifyRequest } from 'fastify';
import { filteredFacetSteps } from '../../shared/listFilterFacets';
import { compareMatchedVacancies } from '../../shared/vacancyMatchOrder';
import type { MatchedVacancyFacets } from '../../shared/matchedVacancyFacets';
import { vacancyFitPercent } from '../../shared/vacancyFitPercent';
import { filterVacanciesByDecisionProfile } from '../../shared/workPreferences';
import type { CurrencyRates } from '../../shared/currencyRates';
import type { CandidateRegion } from '../../src/features/workspace/candidateRegions';
import { getCurrencyRates } from '../currency/cbrRates';
import { applyVacancyDecisions } from '../vacancies/applyVacancyDecisions';
import type { CampaignResolution } from '../vacancies/campaign';
import { withinCareerGeography } from '../vacancies/careerGeography';
import { matchedCatalogSummary, type CatalogTotals } from '../vacancies/matchedCatalogSummary';
import {
  matchedVacancyFacetSteps,
  type MatchedVacancySourceDefinition,
} from '../vacancies/matchedVacancyFacets';
import {
  matchedVacancyFilterSteps,
  type MatchedVacancyFilters,
} from '../vacancies/matchedVacancyFilters';
import { matchedPagePlanSteps } from '../vacancies/matchedVacancyPage';
import type { MatchedVacancyItem } from '../vacancies/multiSourceVacancyEngine';
import { maskPrivateEmployers } from '../vacancies/privateEmployerMask';
import type { SeniorityLevel } from '../vacancies/levelMatcher';
import { dropOutsideLevelGate } from '../vacancies/storedVacancyLevels';
import { campaignLevelWindow } from '../vacancies/titleParse/candidateRoleFunctions';
import { normalizeTitleKey } from '../vacancies/titleParse/normalizeTitleKey';
import { dropForeignRemote, markGeography } from '../vacancies/vacancyGeography';
import { matchedRoleCountSteps } from '../vacancies/vacancyRoleCounts';
import { runStepsYielding, type Steps } from '../vacancies/yieldingSteps';
import { readCampaign } from './campaignContext';
import { createPhaseTimer, type ListPhasesMs, type PhaseTimer } from './matchedListPhases';
import type { RouteDeps } from './deps';
import type { MatchedOrder } from './matchedVacancyFit';
import {
  sealedListAnswering,
  sealedListText,
  SEALED_MATCHED_LIST_ENABLED,
  type SealedMatchedList,
} from './sealedMatchedList';
import { createStaleListCache, type StaleListAddress, type StaleListServed } from './staleListCache';
import { primeRoleRequirements } from '../vacancies/techDirectorSignal';
import { syncSection } from '../observability/syncSections';

type CandidateStore = RouteDeps['candidateStore'];
type DecisionProfile = ReturnType<CandidateStore['decisionProfileRepo']['get']>;

const FINISH_ROWS_PER_STEP = 25;

export interface MatchedRowLimits {
  readonly profile: DecisionProfile;
  readonly decisions: ReturnType<CandidateStore['listVacancyDecisions']>;
  /** Курс ЦБ для порога зарплаты: без него иностранная сумма подборку не режет. */
  readonly rates?: CurrencyRates;
}

/** Row by row except the order; the steps below rely on that when they finish the rows in pieces. */
export function finishMatchedRows(
  snapshot: readonly MatchedVacancyItem[],
  targetRoles: readonly string[],
  campaign: CampaignResolution,
  limits: MatchedRowLimits,
): MatchedVacancyItem[] {
  const remoteFiltered = campaign.remoteOnly
    ? snapshot.filter((item) => item.cluster.isRemote)
    : snapshot;
  const career = campaign.careerGeography;
  // CPO 26.10: подборка идёт по городам и форматам «Карьеры», если они заданы.
  const geographyAndRemote = career
    ? remoteFiltered.filter((item) => withinCareerGeography(item, career))
    : remoteFiltered;
  const marked = markGeography(
    targetRoles.length > 0
      ? geographyAndRemote.filter((item) => item.explanation.roleMatch !== 'none')
      : geographyAndRemote,
    listRegions(campaign),
  );
  // Подборка по «Карьере»: удалёнка из другой страны — вне условий кандидата.
  const roleFiltered = career ? dropForeignRemote(marked) : marked;
  // B384: жёсткие ограничения профиля — теми же функциями, что на клиенте; O(размер подборки).
  const withinProfile = filterVacanciesByDecisionProfile(
    roleFiltered,
    limits.profile,
    limits.rates,
  );
  return maskPrivateEmployers(applyVacancyDecisions(withinProfile, limits.decisions));
}

function listRegions(campaign: CampaignResolution): CandidateRegion[] {
  return [
    ...(campaign.regions.value as CandidateRegion[]),
    ...((campaign.suggestedRegions ?? []) as CandidateRegion[]),
  ];
}

export function* finishMatchedRowSteps(
  snapshot: readonly MatchedVacancyItem[],
  targetRoles: readonly string[],
  campaign: CampaignResolution,
  limits: MatchedRowLimits,
): Steps<MatchedVacancyItem[]> {
  const finished: MatchedVacancyItem[] = [];
  for (let start = 0; start < snapshot.length; start += FINISH_ROWS_PER_STEP) {
    const rows = snapshot.slice(start, start + FINISH_ROWS_PER_STEP);
    finished.push(...finishMatchedRows(rows, targetRoles, campaign, limits));
    yield;
  }
  return listRegions(campaign).length > 0 ? finished.sort(compareMatchedVacancies) : finished;
}

export interface MatchedList {
  readonly filtered: readonly MatchedVacancyItem[];
  readonly pageOffsets: readonly number[];
  readonly facets: MatchedVacancyFacets & {
    catalogSummary?: ReturnType<typeof matchedCatalogSummary>;
  };
  readonly campaignWithHypotheses: ReturnType<typeof readCampaign>;
  /** B729: моменты появления строк выдачи — для чисел «Даты» по поясу кандидата на ответе. */
  readonly filteredObserved: readonly number[];
  readonly prepareMs: number;
  readonly prepareRows: number;
  readonly listMs: number;
  /** B770: время каждой фазы сборки без чужих ходов event loop. */
  readonly phasesMs: ListPhasesMs;
}

/** Чтения движка для сборки списка: итоги каталога и снятые вакансии (B797); заглушки тестов — без них. */
export function engineListReads(
  engine: RouteDeps['multiSourceEngine'],
): Pick<MatchedListInput, 'closed' | 'catalogTotals'> {
  return {
    ...(typeof engine.closedSelectionAsync === 'function'
      ? { closed: () => engine.closedSelectionAsync() }
      : typeof engine.closedSelection === 'function'
        ? { closed: () => engine.closedSelection() }
        : {}),
    ...(typeof engine.getCatalogTotals === 'function'
      ? { catalogTotals: () => engine.getCatalogTotals() }
      : {}),
  };
}

export interface MatchedListInput {
  readonly snapshot: readonly MatchedVacancyItem[];
  readonly targetRoles: string[];
  readonly confirmedSkills: readonly string[];
  readonly targetLevel: SeniorityLevel | undefined;
  readonly geography: unknown;
  readonly campaign: CampaignResolution;
  readonly candidateStore: CandidateStore;
  readonly candidateId: string;
  readonly titleParseStore: RouteDeps['titleParseStore'];
  readonly filters: MatchedVacancyFilters;
  readonly sourceRegistry: readonly MatchedVacancySourceDefinition[];
  readonly order: MatchedOrder;
  /** B797: какие записи сняты с площадки; B702: читается до шагов сборки, вне веб-потока. */
  readonly closed?: ClosedReader | (() => Promise<ReadonlySet<string>>);
  readonly catalogTotals?: () => CatalogTotals | undefined;
  /** B674: `false` — список читают, но запечатанную строку кандидата не пишут. По умолчанию пишут. */
  readonly seal?: boolean;
}

/**
 * PRB-040: каждая страница дочитывания пересчитывала подборку целиком — ~230 мс event loop на
 * четыре записи, сотни страниц на чтение. Посчитанная подборка живёт одно окно; страница — срез.
 *
 * PRB-041: past the window the old list answers and a new one is built behind it. The age limit
 * bounds that: order and totals may lag up to 10 minutes (two background passes, so a pass that
 * runs late still finds its list valid), the percent and state of a shown row are read fresh on
 * every page, and a rebuild that keeps failing cannot pin an old list. A reader back after a longer
 * pause waits for a new one.
 */
const MATCHED_LIST_WINDOW_MS = 60_000;
export const MATCHED_LIST_MAX_AGE_MS = 10 * 60_000;
/**
 * B702: the list of the previous process answers a new one as long as its stored snapshot does
 * (a day): an older list with a rebuild behind it beats a 10-20 s wait.
 */
export const SEALED_MATCHED_LIST_MAX_AGE_MS = 24 * 60 * 60_000;
const matchedListCache = createStaleListCache<MatchedList>({
  windowMs: MATCHED_LIST_WINDOW_MS,
  maxAgeMs: MATCHED_LIST_MAX_AGE_MS,
});
const snapshotIds = new WeakMap<readonly MatchedVacancyItem[], number>();
let nextSnapshotId = 0;

function snapshotId(snapshot: readonly MatchedVacancyItem[]): number {
  const known = snapshotIds.get(snapshot);
  if (known !== undefined) return known;
  nextSnapshotId += 1;
  snapshotIds.set(snapshot, nextSnapshotId);
  return nextSnapshotId;
}

/** The inputs of `choice`: a stored list is checked against them before the pool is read at all. */
export type MatchedListChoiceInput = Pick<
  MatchedListInput,
  | 'campaign'
  | 'candidateStore'
  | 'candidateId'
  | 'filters'
  | 'targetRoles'
  | 'confirmedSkills'
  | 'targetLevel'
  | 'geography'
> & { readonly order: Pick<MatchedOrder, 'cacheKey' | 'fitStamp'> };

/** `choice` holds all the candidate decides: what the pool or the sweep did goes to `data`. */
export function matchedListChoice(input: MatchedListChoiceInput): string {
  const { campaign, candidateStore, candidateId, filters, order } = input;
  return createHash('sha256')
    .update(
      JSON.stringify([
        { ...filters, offset: 0 },
        order.cacheKey,
        order.fitStamp,
        input.targetRoles,
        input.confirmedSkills,
        input.targetLevel ?? null,
        input.geography ?? null,
        campaign.regions.value,
        campaign.suggestedRegions ?? [],
        campaign.remoteOnly,
        campaign.careerGeography ?? null,
        candidateStore.decisionProfileRepo.get(candidateId) ?? null,
        candidateStore.listVacancyDecisions(candidateId),
      ]),
    )
    .digest('hex')
    .slice(0, 16);
}

function matchedListAddress(input: MatchedListInput): StaleListAddress {
  return {
    candidateId: input.candidateId,
    choice: matchedListChoice(input),
    data: `${snapshotId(input.snapshot)}|${input.order.dataKey}`,
  };
}

function hypothesisRows(input: MatchedListInput): readonly MatchedVacancyItem[] {
  return input.campaign.remoteOnly
    ? input.snapshot.filter((item) => item.cluster.isRemote)
    : input.snapshot;
}

function roleLevelCount(rows: readonly MatchedVacancyItem[], roles: readonly string[]): number {
  if (roles.length === 0) return rows.length;
  return rows.filter((item) => item.explanation.roleMatch !== 'none').length;
}

function readRowLimits(candidateStore: CandidateStore, candidateId: string): MatchedRowLimits {
  return {
    profile: candidateStore.decisionProfileRepo.get(candidateId),
    decisions: candidateStore.listVacancyDecisions(candidateId),
    rates: getCurrencyRates(),
  };
}

export function* levelGateSteps(
  finished: readonly MatchedVacancyItem[],
  targetRoles: readonly string[],
  targetLevel: SeniorityLevel | undefined,
  titles: Pick<RouteDeps['titleParseStore'], 'getByKey'>,
): Steps<MatchedVacancyItem[]> {
  const window = campaignLevelWindow(targetRoles, targetLevel);
  const kept: MatchedVacancyItem[] = [];
  for (let start = 0; start < finished.length; start += FINISH_ROWS_PER_STEP) {
    const rows = finished.slice(start, start + FINISH_ROWS_PER_STEP);
    kept.push(
      ...dropOutsideLevelGate(rows, window, targetLevel, (key) => titles.getByKey(key)),
    );
    yield;
  }
  return kept;
}

function* facetAndFilterSteps(
  input: MatchedListInput,
  matched: readonly MatchedVacancyItem[],
  phase: PhaseTimer,
) {
  const { filters, targetRoles } = input;
  const readLevel = (item: MatchedVacancyItem) =>
    input.titleParseStore.getByKey(normalizeTitleKey(item.cluster.canonicalTitle))?.levelRank;
  const facets = yield* phase.steps(
    'facets',
    matchedVacancyFacetSteps(matched, targetRoles, readLevel, input.sourceRegistry),
  );
  const filtered = yield* phase.steps(
    'filters',
    matchedVacancyFilterSteps(
      matched,
      filters,
      targetRoles,
      readLevel,
      input.sourceRegistry.map(({ id }) => id),
    ),
  );
  return { facets, filtered };
}

/** Вход шагов сборки: снятые уже прочитаны. */
export type MatchedListStepsInput = Omit<MatchedListInput, 'closed'> & { readonly closed?: ClosedReader };

export function* matchedListSteps(read: MatchedListStepsInput, phase: PhaseTimer) {
  // B797: снятые уходят до всех чисел, поэтому числа фильтров равны строкам при любом фильтре.
  const open = phase.run('closed', () =>
    withoutClosedRows(read.snapshot, read.closed?.() ?? NOTHING_CLOSED),
  );
  const input = open === read.snapshot ? read : { ...read, snapshot: open };
  const { campaign, candidateStore, candidateId, targetRoles, snapshot } = input;
  const limits = phase.run('limits', () => readRowLimits(candidateStore, candidateId));
  yield;
  const finished = yield* phase.steps(
    'finish',
    finishMatchedRowSteps(snapshot, targetRoles, campaign, limits),
  );
  const gated = yield* phase.steps('levelGate', levelGateSteps(finished, targetRoles, input.targetLevel, input.titleParseStore));
  const matched = phase.run('order', () => input.order(gated));
  // B766: requirements of every plain «Технический директор» in one query, before the role checks.
  phase.run('roleRequirements', () => primeRoleRequirements(hypothesisRows(input)));
  yield;
  const hypotheses = phase.run('hypotheses', () => hypothesisRows(input));
  const counts = yield* phase.steps('roleCounts', matchedRoleCountSteps(hypotheses, targetRoles));
  const { facets, filtered } = yield* facetAndFilterSteps(input, matched, phase);
  const totals = phase.run('catalogTotals', () => input.catalogTotals?.());
  const catalogSummary = phase.run('catalogSummary', () =>
    matchedCatalogSummary(totals, roleLevelCount(hypotheses, targetRoles), {
      selectionTotal: filtered.length,
      fitCounted: filtered.filter((item) => vacancyFitPercent(item.explanation.fitView) !== null)
        .length,
    }),
  );
  yield;
  const pageOffsets = yield* phase.steps('pagePlan', matchedPagePlanSteps(filtered));
  const campaignWithHypotheses = phase.run('campaign', () =>
    readCampaign(candidateStore, candidateId, counts),
  );
  const { observed, ...filteredCounts } = yield* phase.steps(
    'filteredFacets',
    filteredFacetSteps(filtered),
  );
  const withFiltered = { ...facets, filtered: filteredCounts };
  return {
    filtered,
    pageOffsets,
    facets: catalogSummary ? { ...withFiltered, catalogSummary } : withFiltered,
    campaignWithHypotheses,
    filteredObserved: observed,
  };
}

const roundMs = (ms: number): number => Number(ms.toFixed(2));
const NOTHING_CLOSED: ReadonlySet<string> = new Set();

async function buildMatchedList(input: MatchedListInput): Promise<MatchedList> {
  await yieldToEventLoop();
  const startedAt = performance.now();
  const prepareRows = await input.order.prepare(input.snapshot);
  const listStartedAt = performance.now();
  const phase = createPhaseTimer();
  const closedAt = performance.now();
  const closed = (await input.closed?.()) ?? NOTHING_CLOSED;
  const closedReadWall = roundMs(performance.now() - closedAt);
  const list = await runStepsYielding(matchedListSteps({ ...input, closed: () => closed }, phase));
  return {
    ...list,
    prepareMs: roundMs(listStartedAt - startedAt),
    prepareRows,
    listMs: roundMs(performance.now() - listStartedAt),
    phasesMs: { ...input.order.preparePhases?.(), closedReadWall, ...phase.read() },
  };
}

interface SealLog {
  info(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'UnknownError';

/** B776: a seal longer than this held the event loop noticeably; logged with its size. */
const SLOW_SEAL_MS = 500;

/** A failed write costs the next process a cold read, never this one its list. */
export function sealMatchedList(
  input: MatchedListInput,
  choice: string,
  list: MatchedList,
  builtAt: number,
  log: SealLog | undefined,
  enabled: boolean = SEALED_MATCHED_LIST_ENABLED,
): void {
  if (!enabled) return;
  syncSection('list:seal', () => writeSeal(input, choice, list, builtAt, log));
}

function writeSeal(
  input: MatchedListInput,
  choice: string,
  list: MatchedList,
  builtAt: number,
  log: SealLog | undefined,
): void {
  try {
    const startedAt = performance.now();
    const text = sealedListText(list, choice);
    if (!text) return;
    const written = input.candidateStore.sealedMatchedLists?.write(input.candidateId, builtAt, text, choice);
    if (!written) return;
    const fields = { ...written, bytes: text.length, rows: list.filtered.length };
    // B776: another writer holds the database (the other slot starting) — the next build seals again.
    if ('skipped' in written) {
      log?.info(fields, 'matched-list-seal-skipped');
      return;
    }
    log?.info(fields, 'matched-list-sealed');
    const sealMs = Math.round(performance.now() - startedAt);
    if (sealMs > SLOW_SEAL_MS || written.heldMs > SLOW_SEAL_MS) log?.info({ ...fields, sealMs }, 'matched-list-seal-slow');
  } catch (error) {
    log?.error({ errorName: errorName(error) }, 'matched-list-seal-failed');
  }
}

/** Every finished build is one write, so the table is written no oftener than the list is rebuilt. */
function buildAndSeal(
  input: MatchedListInput,
  choice: string,
  log: SealLog | undefined,
): () => Promise<MatchedList> {
  return async () => {
    // The moment the list cache dates a build from: a stored list ages exactly like a held one.
    const builtAt = Date.now();
    const list = await buildMatchedList(input);
    if (input.seal !== false) sealMatchedList(input, choice, list, builtAt, log);
    return list;
  };
}

/** The list for this read. A rebuild outlives the request that started it, hence its own log. */
export async function readMatchedList(
  input: MatchedListInput,
  log: FastifyRequest['log'],
): Promise<{ readonly list: MatchedList; readonly served: StaleListServed }> {
  const address = matchedListAddress(input);
  const { value, served } = await matchedListCache.read(
    address,
    buildAndSeal(input, address.choice, log),
    {
      continuing: input.filters.offset > 0,
      onRebuilt: ({ prepareMs, prepareRows, listMs, phasesMs, filtered }) =>
        log.info(
          { prepareMs, prepareRows, listMs, phasesMs, rows: filtered.length },
          'matched-list-rebuilt',
        ),
      onRebuildFailed: (error) =>
        log.warn({ errorName: errorName(error) }, 'matched-list-rebuild-failed'),
    },
  );
  return { list: value, served };
}

/**
 * PRB-041 (prod 04.11): a reader back after a break waited 8-12 s on 1800 rows for the list this
 * builds. The background pass builds it first, under the address the read will look for.
 */
export function warmMatchedListCache(
  input: MatchedListInput,
  log?: SealLog,
): Promise<MatchedList | undefined> {
  const address = matchedListAddress(input);
  return matchedListCache.warm(address, buildAndSeal(input, address.choice, log));
}

/**
 * PRB-055 (prod 05.11): the first read of a new process cost 6-16 s of its own and 19-22 s beside
 * the warm pass. This answers it from the last list of the previous process, under the conditions
 * of a held one: same `choice`, its own age limit (B702). Only a process with no list of this candidate asks:
 * once one is built, the usual read takes over.
 */
export function readSealedMatchedList(
  input: MatchedListChoiceInput,
  { enabled = SEALED_MATCHED_LIST_ENABLED, now = Date.now() }: { enabled?: boolean; now?: number } = {},
): SealedMatchedList | undefined {
  if (!enabled) return undefined;
  const choice = matchedListChoice(input);
  // B770: a list of another choice in memory does not stop this one's stored list.
  if (matchedListCache.holds(input.candidateId, choice)) return undefined;
  return syncSection('list:sealed-read', () => {
    const row = input.candidateStore.sealedMatchedLists?.read(
      input.candidateId,
      now - SEALED_MATCHED_LIST_MAX_AGE_MS,
      choice,
    );
    return row ? sealedListAnswering(row.text, choice) : undefined;
  });
}

/** Tests: what a new process starts with. */
export function forgetMatchedListsForTests(): void {
  matchedListCache.clear();
}
