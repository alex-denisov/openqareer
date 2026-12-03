import type { CoachProvider } from '../../server/providers/coachProvider';
import { CoachProviderError } from '../../server/providers/coachProvider';
import { baseHistory, buildTurnInput, type HistoryMessage } from './buildInput';
import { scoreTurn } from './scoreTurn';
import type { ConversationRun, ConversationSpec, TurnScore } from './types';

export interface RunOptions {
  /** Спрашивается перед каждым ходом; `false` останавливает беседу (лимит бюджета). */
  readonly canContinue?: () => boolean;
  readonly now?: () => number;
}

/**
 * Прогон одной беседы через провайдер. Реплики кандидата проигрываются из фикстуры,
 * ответы консультанта берутся у провайдера и ложатся в историю следующих ходов.
 */
export async function runConversation(
  spec: ConversationSpec,
  provider: CoachProvider,
  options: RunOptions = {},
): Promise<ConversationRun> {
  const now = options.now ?? Date.now;
  const history: HistoryMessage[] = baseHistory(spec);
  const scores: TurnScore[] = [];
  // EVAL_SPLIT=reply: как ответ консультанта в разделённом ходе на проде (B-H2).
  const split = process.env.EVAL_SPLIT === 'reply' ? { split: 'reply' as const } : undefined;
  for (const [index, turn] of spec.turns.entries()) {
    if (options.canContinue && !options.canContinue()) break;
    history.push({ role: 'user', content: turn.user });
    const input = buildTurnInput(spec, history);
    const started = now();
    try {
      const response = await provider.createTurn(input, `eval-${spec.id}-${index}`, split);
      scores.push(
        scoreTurn(spec, turn.expect, {
          result: response.result,
          errorCode: null,
          inputTokens: response.usage.inputTokens,
          outputTokens: response.usage.outputTokens,
          costUsd: response.usage.costUsd ?? 0,
          latencyMs: now() - started,
        }),
      );
      history.push({ role: 'assistant', content: response.result.message });
    } catch (error) {
      const code = error instanceof CoachProviderError ? error.code : 'provider_unavailable';
      scores.push(
        scoreTurn(spec, turn.expect, {
          result: null,
          errorCode: code,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          latencyMs: now() - started,
        }),
      );
      // Ход без ответа: в историю идёт заглушка, чтобы окно и порядок реплик сохранились.
      history.push({ role: 'assistant', content: 'Повторите, пожалуйста.' });
    }
  }
  return {
    id: spec.id,
    scenario: spec.scenario,
    turns: scores,
    transcript: history.slice(baseHistory(spec).length),
  };
}
