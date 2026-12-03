import { AuthAccountDeletionRequestedError } from '../auth/authErrors';
import { registerMarketReportRoutes } from './marketReportRoutes';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { errorDiagnostics } from '../observability/errorDiagnostics';
import { isSqliteBusy } from '../data/sqliteBusyRetry';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { legalSlugFromPath } from '../../shared/legalRegistry';
import { applyLandingStats, deferEntryScript, stripPageHints } from '../../shared/landingStats';
import { getLandingStats } from '../landing/landingStatsCache';
import { registerAeoRoutes } from '../seo/aeoRoutes';
import { registerSalaryMarketRoutes } from './salaryMarketRoutes';
import { registerInterviewQuestionRoutes } from './interviewQuestionRoutes';
import { registerGuideRoutes } from './guideRoutes';
import { registerBlogRoutes } from './blogRoutes';
import { registerAuthorRoutes, type AuthorPhotoReader } from './authorRoutes';
import { CoachProviderError } from '../providers/coachProvider';
import { CandidateNotFoundError, CandidateStoreConflictError } from '../data/sqliteCandidateStore';
import {
  ApplicationNotFoundError,
  ApplicationVersionConflictError,
  CandidateDocumentNotFoundError,
} from '../data/store/errors';
import {
  CareerCommandApprovalError,
  CareerCommandConflictError,
  CareerCommandNotFoundError,
} from '../data/sqliteCareerCommandRepository';
import { CareerCommandPolicyError } from '../orchestration/careerCommandPlanner';
import type { ServerConfig } from '../config';
import { sendError } from './helpers';
import { rateLimitMessage, retryAfterSeconds } from './rateLimitMessage';
import { VacancyMatchUnavailable } from '../vacancies/vacancyMatchReader';

const ADMIN_DOCUMENT = 'admin.html';
const ENTRY_DOCUMENT = 'index.html';
/** Carries the live pool counter, so the tokens are replaced on every answer. */
const FAQ_DOCUMENT = 'faq.html';
/** B535: public help pages prerendered at build time. */
const HELP_DOCUMENTS: Record<string, string> = {
  '/faq': 'faq.html',
  '/support': 'support.html',
  '/tariffs': 'tariffs.html',
  '/tools/resume': 'resume-builder.html',
  '/tools/relocation': 'relocation.html',
  '/tools/salary-calculator': 'salary-calculator.html',
};
const AUTH_DOCUMENTS: Record<string, string> = { '/login': 'login.html', '/signup': 'signup.html' };
const NOT_FOUND_DOCUMENT = 'not-found.html';

/** Paths the client router owns; anything else is a 404, not the landing (B535). */
function isClientRoute(path: string): boolean {
  const bare = path.replace(/\/$/u, '') || '/';
  return (
    bare === '/' ||
    bare === '/index.html' ||
    bare === '/app' ||
    bare.startsWith('/app/') ||
    bare === '/admin' ||
    bare.startsWith('/admin/') ||
    ['/login', '/signup', '/reset-password', '/verify-email', '/app-sign-in'].includes(bare) ||
    bare in HELP_DOCUMENTS ||
    legalSlugFromPath(bare) !== undefined
  );
}

let entryCache: { mtimeMs: number; raw: string } | null = null;

/**
 * The workspace/landing document with the landing tokens replaced by the
 * cached pool reading (B535). The file is read once per release; the stats
 * come from memory, so serving it never touches the vacancy pool.
 */
function entryDocumentHtml(staticRoot: string): string {
  const file = join(staticRoot, ENTRY_DOCUMENT);
  const mtimeMs = statSync(file).mtimeMs;
  if (!entryCache || entryCache.mtimeMs !== mtimeMs) {
    entryCache = { mtimeMs, raw: readFileSync(file, 'utf8') };
  }
  return applyLandingStats(entryCache.raw, getLandingStats());
}

function sendEntryDocument(reply: FastifyReply, document: string, staticRoot: string, url: string) {
  reply.header('Cache-Control', 'no-store, max-age=0');
  if (document === FAQ_DOCUMENT) {
    const file = join(staticRoot, document);
    return reply
      .type('text/html; charset=utf-8')
      .send(applyLandingStats(readFileSync(file, 'utf8'), getLandingStats()));
  }
  if (document !== ENTRY_DOCUMENT) return reply.sendFile(document);
  const html = entryDocumentHtml(staticRoot);
  // B535: only the landing defers the application bundle; deep links keep it.
  const path = url.split('?')[0] ?? '';
  const landing = path === '/' || path === '/index.html';
  return reply
    .type('text/html; charset=utf-8')
    .send(landing ? deferEntryScript(html) : stripPageHints(html));
}

/**
 * Which prerendered document answers a deep link. Only surfaces that actually
 * have their own first paint are listed; anything else keeps the workspace
 * document, and a missing file falls back to it rather than 404ing a route
 * that used to work.
 */
function entryDocumentFor(url: string, staticRoot: string): string {
  const path = url.split('?')[0] ?? '';
  if (path === '/admin' || path.startsWith('/admin/')) {
    if (existsSync(join(staticRoot, ADMIN_DOCUMENT))) return ADMIN_DOCUMENT;
  }
  const authDocument = AUTH_DOCUMENTS[path.replace(/\/$/u, '')];
  if (authDocument && existsSync(join(staticRoot, authDocument))) return authDocument;
  const helpDocument = HELP_DOCUMENTS[path.replace(/\/$/u, '')];
  if (helpDocument && existsSync(join(staticRoot, helpDocument))) return helpDocument;
  const legalSlug = legalSlugFromPath(path);
  if (legalSlug) {
    const document = `legal-${legalSlug}.html`;
    if (existsSync(join(staticRoot, document))) return document;
  }
  return ENTRY_DOCUMENT;
}

/**
 * Build output is not a route. `/assets/*` names a file this release either
 * published or did not, so a miss must say `404` and stop. Answering it with
 * the entry document handed the split-bundle loader an HTML page where a
 * bundle part belonged, and it dead-ended on `bad part length` (B168); the
 * same substitution broke root static files as INC-018.
 */
function isBuildAssetPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return path.startsWith('/assets/');
}

function hasValidation(error: unknown): error is { validation: unknown[] } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'validation' in error &&
    Array.isArray(error.validation)
  );
}

function getErrorCode(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code;
  }
  return undefined;
}

function getErrorStatusCode(error: unknown): number | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof error.statusCode === 'number'
  ) {
    return error.statusCode;
  }
  return undefined;
}

function mappedErrorDetails(error: unknown): Record<string, unknown> | undefined {
  if (error instanceof ApplicationVersionConflictError) {
    return { currentVersion: error.currentVersion };
  }
  return undefined;
}

function sendMappedError(
  error: unknown,
  mapped: MappedError,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  return sendError(
    reply,
    request,
    mapped.status,
    mapped.code,
    mapped.message,
    false,
    undefined,
    mappedErrorDetails(error),
  );
}

function providerMessage(code: CoachProviderError['code']): string {
  switch (code) {
    case 'provider_rate_limited':
      return 'Ответ сохранён. Модель временно достигла лимита — повторите этот ход позже.';
    case 'provider_budget_exhausted':
      return 'Ответ сохранён. Бюджет приватной модели исчерпан; администратору нужно пополнить лимит.';
    case 'provider_timeout':
      return 'Ответ сохранён. Модель не ответила вовремя — повторите этот ход.';
    case 'provider_output_invalid':
      return 'Ответ сохранён. Модель вернула неполную структуру — повторите этот ход.';
    case 'provider_unavailable':
      return 'Ответ сохранён. Модель временно недоступна — повторите этот ход позже.';
  }
}

interface MappedError {
  match(error: unknown): boolean;
  status: number;
  code: string;
  message: string;
}

const mappedErrors: MappedError[] = [
  {
    match: (e) =>
      e instanceof CandidateStoreConflictError || e instanceof CareerCommandConflictError,
    status: 409,
    code: 'candidate_state_conflict',
    message: 'Состояние кандидата изменилось. Обновите данные и повторите действие.',
  },
  {
    match: (e) => e instanceof CareerCommandApprovalError,
    status: 409,
    code: 'career_command_approval_invalid',
    message: 'Подтверждение не совпадает с командой или уже истекло.',
  },
  {
    match: (e) => e instanceof CareerCommandNotFoundError,
    status: 404,
    code: 'career_command_not_found',
    message: 'Карьерная команда не найдена.',
  },
  {
    match: (e) => e instanceof CandidateNotFoundError,
    status: 404,
    code: 'candidate_not_found',
    message: 'Профиль кандидата не найден.',
  },
  {
    // B251, S1: карточка открыта на двух устройствах, `expectedVersion` устарел.
    match: (e) => e instanceof ApplicationVersionConflictError,
    status: 409,
    code: 'application_version_conflict',
    message: 'Карточка отклика изменилась. Обновите данные и повторите действие.',
  },
  {
    match: (e) => e instanceof ApplicationNotFoundError,
    status: 404,
    code: 'application_not_found',
    message: 'Отклик не найден.',
  },
  {
    match: (e) => e instanceof CandidateDocumentNotFoundError,
    status: 404,
    code: 'document_not_found',
    message: 'Документ не найден.',
  },
];

/** B810: что видит вошедший формой или по ссылке после запроса на удаление. */
function respondDeletionRequested(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply | null {
  if (!(error instanceof AuthAccountDeletionRequestedError)) return null;
  const day = new Date(error.purgeAfter).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
  });
  return sendError(
    reply,
    request,
    403,
    'account_deletion_requested',
    `Вы запросили удаление данных: вход закрыт, ${day} они сотрутся. Чтобы вернуть аккаунт, напишите на privacy@openqareer.com.`,
    false,
  );
}

function respondKnownError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply | null {
  if (error instanceof ZodError || hasValidation(error)) {
    return sendError(
      reply,
      request,
      422,
      'validation_failed',
      'Проверьте формат и длину переданных данных.',
      false,
    );
  }
  if (error instanceof CoachProviderError) {
    request.log.warn(
      {
        providerCode: error.code,
        providerDiagnostic: error.diagnostic,
        careerRole: error.role,
      },
      'coach-provider-request-failed',
    );
    return sendError(
      reply,
      request,
      error.statusCode,
      error.code,
      providerMessage(error.code),
      error.retryable,
    );
  }
  const mapped = mappedErrors.find((entry) => entry.match(error));
  if (mapped) return sendMappedError(error, mapped, request, reply);
  if (error instanceof CareerCommandPolicyError) {
    return sendError(
      reply,
      request,
      error.code === 'invalid_approval' ? 409 : 422,
      `career_command_${error.code}`,
      'Предложение не прошло серверную policy-проверку.',
      false,
    );
  }
  return null;
}

const VACANCY_MATCH_RETRY_SECONDS = 5;

/** PRB-041: with no snapshot to fall back on the reader is asked to repeat, not told of a fault. */
function askToRepeatMatch(
  error: VacancyMatchUnavailable,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  request.log.warn(
    { reason: error.message, waitedMs: error.waitedMs, pendingReads: error.pendingReads },
    'vacancy-match-unavailable',
  );
  reply.header('retry-after', VACANCY_MATCH_RETRY_SECONDS);
  return sendError(
    reply,
    request,
    503,
    'vacancy_match_busy',
    'Подбор вакансий сейчас считается. Повторите через несколько секунд.',
    true,
  );
}

export { isSqliteBusy };

function sendStorageBusy(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  // База занята обслуживателем дольше busy_timeout (PRB-043): это не поломка,
  // а очередь на запись — кандидату честно называем причину и просим
  // повторить через секунды, а не «позже».
  // PRB-041: 503 за 237 мс — это не ожидание busy_timeout; без стека путь не назвать.
  request.log.warn(
    {
      errorCode: getErrorCode(error),
      errcode: (error as Error & { errcode?: number }).errcode,
      ...errorDiagnostics(error),
    },
    'request-waited-out-db-lock',
  );
  return sendError(
    reply,
    request,
    503,
    'storage_busy',
    'Хранилище занято обновлением вакансий. Повторите через несколько секунд.',
    true,
  );
}

function handleRouteError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  const known =
    respondDeletionRequested(error, request, reply) ?? respondKnownError(error, request, reply);
  if (known) return known;

  if (getErrorStatusCode(error) === 429) {
    // Срок берём у самого лимитера: окна маршрутов разные (15 минут на входе,
    // час на сбросе пароля), а прежняя константа «через минуту» звала повторять
    // раньше конца окна и получать тот же отказ (PRB-015).
    return sendError(
      reply,
      request,
      429,
      'rate_limit_exceeded',
      rateLimitMessage(retryAfterSeconds(reply.getHeader('retry-after'))),
      true,
    );
  }

  if (getErrorStatusCode(error) === 413) {
    return sendPayloadTooLarge(request, reply);
  }

  if (isSqliteBusy(error)) return sendStorageBusy(error, request, reply);
  if (error instanceof VacancyMatchUnavailable) return askToRepeatMatch(error, request, reply);
  request.log.error(
    {
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorCode: getErrorCode(error),
      ...errorDiagnostics(error),
    },
    'request-failed',
  );
  return sendError(
    reply,
    request,
    500,
    'internal_error',
    'Сервис не завершил запрос. Повторите попытку позже.',
    true,
  );
}

function sendPayloadTooLarge(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return sendError(
    reply,
    request,
    413,
    'payload_too_large',
    'Размер запроса превышает допустимый предел.',
    false,
  );
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => handleRouteError(error, request, reply));
}

/** Deep links get their surface's prerendered document; unknown API and asset paths get 404. */
function registerEntryFallback(app: FastifyInstance, config: ServerConfig): void {
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) {
      return sendError(reply, request, 404, 'route_not_found', 'Такого API-маршрута нет.', false);
    }
    if (isBuildAssetPath(request.url)) {
      return sendError(
        reply,
        request,
        404,
        'asset_not_found',
        'Такого файла в этом релизе нет.',
        false,
      );
    }
    // HEAD answers like GET (Node drops the body): crawlers and link checkers
    // probe pages with HEAD, and the landing left the static plugin in B535.
    if (request.method === 'GET' || request.method === 'HEAD') {
      // Each surface has its own prerendered first paint. Serving the
      // workspace document on `/admin` left administrators looking at the
      // candidate cabinet for seconds while the bundle arrived (B089).
      const path = request.url.split('?')[0] ?? '';
      if (!isClientRoute(path) && existsSync(join(config.staticRoot, NOT_FOUND_DOCUMENT))) {
        reply.code(404);
        return sendEntryDocument(reply, NOT_FOUND_DOCUMENT, config.staticRoot, request.url);
      }
      return sendEntryDocument(
        reply,
        entryDocumentFor(request.url, config.staticRoot),
        config.staticRoot,
        request.url,
      );
    }
    return sendError(reply, request, 404, 'route_not_found', 'Такого маршрута нет.', false);
  });
}

function registerLegacyRedirects(app: FastifyInstance): void {
  app.get('/tools/country-fit', (request, reply) => {
    const qIndex = request.url.indexOf('?');
    const query = qIndex >= 0 ? request.url.slice(qIndex) : '';
    return reply.redirect(`/tools/salary-calculator${query}`, 301);
  });
}

export async function registerStaticDelivery(
  app: FastifyInstance,
  config: ServerConfig,
  serveStatic: boolean,
  signedIn?: (request: FastifyRequest) => boolean,
  readAuthorPhoto?: AuthorPhotoReader,
): Promise<void> {
  if (serveStatic) {
    registerLegacyRedirects(app);
    registerAeoRoutes(app);
    registerSalaryMarketRoutes(app, config);
    registerInterviewQuestionRoutes(app, { ...config, signedIn });
    registerGuideRoutes(app, config);
    registerBlogRoutes(app, config);
    registerAuthorRoutes(app, { readPhoto: readAuthorPhoto });
    registerMarketReportRoutes(app, config);
    await app.register(fastifyStatic, {
      root: config.staticRoot,
      wildcard: false,
      // Sitemaps are generated in the maintenance process. Exclude the index
      // and child directory so files left in `dist` cannot shadow live routes.
      globIgnore: [
        'server.mjs',
        'health',
        'sitemap.xml',
        'sitemaps/**',
        'llms.txt',
        'llms-full.txt',
        'salary-market.html',
        // Carries pool tokens: only /faq answers it, with the numbers filled in.
        FAQ_DOCUMENT,
        ENTRY_DOCUMENT,
      ],
      etag: false,
      lastModified: false,
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        reply.header(
          'Cache-Control',
          // Documents change with every release; only hashed assets are immutable.
          filePath.endsWith('.html')
            ? 'no-store, max-age=0'
            : 'public, max-age=31536000, immutable',
        );
      },
      allowedPath: (pathName) => pathName !== '/server.mjs' && pathName !== '/health',
    });

    registerEntryFallback(app, config);
  } else {
    app.setNotFoundHandler((request, reply) =>
      sendError(reply, request, 404, 'route_not_found', 'Такого API-маршрута нет.', false),
    );
  }
}
