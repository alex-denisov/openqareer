import { compareReports, hasRegression, type MetricComparison } from './compare';
import { METRIC_NAMES } from './metrics';
import type { EvalReport, MetricName } from './types';

export const METRIC_LABELS: Readonly<Record<MetricName, string>> = {
  validJsonRate: 'Доля валидных ответов (JSON-контракт)',
  turnsToUseful: 'Ходов до результата',
  evictedFactUseRate: 'Факт из вытесненной части использован',
  neededProposalRate: 'Нужные предложения выданы',
  extraProposalRate: 'Лишние предложения',
  factUseRate: 'Факты беседы использованы',
  techWordRate: 'Ходов с техническими словами',
  languageOkRate: 'Язык ответа верный',
  ruleComplianceRate: 'Правила (один вопрос, ≤ 60 слов)',
  inputTokensPerTurn: 'Токенов входа на ход',
  outputTokensPerTurn: 'Токенов выхода на ход',
  costPerDialogUsd: 'Стоимость диалога, $',
  judgeMean: 'Оценка судьи (1–5)',
};

const PERCENT = new Set<MetricName>([
  'validJsonRate',
  'evictedFactUseRate',
  'neededProposalRate',
  'extraProposalRate',
  'factUseRate',
  'techWordRate',
  'languageOkRate',
  'ruleComplianceRate',
]);

export function formatMetric(metric: MetricName, value: number | null): string {
  if (value === null) return '—';
  if (PERCENT.has(metric)) return `${(value * 100).toFixed(1)}%`;
  if (metric === 'costPerDialogUsd') return value.toFixed(4);
  if (metric.endsWith('PerTurn')) return Math.round(value).toString();
  return value.toFixed(2);
}

function formatDelta(metric: MetricName, delta: number | null): string {
  if (delta === null) return '—';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  return sign + formatMetric(metric, Math.abs(delta));
}

export function renderReport(report: EvalReport): string {
  return [
    `# Эвал консультанта: ${report.label}`,
    '',
    `Режим: ${report.mode}${report.model ? `, модель ${report.model}` : ''}; бесед ${report.conversationCount}; повторов ${report.repeats}; расход $${report.totalCostUsd.toFixed(4)}.`,
    '',
    '| Метрика | Значение | σ по повторам |',
    '|---|---|---|',
    ...METRIC_NAMES.map(
      (metric) =>
        `| ${METRIC_LABELS[metric]} | ${formatMetric(metric, report.mean[metric])} | ${report.stdDev[metric].toFixed(3)} |`,
    ),
  ].join('\n');
}

const VERDICT_TEXT = {
  regress: 'РЕГРЕСС',
  improve: 'лучше',
  same: 'в шуме',
  tracked: 'отслеживается',
} as const;

export function renderComparison(
  before: EvalReport,
  after: EvalReport,
  comparisons: readonly MetricComparison[] = compareReports(before, after),
): string {
  return [
    `# Сравнение: ${before.label} → ${after.label}`,
    '',
    '| Метрика | До | После | Разница | Допуск | Вывод |',
    '|---|---|---|---|---|---|',
    ...comparisons.map(
      (item) =>
        `| ${METRIC_LABELS[item.metric]} | ${formatMetric(item.metric, item.before)} | ${formatMetric(item.metric, item.after)} | ${formatDelta(item.metric, item.delta)} | ±${formatMetric(item.metric, item.tolerance)} | ${VERDICT_TEXT[item.verdict]} |`,
    ),
    '',
    hasRegression([...comparisons])
      ? 'Итог: есть регресс, выкатывать нельзя.'
      : 'Итог: регресса нет.',
  ].join('\n');
}
