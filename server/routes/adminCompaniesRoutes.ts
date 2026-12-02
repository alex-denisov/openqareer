import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireAdmin } from './adminAuth';
import { sendError, withDeps } from './helpers';
import type { RouteDeps } from './deps';
import { adminCompaniesQuerySchema, adminCompanyKeyParamsSchema } from './schemas';

/**
 * B817 stage 1: admin company list (precomputed summary, filters, cursor) and
 * a company card with its links and their states. Read-only.
 */
async function handleList(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!requireAdmin(deps, request, reply)) return;
  if (!deps.companyDirectoryRepo) {
    return sendError(
      reply,
      request,
      503,
      'directory_unavailable',
      'Справочник компаний недоступен.',
      true,
    );
  }
  const query = adminCompaniesQuerySchema.parse(request.query ?? {});
  try {
    const list = deps.companyDirectoryRepo.companyAdminList();
    const page = await list.list(query);
    const freshness = query.cursor ? null : await list.freshness();
    return { data: { ...page, freshness }, meta: { requestId: request.id } };
  } catch (error) {
    if (error instanceof Error && error.message === 'invalid_cursor') {
      return sendError(reply, request, 400, 'bad_request', 'Некорректный курсор.', false);
    }
    throw error;
  }
}

async function handleCard(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  if (!requireAdmin(deps, request, reply)) return;
  if (!deps.companyDirectoryRepo) {
    return sendError(
      reply,
      request,
      503,
      'directory_unavailable',
      'Справочник компаний недоступен.',
      true,
    );
  }
  const { companyKey } = adminCompanyKeyParamsSchema.parse(request.params ?? {});
  const card = deps.companyDirectoryRepo.companyAdminCard().read(companyKey);
  if (!card) return sendError(reply, request, 404, 'not_found', 'Компания не найдена.', false);
  return { data: card, meta: { requestId: request.id } };
}

export function registerAdminCompaniesRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const config = { rateLimit: { max: 60, timeWindow: '1 minute' } };
  app.get('/api/v1/admin/directory/companies', { config }, withDeps(deps, handleList));
  app.get('/api/v1/admin/directory/companies/:companyKey', { config }, withDeps(deps, handleCard));
}
