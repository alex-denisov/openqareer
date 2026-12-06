import { refreshDialogSummary } from './coachDialogSummaryRefresh';
import { guardRoleRejection } from './campaignRoleGuard';
import { withoutWriteClaims } from '../domain/factCorrection';
import { withoutWishRequest } from '../domain/resumeEditReply';
import { correctionCards } from '../domain/factCorrectionProposals';
import { resumeEditRequest, type ResumeEditRequest } from '../domain/resumeEditRequest';
import { prepareReword } from './factRewordRoutes';
import { registerRoleSkillDemandRoutes } from './roleSkillDemandRoutes';
import { withSalaryFloorProposal } from '../domain/careerConditionClaim';
import { selectionClaimsHold, withoutBrokenClaims } from '../coach/selectionClaims';
import { readCoachSelection } from './coachSelectionContext';
import { buildCoachCareerContext } from './coachCareerContext';
import { adaptationContextFromInput, decorateAdaptationResult, labelAdaptationMessage, scopeAdaptationKnowledge, registerAdaptationCoachRoutes } from './adaptationCoach';
import { extractCandidateFacts, type ExtractedFacts } from '../coach/candidateFactExtractor';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { STAGE_TO_PHASE, type CoachTurnInput, type MarketObservation } from '../domain/coach';
import { checkGeneratedTextFacts } from '../domain/generatedTextFactGate';
import { selectCoachPhase } from '../orchestration/coachPhaseRouter';
import { CoachProviderError, type CoachProvider } from '../providers/coachProvider';
import { isFinishedReply, preferFinishedReply } from '../providers/coachReplyShape';
import { COACH_TURN_BUDGET_MS } from '../providers/stageTimeout';
import type { CandidateStore } from '../data/candidateStore';
import type { HhVacancySample } from '../connectors/hhVacancySearch';
import type { RouteDeps } from './deps';
import {
  authenticateCandidate,
  csrfError,
  hasSafeMutationOrigin,
  candidatePlan,
  sendError,
  withDeps,
} from './helpers';
import { registerCoachResultRoute } from './coachResultRoute';
import { gateConsultationTurn, withConsultationMeta } from './consultationGate';
import { recordNotificationFromSource } from './notificationRepositoryAccess';
import { registerRoleSkillAssessmentRoutes } from './roleSkillAssessmentRoutes';
import { coachTurnRequestSchema, coachProposalRejectRequestSchema } from './schemas';
import { buildCoachSubjectContext, withLetterDraft } from './coachSubjectContext';
import { starStoriesForTurn } from './coachStarStoryContext';
import { loadFacts } from './starStoryRoutes';
import {
  evaluateSkillQuiz,
  buildSkillVerificationFact,
  createSkillVerificationProposal,
} from '../../src/services/hhSkillQuizzes';
import { runTurnAnalysis } from './coachTurnAnalysis';
import { turnStreamHub, turnStreamId } from './coachTurnStreamHub';
import { registerCoachTurnStreamRoute } from './coachTurnStreamRoute';
import { turnHasAnalysis } from '../orchestration/careerOrchestrator';

const activeTurns = new WeakMap<RouteDeps, Set<string>>();

type Handler = (deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function marketObservationsFrom(sample: HhVacancySample) {
  return sample.items.map((item) => ({
    ref: `market:hh:${item.id}`,
    source: sample.source,
    title: item.title,
    company: item.company,
    location: item.location,
    sourceUrl: item.sourceUrl,
    observedAt: sample.fetchedAt,
  }));
}

function nextCoachPhase(
  snapshot: ReturnType<CandidateStore['getSnapshot']>,
  content: string,
): ReturnType<typeof selectCoachPhase> {
  const latestCompleted = [...snapshot.turns]
    .reverse()
    .find((turn) => turn.status === 'completed' && turn.result);
  return selectCoachPhase({
    content,
    previousPhase: latestCompleted?.result?.phase ?? null,
  });
}

function providerResponse(
  request: FastifyRequest,
  output: Awaited<ReturnType<CoachProvider['createTurn']>>,
) {
  if ((request.query as { delivery?: string }).delivery === 'receipt') {
    return { data: { status: 'completed', idempotencyKey: request.headers['idempotency-key'] } };
  }
  return {
    data: output.result,
    meta: {
      requestId: request.id,
      provider: output.provider,
      model: output.model,
      responseId: output.responseId,
      usage: output.usage,
      routing: output.routing,
    },
  };
}

function failureReason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

/**
 * 29.10: api.hh.ru закрыл анонимный поиск (403 для всех), и ход с выбранной
 * ролью падал целиком. Теперь рынок — живой срез, затем собственный обход hh,
 * затем ответ без рыночных наблюдений; каждая ступень, что не дала среза, видна в логе.
 */
async function fetchMarketObservations(
  deps: RouteDeps,
  request: FastifyRequest,
  marketQuery: string,
): Promise<MarketObservation[]> {
  const input = { text: marketQuery, perPage: 12 };
  try {
    return marketObservationsFrom(await deps.searchVacancies(input));
  } catch (error) {
    request.log.warn(
      { event: 'coach-market-live-sample-unavailable', reason: failureReason(error) },
      'coach-market-sample',
    );
  }
  if (!deps.searchStoredVacancies) return [];
  try {
    return marketObservationsFrom(await deps.searchStoredVacancies(input));
  } catch (error) {
    request.log.warn(
      { event: 'coach-market-stored-sample-unavailable', reason: failureReason(error) },
      'coach-market-sample',
    );
    return [];
  }
}

/** Опровергнутые строками предложения убираются, если без них ответ остаётся законченным (B735). */
function withCheckedMessage<T extends { readonly message: string }>(
  result: T,
  selection: Parameters<typeof withoutBrokenClaims>[1],
): T {
  const message = withoutBrokenClaims(result.message, selection);
  return message !== result.message && isFinishedReply(message) ? { ...result, message } : result;
}

/**
 * B796: консультант в профиль не пишет — слова «исправил» заменяются карточкой правки или отказом;
 * о карточке под репликой он знает заранее.
 */
/**
 * B786: правка K6 под репликой есть, только если она уже готова: пункт из действующего предложения
 * или новая формулировка строки, которую модель написала до ответа консультанта.
 */
async function editReady(
  deps: RouteDeps,
  candidateId: string,
  edit: ResumeEditRequest | null,
): Promise<boolean> {
  if (!edit) return false;
  if (edit.kind === 'fact') return true;
  return (await prepareReword(deps, candidateId, edit.experienceId)).state === 'ready';
}

async function honestTurn(
  deps: RouteDeps,
  candidateId: string,
  input: Parameters<CoachProvider['createTurn']>[0],
): Promise<{ readonly input: typeof input; readonly honest: (message: string) => string }> {
  const latest = input.messages.at(-1);
  if (input.internalPurpose || latest?.role !== 'user') return { input, honest: (message) => message };
  const snapshot = deps.candidateStore.getSnapshot(candidateId);
  const cards = correctionCards(snapshot, latest.content);
  const edit = cards.length > 0 ? null : resumeEditRequest(snapshot, latest.content);
  const ready = await editReady(deps, candidateId, edit);
  const withCards = cards.length > 0 ? { ...input, correctionCards: cards } : input;
  return {
    input: edit && ready ? { ...withCards, resumeEditCard: { place: edit.place } } : withCards,
    honest: (message) => {
      const truthful = withoutWriteClaims(message, cards.length > 0 || ready);
      // B786: у «Другой вариант» k06 нет окна пожелания — просьбу «скажите, что поправить» не показываем.
      return edit && ready ? withoutWishRequest(truthful) : truthful;
    },
  };
}

async function completeTurnWithProvider(
  deps: RouteDeps,
  candidateId: string,
  key: string,
  input: Parameters<CoachProvider['createTurn']>[0],
  deadlineAt?: number,
) {
  const factsPending = listCandidateFacts(deps, candidateId, key, input);
  // 28.10: in a three-role section the consultant answers first; the analysis follows.
  const split = Boolean(deps.candidateStore.updateCoachTurnResult) && turnHasAnalysis(input);
  try {
    // 29.10: the consultant's words reach the stream reader while they are written.
    const stream = turnStreamHub(deps);
    const streamId = turnStreamId(candidateId, key);
    const { input: informed, honest } = await honestTurn(deps, candidateId, input);
    const onMessageText = (text: string) => stream.publish(streamId, honest(text));
    // B735: ответ, которому строки подборки противоречат, пишет следующая ступень.
    const selection = input.careerContext?.selection;
    const prefer = (result: { readonly message: string }) =>
      preferFinishedReply(result) && selectionClaimsHold(result.message, selection);
    const options = { ...(deadlineAt ? { deadlineAt } : {}), ...(split ? { split: 'reply' as const } : {}), onMessageText, prefer };
    const answered = await deps.coachProvider.createTurn(informed, key, options);
    const checked = withCheckedMessage(answered.result, selection);
    const turn = { ...answered, result: { ...checked, message: honest(checked.message) } };
    const pending = { analysis: 'pending' as const, analysisStartedAt: new Date().toISOString() };
    const replied = split ? { ...turn, result: { ...turn.result, ...pending } } : turn;
    const raw = decorateAdaptationResult(replied, input);
    // Названный кандидатом порог зарплаты меняется только подтверждаемой карточкой (28.10).
    const generated = { ...raw, result: withSalaryFloorProposal(raw.result, input) };
    // Quick replies are proposed candidate answers, unlike the consultant's
    // general advice. Check them before persistence so replay cannot restore
    // an invented achievement that was suppressed in the initial response.
    const facts = deps.candidateStore.getSnapshot(candidateId).memory;
    const output = generated.result.quickReplies ? {
      ...generated,
      result: {
        ...generated.result,
        quickReplies: generated.result.quickReplies.filter((answer) =>
          checkGeneratedTextFacts(answer, facts).status === 'checked'),
      },
    } : generated;
    deps.candidateStore.completeTurn(candidateId, key, output);
    // The reader gets the saved reply now, not after the fact extractor below.
    stream.end(streamId);
    await proposeListedFacts(deps, candidateId, factsPending);
    return output;
  } catch (error) {
    // A failed reply does not undo what the candidate told us.
    await proposeListedFacts(deps, candidateId, factsPending);
    deps.candidateStore.failTurn(
      candidateId,
      key,
      error instanceof CoachProviderError ? error.code : 'internal_error',
    );
    turnStreamHub(deps).end(turnStreamId(candidateId, key));
    throw error;
  }
}

/** The bulk extractor reads the candidate's answer while the consultant writes the reply (26.10). */
function listCandidateFacts(
  deps: RouteDeps,
  candidateId: string,
  key: string,
  input: Parameters<CoachProvider['createTurn']>[0],
): Promise<ExtractedFacts> | null {
  const bulk = deps.bulkLlmRuntime?.client;
  const latest = input.messages.at(-1);
  if (!bulk || input.internalPurpose || latest?.role !== 'user') return null;
  const known = deps.candidateStore.getSnapshot(candidateId).memory.map((item) => item.statement);
  return extractCandidateFacts({ bulk, messageId: latest.id, answer: latest.content, runId: `candidate-facts:${key}`, known });
}

async function proposeListedFacts(
  deps: RouteDeps,
  candidateId: string,
  pending: Promise<ExtractedFacts> | null,
): Promise<void> {
  if (!pending) return;
  const listed = await pending;
  if (listed.facts.length > 0) deps.candidateStore.proposeCandidateFacts(candidateId, listed.facts);
  console.warn(JSON.stringify({ event: 'candidate-facts-listed', facts: listed.facts.length, cost: listed.cost, failures: listed.failures }));
}

async function deliverTurn(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
  key: string,
  input: Omit<Parameters<CoachProvider['createTurn']>[0], 'marketObservations'>,
  marketQuery?: string,
) {
  const active = activeTurns.get(deps) ?? new Set<string>();
  activeTurns.set(deps, active);
  const operation = `${candidateId}:${key}`;
  const pending = () => reply.code(202).send({ data: { status: 'pending', idempotencyKey: key } });
  if (active.has(operation)) return pending();
  active.add(operation);
  // 28.10: a closed conversation is summarized after the reply, never before it —
  // this turn's context is built at start and does not read the new summary.
  // Роли хода делят одно время: клиент ждёт 240 с (28.10).
  const deadlineAt = Date.now() + COACH_TURN_BUDGET_MS;
  // The stream opens before the receipt is sent, so a reader never misses the turn's start.
  turnStreamHub(deps).begin(turnStreamId(candidateId, key));
  const work = generateTurn(deps, request, candidateId, key, input, marketQuery, undefined, deadlineAt).finally(
    () => {
      active.delete(operation);
      turnStreamHub(deps).end(turnStreamId(candidateId, key));
    },
  );
  if ((request.query as { delivery?: string }).delivery === 'receipt') {
    // Failure is persisted by the worker; polling does not restart generation.
    void work.catch((error: unknown) => {
      request.log.error(
        { err: error, code: error instanceof CoachProviderError ? error.code : 'internal_error' },
        'coach-turn-failed',
      );
    });
    return pending();
  }
  return providerResponse(request, await work);
}

async function generateTurn(
  deps: RouteDeps,
  request: FastifyRequest,
  candidateId: string,
  key: string,
  input: Omit<Parameters<CoachProvider['createTurn']>[0], 'marketObservations'>,
  marketQuery?: string,
  attemptedSummaries: ReadonlySet<string> = new Set(),
  deadlineAt?: number,
) {
  const marketObservations =
    input.phase === 'market' && marketQuery
      ? await fetchMarketObservations(deps, request, marketQuery)
      : [];
  try {
    const output = await completeTurnWithProvider(
      deps,
      candidateId,
      key,
      { ...input, marketObservations },
      deadlineAt,
    );
    if (output.result.analysis === 'pending') {
      // The background analysis has its own clock: the candidate already has the reply.
      void runTurnAnalysis(deps, request, candidateId, key, { ...input, marketObservations });
    }
    if (
      input.internalPurpose !== 'consultant-summary' &&
      output.result.actionProposals.length > 0
    ) {
      recordNotificationFromSource(deps, request, candidateId, {
        kind: 'consultant_edits',
        sourceType: 'coach_turn',
        sourceId: key,
        idempotencyKey: `consultant-edits:${key}`,
      });
    }
    void generatePendingConversationSummaries(deps, request, candidateId, attemptedSummaries);
    void refreshDialogSummary(
      { store: deps.candidateStore, provider: deps.coachProvider, log: request.log },
      candidateId,
      key,
      input,
    );
    return output;
  } catch (error) {
    void generatePendingConversationSummaries(deps, request, candidateId, attemptedSummaries);
    throw error;
  }
}

async function generateClosedConversationSummaries(
  deps: RouteDeps,
  request: FastifyRequest,
  candidateId: string,
  tasks: NonNullable<
    Extract<ReturnType<CandidateStore['startTurn']>, { state: 'ready' }>['closedConversations']
  >,
): Promise<ReadonlySet<string>> {
  const attempted = new Set<string>();
  for (const task of tasks) {
    if (!deps.candidateStore.claimConsultantSummary(candidateId, task)) continue;
    attempted.add(task.conversationId);
    const summaryInput = deps.candidateStore.getConsultantSummaryInput(candidateId, task);
    if (!summaryInput) {
      deps.candidateStore.releaseConsultantSummaryClaim(candidateId, task);
      continue;
    }
    const summaryKey = createHash('sha256')
      .update(`consultant-summary:${candidateId}:${task.conversationId}:${task.messageCount}`)
      .digest('hex');
    try {
      const result = await deps.coachProvider.createTurn(summaryInput, summaryKey);
      deps.candidateStore.saveConsultantSummary(candidateId, task, result);
    } catch (error) {
      deps.candidateStore.releaseConsultantSummaryClaim(candidateId, task);
      request.log.warn(
        { errorCode: error instanceof CoachProviderError ? error.code : 'internal_error' },
        'consultant summary generation failed',
      );
    }
  }
  return attempted;
}

async function generatePendingConversationSummaries(
  deps: RouteDeps,
  request: FastifyRequest,
  candidateId: string,
  attempted: ReadonlySet<string>,
): Promise<void> {
  try {
    const tasks = deps.candidateStore
      .listPendingConsultantSummaries(candidateId)
      .filter((task) => !attempted.has(task.conversationId));
    await generateClosedConversationSummaries(deps, request, candidateId, tasks);
  } catch {
    request.log.warn({ errorCode: 'internal_error' }, 'consultant summary queue failed');
  }
}

function continueStartedTurn(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
  key: string,
  started: ReturnType<CandidateStore['startTurn']>,
  marketQuery?: string,
) {
  if (started.state === 'completed') return providerResponse(request, started.output);
  return deliverTurn(
    deps,
    request,
    reply,
    candidateId,
    key,
    started.input,
    marketQuery,
  );
}

const handleCoachTurn: Handler = async (deps, request, reply) => {
  const { authService, candidateStore, config } = deps;
  if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;

  const parsedKey = z.string().uuid().safeParse(request.headers['idempotency-key']);
  if (!parsedKey.success) {
    return sendError(
      reply,
      request,
      400,
      'idempotency_key_required',
      'Передайте корректный Idempotency-Key.',
      false,
    );
  }
  const key = parsedKey.data;
  const { screenDraft, ...body } = coachTurnRequestSchema.parse(request.body);
  const refusal = adaptationRefusal(body);
  if (refusal) return sendError(reply, request, 400, refusal.code, refusal.message, false);
  const phase = body.stage
    ? STAGE_TO_PHASE[body.stage]
    : nextCoachPhase(candidateStore.getSnapshot(candidate.id), body.content);

  let stageContext: string | undefined;
  if (body.subject) {
    const context = await buildCoachSubjectContext(deps, candidate.id, body.subject);
    if (context === null) {
      return sendError(reply, request, 404, 'subject_not_found', 'Объект не найден.', false);
    }
    stageContext = body.subject.kind === 'vacancy' ? withLetterDraft(context, screenDraft) : context;
  }

  const turnRequest = { ...body, phase, stageContext };
  const target = body.isService === true
    ? { conversationId: null, opensNew: false, service: true }
    : candidateStore.peekConsultantDialog(candidate.id, key, turnRequest);
  if (!gateConsultationTurn(deps, request, reply, candidate.id, key, target)) return undefined;
  const adaptationContext = adaptationContextFromInput({ stageContext });
  if (adaptationContext) body.content = labelAdaptationMessage(deps, candidate.id, key, adaptationContext, body.content);
  const started = candidateStore.startTurn(candidate.id, key, turnRequest);
  if (body.stage === 'diary' && started.state === 'ready') started.input.knowledgeContext = scopeAdaptationKnowledge(started.input.knowledgeContext, stageContext ?? '');
  if (started.state === 'ready' && !body.isService && body.stage !== 'diary') attachStarStories(deps, request, candidate.id, body.content, started);
  if (started.state === 'ready' && candidatePlan(deps, candidate.id) === 'free') started.input.modelTier = 'free';
  if (started.state === 'ready' && !body.subject) await attachCareerContext(deps, request, candidate.id, started);
  // A chosen vacancy is the topic itself: its turn needs no live market sample (block C R5).
  const marketQuery = body.subject?.kind === 'vacancy' ? undefined : body.marketQuery;
  const outcome = await continueStartedTurn(deps, request, reply, candidate.id, key, started, marketQuery);
  return withConsultationMeta(deps, candidate.id, outcome);
};

/** Обсуждение шага плана адаптации: длина вопроса и раздел дневника. */
function adaptationRefusal(body: {
  readonly subject?: { readonly kind: string };
  readonly content: string;
  readonly stage?: string;
}): { readonly code: string; readonly message: string } | null {
  if (body.subject?.kind !== 'adaptation') return null;
  if (body.content.length > 7000) {
    return { code: 'adaptation_message_too_long', message: 'Сократите вопрос до 7000 символов.' };
  }
  return body.stage === 'diary'
    ? null
    : { code: 'adaptation_stage_required', message: 'Откройте обсуждение из карьерного дневника.' };
}

function attachStarStories(
  deps: RouteDeps,
  request: FastifyRequest,
  candidateId: string,
  content: string,
  started: Extract<ReturnType<CandidateStore['startTurn']>, { state: 'ready' }>,
): void {
  started.input.knowledgeContext = withStarStories(deps, request, candidateId, content, started.input.knowledgeContext);
}

/** Карьерный контекст и подборка в ход без привязанного объекта. */
async function attachCareerContext(
  deps: RouteDeps,
  request: FastifyRequest,
  candidateId: string,
  started: Extract<ReturnType<CandidateStore['startTurn']>, { state: 'ready' }>,
): Promise<void> {
  const career = readCareerContext(deps, request, candidateId);
  const selection = career ? await readCoachSelection(deps, request, candidateId) : undefined;
  started.input.careerContext = career && selection ? { ...career, selection } : career;
}

/** Истории кандидата — подсказка консультанту; их сбой не роняет ход. */
function withStarStories(
  deps: RouteDeps,
  request: FastifyRequest,
  candidateId: string,
  content: string,
  knowledge: NonNullable<CoachTurnInput['knowledgeContext']>,
): NonNullable<CoachTurnInput['knowledgeContext']> {
  try {
    const stories = deps.candidateStore.starStoriesRepo.list(candidateId);
    return { ...knowledge, ...starStoriesForTurn(stories, loadFacts(deps, candidateId), content) };
  } catch (error) {
    request.log.warn({ error }, 'coach_star_stories_failed');
    return knowledge;
  }
}

/** Контекст «Карьеры» — подсказка консультанту; его сбой не роняет ход. */
function readCareerContext(deps: RouteDeps, request: FastifyRequest, candidateId: string) {
  try {
    return buildCoachCareerContext(deps, candidateId);
  } catch (error) {
    request.log.warn({ error }, 'coach_career_context_failed');
    return undefined;
  }
}

const handleRejectProposal: Handler = async (deps, request, reply) => {
  const { authService, candidateStore, config } = deps;
  if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;

  const body = coachProposalRejectRequestSchema.parse(request.body);
  const refused = guardRoleRejection(deps, request, reply, candidate.id, body.proposalKey);
  if (refused) return refused;
  candidateStore.rejectConsultantProposal(candidate.id, body.proposalKey, body.reason);
  return reply.code(200).send({ data: { ok: true, proposalKey: body.proposalKey } });
};

const CAREER_CHANGE_KEY_PREFIX = 'career.';

/** Отказы от изменений «Карьеры» (`career.*`): панель прячет такие предложения после перезагрузки (26.10). */
const handleListCareerChangeRejections: Handler = async (deps, request, reply) => {
  const { authService, candidateStore, config } = deps;
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;
  const keys = candidateStore
    .getConsultantRejections(candidate.id)
    .map((rejection) => rejection.proposalKey)
    .filter((key) => key.startsWith(CAREER_CHANGE_KEY_PREFIX));
  return { data: keys, meta: { requestId: request.id } };
};

const handleVerifySkillQuiz: Handler = async (deps, request, reply) => {
  const { authService, candidateStore, config } = deps;
  if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;

  const schema = z.object({
    quizId: z.string().min(1).max(80),
    skillName: z.string().min(1).max(120),
    answers: z.record(z.string(), z.number()),
  });
  const body = schema.parse(request.body);
  const result = evaluateSkillQuiz(body.quizId, body.answers);
  const fact = buildSkillVerificationFact(body.skillName, result);
  const proposal = createSkillVerificationProposal(body.skillName, result);

  return reply.code(200).send({
    data: {
      result,
      fact,
      proposal,
    },
  });
};

export async function registerCoachRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  registerCoachResultRoute(app, deps);
  registerCoachTurnStreamRoute(app, deps);
  registerAdaptationCoachRoutes(app, deps);
  registerRoleSkillAssessmentRoutes(app, deps);
  registerRoleSkillDemandRoutes(app, deps);
  app.post(
    '/api/v1/coach/turn',
    {
      handlerTimeout: 180_000,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    withDeps(deps, handleCoachTurn),
  );
  app.get('/api/v1/coach/proposals/career-rejections', withDeps(deps, handleListCareerChangeRejections));
  app.post(
    '/api/v1/coach/proposals/reject',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    withDeps(deps, handleRejectProposal),
  );
  app.post(
    '/api/v1/coach/skill-quiz/verify',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    withDeps(deps, handleVerifySkillQuiz),
  );
}
