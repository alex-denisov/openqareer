import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SqliteSectionHintsRepository } from '../candidate/sqliteSectionHintsRepository';
import { applySqliteBusyTimeout } from '../data/sqliteBusyTimeout';
import { isHintSection, type SectionHintsState } from '../../shared/sectionHints';
import { requireCabinetB640 } from './cabinetB640Flag';
import type { RouteDeps } from './deps';
import { csrfError, hasSafeMutationOrigin, sendError, withDeps } from './helpers';

/**
 * B594: подсказки разделов кабинета B640. Флаг «показано» живёт на сервере, чтобы
 * веб и .app совпадали. Без флага B640 адреса отвечают как несуществующие.
 */
type BoundDeps = RouteDeps & { readonly hints: SqliteSectionHintsRepository };
type Handler = (deps: BoundDeps, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function candidateOf(deps: BoundDeps, request: FastifyRequest, reply: FastifyReply) {
  const principal = requireCabinetB640(request, reply, deps);
  if (!principal) return null;
  if (!principal.candidate) {
    sendError(reply, request, 401, 'unauthorized', 'Нужна действующая сессия кандидата.', false);
    return null;
  }
  return principal.candidate.id;
}

const getHints: Handler = async (deps, request, reply) => {
  const candidateId = candidateOf(deps, request, reply);
  if (!candidateId) return reply;
  const state: SectionHintsState = {
    shown: deps.hints.shown(candidateId),
    hasResponses: deps.hints.hasResponses(candidateId),
    interviewScheduled: deps.hints.interviewScheduled(candidateId, new Date().toISOString()),
  };
  return { data: state, meta: { requestId: request.id } };
};

const markShown: Handler = async (deps, request, reply) => {
  const candidateId = candidateOf(deps, request, reply);
  if (!candidateId) return reply;
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const { section } = request.params as { section?: string };
  if (!isHintSection(section))
    return sendError(reply, request, 404, 'hint_section_not_found', 'Такого раздела нет.', false);
  deps.hints.markShown(candidateId, section, new Date().toISOString());
  return { data: { shown: deps.hints.shown(candidateId) }, meta: { requestId: request.id } };
};

export function registerSectionHintsRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const database = new DatabaseSync(deps.config.databasePath);
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  applySqliteBusyTimeout(database);
  app.addHook('onClose', async () => database.close());
  const bound: BoundDeps = { ...deps, hints: new SqliteSectionHintsRepository(database) };
  const limit = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };
  app.get('/api/v1/candidate/section-hints', limit, withDeps(bound, getHints));
  app.post('/api/v1/candidate/section-hints/:section', limit, withDeps(bound, markShown));
}
