import type {
  CandidateIdentity,
  CandidateStore,
  StartedTurn,
  TurnRequest,
} from './candidateStore';
import { windowAfterSummary } from '../domain/coachDialogSummary';
import type { CoachProviderResult } from '../providers/coachProvider';
import type { ConsultantHistoryStore } from './store/consultantHistoryStore';
import type { ConversationController } from './store/conversationController';

type PublicHistoryMethods = Pick<CandidateStore,
  | 'completeTurn'
  | 'proposeCandidateFacts'
  | 'listConsultantConversations'
  | 'getConsultantConversation'
  | 'deleteConsultantConversation'
  | 'closeConsultantConversation'
  | 'resumeConsultantConversation'
  | 'currentConsultantConversation'
  | 'peekConsultantDialog'
  | 'consultantReplyResults'
  | 'exportConsultantConversations'
  | 'listPendingConsultantSummaries'
  | 'getConsultantSummaryInput'
  | 'saveConsultantSummary'
  | 'planConsultantDialogSummary'
  | 'saveConsultantDialogSummary'
  | 'claimConsultantSummary'
  | 'releaseConsultantSummaryClaim'>;

type DialogSummaryMethod = 'planConsultantDialogSummary' | 'saveConsultantDialogSummary';

export interface ConsultantStoreMethods extends PublicHistoryMethods {
  decorateTurn(started: StartedTurn, candidateId: string, key: string, request: TurnRequest): StartedTurn;
}

export function createSqliteCandidateStoreConsultantMethods(input: {
  history: ConsultantHistoryStore;
  conversations: ConversationController;
  requireCandidate(candidateId: string): CandidateIdentity;
  transaction<T>(operation: () => T): T;
}): ConsultantStoreMethods {
  return {
    decorateTurn: (started, candidateId, key, request) => decorateTurn(input.history, started, candidateId, key, request),
    completeTurn(candidateId, key, result: CoachProviderResult) {
      input.requireCandidate(candidateId);
      input.transaction(() => {
        input.conversations.completeTurn(candidateId, key, result);
        input.history.recordAssistantTurn(candidateId, key);
        // Журнал диалогов консультации дописывается вместе с ходом и переживает удаление беседы.
        input.history.recordUsage(candidateId, key);
      });
    },
    proposeCandidateFacts(candidateId, facts) {
      input.requireCandidate(candidateId);
      input.transaction(() => input.conversations.proposeCandidateFacts(candidateId, facts));
    },
    ...createPublicHistoryMethods(input),
    ...createDialogSummaryMethods(input),
  };
}

function createPublicHistoryMethods(
  input: Parameters<typeof createSqliteCandidateStoreConsultantMethods>[0],
): Omit<ConsultantStoreMethods, 'decorateTurn' | 'completeTurn' | 'proposeCandidateFacts' | DialogSummaryMethod> {
  const requireCandidate = (candidateId: string) => input.requireCandidate(candidateId);
  return {
    listConsultantConversations(candidateId, options) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.list(candidateId, options));
    },
    getConsultantConversation(candidateId, conversationId) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.get(candidateId, conversationId));
    },
    deleteConsultantConversation(candidateId, conversationId) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.delete(candidateId, conversationId));
    },
    ...createConversationControls(input),
    exportConsultantConversations(candidateId) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.export(candidateId));
    },
    listPendingConsultantSummaries(candidateId) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.pendingSummaryTasks(candidateId));
    },
    getConsultantSummaryInput(candidateId, task) {
      return input.history.getSummaryInput(candidateId, task, requireCandidate(candidateId));
    },
    saveConsultantSummary(candidateId, task, result) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.saveSummary(candidateId, task, result));
    },
    claimConsultantSummary(candidateId, task) {
      requireCandidate(candidateId);
      return input.transaction(() => input.history.claimSummary(candidateId, task, new Date().toISOString()));
    },
    releaseConsultantSummaryClaim(candidateId, task) {
      requireCandidate(candidateId);
      input.transaction(() => input.history.releaseSummaryClaim(candidateId, task));
    },
  };
}

/**
 * B688: «Новый разговор» закрывает открытый разговор (`null` — открытого не было),
 * продолжение открывает закрытый снова, `current` — открытый разговор для ленты панели.
 * Сводку закрытого разговора подхватывает `pendingSummaryTasks` после следующего хода.
 */
function createConversationControls(
  input: Parameters<typeof createSqliteCandidateStoreConsultantMethods>[0],
): Pick<ConsultantStoreMethods, 'closeConsultantConversation' | 'resumeConsultantConversation' | 'currentConsultantConversation' | 'consultantReplyResults' | 'peekConsultantDialog'> {
  const now = () => new Date().toISOString();
  return {
    closeConsultantConversation(candidateId) {
      input.requireCandidate(candidateId);
      return input.transaction(() => input.history.closeActive(candidateId, now()).closedId);
    },
    resumeConsultantConversation(candidateId, conversationId) {
      input.requireCandidate(candidateId);
      return input.transaction(() => input.history.resume(candidateId, conversationId, now())?.conversation ?? null);
    },
    peekConsultantDialog(candidateId, key, request) {
      input.requireCandidate(candidateId);
      return input.history.peekDialog(candidateId, key, request);
    },
    currentConsultantConversation(candidateId, stage) {
      input.requireCandidate(candidateId);
      return input.transaction(() => input.history.current(candidateId, stage, Date.now()));
    },
    consultantReplyResults(candidateId, conversationId) {
      input.requireCandidate(candidateId);
      return input.history.replyTurns(candidateId, conversationId).flatMap(({ messageId, key }) => {
        const result = input.conversations.getCoachTurn(candidateId, key)?.result;
        return result ? [{ messageId, result }] : [];
      });
    },
  };
}

function decorateTurn(
  history: ConsultantHistoryStore,
  started: StartedTurn,
  candidateId: string,
  key: string,
  request: TurnRequest,
): StartedTurn {
  if (started.state !== 'ready' || request.isService) return started;
  const { currentConversationId } = history.recordUserTurn(candidateId, key, request);
  const tasks = history.pendingSummaryTasks(candidateId);
  const stage = request.stage ?? 'today';
  const vacancyThread = request.subject?.kind === 'vacancy';
  // Разговор этапа смешал бы вакансии: у вакансии лента своя (B608).
  const active = vacancyThread ? started.input.messages : history.activeMessages(candidateId, currentConversationId);
  const dialogSummary = vacancyThread ? undefined : history.dialogSummaries.read(candidateId, currentConversationId);
  const messages = vacancyThread ? active : windowAfterSummary(active, dialogSummary);
  return {
    ...started,
    closedConversations: tasks,
    input: {
      ...started.input,
      messages,
      ...(dialogSummary ? { dialogSummary } : {}),
      knowledgeContext: history.buildHistoryContext(candidateId, stage, request.content, started.input.knowledgeContext),
    },
  };
}

/** Скользящая сводка открытой беседы: что свернуть после хода и где сохранить. */
function createDialogSummaryMethods(
  input: Parameters<typeof createSqliteCandidateStoreConsultantMethods>[0],
): Pick<ConsultantStoreMethods, DialogSummaryMethod> {
  return {
    planConsultantDialogSummary(candidateId, key) {
      const identity = input.requireCandidate(candidateId);
      return input.transaction(() => input.history.dialogSummaries.plan(candidateId, key, identity));
    },
    saveConsultantDialogSummary(candidateId, task, result) {
      input.requireCandidate(candidateId);
      return input.transaction(() => input.history.dialogSummaries.save(candidateId, task, result));
    },
  };
}
