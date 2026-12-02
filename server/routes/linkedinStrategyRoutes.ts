import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { EMPTY_STRATEGY, type LinkedinStrategy } from '../../shared/linkedinStrategy';
import { strategySchema } from '../domain/linkedinStrategy';
import type { CandidateDraftRouteDeps } from './candidateDraftRoutes';
import { authenticateCandidate, csrfError, hasSafeMutationOrigin, sendError } from './helpers';

const ROUTE = '/api/v1/candidate/linkedin/strategy';

export function installStrategySchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS candidate_linkedin_strategy (
      candidate_id TEXT PRIMARY KEY,
      strategy_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
  `);
  const hasCandidates = database
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'candidates'")
    .get();
  if (hasCandidates)
    database.exec(`
    CREATE TRIGGER IF NOT EXISTS candidate_linkedin_strategy_delete_candidate
      AFTER DELETE ON candidates
      BEGIN DELETE FROM candidate_linkedin_strategy WHERE candidate_id = OLD.id; END;
  `);
}

/** Сохранённая стратегия кандидата; `null`, пока он её не задавал. */
export function readStrategy(
  database: DatabaseSync | null,
  candidateId: string,
): LinkedinStrategy | null {
  if (!database) return null;
  try {
    const row = database
      .prepare('SELECT strategy_json FROM candidate_linkedin_strategy WHERE candidate_id = ?')
      .get(candidateId) as { strategy_json: string } | undefined;
    if (!row) return null;
    const parsed = strategySchema.safeParse(JSON.parse(row.strategy_json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function registerRead(
  app: FastifyInstance,
  deps: CandidateDraftRouteDeps,
  database: DatabaseSync | null,
) {
  app.get(ROUTE, async (request, reply) => {
    const candidate = authenticateCandidate(
      request,
      reply,
      deps.candidateStore,
      deps.authService,
      deps.config,
    );
    if (!candidate) return;
    return reply.send({ data: readStrategy(database, candidate.id) ?? EMPTY_STRATEGY });
  });
}

function registerWrite(
  app: FastifyInstance,
  deps: CandidateDraftRouteDeps,
  database: DatabaseSync | null,
) {
  app.put(ROUTE, async (request, reply) => {
    if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
    const candidate = authenticateCandidate(
      request,
      reply,
      deps.candidateStore,
      deps.authService,
      deps.config,
    );
    if (!candidate) return;
    const parsed = strategySchema.safeParse(request.body);
    if (!parsed.success)
      return sendError(
        reply,
        request,
        400,
        'invalid_strategy',
        'Проверьте стратегию: от 3 до 5 тем, частота — раз в неделю или раз в 2 недели.',
        false,
      );
    if (!database)
      return sendError(
        reply,
        request,
        503,
        'strategy_unavailable',
        'Не удалось сохранить стратегию. Попробуйте позже.',
        true,
      );
    database
      .prepare(
        `INSERT INTO candidate_linkedin_strategy(candidate_id, strategy_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(candidate_id) DO UPDATE SET strategy_json = excluded.strategy_json, updated_at = excluded.updated_at`,
      )
      .run(candidate.id, JSON.stringify(parsed.data), new Date().toISOString());
    return reply.send({ data: parsed.data });
  });
}

/** B820: «Стратегия» ИИ-постов хранится на сервере; публикует по-прежнему сам кандидат. */
export function registerLinkedinStrategyRoutes(
  app: FastifyInstance,
  deps: CandidateDraftRouteDeps,
  database: DatabaseSync | null,
): void {
  registerRead(app, deps, database);
  registerWrite(app, deps, database);
}
