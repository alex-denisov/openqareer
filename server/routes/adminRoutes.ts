import { readPreparedSeoSources } from '../seo/preparedSeoSources';
import { registerAdminAccountCreateRoutes } from './adminAccountCreateRoutes';
import { forgetMemberNetwork } from './networkIndexFeed';
import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RouteDeps } from './deps';
import {
  authenticateSession,
  hasPreviewAccess,
  sendError,
  setSessionCookie,
  withDeps,
} from './helpers';
import { requireAdmin } from './adminAuth';
import { registerAdminCoverageRoutes } from './adminCoverageRoutes';
import { registerAdminCompaniesRoutes } from './adminCompaniesRoutes';
import { registerAdminCompanyEditRoutes } from './adminCompanyEditRoutes';
import { registerAdminCompanyCleanupRoutes } from './adminCompanyCleanupRoutes';
import { registerAdminPermissionRoutes } from './adminPermissions';
import { registerAdminPartnerRoutes } from './adminPartnerRoutes';
import { toAdminSourceSchedule } from '../vacancies/adminSourceSchedule';
import { adminSourceWindow, buildAdminSourcePage } from '../vacancies/adminSourcePage';
import { buildAdminVacancyPage } from '../vacancies/adminVacancyPage';
import { chainRoutes, chainStageLabel, MODEL_CHAINS } from '../providers/modelChains';
import { describeRoleNamerQueue } from '../providers/roleNamer';
import { CAREER_SUPER_PROMPT_REVISION } from '../prompts/careerSuperPrompt';
import { registerHhCrawlFilterRoutes } from './hhCrawlFilterRoutes';
import { registerLinkedinPoolRoutes } from './linkedinPoolRoutes';
import { registerLinkedinRemoteLoginRoutes } from './linkedinRemoteLoginRoutes';
import { registerAdminExecutiveRequestRoutes } from './executiveRequestRoutes';
import { cancelFootprintRunForCandidate } from '../osint/candidateFootprintWorker';
import {
  adminVacancyQuerySchema,
  adminAuditQuerySchema,
  adminVacancySourceTestSchema,
  adminVacancySourceToggleSchema,
  adminUserBlockSchema,
  adminUserPatchSchema,
  adminUserPasswordResetSchema,
  adminUserQuerySchema,
} from './schemas';

async function handleListUsers(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const query = adminUserQuerySchema.parse(request.query);
  return {
    data: deps.authService.listUsers
      ? deps.authService.listUsers(query)
      : { total: 0, users: [] },
    meta: { requestId: request.id },
  };
}

async function handleGetUser(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { userId } = request.params as { userId: string };
  const user = deps.authService.getUser ? deps.authService.getUser(userId) : null;
  if (!user) {
    return sendError(reply, request, 404, 'not_found', 'Пользователь не найден.', false);
  }
  return { data: user, meta: { requestId: request.id } };
}

async function handleListAudit(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const query = adminAuditQuerySchema.parse(request.query ?? {});
  const result = deps.authService.listAudit
    ? deps.authService.listAudit(query)
    : { total: 0, records: [] };
  return { data: result, meta: { requestId: request.id } };
}

async function handlePatchUser(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { userId } = request.params as { userId: string };
  const body = adminUserPatchSchema.parse(request.body ?? {});
  try {
    if (body.role && deps.authService.setUserRole) {
      deps.authService.setUserRole(userId, body.role, principal);
    }
    const updated = deps.authService.updateUserByAdmin
      ? deps.authService.updateUserByAdmin(userId, body, principal)
      : deps.authService.getUser?.(userId);
    return { data: updated, meta: { requestId: request.id } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Не удалось обновить пользователя.';
    if (message.startsWith('Последний суперадминистратор')) {
      return sendError(reply, request, 409, 'last_superadmin', message, false);
    }
    return sendError(reply, request, 400, 'bad_request', message, false);
  }
}

async function handleBlockUser(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { userId } = request.params as { userId: string };
  const body = adminUserBlockSchema.parse(request.body ?? {});
  try {
    const updated = deps.authService.setUserBlocked
      ? deps.authService.setUserBlocked(userId, body.blocked, principal)
      : null;
    return { data: updated, meta: { requestId: request.id } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Не удалось изменить статус блокировки.';
    return sendError(reply, request, 400, 'bad_request', message, false);
  }
}

async function handleResetUserPassword(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { userId } = request.params as { userId: string };
  const body = adminUserPasswordResetSchema.parse(request.body ?? {});
  try {
    if (deps.authService.adminSetUserPassword) {
      await deps.authService.adminSetUserPassword(userId, body.newPassword, principal);
    }
    return { data: { success: true }, meta: { requestId: request.id } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Не удалось сбросить пароль.';
    return sendError(reply, request, 400, 'bad_request', message, false);
  }
}

async function handleDeleteUser(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { userId } = request.params as { userId: string };
  try {
    const user = deps.authService.getUser?.(userId);
    if (deps.authService.deleteUserByAdmin) {
      deps.authService.deleteUserByAdmin(userId, principal);
    }
    if (user?.candidateId) {
      cancelFootprintRunForCandidate(user.candidateId);
      deps.candidateReputationRepo?.deleteFootprintAuditsByCandidateId(user.candidateId);
      forgetMemberNetwork(deps, user.candidateId, request.log);
      deps.multiSourceEngine.forgetHhTextRoleTarget(user.candidateId);
    }
    return { data: { success: true }, meta: { requestId: request.id } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Не удалось удалить пользователя.';
    return sendError(reply, request, 400, 'bad_request', message, false);
  }
}

async function handleImpersonate(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { userId } = request.params as { userId: string };
  try {
    if (!deps.authService.impersonateUser) {
      throw new Error('Имперсонация не поддерживается службой авторизации.');
    }
    const impersonated = await deps.authService.impersonateUser(userId, principal);
    setSessionCookie(reply, impersonated.sessionToken, deps.config.secureCookies);
    return {
      data: {
        redirectUrl: '/app',
        user: impersonated.principal,
      },
      meta: { requestId: request.id },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Не удалось войти от имени пользователя.';
    return sendError(reply, request, 400, 'bad_request', message, false);
  }
}

async function handleGetVacancies(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const query = adminVacancyQuerySchema.parse(request.query ?? {});
  // Целиком выборка до консоли не доезжает: маршрут рвёт ответ примерно на
  // 20 220 байтах при любом `limit` (INC-032). Фильтры считает хранилище, а
  // в кучу поднимается только запрошенная страница (B221); наружу уходит её
  // краткий вид внутри доказанного бюджета.
  const { total, items, statsBySource } = deps.multiSourceEngine.getVacancies(query);
  const page = buildAdminVacancyPage(items, 0, query.limit);
  const nextOffset = query.offset + page.items.length;
  return {
    data: {
      total,
      items: page.items,
      statsBySource,
      offset: query.offset,
      nextOffset: nextOffset < total ? nextOffset : null,
    },
    meta: { requestId: request.id },
  };
}

async function handleGetVacancy(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { vacancyId } = request.params as { vacancyId: string };
  const vacancy = deps.multiSourceEngine.getVacancy(vacancyId);
  if (!vacancy) {
    return sendError(reply, request, 404, 'vacancy_not_found', 'Вакансия не найдена.', false);
  }
  return { data: vacancy, meta: { requestId: request.id } };
}

async function testSource(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { sourceId } = request.params as { sourceId: string };
  const body = adminVacancySourceTestSchema.parse(request.body ?? {});
  return {
    data: await deps.multiSourceEngine.testSource(sourceId, body.query),
    meta: { requestId: request.id },
  };
}

async function syncAllSources(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  // B230 moved source writes out of HTTP. Keep the all-sources action useful by
  // queuing one durable request per enabled source instead of pretending that
  // the HTTP process has already contacted every external platform.
  const requests = deps.multiSourceEngine.requestAllSourceSyncs();
  return reply.code(202).send({
    data: {
      queued: true,
      count: requests.length,
      sources: requests,
    },
    meta: { requestId: request.id },
  });
}

async function syncSource(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { sourceId } = request.params as { sourceId: string };
  if (!deps.multiSourceEngine.getSource(sourceId)) {
    return sendError(
      reply,
      request,
      404,
      'vacancy_source_not_found',
      `Источник вакансий ${sourceId} не найден.`,
      false,
    );
  }
  const requestState = deps.multiSourceEngine.requestSourceSync(sourceId);
  return reply.code(202).send({
    data: { queued: true, source: requestState },
    meta: { requestId: request.id },
  });
}

async function toggleSource(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  const { sourceId } = request.params as { sourceId: string };
  const body = adminVacancySourceToggleSchema.parse(request.body ?? {});
  // Unknown ids fail here, before anything is stored.
  const source = deps.multiSourceEngine.toggleSource(sourceId, body.enabled);
  // B817: the switch is stored in the database, the maintenance worker has its own engine.
  deps.companyDirectoryRepo
    ?.curation()
    .setSourceSwitch(sourceId, body.enabled, { id: principal.userId, name: principal.username });
  deps.authService.recordAdminAction?.({
    actor: principal,
    action: body.enabled ? 'vacancy_source.enable' : 'vacancy_source.disable',
    subjectUsername: sourceId,
  });
  return { data: source, meta: { requestId: request.id } };
}

/** Ход консультанта идёт по цепочке из кода (28.10): отчёт берёт её у самой маршрутизации. */
function coachChainRoute(deps: RouteDeps) {
  const [head, ...rest] = chainRoutes(MODEL_CHAINS.coach, deps.config.providerCredentials ?? {});
  return {
    provider: head?.provider ?? null,
    model: head?.model ?? null,
    fallbackModels: rest.map((route) => ({ provider: route.provider, model: route.model })),
  };
}

function providerStatusData(deps: RouteDeps) {
  return {
    personalDataRoute: coachChainRoute(deps),
    syntheticDataRoute: { ...coachChainRoute(deps), outputValidation: 'server-side-strict-schema' },
    // Цепочки всех механик, как они названы в коде: без ключа ступень пропускается.
    modelChains: Object.fromEntries(
      Object.entries(MODEL_CHAINS).map(([mechanic, chain]) => [
        mechanic,
        chain.map(chainStageLabel),
      ]),
    ),
    qualityFloor: 'gpt-5.6-sol',
    promptRevision: CAREER_SUPER_PROMPT_REVISION,
    providers: deps.config.providerCatalogStatus ?? [],
    // Очередь называния ролей и её последние отказы: без них молчание головы
    // очереди на проде недоказуемо — лог сервера снаружи не читается
    // (INC-035, B186).
    roleNaming: {
      queue: describeRoleNamerQueue(deps.roleNamer),
      recentFailures: deps.roleNamingFailures.recent(),
    },
    ready: true,
  };
}

async function handleProviderStatus(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = authenticateSession(request, deps.authService, deps.config);
  if (principal?.role === 'admin' || principal?.role === 'CareerPartner') {
    if (!requireAdmin(deps, request, reply)) return;
  } else if (!hasPreviewAccess(request, deps.config.previewToken)) {
    return sendError(reply, request, 401, 'unauthorized', 'Нужна сессия администратора.', false);
  }
  return { data: providerStatusData(deps), meta: { requestId: request.id } };
}

/** Фильтр веера обхода hh.ru: полный справочник ролей площадки и выбор владельца. */
function registerCrawlFilter(app: FastifyInstance, deps: RouteDeps): void {
  if (!deps.hhCrawlSettings) return;
  registerHhCrawlFilterRoutes(app, {
    settings: deps.hhCrawlSettings,
    requireAdmin: (request, reply) => requireAdmin(deps, request, reply),
    sendError: (reply, request, status, code, message, retryable) =>
      sendError(reply, request, status, code, message, retryable),
  });
}

/**
 * Размер кучи и пула — устройство инфраструктуры; наружу в `/health` его не
 * отдаём, читает только администратор (B220, ревью безопасности).
 */
/**
 * Список идёт запросом к базе по всему пулу (B221): частота ограничена, чтобы
 * серия поисков админа не заняла цикл событий у всех остальных.
 */
function registerVacancyList(app: FastifyInstance, deps: RouteDeps): void {
  app.get(
    '/api/v1/admin/vacancies',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    withDeps(deps, handleGetVacancies),
  );
  app.get('/api/v1/admin/vacancies/:vacancyId', withDeps(deps, handleGetVacancy));
}

/** B641: localeCompare with options builds a collator per call; ~5 000 sources per page took seconds. */
const SOURCE_NAME_COLLATOR = new Intl.Collator('ru-RU', { sensitivity: 'base' });

async function handleListSources(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  // Расписание B204 админ не видел вовсе, и «почему площадку не опрашивают»
  // оставалось вопросом без ответа. Сводка короткая намеренно: тот же
  // маршрут уже рвался на 20 220 байтах (INC-032).
  // Весь реестр со здоровьем — 29 788 байт, а прод рвёт тело на 20 220
  // (INC-032). Экран забирает список страницами внутри доказанного бюджета.
  const offset = Number((request.query as { offset?: string } | undefined)?.offset ?? 0);
  const sources = deps.multiSourceEngine
    .getSources()
    .sort(
      (left, right) =>
        SOURCE_NAME_COLLATOR.compare(left.name, right.name) ||
        left.id.localeCompare(right.id),
    );
  // B736: only this page's sources are re-read; all 76 000 stored states took ~3.4 s.
  const window = adminSourceWindow(sources, offset);
  deps.multiSourceEngine.refreshPersistedSourceState(window.map((source) => source.id));
  const nowMs = Date.now();
  // Do not calculate health for all 396 registered sources on every page. The
  // old route repeated the full O(N) report for each byte-bounded page, so the
  // admin screen spent minutes in loading before it could show the first useful
  // card. The page builder measures the transformed payload and therefore only
  // transforms the sources that fit in this response (plus at most one probe).
  const page = buildAdminSourcePage(
    sources,
    Number.isFinite(offset) ? offset : 0,
    undefined,
    (source) => {
      const measured = deps.multiSourceEngine.getSourceHealth(source.id, nowMs);
      const schedule = measured?.schedule
        ? toAdminSourceSchedule(measured.schedule, nowMs)
        : undefined;
      const manualSync = deps.multiSourceEngine.getManualSourceSyncState(source.id);
      return measured
        ? {
            ...source,
            ...(schedule ? { schedule } : {}),
            manualSync,
            health: { liveness: measured.liveness, trust: measured.trust },
          }
        : { ...source, ...(schedule ? { schedule } : {}), manualSync };
    },
  );
  return {
    data: {
      items: page.items,
      total: page.total,
      offset: page.offset,
      nextOffset: page.nextOffset,
    },
    meta: { requestId: request.id },
  };
}

async function handleSourceOwnershipAudit(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return;
  return {
    data: deps.multiSourceEngine.auditSourceOwnership(),
    meta: { requestId: request.id },
  };
}

function registerRuntimeMemory(app: FastifyInstance, deps: RouteDeps): void {
  app.get('/api/v1/admin/runtime-memory', async (request, reply) => {
    const principal = requireAdmin(deps, request, reply);
    if (!principal) return;
    if (!deps.runtimeMemory) {
      return sendError(
        reply,
        request,
        404,
        'runtime_memory_unavailable',
        'Сторож памяти не подключён.',
        false,
      );
    }
    return { data: deps.runtimeMemory(), meta: { requestId: request.id } };
  });
}

export async function registerAdminRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  app.get('/api/v1/admin/seo-summary', async (request, reply) => {
    if (!requireAdmin(deps, request, reply)) return;
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(90).default(28) }).strict().parse(request.query);
    if (!deps.candidateStore.getSeoGoalSummary) {
      return sendError(reply, request, 503, 'unavailable', 'Сводка временно недоступна.', true);
    }
    reply.header('Cache-Control', 'no-store');
    return { data: { ...deps.candidateStore.getSeoGoalSummary(days),
      searchProviders: readPreparedSeoSources(deps.config.seoSummarySnapshotFile) }, meta: { requestId: request.id } };
  });
  registerAdminPermissionRoutes(app, deps);
  registerAdminAccountCreateRoutes(app, deps);
  registerAdminPartnerRoutes(app, deps);
  registerCrawlFilter(app, deps);
  registerRuntimeMemory(app, deps);
  registerLinkedinPoolRoutes(app, deps);
  registerLinkedinRemoteLoginRoutes(app, deps);
  registerAdminExecutiveRequestRoutes(app, deps);
  app.get('/api/v1/admin/users', withDeps(deps, handleListUsers));
  app.get('/api/v1/admin/users/:userId', withDeps(deps, handleGetUser));
  app.patch('/api/v1/admin/users/:userId', withDeps(deps, handlePatchUser));
  app.post('/api/v1/admin/users/:userId/block', withDeps(deps, handleBlockUser));
  app.post('/api/v1/admin/users/:userId/reset-password', withDeps(deps, handleResetUserPassword));
  app.post('/api/v1/admin/users/:userId/impersonate', withDeps(deps, handleImpersonate));
  app.delete('/api/v1/admin/users/:userId', withDeps(deps, handleDeleteUser));
  app.get('/api/v1/admin/audit', withDeps(deps, handleListAudit));

  registerVacancyList(app, deps);
  registerAdminCoverageRoutes(app, deps);
  registerAdminCompaniesRoutes(app, deps);
  registerAdminCompanyEditRoutes(app, deps);
  registerAdminCompanyCleanupRoutes(app, deps);
  app.get('/api/v1/admin/vacancy-sources', withDeps(deps, handleListSources));
  app.get('/api/v1/admin/vacancy-sources/audit', withDeps(deps, handleSourceOwnershipAudit));
  app.post('/api/v1/admin/vacancy-sources/:sourceId/test', withDeps(deps, testSource));
  app.post('/api/v1/admin/vacancy-sources/sync-all', withDeps(deps, syncAllSources));
  app.post('/api/v1/admin/vacancy-sources/:sourceId/sync', withDeps(deps, syncSource));
  app.post('/api/v1/admin/vacancy-sources/:sourceId/toggle', withDeps(deps, toggleSource));

  app.get('/api/v1/provider/status', withDeps(deps, handleProviderStatus));
}
