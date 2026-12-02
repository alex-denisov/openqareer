import { createHash } from 'node:crypto';
import { personNameFromTitle } from '../../shared/personName';
import { matchGeographyOf } from '../vacancies/matchGeography';
import type { VacancyCluster } from '../domain/unifiedVacancy';
import { candidateChannels } from '../../shared/recruiterChannel';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CandidateCompanyRecruiter } from '../../shared/candidateCompany';
import type { RecruiterContact } from '../../shared/recruiterContact';
import {
  buildCandidateCompanyRows,
  candidateCompanyKey,
  filterCandidateCompanyRows,
  sortCandidateCompanyRows,
  type CandidateCompanyVacancyInput,
} from '../domain/candidateCompanies';
import { finishMatchedVacancies } from './matchedVacancyRoutes';
import { createCandidateWindowCache } from './candidateWindowCache';
import type { MatchedVacancyItem } from '../vacancies/multiSourceVacancyEngine';
import { readCampaign } from './campaignContext';
import { readMatchProfile, readMatchedSnapshot } from '../vacancies/matchedPoolContext';
import { VacancyMatchUnavailable } from '../vacancies/vacancyMatchReader';
import { isJobCommunityName } from '../../shared/jobCommunity';
import { isPrivateEmployerCluster } from '../vacancies/privateEmployerMask';
import { readTargetLevel } from './vacancyRoleContext';
import { companyCoachContextText } from './companyCoachContext';
import { findCompanyRow } from './b640CompanyModel';
import {
  listCandidateConnectionViews,
  deriveImportedFactSources,
} from '../connectors/nativeSourceConnection';
import {
  readCandidateNetworkContactCounts,
  registerCandidateConnectionRoutes,
} from './candidateConnectionRoutes';
import { registerConnectionSearchRoutes } from './connectionSearchRoutes';
import { registerCandidateCompanyWantRoutes } from './candidateCompanyWantRoutes';
import type { RouteDeps } from './deps';
import {
  authenticateCandidate,
  csrfError,
  hasSafeMutationOrigin,
  sendError,
  withDeps,
} from './helpers';

export const pageQuerySchema = z.object({
  offset: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().positive().max(20).default(20),
  sort: z.enum(['default', 'contacts', 'alphabetical']).default('default'),
  filter: z.enum(['all', 'want', 'contacts', 'recruiter']).default('all'),
  search: z.string().trim().max(120).default(''),
});

const detailQuerySchema = z.object({
  vacancyOffset: z.coerce.number().int().nonnegative().default(0),
  vacancyLimit: z.coerce.number().int().positive().max(20).default(20),
});

const nextStepSchema = z.object({
  text: z.string().trim().min(1).max(180),
  dueAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .nullable()
    .optional(),
});

interface CandidateCompanyContext {
  readonly rows: ReturnType<typeof buildCandidateCompanyRows>;
  readonly vacancies: readonly CandidateCompanyVacancyInput[];
  readonly linkedin: {
    readonly status: 'connected' | 'profile-imported' | 'disconnected';
    readonly importedAt: string | null;
    readonly contactsImported: boolean;
  };
  readonly searchConsentGranted: boolean;
  /** Подборка не прочиталась вовремя: компании без её вакансий, счётчики догрузятся (B645). */
  readonly vacanciesPending?: boolean;
}

function safeHttpsUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function publicSourceLabel(name?: string, sourceId?: string): string {
  const value = (name ?? '').trim();
  if (/\b(pool|account|node|proxy|crawler)\b/iu.test(value)) {
    return /linkedin/iu.test(value) || sourceId === 'linkedin' ? 'LinkedIn' : 'Публичный источник';
  }
  if (value) return value;
  return sourceId === 'linkedin' ? 'LinkedIn' : sourceId === 'hh' ? 'hh.ru' : 'Источник неизвестен';
}

function projectVacancyItems(
  items: ReadonlyArray<{ readonly cluster: VacancyCluster }>,
  companyNameOverride?: string,
): CandidateCompanyVacancyInput[] {
  return items.flatMap(({ cluster }) => {
    const companyName = (companyNameOverride ?? cluster.canonicalCompany).trim();
    // INC-023: частное лицо — не компания, в «Компаниях» его нет (CPO 26.10).
    if (!companyName || isJobCommunityName(companyName) || isPrivateEmployerCluster(cluster))
      return [];
    const source = cluster.sources[0];
    return [
      {
        id: cluster.id,
        companyName,
        location: cluster.canonicalLocation ?? null,
        industry: cluster.companyFeatures?.industry ?? null,
        sourceName: publicSourceLabel(source?.sourceName, source?.sourceId),
        sourceDate: source?.observedAt || cluster.lastSeenAt,
        href: safeHttpsUrl(cluster.primaryUrl),
        title: cluster.canonicalTitle,
      },
    ];
  });
}

function safeRecruiter(contact: RecruiterContact, companyKey: string): CandidateCompanyRecruiter {
  const isVacancySource = contact.sourceType === 'vacancy_text';
  const profileUrl = contact.linkedinUrl ?? contact.sourceReceipt?.sourceUrl ?? '';
  const fromLinkedIn = /linkedin\.com/iu.test(profileUrl);
  const sourceLabel = isVacancySource
    ? 'Объявление вакансии'
    : fromLinkedIn
      ? 'Публичный профиль LinkedIn'
      : 'Публичный профиль';
  return {
    id: contact.id,
    companyKey,
    vacancyId: contact.vacancyId,
    fullName: personNameFromTitle(contact.fullName),
    roleTitle: contact.roleTitle,
    email: contact.email,
    emailStatus: contact.emailStatus,
    phone: contact.phone,
    telegram: contact.telegram,
    whatsapp: contact.whatsapp,
    linkedinUrl: contact.linkedinUrl,
    githubUrl: contact.githubUrl,
    twitterUrl: contact.twitterUrl,
    source: isVacancySource ? 'vacancy' : 'public-profile',
    sourceLabel,
    sourceDate: contact.sourceReceipt?.observedAt ?? contact.updatedAt,
    isHypothesis: !isVacancySource || contact.emailStatus === 'hypothesis',
    channels: candidateChannels(contact.channels ?? []),
  };
}

const NO_MATCHES: readonly MatchedVacancyItem[] = [];
/** Same window as the matched list: the background worker re-ranks the pool no faster. */
const SELECTION_WINDOW_MS = 60_000;
const selectionCache = createCandidateWindowCache<SelectionProjection>(SELECTION_WINDOW_MS);
const snapshotIds = new WeakMap<readonly MatchedVacancyItem[], number>();
let nextSnapshotId = 0;

interface SelectionProjection {
  readonly vacancies: ReturnType<typeof projectVacancyItems>;
}

function snapshotId(snapshot: readonly MatchedVacancyItem[]): number {
  const known = snapshotIds.get(snapshot);
  if (known !== undefined) return known;
  nextSnapshotId += 1;
  snapshotIds.set(snapshot, nextSnapshotId);
  return nextSnapshotId;
}

/**
 * PRB-041 (prod 03.11): the cabinet reads this list and one search per company — 3 800 reads
 * an hour, each rebuilding the whole selection (geography, profile limits, masking): 37 % of
 * the time the event loop was held. The key carries everything the selection is built from,
 * so a changed role, region or decision is seen on the next read.
 */
async function readSelection(deps: RouteDeps, candidateId: string): Promise<SelectionProjection> {
  const { confirmedSkills } = readMatchProfile(deps.candidateStore, candidateId);
  const campaign = readCampaign(deps.candidateStore, candidateId);
  const roles = [...campaign.roles.value];
  const level =
    confirmedSkills.length === 0 && roles.length === 0
      ? undefined
      : readTargetLevel(deps.candidateStore, candidateId, roles);
  const snapshot =
    confirmedSkills.length === 0 && roles.length === 0
      ? NO_MATCHES
      : await readMatchedSnapshot(
          deps.multiSourceEngine,
          candidateId,
          confirmedSkills,
          roles,
          level,
          matchGeographyOf(campaign.careerGeography),
        );
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        roles,
        campaign.regions.value,
        campaign.suggestedRegions ?? [],
        campaign.remoteOnly,
        campaign.careerGeography ?? null,
        deps.candidateStore.decisionProfileRepo.get(candidateId) ?? null,
        deps.candidateStore.listVacancyDecisions(candidateId),
      ]),
    )
    .digest('hex')
    .slice(0, 16);
  return selectionCache.read(`${candidateId}|${snapshotId(snapshot)}|${fingerprint}`, () => {
    const matches =
      snapshot === NO_MATCHES
        ? []
        : finishMatchedVacancies(snapshot, roles, campaign, deps.candidateStore, candidateId);
    return { vacancies: projectVacancyItems(matches) };
  });
}

function linkedinStatus(
  deps: RouteDeps,
  candidateId: string,
  contactsImportedAt: string | null,
): CandidateCompanyContext['linkedin'] {
  const contactsImported = contactsImportedAt !== null;
  const snapshot = deps.candidateStore.getSnapshot(candidateId);
  const imported = deriveImportedFactSources(snapshot?.messages ?? [], snapshot?.memory ?? []);
  const views = listCandidateConnectionViews(
    deps.candidateStore.listNativeSourceConnections(candidateId),
    imported,
  );
  const linkedin = views.find((connection) => connection.platform === 'linkedin');
  if (linkedin?.status === 'connected') {
    return {
      status: 'connected',
      importedAt: contactsImportedAt ?? linkedin.lastImportedAt,
      contactsImported,
    };
  }
  if (linkedin?.status === 'imported') {
    return {
      status: 'profile-imported',
      importedAt: contactsImportedAt ?? linkedin.importedAt,
      contactsImported,
    };
  }
  return { status: 'disconnected', importedAt: contactsImportedAt, contactsImported };
}

/**
 * Сколько маршрут, умеющий ответить «догружается», ждёт подборку. Холодное чтение
 * пула идёт 12–45 с (прод 19.11): список компаний от него не зависит и приходит сразу.
 */
export const PENDING_SELECTION_WAIT_MS = 2_000;

const SELECTION_PENDING = Symbol('selection-pending');

/**
 * Подборка или, если она не успела за `PENDING_SELECTION_WAIT_MS` или читатель пула
 * отказал, пустая подборка с отметкой «догружается». Чтение не обрывается: оно
 * достраивает снимок, и перезапрос экрана получает счётчики.
 */
async function readSelectionOrPending(
  deps: RouteDeps,
  candidateId: string,
): Promise<SelectionProjection & { readonly pending: boolean }> {
  const read = readSelection(deps, candidateId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof SELECTION_PENDING>((resolve) => {
    timer = setTimeout(() => resolve(SELECTION_PENDING), PENDING_SELECTION_WAIT_MS);
  });
  try {
    const result = await Promise.race([read, deadline]);
    if (result !== SELECTION_PENDING) return { ...result, pending: false };
    // Ответ уже ушёл; отказ позднего чтения не должен стать необработанным.
    read.catch(() => undefined);
    return { vacancies: [], pending: true };
  } catch (error) {
    if (!(error instanceof VacancyMatchUnavailable)) throw error;
    return { vacancies: [], pending: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function companyContext(
  deps: RouteDeps,
  candidateId: string,
  options: { readonly allowPendingVacancies?: boolean } = {},
): Promise<CandidateCompanyContext> {
  const { vacancies, pending } = options.allowPendingVacancies
    ? await readSelectionOrPending(deps, candidateId)
    : { ...(await readSelection(deps, candidateId)), pending: false };
  const wants = deps.candidateCompanyWantsRepo?.list(candidateId) ?? [];
  // Макет 13: у компании только вакансии подборки, пул компании не подмешивается (28.10).
  const vacancyCompanyKeys = new Map(
    vacancies.map((vacancy) => [vacancy.id, candidateCompanyKey(vacancy.companyName)]),
  );
  const recruiters = (
    deps.recruiterContactsRepo?.listContactsByCandidateId(
      candidateId,
      new Set(vacancyCompanyKeys.keys()),
    ) ?? []
  ).map((contact) => safeRecruiter(contact, vacancyCompanyKeys.get(contact.vacancyId)!));
  const jobs = (deps.recruiterContactsRepo?.listJobsByCandidateId(candidateId) ?? [])
    .filter((job) => vacancyCompanyKeys.has(job.vacancyId))
    .map((job) => ({ vacancyId: job.vacancyId, status: job.status }));
  const networkContactCounts = readCandidateNetworkContactCounts(
    deps.recruiterContactsRepo,
    candidateId,
    new Set([...vacancyCompanyKeys.values(), ...wants.map((want) => want.companyKey)]),
  );
  const dismissed = deps.candidateCompanyWantsRepo?.listDismissedContactProposals(candidateId);
  const rows = buildCandidateCompanyRows({
    vacancies,
    wants,
    recruiters,
    jobs,
    networkContactCounts: networkContactCounts ?? undefined,
    ...(deps.companyDirectoryRepo ? { groups: deps.companyDirectoryRepo.groupLookup() } : {}),
  }).map((row) => (dismissed?.has(row.key) ? { ...row, contactProposalDismissed: true } : row));
  const contactsImportedAt = networkContactCounts?.values().next().value?.importedAt ?? null;
  return {
    rows,
    vacancies,
    linkedin: linkedinStatus(deps, candidateId, contactsImportedAt),
    searchConsentGranted: deps.searchConsentRepo?.get(candidateId).granted ?? false,
    ...(pending ? { vacanciesPending: true } : {}),
  };
}

export function filterCounts(rows: CandidateCompanyContext['rows']) {
  const knownContacts = rows.filter((row) => row.contactsCount !== null);
  return {
    all: rows.length,
    want: rows.filter((row) => row.want).length,
    contacts:
      knownContacts.length > 0 ? rows.filter((row) => (row.contactsCount ?? 0) > 0).length : null,
    recruiter: rows.filter((row) => row.hasRecruiter).length,
  };
}

function candidateNotFound(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendError(
    reply,
    request,
    404,
    'company_not_in_selection',
    'Компания не найдена в текущей подборке.',
    false,
  );
}

export function wantRepository(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (deps.candidateCompanyWantsRepo) return deps.candidateCompanyWantsRepo;
  sendError(
    reply,
    request,
    503,
    'company_wants_unavailable',
    'Список компаний временно недоступен.',
    true,
  );
  return null;
}

async function handleListCompanies(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  if (!wantRepository(deps, request, reply)) return undefined;
  const parsed = pageQuerySchema.safeParse(request.query);
  if (!parsed.success)
    return sendError(
      reply,
      request,
      400,
      'invalid_company_query',
      'Проверьте параметры списка компаний.',
      false,
    );
  const query = parsed.data;
  const context = await companyContext(deps, candidate.id);
  const filtered = filterCandidateCompanyRows(context.rows, query.filter, query.search);
  const sorted = sortCandidateCompanyRows(filtered, query.sort);
  const items = sorted.slice(query.offset, query.offset + query.limit);
  const nextOffset =
    query.offset + items.length < sorted.length ? query.offset + items.length : null;
  return {
    data: {
      items,
      total: sorted.length,
      offset: query.offset,
      limit: query.limit,
      sort: query.sort,
      filter: query.filter,
      filterCounts: filterCounts(context.rows),
      linkedin: context.linkedin,
      searchConsentGranted: context.searchConsentGranted,
    },
    meta: { requestId: request.id, total: sorted.length, offset: query.offset, nextOffset },
  };
}

/** B817: a group's vacancies are its brands' (a brand's row shows only its own). */
function vacanciesOfCompany(
  deps: RouteDeps,
  vacancies: CandidateCompanyContext['vacancies'],
  companyKey: string,
): CandidateCompanyContext['vacancies'] {
  const groups = deps.companyDirectoryRepo?.groupLookup();
  return vacancies.filter((vacancy) => {
    const key = candidateCompanyKey(vacancy.companyName);
    return key === companyKey || groups?.get(key)?.key === companyKey;
  });
}

async function handleGetCompany(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  if (!wantRepository(deps, request, reply)) return undefined;
  const companyKey = (request.params as { companyKey: string }).companyKey;
  if (!/^[a-f0-9]{24}$/u.test(companyKey)) return candidateNotFound(reply, request);
  const parsed = detailQuerySchema.safeParse(request.query);
  if (!parsed.success)
    return sendError(
      reply,
      request,
      400,
      'invalid_company_query',
      'Проверьте параметры вакансий компании.',
      false,
    );
  const context = await companyContext(deps, candidate.id);
  const company = context.rows.find((row) => row.key === companyKey);
  if (!company) return candidateNotFound(reply, request);
  const companyVacancies = vacanciesOfCompany(deps, context.vacancies, companyKey);
  const { vacancyOffset, vacancyLimit } = parsed.data;
  const vacancies = companyVacancies.slice(vacancyOffset, vacancyOffset + vacancyLimit);
  const nextOffset =
    vacancyOffset + vacancies.length < companyVacancies.length
      ? vacancyOffset + vacancies.length
      : null;
  return {
    data: {
      company,
      vacancies,
      totalVacancies: companyVacancies.length,
      vacancyOffset,
      nextOffset,
    },
    meta: {
      requestId: request.id,
      total: companyVacancies.length,
      offset: vacancyOffset,
      nextOffset,
    },
  };
}

async function handleSetWant(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const repo = wantRepository(deps, request, reply);
  if (!repo) return undefined;
  const companyKey = (request.params as { companyKey: string }).companyKey;
  const existing = repo.get(candidate.id, companyKey);
  let companyName = existing?.companyName;
  if (!companyName) {
    const context = await companyContext(deps, candidate.id);
    companyName = context.rows.find((row) => row.key === companyKey)?.name;
  }
  if (!companyName) return candidateNotFound(reply, request);
  const want = repo.setWanted(candidate.id, companyKey, companyName);
  return {
    data: {
      want: true,
      nextStep: want.nextStep ? { text: want.nextStep, dueAt: want.nextStepDueAt } : null,
    },
    meta: { requestId: request.id },
  };
}

const wantByNameSchema = z.object({ companyName: z.string().trim().min(1).max(200) });

/**
 * B422: «Хочу в эту компанию» из строки вакансии. Компании ещё может не быть в
 * списке кандидата (список собирается из его подборки), поэтому ключ считает
 * сервер по названию — клиенту не нужно сначала найти её поиском.
 */
async function handleSetWantByName(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const repo = wantRepository(deps, request, reply);
  if (!repo) return undefined;
  const parsed = wantByNameSchema.safeParse(request.body ?? {});
  if (!parsed.success) {
    return sendError(
      reply,
      request,
      400,
      'invalid_company',
      'Название компании не указано.',
      false,
    );
  }
  const companyName = parsed.data.companyName;
  const key = candidateCompanyKey(companyName);
  const want = repo.setWanted(
    candidate.id,
    key,
    repo.get(candidate.id, key)?.companyName ?? companyName,
  );
  return {
    data: {
      key,
      name: want.companyName,
      want: true,
      nextStep: want.nextStep ? { text: want.nextStep, dueAt: want.nextStepDueAt } : null,
    },
    meta: { requestId: request.id },
  };
}

const BULK_WANT_LIMIT = 500;
const bulkWantSchema = z.union([
  z.object({
    companyKeys: z.array(z.string().min(1).max(200)).min(1).max(BULK_WANT_LIMIT),
  }),
  // Ключ компании — хэш на сервере, а клиент видит лишь страницу подборки.
  z.object({ scope: z.literal('selection') }),
]);

function bulkWantLimitError(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendError(
    reply,
    request,
    400,
    'invalid_company_keys',
    `Нужен список от 1 до ${BULK_WANT_LIMIT} компаний.`,
    false,
  );
}

/** B422: «Все компании подборки в «Хочу»» — только ключи текущей подборки кандидата. */
async function handleSetManyWants(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const repo = wantRepository(deps, request, reply);
  if (!repo) return undefined;
  const parsed = bulkWantSchema.safeParse(request.body);
  if (!parsed.success) return bulkWantLimitError(reply, request);
  const names = new Map(
    (await companyContext(deps, candidate.id)).rows.map((row) => [row.key, row.name]),
  );
  const keys = 'scope' in parsed.data ? [...names.keys()] : [...new Set(parsed.data.companyKeys)];
  if (keys.length === 0 || keys.length > BULK_WANT_LIMIT) return bulkWantLimitError(reply, request);
  if (keys.some((key) => !names.has(key))) {
    return sendError(
      reply,
      request,
      400,
      'company_not_in_selection',
      'В списке есть компания не из текущей подборки.',
      false,
    );
  }
  const result = repo.setManyWanted(
    candidate.id,
    keys.map((companyKey) => ({ companyKey, companyName: names.get(companyKey)! })),
  );
  return { data: result, meta: { requestId: request.id } };
}

async function handleRemoveWant(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const repo = wantRepository(deps, request, reply);
  if (!repo) return undefined;
  const companyKey = (request.params as { companyKey: string }).companyKey;
  const removed = repo.remove(candidate.id, companyKey);
  return { data: { want: false, removed }, meta: { requestId: request.id } };
}

async function handleSetNextStep(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const repo = wantRepository(deps, request, reply);
  if (!repo) return undefined;
  const companyKey = (request.params as { companyKey: string }).companyKey;
  const parsed = nextStepSchema.safeParse(request.body ?? {});
  if (!parsed.success)
    return sendError(
      reply,
      request,
      422,
      'invalid_company_next_step',
      'Укажите следующий шаг и проверьте дату.',
      false,
    );
  if (!repo.get(candidate.id, companyKey)) {
    return sendError(
      reply,
      request,
      409,
      'company_want_required',
      'Сначала добавьте компанию в «Хочу».',
      false,
    );
  }
  const nextStep = repo.setNextStep(
    candidate.id,
    companyKey,
    parsed.data.text,
    parsed.data.dueAt ?? null,
  );
  return {
    data: {
      nextStep: nextStep?.nextStep
        ? { text: nextStep.nextStep, dueAt: nextStep.nextStepDueAt }
        : null,
    },
    meta: { requestId: request.id },
  };
}

async function handleDismissContactProposal(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const repo = wantRepository(deps, request, reply);
  if (!repo) return undefined;
  const companyKey = (request.params as { companyKey: string }).companyKey;
  if (!/^[a-f0-9]{24}$/u.test(companyKey)) return candidateNotFound(reply, request);
  repo.dismissContactProposal(candidate.id, companyKey);
  return { data: { dismissed: true }, meta: { requestId: request.id } };
}

export function recruiterQueueStatus(
  statuses: readonly string[],
): 'queued' | 'running' | 'ready' | 'failed' {
  if (statuses.includes('ready')) return 'ready';
  if (statuses.includes('running')) return 'running';
  if (statuses.includes('queued')) return 'queued';
  return 'failed';
}

export function canSearchRecruiters(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
): boolean {
  if (!deps.searchConsentRepo?.get(candidateId).granted) {
    sendError(
      reply,
      request,
      403,
      'search_consent_required',
      'Нужно включить режим «Вы в поиске», чтобы искать контакты рекрутёров.',
      false,
    );
    return false;
  }
  if (!deps.recruiterContactsRepo) {
    sendError(
      reply,
      request,
      503,
      'recruiter_intelligence_unavailable',
      'Поиск рекрутёра временно недоступен.',
      true,
    );
    return false;
  }
  return true;
}

async function matchedCompanyVacancyIds(
  deps: RouteDeps,
  candidateId: string,
  companyKey: string,
): Promise<string[]> {
  const context = await companyContext(deps, candidateId);
  return context.vacancies
    .filter((vacancy) => candidateCompanyKey(vacancy.companyName) === companyKey)
    .map((vacancy) => vacancy.id)
    .slice(0, 3);
}

export function enqueueCompanyRecruiterJobs(
  repo: NonNullable<RouteDeps['recruiterContactsRepo']>,
  candidateId: string,
  vacancyIds: readonly string[],
) {
  return vacancyIds.map((vacancyId) => {
    const current = repo.getJob(candidateId, vacancyId);
    // Готовый поиск без единого контакта повторяется: кэш Exa не даёт платить дважды.
    const foundNobody =
      current?.status === 'ready' &&
      repo.getContactsByVacancyId(candidateId, vacancyId).length === 0;
    return current && current.status !== 'failed' && !foundNobody
      ? current
      : repo.enqueueJob(candidateId, vacancyId);
  });
}

async function handleSearchRecruiter(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(
    request,
    reply,
    deps.candidateStore,
    deps.authService,
    deps.config,
  );
  if (!candidate) return undefined;
  const companyKey = (request.params as { companyKey: string }).companyKey;
  if (!/^[a-f0-9]{24}$/u.test(companyKey)) return candidateNotFound(reply, request);
  if (!canSearchRecruiters(deps, request, reply, candidate.id)) return undefined;
  const vacancyIds = await matchedCompanyVacancyIds(deps, candidate.id, companyKey);
  if (vacancyIds.length === 0) {
    return sendError(
      reply,
      request,
      409,
      'company_has_no_matched_vacancies',
      'В текущей подборке нет вакансии компании, по которой можно искать рекрутёра.',
      false,
    );
  }
  const jobs = enqueueCompanyRecruiterJobs(deps.recruiterContactsRepo!, candidate.id, vacancyIds);
  const status = recruiterQueueStatus(jobs.map((job) => job.status));
  request.log.info(
    { event: 'company-recruiter-search-requested', vacancyCount: jobs.length },
    'candidate-company-recruiter-search',
  );
  return reply.code(status === 'ready' ? 200 : 202).send({
    data: { searchStatus: status },
    meta: { requestId: request.id },
  });
}

/**
 * Тема консультанта «Компании и люди»: компания кандидата по хеш-ключу списка или по ключу
 * адреса карточки (B783); `null` — у кандидата такой нет.
 */
export async function candidateCompanyCoachContext(
  deps: RouteDeps,
  candidateId: string,
  companyId: string,
): Promise<string | null> {
  const context = await companyContext(deps, candidateId);
  const row = findCompanyRow(context.rows, companyId);
  if (!row) return null;
  return companyCoachContextText(
    row,
    context.vacancies
      .filter((vacancy) => candidateCompanyKey(vacancy.companyName) === row.key)
      .map((vacancy) => ({ title: vacancy.title })),
  );
}

export function registerCandidateCompanyRoutes(app: FastifyInstance, deps: RouteDeps): void {
  app.get(
    '/api/v1/candidate/companies',
    { config: { rateLimit: { max: 120, timeWindow: '1 hour' } } },
    withDeps(deps, handleListCompanies),
  );
  app.get('/api/v1/candidate/companies/:companyKey', withDeps(deps, handleGetCompany));
  app.put(
    '/api/v1/candidate/companies/:companyKey/want',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    withDeps(deps, handleSetWant),
  );
  app.put(
    '/api/v1/candidate/company-wants',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    withDeps(deps, handleSetWantByName),
  );
  app.post(
    '/api/v1/candidate/companies/want',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    withDeps(deps, handleSetManyWants),
  );
  app.delete('/api/v1/candidate/companies/:companyKey/want', withDeps(deps, handleRemoveWant));
  app.put('/api/v1/candidate/companies/:companyKey/next-step', withDeps(deps, handleSetNextStep));
  app.put(
    '/api/v1/candidate/companies/:companyKey/contact-proposal-dismissal',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    withDeps(deps, handleDismissContactProposal),
  );
  app.post(
    '/api/v1/candidate/companies/:companyKey/recruiter-search',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    withDeps(deps, handleSearchRecruiter),
  );
  registerCandidateCompanyWantRoutes(app, deps);
  registerCandidateConnectionRoutes(app, deps);
  registerConnectionSearchRoutes(app, deps);
}
