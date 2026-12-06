import type { FastifyInstance } from 'fastify';
import type { RouteDeps } from './deps';
import { retryOnSqliteBusy } from '../data/sqliteBusyRetry';
import { authenticateCandidate, hasSafeMutationOrigin, csrfError, sendError } from './helpers';
import { readVacancyFitTarget, vacancyFitContext } from './vacancyFitContext';
import { admitFitCalculation, sendFitRefusal } from './fitCalculationGate';
import { vacancyFitCitedView } from './vacancyFitCitedView';

/** Единица не вернулась (база занята): запись в журнал запроса, чтобы квота не терялась молча. */
function warnIfNotReleased(request: { log: { warn(fields: object, message: string): void } }, released: boolean): void {
  if (!released) request.log.warn({ guard: 'release_failed' }, 'fit-unit-not-released');
}

export async function registerVacancyFitRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.route({
    method: ['GET', 'POST'], url: '/api/v1/candidate/vacancies/:id/fit',
    handler: async (request, reply) => {
      if (request.method === 'POST' && !hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
      const candidate = authenticateCandidate(request, reply, deps.candidateStore, deps.authService, deps.config);
      if (!candidate) return undefined;
      const id = (request.params as { id: string }).id;
      if (id.length > 200) return sendError(reply, request, 400, 'invalid_vacancy_id', 'Проверьте вакансию.', false);
      const target = readVacancyFitTarget(deps, id);
      if (!target) return sendError(reply, request, 404, 'vacancy_not_found', 'Вакансия не найдена.', false);
      const runtime = deps.vacancyMechanics;
      if (!runtime) return sendError(reply, request, 503, 'fit_unavailable', 'Расчёт пока недоступен.', true);
      const input = vacancyFitContext(deps, candidate.id, target, []);
      reply.header('Cache-Control', 'private, no-store');
      const view = runtime.view(input);
      if (request.method === 'POST' && !['ready', 'no_description', 'no_requirements'].includes(view.state)) {
        const versionBump = view.state === 'refreshing' && (runtime.hasPreviousVersionResult?.(input) ?? false);
        const { refusal, ticket } = admitFitCalculation(deps, candidate.id, input, view.state, versionBump);
        if (refusal) return sendFitRefusal(reply, request, refusal);
        const queued = await retryOnSqliteBusy(() => runtime.enqueue(input)).then(
          (result) => {
            if (result.status === 'failed') warnIfNotReleased(request, ticket.release());
            return result;
          },
          (error: unknown) => {
            // Единица возвращается один раз — после того, как повторы при занятой базе исчерпаны.
            warnIfNotReleased(request, ticket.release());
            throw error;
          },
        );
        return reply.code(202).send({ data: { ...runtime.view(input), state: queued.status === 'failed' ? 'failed' : 'processing' } });
      }
      return { data: await vacancyFitCitedView(deps, reply, candidate.id, view) };
    },
  });
}
