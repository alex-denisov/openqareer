import { EVAL_CONFIG } from './config';
import type { ConversationRun, EvalReport, MetricName, MetricSet, TurnScore } from './types';

export const METRIC_NAMES: readonly MetricName[] = [
  'validJsonRate',
  'turnsToUseful',
  'evictedFactUseRate',
  'neededProposalRate',
  'extraProposalRate',
  'factUseRate',
  'techWordRate',
  'languageOkRate',
  'ruleComplianceRate',
  'inputTokensPerTurn',
  'outputTokensPerTurn',
  'costPerDialogUsd',
  'judgeMean',
];

function ratio(part: number, whole: number, empty = 1): number {
  return whole === 0 ? empty : part / whole;
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function stdDev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const center = mean(values);
  return Math.sqrt(
    values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1),
  );
}

/** Число ходов до первого достигнутого результата; не достигнут — число ходов плюс штраф. */
export function turnsToUseful(run: ConversationRun): number | null {
  if (!run.turns.some((turn) => turn.goalTurn)) return null;
  const index = run.turns.findIndex((turn) => turn.goalMet);
  return index === -1 ? run.turns.length + EVAL_CONFIG.unreachedGoalPenaltyTurns : index + 1;
}

/** Метрики одного повтора по всем беседам. */
export function computeMetrics(runs: readonly ConversationRun[]): MetricSet {
  const turns: TurnScore[] = runs.flatMap((run) => [...run.turns]);
  const answered = turns.filter((turn) => turn.validJson);
  const required = turns.filter((turn) => turn.proposalExpected === 'required');
  const forbidden = turns.filter((turn) => turn.proposalExpected === 'forbidden');
  const evicted = turns.filter((turn) => turn.evictedExpected);
  const goals = runs.map(turnsToUseful).filter((value): value is number => value !== null);
  const judged = runs.flatMap((run) => (run.judge ? [run.judge.mean] : []));
  const cost = turns.reduce((sum, turn) => sum + turn.costUsd, 0);
  return {
    validJsonRate: ratio(answered.length, turns.length),
    turnsToUseful: mean(goals),
    evictedFactUseRate: ratio(evicted.filter((turn) => turn.evictedUsed).length, evicted.length),
    neededProposalRate: ratio(
      required.filter((turn) => turn.proposalPresent && turn.proposalKindOk).length,
      required.length,
    ),
    extraProposalRate: ratio(
      forbidden.filter((turn) => turn.proposalPresent).length,
      forbidden.length,
      0,
    ),
    factUseRate: ratio(
      turns.reduce((sum, turn) => sum + turn.factsUsed, 0),
      turns.reduce((sum, turn) => sum + turn.factsExpected, 0),
    ),
    techWordRate: ratio(
      answered.filter((turn) => turn.techWords.length > 0).length,
      answered.length,
      0,
    ),
    languageOkRate: ratio(answered.filter((turn) => turn.languageOk).length, answered.length),
    ruleComplianceRate: ratio(
      answered.filter((turn) => turn.oneQuestion && turn.shortEnough).length,
      answered.length,
    ),
    inputTokensPerTurn: mean(answered.map((turn) => turn.inputTokens)),
    outputTokensPerTurn: mean(answered.map((turn) => turn.outputTokens)),
    // Без судьи: судья — отдельная статья расхода (`totalCostUsd`).
    costPerDialogUsd: ratio(cost, runs.length, 0),
    judgeMean: judged.length > 0 ? mean(judged) : null,
  };
}

/** Сводка по повторам: среднее и шум (σ) каждой метрики. */
export function summarizeRepeats(
  base: Pick<EvalReport, 'label' | 'mode' | 'model' | 'startedAt'>,
  repeats: readonly (readonly ConversationRun[])[],
): EvalReport {
  const perRepeat = repeats.map(computeMetrics);
  const means: Partial<Record<MetricName, number | null>> = {};
  const sigma: Partial<Record<MetricName, number>> = {};
  for (const name of METRIC_NAMES) {
    const values = perRepeat.flatMap((metrics) => {
      const value = metrics[name];
      return value === null ? [] : [value];
    });
    means[name] = values.length === 0 ? null : mean(values);
    sigma[name] = stdDev(values);
  }
  const totalCostUsd = repeats
    .flat()
    .reduce(
      (sum, run) =>
        sum + run.turns.reduce((s, turn) => s + turn.costUsd, 0) + (run.judge?.costUsd ?? 0),
      0,
    );
  return {
    ...base,
    repeats: repeats.length,
    totalCostUsd,
    conversationCount: repeats[0]?.length ?? 0,
    perRepeat,
    mean: means as MetricSet,
    stdDev: sigma as Record<MetricName, number>,
    conversations: repeats[0] ?? [],
  };
}
