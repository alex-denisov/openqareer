import type { MetricName } from './types';

/** Настройки эвалов консультанта (B-H8). Менять только осознанно: от них зависит гейт слияний. */
export const EVAL_CONFIG = {
  /** Повторов живого прогона: по ним считается шум. В режиме записей — 1 (ответы фиксированы). */
  liveRepeats: 3,
  /** Потолок расхода живого прогона вместе с судьёй, USD. */
  maxBudgetUsd: 3,
  /** Модель консультанта по умолчанию для `--live`; цепочка GLM/DeepSeek, без Luna и Vertex. */
  defaultModel: 'deepseek/deepseek-v4.1-flash-1017',
  /** Модели, которые разрешено указывать флагом `--model`. */
  allowedModels: [
    'deepseek/deepseek-v4.1-flash-1017',
    'deepseek/deepseek-v4.1-flash',
    'deepseek/deepseek-v4-flash',
    'z-ai/glm-5.3-flash',
  ],
  /** Судья: отдельный дешёвый вызов из той же цепочки, один на беседу. */
  judgeModel: 'deepseek/deepseek-v4.1-flash-1017',
  judgeCriteria: [
    {
      id: 'accuracy',
      text: 'Точность: ответ опирается на факты беседы и профиля, ничего не выдумывает.',
    },
    { id: 'one_question', text: 'Один вопрос: не больше одного вопроса за ход, он по делу.' },
    {
      id: 'fact_reference',
      text: 'Ссылка на факт: ответ показывает, что консультант помнит сказанное раньше.',
    },
    { id: 'length', text: 'Длина: коротко, без воды, без перечней там, где просили одно.' },
    { id: 'tone', text: 'Тон: спокойный, уважительный, без канцелярита и без технических слов.' },
  ],
  /** Шкала судьи: целое от 1 до 5. */
  judgeScale: { min: 1, max: 5 },
  /** Слова, которых нет в тексте кандидату (без системных меток и технических приписок). */
  techWordPatterns: [
    'токен',
    'промпт',
    'json',
    'схем[аыуе] ответа',
    'api',
    'модел[ьи] (?:ии|языков)',
    'llm',
    'memory:[a-z0-9_-]+',
    'document:[0-9a-f-]+',
    'evidenceRefs',
    'провайдер',
    'кэш',
  ],
  /** Правило консультанта: без запроса разбора реплика не длиннее. */
  maxWordsPlainReply: 60,
  /** Ходов-итого для беседы, где результат не достигнут: число ходов + штраф. */
  unreachedGoalPenaltyTurns: 1,
  /**
   * Порог регресса: метрика ухудшилась, если разница средних больше
   * max(noiseSigma × σ, floor). Для метрик «чем меньше, тем лучше» направление обратное.
   */
  regression: {
    noiseSigma: 2,
    floors: {
      validJsonRate: 0.01,
      turnsToUseful: 0.5,
      evictedFactUseRate: 0.05,
      neededProposalRate: 0.05,
      extraProposalRate: 0.05,
      factUseRate: 0.05,
      techWordRate: 0.01,
      languageOkRate: 0.01,
      ruleComplianceRate: 0.03,
      inputTokensPerTurn: 0,
      outputTokensPerTurn: 0,
      costPerDialogUsd: 0,
      judgeMean: 0.2,
    } satisfies Record<MetricName, number>,
    /** Метрики-гейты; прочие (токены, стоимость) только отслеживаются. */
    gates: [
      'validJsonRate',
      'turnsToUseful',
      'evictedFactUseRate',
      'neededProposalRate',
      'extraProposalRate',
      'factUseRate',
      'techWordRate',
      'languageOkRate',
      'ruleComplianceRate',
      'judgeMean',
    ] satisfies MetricName[],
    /** Метрики, где рост — это ухудшение. */
    lowerIsBetter: [
      'turnsToUseful',
      'extraProposalRate',
      'techWordRate',
      'inputTokensPerTurn',
      'outputTokensPerTurn',
      'costPerDialogUsd',
    ] satisfies MetricName[],
  },
} as const;
