import { coachTurnInputSchema, type CoachTurnInput } from '../../server/domain/coach';
import type { ConversationSpec } from './types';

export interface HistoryMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

const FILLER: readonly string[] = ['Понял, идём дальше.', 'Хорошо.', 'Продолжаем.', 'Принято.'];
export const WINDOW_SIZE = 30;
const SUMMARY_DATE = '2026-11-20T10:00:00.000Z';

/** Давняя часть беседы: `earlier` и нейтральные реплики, которые вытесняют её из окна. */
export function baseHistory(spec: ConversationSpec): HistoryMessage[] {
  const earlier = (spec.earlier ?? []).map(([role, content]) => ({ role, content }));
  const filler: HistoryMessage[] = Array.from({ length: spec.filler ?? 0 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: FILLER[index % FILLER.length] as string,
  }));
  return [...earlier, ...filler];
}

/** Окно входа: последние 30 сообщений, как `readMessages(...).slice(-30)` в проде. */
export function windowOf(history: readonly HistoryMessage[]): HistoryMessage[] {
  return history.slice(-WINDOW_SIZE);
}

/** Вход одного хода: тот же тип, что получает `CoachProvider.createTurn`. */
export function buildTurnInput(
  spec: ConversationSpec,
  history: readonly HistoryMessage[],
): CoachTurnInput {
  const messages = windowOf(history).map((message, index) => ({
    id: `m${index + 1}`,
    role: message.role,
    content: message.content,
  }));
  return coachTurnInputSchema.parse({
    candidateReference: `eval-cand-${spec.id}`.slice(0, 80),
    dataClass: 'synthetic',
    locale: spec.language === 'en' ? 'en-US' : 'ru-RU',
    phase: spec.phase,
    activeRole: spec.role,
    messages,
    ...(spec.stageContext ? { stageContext: spec.stageContext } : {}),
    ...(spec.rejectedProposals ? { rejectedProposals: [...spec.rejectedProposals] } : {}),
    knowledgeContext: {
      confirmedFacts: spec.facts.map((fact) => ({
        ref: fact.ref,
        kind: 'fact',
        domain: 'other',
        statement: fact.statement,
        sourceRefs: [],
        sensitive: false,
        source: 'confirmed',
      })),
      documents: [],
      openQuestions: [],
      ...(spec.summary
        ? {
            consultantHistory: {
              summaries: [
                {
                  ref: `summary:${spec.id}`,
                  stage: 'today',
                  createdAt: SUMMARY_DATE,
                  summary: spec.summary,
                },
              ],
              messageSnippets: [],
            },
          }
        : {}),
    },
  });
}
