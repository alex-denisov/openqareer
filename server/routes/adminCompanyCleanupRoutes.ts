import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { applySafe, countByKind, scanNames } from '../companyDirectory/curation/cleanupScan';
import {
  decideProposals,
  listProposals,
  refreshProposals,
} from '../companyDirectory/curation/cleanupProposals';
import { isAdminRole } from '../../shared/roleMatrix';
import { requireAdmin } from './adminAuth';
import { actorOf, audit, fail, ready } from './adminCompanyEditRoutes';
import { sendError, withDeps } from './helpers';
import type { RouteDeps } from './deps';
import {
  adminCleanupApplySchema,
  adminCleanupRefreshSchema,
  adminCleanupReportQuerySchema,
  adminCompanyKeyParamsSchema,
  adminCompanyMergeSchema,
  adminProposalDecideSchema,
  adminProposalListQuerySchema,
} from './schemas';

/**
 * B817 stage 3: the name clean-up and duplicate merge, for administrators only.
 * The report only reads. Writing happens through «apply» (explicit confirm, small
 * portions, the edit layer) and through the admin's decisions on proposals.
 */
/** One request reads at most this many directory rows: the page loop is the admin's, not the server's. */
const HTTP_SCAN_MAX = 2000;

/** Reads need no CSRF origin (a GET carries none), but still the administrator role. */
function readyRead(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply): boolean {
  const principal = requireAdmin(deps, request, reply);
  if (!principal) return false;
  if (isAdminRole(principal.role)) return true;
  sendError(reply, request, 403, 'forbidden', 'Недостаточно прав для этого действия.', false);
  return false;
}

function handleReport(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!readyRead(deps, request, reply)) return;
  const query = adminCleanupReportQuerySchema.parse(request.query ?? {});
  const db = deps.companyDirectoryRepo!.cleanupDatabase();
  const page = scanNames(db, {
    afterKey: query.afterKey,
    limit: query.countOnly ? HTTP_SCAN_MAX : query.limit,
    scanMax: HTTP_SCAN_MAX,
    ...(query.kind ? { kinds: [query.kind] } : {}),
  });
  return {
    data: {
      ...page,
      items: query.countOnly ? [] : page.items,
      counts: countByKind(page.items),
      written: false,
    },
    meta: { requestId: request.id },
  };
}

function handleApplySafe(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const body = adminCleanupApplySchema.parse(request.body ?? {});
  const db = deps.companyDirectoryRepo!.cleanupDatabase();
  const result = applySafe(db, ctx.curation, {
    afterKey: body.afterKey,
    limit: body.limit,
  });
  audit(deps, ctx.principal, 'company.cleanup.apply', '', {
    applied: result.applied,
    failed: result.failed,
  });
  return { data: result, meta: { requestId: request.id } };
}

function handleRefresh(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const body = adminCleanupRefreshSchema.parse(request.body ?? {});
  const db = deps.companyDirectoryRepo!.cleanupDatabase();
  return {
    data: refreshProposals(db, body.afterKey, Date.now()),
    meta: { requestId: request.id },
  };
}

function handleProposals(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!readyRead(deps, request, reply)) return;
  const query = adminProposalListQuerySchema.parse(request.query ?? {});
  const db = deps.companyDirectoryRepo!.cleanupDatabase();
  return {
    data: listProposals(db, {
      offset: query.offset,
      limit: query.limit,
      ...(query.kind ? { kind: query.kind } : {}),
    }),
    meta: { requestId: request.id },
  };
}

function handleDecide(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const body = adminProposalDecideSchema.parse(request.body ?? {});
  const db = deps.companyDirectoryRepo!.cleanupDatabase();
  try {
    const results = decideProposals(
      db,
      ctx.curation,
      body.ids,
      body.decision,
      actorOf(ctx.principal),
      Date.now(),
    );
    audit(deps, ctx.principal, 'company.cleanup.decide', '', {
      decision: body.decision,
      count: body.ids.length,
    });
    return { data: { results }, meta: { requestId: request.id } };
  } catch (error) {
    return fail(reply, request, error);
  }
}

function handleMerge(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = ready(deps, request, reply);
  if (!ctx) return;
  const { companyKey } = adminCompanyKeyParamsSchema.parse(request.params ?? {});
  const body = adminCompanyMergeSchema.parse(request.body ?? {});
  try {
    const { editId } = ctx.curation.merge(companyKey, body.intoKey, actorOf(ctx.principal));
    audit(deps, ctx.principal, 'company.merge', companyKey, { into: body.intoKey });
    return { data: { editId }, meta: { requestId: request.id } };
  } catch (error) {
    return fail(reply, request, error);
  }
}

export function registerAdminCompanyCleanupRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const config = { rateLimit: { max: 60, timeWindow: '1 minute' } };
  const base = '/api/v1/admin/directory';
  const guard =
    <T>(handler: (d: RouteDeps, q: FastifyRequest, r: FastifyReply) => T) =>
    (d: RouteDeps, q: FastifyRequest, r: FastifyReply) => {
      if (!d.companyDirectoryRepo)
        return sendError(
          r,
          q,
          503,
          'directory_unavailable',
          'Справочник компаний недоступен.',
          true,
        );
      return handler(d, q, r);
    };
  app.get(`${base}/cleanup/report`, { config }, withDeps(deps, guard(handleReport)));
  app.post(`${base}/cleanup/apply-safe`, { config }, withDeps(deps, guard(handleApplySafe)));
  app.post(`${base}/cleanup/proposals/refresh`, { config }, withDeps(deps, guard(handleRefresh)));
  app.get(`${base}/cleanup/proposals`, { config }, withDeps(deps, guard(handleProposals)));
  app.post(`${base}/cleanup/proposals/decide`, { config }, withDeps(deps, guard(handleDecide)));
  app.post(`${base}/companies/:companyKey/merge`, { config }, withDeps(deps, guard(handleMerge)));
}
