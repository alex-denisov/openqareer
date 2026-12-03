import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthPrincipal } from '../auth/authService';
import {
  detectLink,
  checkAdminUrl,
  type DetectedLink,
} from '../companyDirectory/curation/adminUrl';
import type { CompanyCuration } from '../companyDirectory/curation/companyCuration';
import {
  CurationError,
  type Actor,
  type CompanyPatch,
} from '../companyDirectory/curation/companyFields';
import type { NewLink } from '../companyDirectory/curation/linkEdits';
import type { LinkType } from '../companyDirectory/adminCompanies/companyLinks';
import { CheckRateLimiter, checkLinkNow } from '../companyDirectory/curation/linkCheck';
import { isAdminRole } from '../../shared/roleMatrix';
import { requireAdminMutation } from './adminAuth';
import { sendError, withDeps } from './helpers';
import type { RouteDeps } from './deps';
import {
  adminCompanyEditParamsSchema,
  adminCompanyKeyParamsSchema,
  adminCompanyLinkCreateSchema,
  adminCompanyLinkParamsSchema,
  adminCompanyLinkPatchSchema,
  adminCompanyPatchSchema,
  adminLinkCheckSchema,
  adminLinkReviewSchema,
  adminLinkReviewVerdictSchema,
} from './schemas';

/**
 * B817 stage 2: edits of a company and its links. Permission and CSRF as for
 * the rest of the pool admin; every edit goes to the admin journal.
 */
const HTTP_FOR: Readonly<Record<CurationError['code'], number>> = {
  not_found: 404,
  bad_request: 400,
  conflict: 409,
};

/** Career partners may hold the pool permission, but editing companies and candidate data is for administrators. */
function adminOnly(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): AuthPrincipal | null {
  const principal = requireAdminMutation(deps, request, reply);
  if (!principal) return null;
  if (!isAdminRole(principal.role)) {
    sendError(reply, request, 403, 'forbidden', 'Недостаточно прав для этого действия.', false);
    return null;
  }
  return principal;
}

function curationOf(deps: RouteDeps): CompanyCuration | null {
  return deps.companyDirectoryRepo?.curation() ?? null;
}

export function actorOf(principal: AuthPrincipal): Actor {
  return { id: principal.userId, name: principal.username };
}

export function audit(
  deps: RouteDeps,
  principal: AuthPrincipal,
  action: string,
  companyKey: string,
  detail: Record<string, unknown>,
): void {
  deps.authService.recordAdminAction?.({
    actor: principal,
    action,
    subjectUsername: companyKey,
    detail: JSON.stringify(detail).slice(0, 1500),
  });
}

function safeHost(raw: string): string {
  try {
    return new URL(/^[a-z]+:/i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return '';
  }
}

export function fail(reply: FastifyReply, request: FastifyRequest, error: unknown): FastifyReply {
  if (error instanceof CurationError) {
    return sendError(reply, request, HTTP_FOR[error.code], error.code, error.message, false);
  }
  throw error;
}

export interface Ready {
  readonly principal: AuthPrincipal;
  readonly curation: CompanyCuration;
}

export function ready(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply): Ready | null {
  const principal = adminOnly(deps, request, reply);
  if (!principal) return null;
  const curation = curationOf(deps);
  if (!curation) {
    sendError(
      reply,
      request,
      503,
      'directory_unavailable',
      'Справочник компаний недоступен.',
      true,
    );
    return null;
  }
  return { principal, curation };
}

async function validatedWebsite(
  deps: RouteDeps,
  patch: CompanyPatch,
): Promise<{ error: string } | { patch: CompanyPatch }> {
  if (!patch.websiteUrl) return { patch };
  const checked = await checkAdminUrl(patch.websiteUrl, deps.hostResolver);
  return checked.ok
    ? { patch: { ...patch, websiteUrl: checked.url.href } }
    : { error: checked.reason };
}

async function handlePatch(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey } = adminCompanyKeyParamsSchema.parse(request.params ?? {});
  const parsed = adminCompanyPatchSchema.parse(request.body ?? {}) as CompanyPatch;
  const checked = await validatedWebsite(deps, parsed);
  if ('error' in checked) {
    return sendError(reply, request, 400, 'bad_request', checked.error, false, {
      websiteUrl: checked.error,
    });
  }
  const patch = checked.patch;
  try {
    const changes = ctx.curation.editFields(companyKey, patch, actorOf(ctx.principal));
    const rename = changes.find((c) => c.field === 'company_name');
    audit(deps, ctx.principal, 'company.edit', companyKey, {
      fields: changes.map((c) => c.field),
      ...(rename ? { renamedFrom: rename.before, renamedTo: rename.after } : {}),
    });
    return {
      data: { changed: changes.map((c) => ({ field: c.field, editId: c.editId })) },
      meta: { requestId: request.id },
    };
  } catch (error) {
    return fail(reply, request, error);
  }
}

interface LinkInput {
  readonly type: LinkType;
  readonly url: string;
  readonly polled: boolean;
  readonly comment: string | null;
}

async function toNewLink(deps: RouteDeps, input: LinkInput): Promise<NewLink | string> {
  const checked = await checkAdminUrl(input.url, deps.hostResolver);
  if (!checked.ok) return checked.reason;
  const detected: DetectedLink = detectLink(checked.url);
  if (input.type === 'ats' && !(detected.type === 'ats' && detected.boardId)) {
    return 'Не удалось распознать платформу найма по этому адресу.';
  }
  return {
    type: input.type,
    url: checked.url.href,
    detected,
    polled: input.polled,
    comment: input.comment,
  };
}

async function handleLinkAdd(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey } = adminCompanyKeyParamsSchema.parse(request.params ?? {});
  const body = adminCompanyLinkCreateSchema.parse(request.body ?? {});
  const link = await toNewLink(deps, { ...body, comment: body.comment ?? null });
  if (typeof link === 'string')
    return sendError(reply, request, 400, 'bad_request', link, false, { url: link });
  try {
    const ref = ctx.curation.addLink(companyKey, link, actorOf(ctx.principal));
    audit(deps, ctx.principal, 'company.link.add', companyKey, {
      type: link.type,
      url: link.url,
      polled: link.polled,
    });
    return reply.code(201).send({ data: ref, meta: { requestId: request.id } });
  } catch (error) {
    return fail(reply, request, error);
  }
}

async function handleLinkPatch(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey, placementId } = adminCompanyLinkParamsSchema.parse(request.params ?? {});
  const body = adminCompanyLinkPatchSchema.parse(request.body ?? {});
  const actor = actorOf(ctx.principal);
  try {
    if (body.url !== undefined) {
      const link = await toNewLink(deps, {
        type: body.type as LinkType,
        url: body.url,
        polled: body.polled ?? true,
        comment: body.comment ?? null,
      });
      if (typeof link === 'string')
        return sendError(reply, request, 400, 'bad_request', link, false, { url: link });
      const ref = ctx.curation.replaceLink(companyKey, placementId, link, actor);
      audit(deps, ctx.principal, 'company.link.replace', companyKey, {
        type: link.type,
        url: link.url,
      });
      return { data: ref, meta: { requestId: request.id } };
    }
    const editId = ctx.curation.setLink(
      companyKey,
      placementId,
      { polled: body.polled, comment: body.comment },
      actor,
    );
    audit(deps, ctx.principal, 'company.link.update', companyKey, {
      placementId,
      polled: body.polled,
    });
    return { data: { editId }, meta: { requestId: request.id } };
  } catch (error) {
    return fail(reply, request, error);
  }
}

async function handleLinkDelete(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey, placementId } = adminCompanyLinkParamsSchema.parse(request.params ?? {});
  try {
    const editId = ctx.curation.removeLink(companyKey, placementId, actorOf(ctx.principal));
    audit(deps, ctx.principal, 'company.link.remove', companyKey, { placementId });
    return { data: { editId }, meta: { requestId: request.id } };
  } catch (error) {
    return fail(reply, request, error);
  }
}

async function handleRevert(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey, editId } = adminCompanyEditParamsSchema.parse(request.params ?? {});
  try {
    ctx.curation.revert(companyKey, editId, actorOf(ctx.principal));
    audit(deps, ctx.principal, 'company.edit.revert', companyKey, { editId });
    return { data: { reverted: true }, meta: { requestId: request.id } };
  } catch (error) {
    return fail(reply, request, error);
  }
}

async function handleReviewRead(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey, placementId } = adminCompanyLinkParamsSchema.parse(request.params ?? {});
  try {
    return {
      data: ctx.curation.reviewOf(companyKey, placementId),
      meta: { requestId: request.id },
    };
  } catch (error) {
    return fail(reply, request, error);
  }
}

async function handleReviewHandOver(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey, placementId } = adminCompanyLinkParamsSchema.parse(request.params ?? {});
  const body = adminLinkReviewSchema.parse(request.body ?? {});
  try {
    ctx.curation.handOverForReview(companyKey, placementId, body.comment ?? null);
    audit(deps, ctx.principal, 'company.link.review', companyKey, { placementId });
    return {
      data: ctx.curation.reviewOf(companyKey, placementId),
      meta: { requestId: request.id },
    };
  } catch (error) {
    return fail(reply, request, error);
  }
}

async function handleReviewVerdict(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey, placementId } = adminCompanyLinkParamsSchema.parse(request.params ?? {});
  const body = adminLinkReviewVerdictSchema.parse(request.body ?? {});
  try {
    ctx.curation.answerReview(companyKey, placementId, body.verdict, body.comment ?? null);
    audit(deps, ctx.principal, 'company.link.review.answer', companyKey, {
      placementId,
      verdict: body.verdict,
    });
    return {
      data: ctx.curation.reviewOf(companyKey, placementId),
      meta: { requestId: request.id },
    };
  } catch (error) {
    return fail(reply, request, error);
  }
}

const checkLimiter = new CheckRateLimiter();
const MAX_PARALLEL_CHECKS = 2;
let checksRunning = 0;

/** «Проверить сейчас»: reads the address, writes nothing, works before the link is saved. */
async function handleLinkCheck(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = adminOnly(deps, request, reply);
  if (!principal) return;
  const body = adminLinkCheckSchema.parse(request.body ?? {});
  if (checksRunning >= MAX_PARALLEL_CHECKS || !checkLimiter.allow(principal.userId)) {
    return sendError(
      reply,
      request,
      429,
      'rate_limited',
      'Слишком много проверок подряд. Подождите минуту.',
      true,
    );
  }
  checksRunning += 1;
  try {
    const outcome = await checkLinkNow(body.url, body.type, { resolve: deps.hostResolver });
    if ('rejected' in outcome)
      return sendError(reply, request, 400, 'bad_request', outcome.rejected, false, {
        url: outcome.rejected,
      });
    audit(deps, principal, 'company.link.check', '', {
      host: safeHost(body.url),
      verdict: outcome.verdict,
    });
    return { data: outcome, meta: { requestId: request.id } };
  } finally {
    checksRunning -= 1;
  }
}

export function registerAdminCompanyEditRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const config = { rateLimit: { max: 30, timeWindow: '1 minute' } };
  const base = '/api/v1/admin/directory/companies/:companyKey';
  app.patch(base, { config }, withDeps(deps, handlePatch));
  app.post(`${base}/links`, { config }, withDeps(deps, handleLinkAdd));
  app.patch(`${base}/links/:placementId`, { config }, withDeps(deps, handleLinkPatch));
  app.delete(`${base}/links/:placementId`, { config }, withDeps(deps, handleLinkDelete));
  app.get(`${base}/links/:placementId/review`, { config }, withDeps(deps, handleReviewRead));
  app.post(`${base}/links/:placementId/review`, { config }, withDeps(deps, handleReviewHandOver));
  app.post(
    `${base}/links/:placementId/review/answer`,
    { config },
    withDeps(deps, handleReviewVerdict),
  );
  app.post('/api/v1/admin/directory/links/check', { config }, withDeps(deps, handleLinkCheck));
  app.post(`${base}/edits/:editId/revert`, { config }, withDeps(deps, handleRevert));
}
