import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { QUESTIONNAIRE_MAX_QUESTIONS } from '../../shared/applicationQuestionnaire';
import {
  HH_CHAT_QUESTION_MAX_LENGTH,
  HH_CHAT_URL_MAX_LENGTH,
  hhChatUrl,
  type HhChatQuestionnaire,
  type HhChatQuestionnaireMark,
} from '../../shared/hhChatQuestionnaire';
import type { StoredQuestionnaire } from '../candidate/sqliteQuestionnaireRepository';
import { answersToStore, hhQuestions } from '../domain/applicationQuestionnaire';
import { requireCabinetB640 } from './cabinetB640Flag';
import { sendError, withDeps } from './helpers';
import { isoDateField } from './isoDateField';
import {
  answersSchema,
  questionnaireView,
  withoutLive,
  type BoundDeps,
  type Handler,
  type Signed,
} from './questionnaireRoutes';

/**
 * B807: анкета из чата отклика hh.ru (o04t). Вопросы присылает приложение, прочитав чат в окне
 * hh.ru кандидата; хранятся рядом с анкетами вакансий под ключом `hh-chat:<отклик>`.
 * Платформа ничего не пишет в чат: ответы отправляет сам кандидат.
 */
export const HH_CHAT_KEY_PREFIX = 'hh-chat:';
const APPLICATION_ID_MAX_LENGTH = 200;

const keyOf = (applicationId: string): string => `${HH_CHAT_KEY_PREFIX}${applicationId}`;

const chatFormSchema = z
  .object({
    chatUrl: z.string().max(HH_CHAT_URL_MAX_LENGTH),
    receivedAt: isoDateField,
    questions: z
      .array(z.object({ text: z.string().min(1).max(HH_CHAT_QUESTION_MAX_LENGTH) }).strict())
      .min(1)
      .max(QUESTIONNAIRE_MAX_QUESTIONS),
  })
  .strict();

interface ChatSigned extends Signed {
  readonly applicationId: string;
  readonly key: string;
}

/** Кандидат с флагом и его отклик; чужой или несуществующий отклик — 404. */
function signedChat(
  deps: BoundDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): ChatSigned | null {
  const principal = requireCabinetB640(request, reply, deps);
  if (!principal) return null;
  if (!principal.candidate) {
    sendError(reply, request, 401, 'unauthorized', 'Нужна действующая сессия кандидата.', false);
    return null;
  }
  const applicationId = (request.params as { id: string }).id;
  const application =
    applicationId && applicationId.length <= APPLICATION_ID_MAX_LENGTH
      ? deps.candidateStore.getApplication(principal.candidate.id, applicationId)
      : null;
  if (!application) {
    sendError(reply, request, 404, 'application_not_found', 'Отклик не найден.', false);
    return null;
  }
  return {
    candidateId: principal.candidate.id,
    applicationId,
    key: keyOf(applicationId),
    vacancyId: application.clusterId ?? keyOf(applicationId),
    accountEmail: principal.emailVerified === false ? null : principal.email,
  };
}

function chatView(
  deps: BoundDeps,
  who: ChatSigned,
  stored: StoredQuestionnaire | null,
): HhChatQuestionnaire {
  const view = questionnaireView(deps, who, stored, { state: 'none', formUrl: null });
  const application = deps.candidateStore.getApplication(who.candidateId, who.applicationId);
  const vacancy = application?.vacancy;
  return {
    ...view,
    ...(view.vacancyTitle || !vacancy?.title ? {} : { vacancyTitle: vacancy.title }),
    ...(view.vacancyCompany || !vacancy?.company ? {} : { vacancyCompany: vacancy.company }),
    applicationId: who.applicationId,
    chatUrl: stored?.formUrl ?? null,
    receivedAt: stored?.readAt ?? null,
    appliedAt: application?.appliedAt ?? application?.createdAt ?? null,
    source: vacancy?.source?.trim() || null,
  };
}

const ok = (request: FastifyRequest, data: unknown) => ({ data, meta: { requestId: request.id } });

const getChatForm: Handler = async (deps, request, reply) => {
  const who = signedChat(deps, request, reply);
  if (!who) return reply;
  return ok(request, chatView(deps, who, deps.forms.get(who.candidateId, who.key)));
};

/** Вопросы, прочитанные в чате. Повторное чтение той же анкеты не теряет ответы кандидата. */
const putChatForm: Handler = async (deps, request, reply) => {
  const who = signedChat(deps, request, reply);
  if (!who) return reply;
  const parsed = chatFormSchema.safeParse(request.body ?? {});
  const chatUrl = parsed.success ? hhChatUrl(parsed.data.chatUrl) : null;
  const questions = parsed.success
    ? hhQuestions(parsed.data.questions.map(({ text }) => ({ text, required: true, kind: 'text' })))
    : [];
  if (!parsed.success || !chatUrl || questions.length === 0) {
    return sendError(
      reply,
      request,
      400,
      'invalid_hh_chat_form',
      'Вопросы анкеты не прочитались.',
      false,
    );
  }
  const known = deps.forms.get(who.candidateId, who.key);
  deps.forms.saveQuestions(who.candidateId, who.key, {
    questions,
    formUrl: chatUrl,
    readAt: parsed.data.receivedAt,
  });
  const kept = answersToStore(questions, known?.answers ?? []);
  deps.forms.saveAnswers(who.candidateId, who.key, kept);
  return ok(request, chatView(deps, who, deps.forms.get(who.candidateId, who.key)));
};

const putChatAnswers: Handler = async (deps, request, reply) => {
  const who = signedChat(deps, request, reply);
  if (!who) return reply;
  const parsed = answersSchema.safeParse(request.body ?? {});
  if (!parsed.success) {
    return sendError(
      reply,
      request,
      400,
      'invalid_questionnaire_answers',
      'Проверьте ответы.',
      false,
    );
  }
  const stored = deps.forms.get(who.candidateId, who.key);
  if (!stored) {
    return sendError(reply, request, 404, 'questionnaire_not_found', 'Анкета не найдена.', false);
  }
  const shown = chatView(deps, who, stored);
  const sent = answersToStore(stored.questions, parsed.data.answers);
  const named = new Set(sent.map((answer) => answer.questionId));
  const kept = stored.answers.filter((answer) => !named.has(answer.questionId));
  const answers = answersToStore(stored.questions, [...kept, ...withoutLive(sent, shown)]);
  deps.forms.saveAnswers(who.candidateId, who.key, answers);
  return ok(request, chatView(deps, who, { ...stored, answers }));
};

/** Кандидат отправил ответы в чат своей кнопкой: строка «Откликов» больше не зовёт заполнить. */
const postChatSubmitted: Handler = async (deps, request, reply) => {
  const who = signedChat(deps, request, reply);
  if (!who) return reply;
  const at = new Date().toISOString();
  const stored = deps.forms.get(who.candidateId, who.key);
  if (stored && !stored.submittedAt) {
    const shown = chatView(deps, who, stored);
    const cleared = stored.answers.filter((answer) => !answer.text);
    deps.forms.saveAnswers(who.candidateId, who.key, [...shown.answers, ...cleared]);
  }
  if (!deps.forms.markSubmitted(who.candidateId, who.key, at)) {
    return sendError(reply, request, 404, 'questionnaire_not_found', 'Анкета не найдена.', false);
  }
  return ok(request, { submittedAt: at });
};

/** Анкеты из чатов для строк «Откликов»: сколько ответов готово. */
const listChatForms: Handler = async (deps, request, reply) => {
  const principal = requireCabinetB640(request, reply, deps);
  if (!principal) return reply;
  const candidate = principal.candidate;
  if (!candidate) {
    return sendError(
      reply,
      request,
      401,
      'unauthorized',
      'Нужна действующая сессия кандидата.',
      false,
    );
  }
  const marks: HhChatQuestionnaireMark[] = [];
  for (const stored of deps.forms.listByPrefix(candidate.id, HH_CHAT_KEY_PREFIX)) {
    const applicationId = stored.vacancyId.slice(HH_CHAT_KEY_PREFIX.length);
    const application = deps.candidateStore.getApplication(candidate.id, applicationId);
    if (!application) continue;
    const who: ChatSigned = {
      candidateId: candidate.id,
      applicationId,
      key: stored.vacancyId,
      vacancyId: application.clusterId ?? stored.vacancyId,
      accountEmail: principal.emailVerified === false ? null : principal.email,
    };
    const view = chatView(deps, who, stored);
    marks.push({
      applicationId,
      answered: view.answered,
      total: view.total,
      receivedAt: stored.readAt,
      submittedAt: stored.submittedAt,
    });
  }
  return ok(request, marks);
};

export function registerHhChatQuestionnaireRoutes(app: FastifyInstance, bound: BoundDeps): void {
  const write = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const base = '/api/v1/candidate/applications/:id/hh-chat-questionnaire';
  app.get('/api/v1/candidate/hh-chat-questionnaires', withDeps(bound, listChatForms));
  app.get(base, withDeps(bound, getChatForm));
  app.put(base, write, withDeps(bound, putChatForm));
  app.put(`${base}/answers`, write, withDeps(bound, putChatAnswers));
  app.post(`${base}/submitted`, write, withDeps(bound, postChatSubmitted));
}
