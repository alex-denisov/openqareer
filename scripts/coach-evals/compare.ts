import { EVAL_CONFIG } from './config';
import { METRIC_NAMES } from './metrics';
import type { EvalReport, MetricName } from './types';

export type Verdict = 'regress' | 'improve' | 'same' | 'tracked';

export interface MetricComparison {
  readonly metric: MetricName;
  readonly before: number | null;
  readonly after: number | null;
  readonly delta: number | null;
  /** Допуск: max(noiseSigma × σ, пол); разница внутри допуска — шум. */
  readonly tolerance: number;
  readonly verdict: Verdict;
}

const LOWER_IS_BETTER = new Set<MetricName>(EVAL_CONFIG.regression.lowerIsBetter);
const GATES = new Set<MetricName>(EVAL_CONFIG.regression.gates);

export function compareReports(before: EvalReport, after: EvalReport): MetricComparison[] {
  return METRIC_NAMES.map((metric) => {
    const a = before.mean[metric];
    const b = after.mean[metric];
    const sigma = Math.sqrt((before.stdDev[metric] ** 2 + after.stdDev[metric] ** 2) / 2);
    const tolerance = Math.max(
      EVAL_CONFIG.regression.noiseSigma * sigma,
      EVAL_CONFIG.regression.floors[metric],
    );
    if (a === null || b === null) {
      return { metric, before: a, after: b, delta: null, tolerance, verdict: 'tracked' as const };
    }
    const delta = b - a;
    const worse = LOWER_IS_BETTER.has(metric) ? delta : -delta;
    let verdict: Verdict = 'same';
    if (Math.abs(delta) > tolerance) verdict = worse > 0 ? 'regress' : 'improve';
    if (!GATES.has(metric) && verdict === 'regress') verdict = 'tracked';
    return { metric, before: a, after: b, delta, tolerance, verdict };
  });
}

export function hasRegression(comparisons: readonly MetricComparison[]): boolean {
  return comparisons.some((item) => item.verdict === 'regress');
}
