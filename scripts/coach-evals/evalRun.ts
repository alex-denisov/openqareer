import type { CoachProvider } from '../../server/providers/coachProvider';
import { CONVERSATIONS } from './conversations';
import { judgeConversation, type JudgeClient } from './judge';
import { summarizeRepeats } from './metrics';
import { RecordedCoachProvider } from './recordedProvider';
import { runConversation } from './runner';
import type { ConversationRun, ConversationSpec, EvalReport } from './types';

export interface EvalRunOptions {
  readonly label: string;
  readonly mode: 'recorded' | 'live';
  readonly model: string | null;
  readonly repeats: number;
  readonly conversations?: readonly ConversationSpec[];
  /** Для живого режима: провайдер на беседу. В режиме записей не нужен. */
  readonly providerFor?: (spec: ConversationSpec) => CoachProvider;
  readonly judge?: JudgeClient;
  /** Потолок расхода, USD (ходы и судья вместе); по достижении прогон останавливается. */
  readonly maxBudgetUsd?: number;
  readonly now?: () => Date;
}

/** Целиком прогоняет набор: повторы × беседы, судья после каждой беседы, сводка. */
export async function runEval(options: EvalRunOptions): Promise<EvalReport> {
  const specs = options.conversations ?? CONVERSATIONS;
  const budget = options.maxBudgetUsd ?? Number.POSITIVE_INFINITY;
  let spent = 0;
  const underBudget = () => spent < budget;
  const repeats: ConversationRun[][] = [];
  for (let repeat = 0; repeat < options.repeats && underBudget(); repeat += 1) {
    const runs: ConversationRun[] = [];
    for (const spec of specs) {
      if (!underBudget()) break;
      const provider =
        options.mode === 'recorded' ? new RecordedCoachProvider(spec) : options.providerFor?.(spec);
      if (!provider) throw new Error('живому режиму нужен providerFor');
      let run = await runConversation(spec, provider, { canContinue: underBudget });
      spent += run.turns.reduce((sum, turn) => sum + turn.costUsd, 0);
      if (options.judge && underBudget() && run.turns.length === spec.turns.length) {
        const judge = await judgeConversation(options.judge, run);
        spent += judge?.costUsd ?? 0;
        run = { ...run, judge };
      }
      runs.push(run);
    }
    repeats.push(runs);
  }
  return summarizeRepeats(
    {
      label: options.label,
      mode: options.mode,
      model: options.model,
      startedAt: (options.now ?? (() => new Date()))().toISOString(),
    },
    repeats,
  );
}
