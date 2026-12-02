import { COACH_TURN_JSON_SCHEMA, type CoachTurnInput } from './coach';

/**
 * Постоянная часть хода идёт первой и не меняется между ходами одной беседы:
 * DeepSeek на OpenRouter читает совпавший префикс из кэша по цене в 50 раз
 * ниже (B580). Всё, что зависит от реплики, — фаза, найденные прошлые
 * сообщения, срез рынка, сама переписка — стоит в хвосте.
 */
const TASKS: Readonly<Record<string, string>> = {
  'consultant-summary': 'Summarize the closed candidate conversation',
  'dialog-summary': 'Update the running summary of this candidate conversation',
  'structured-stage': 'Do the stageContext task and return its JSON result as message',
};

const taskOf = (purpose: CoachTurnInput['internalPurpose']): string =>
  (purpose && TASKS[purpose]) || 'Continue the candidate discovery interview';

const contractOf = (contract: boolean | object | undefined) =>
  contract === false
    ? {}
    : { outputContract: typeof contract === 'object' ? contract : COACH_TURN_JSON_SCHEMA };

export interface SerializeCoachInputOptions {
  /**
   * `false` — схема ответа не кладётся во вход: провайдер и так шлёт её как структурный
   * вывод (B-H1). Объект — схема, которую провайдер просит у модели (короткая у ответа
   * консультанта, B-H2). По умолчанию — полная схема, как для провайдеров без структурного вывода.
   */
  readonly outputContract?: boolean | object;
}

export function serializeCoachInput(
  input: CoachTurnInput,
  options: SerializeCoachInputOptions = {},
): string {
  const knowledge = input.knowledgeContext ?? {
    confirmedFacts: [],
    documents: [],
    openQuestions: [],
  };
  const history = knowledge.consultantHistory;
  const stableKnowledge = history
    ? { ...knowledge, consultantHistory: { summaries: history.summaries } }
    : knowledge;
  return JSON.stringify({
    task: taskOf(input.internalPurpose),
    ...contractOf(options.outputContract),
    dataClass: input.dataClass,
    locale: input.locale,
    activeRole: input.activeRole ?? 'career_consultant',
    ...(input.internalPurpose ? { internalPurpose: input.internalPurpose } : {}),
    ...(input.stageContext ? { stageContext: input.stageContext } : {}),
    ...(input.resumeContext ? { resumeContext: input.resumeContext } : {}),
    ...(input.careerContext ? { careerContext: input.careerContext } : {}),
    knowledgeContext: stableKnowledge,
    // Сводка меняется раз в несколько ходов, как и окно: стоит сразу за постоянной частью, до реплик.
    ...(input.dialogSummary ? { earlierDialogSummary: input.dialogSummary.text } : {}),
    phase: input.phase,
    ...(input.rejectedProposals && input.rejectedProposals.length > 0
      ? { rejectedProposals: input.rejectedProposals }
      : {}),
    priorRoleContributions: input.priorRoleContributions ?? [],
    marketObservations: input.marketObservations ?? [],
    ...(history?.messageSnippets.length ? { pastMessageMatches: history.messageSnippets } : {}),
    ...(input.correctionCards?.length ? { correctionCards: input.correctionCards } : {}),
    ...(input.resumeEditCard ? { resumeEditCard: input.resumeEditCard } : {}),
    conversation: input.messages,
  });
}
