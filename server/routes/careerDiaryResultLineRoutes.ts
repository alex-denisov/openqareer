import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GOAL_TRANSFER_LINE_MAX } from '../../shared/careerDiaryCards';
import type { CareerDiaryWorkplace } from '../../shared/careerDiary';
import { hasEmployerFigures } from '../../shared/employerFigures';
import type { CandidateStore } from '../data/candidateStore';
import { CandidateStoreConflictError } from '../data/sqliteCandidateStore';
import { sendError, withDeps } from './helpers';

const BASE = '/api/v1/candidate/career-diary';

const lineSchema = z
  .object({ line: z.string().trim().min(1).max(GOAL_TRANSFER_LINE_MAX) })
  .strict();

export interface ResultLineDeps {
  readonly candidateStore: Pick<
    CandidateStore,
    'addManualExperienceFact' | 'getSnapshot' | 'profileChangeLog'
  >;
  readonly candidateId: (request: FastifyRequest, reply: FastifyReply) => string | null;
  readonly workplaceId: (request: FastifyRequest, reply: FastifyReply) => string | null;
  readonly workplaceOf: (candidate: string, workplaceId: string) => CareerDiaryWorkplace | null;
  /** Запомнить строку s03d: профиль помечает её «с ваших слов». */
  readonly remember: (candidate: string, workplaceId: string, memoryId: string) => void;
  /** Все строки s03d кандидата. */
  readonly ownLines: (candidate: string) => readonly string[];
  readonly rateLimit: object;
}

const refuse = (
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  text: string,
) => sendError(reply, request, status, code, text, false);

/** Место работы в профиле: связанное с дневником, иначе текущее. */
function experienceOf(
  deps: ResultLineDeps,
  candidate: string,
  workplace: CareerDiaryWorkplace,
): string | null {
  const experience = deps.candidateStore.getSnapshot(candidate).resume?.draft?.experience ?? [];
  const linked = experience.find((entry) => entry.id === workplace.sourceExperienceId);
  return (linked ?? experience.find((entry) => entry.current))?.id ?? null;
}

/** Строка под местом работы и запись в журнале правок; `false` — место работы изменилось. */
function writeLine(
  deps: ResultLineDeps,
  candidate: string,
  memoryId: string,
  line: string,
  experienceId: string,
): boolean {
  const before = deps.candidateStore.getSnapshot(candidate).resume?.draft;
  try {
    deps.candidateStore.addManualExperienceFact(candidate, memoryId, line, experienceId);
  } catch (error) {
    if (!(error instanceof CandidateStoreConflictError)) throw error;
    return false;
  }
  const after = deps.candidateStore.getSnapshot(candidate).resume?.draft;
  if (after)
    deps.candidateStore.profileChangeLog.recordDraftChanges(candidate, before, after, 'candidate');
  return true;
}

const REFUSALS = {
  empty: [400, 'invalid_request', 'Напишите результат.'],
  figures: [422, 'employer_figures', 'Уберите из строки внутренние цифры работодателя.'],
  missing: [404, 'career_diary_record_not_found', 'Место работы не найдено.'],
  noExperience: [
    409,
    'career_diary_experience_missing',
    'Добавьте текущее место работы в профиль.',
  ],
  changed: [
    409,
    'career_diary_experience_missing',
    'Место работы в профиле изменилось. Обновите страницу.',
  ],
} as const satisfies Record<string, readonly [number, string, string]>;

type Refusal = keyof typeof REFUSALS;

/** Строка и место работы профиля для неё; иначе причина отказа. */
function resolve(
  deps: ResultLineDeps,
  candidate: string,
  workplaceId: string,
  body: unknown,
): { readonly line: string; readonly experienceId: string } | Refusal {
  const parsed = lineSchema.safeParse(body);
  if (!parsed.success) return 'empty';
  if (hasEmployerFigures(parsed.data.line)) return 'figures';
  const workplace = deps.workplaceOf(candidate, workplaceId);
  if (!workplace) return 'missing';
  const experienceId = experienceOf(deps, candidate, workplace);
  return experienceId ? { line: parsed.data.line, experienceId } : 'noExperience';
}

async function addLine(deps: ResultLineDeps, request: FastifyRequest, reply: FastifyReply) {
  const candidate = deps.candidateId(request, reply);
  if (!candidate) return undefined;
  const workplaceId = deps.workplaceId(request, reply);
  if (!workplaceId) return undefined;
  const target = resolve(deps, candidate, workplaceId, request.body);
  const memoryId = randomUUID();
  const outcome: Refusal | null =
    typeof target === 'string'
      ? target
      : writeLine(deps, candidate, memoryId, target.line, target.experienceId)
        ? null
        : 'changed';
  if (outcome || typeof target === 'string') {
    const [status, code, text] = REFUSALS[outcome ?? 'changed'];
    return refuse(reply, request, status, code, text);
  }
  deps.remember(candidate, workplaceId, memoryId);
  return {
    data: { experienceId: target.experienceId, memoryId, line: target.line },
    meta: { requestId: request.id },
  };
}

async function listLines(deps: ResultLineDeps, request: FastifyRequest, reply: FastifyReply) {
  const candidate = deps.candidateId(request, reply);
  if (!candidate) return undefined;
  return { data: { memoryIds: deps.ownLines(candidate) }, meta: { requestId: request.id } };
}

/** s03d «В профиль: результат»: строка кандидата под текущим местом работы, со слов кандидата. */
export function registerCareerDiaryResultLineRoutes(
  app: FastifyInstance,
  deps: ResultLineDeps,
): void {
  app.get(`${BASE}/result-lines`, withDeps(deps, listLines));
  app.post(`${BASE}/workplaces/:workplaceId/result-line`, deps.rateLimit, withDeps(deps, addLine));
}
