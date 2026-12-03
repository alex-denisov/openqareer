import { describe, expect, it } from 'vitest';
import { BULK_LANE_PINS } from './bulkLlmConfig';
import { chainRoutes, chainStageLabel, MODEL_CHAINS } from './modelChains';
import { OPENROUTER_POOLS } from './openRouterPools';
import { openRouterRouting } from './openRouterPrivacy';

const V41 = 'openrouter:deepseek/deepseek-v4.1-flash';
const M1017 = 'openrouter:deepseek/deepseek-v4.1-flash-1017';
const GLM = 'openrouter:z-ai/glm-5.3-flash';
const V4 = 'openrouter:deepseek/deepseek-v4-flash';
const labels = (mechanic: keyof typeof MODEL_CHAINS) => MODEL_CHAINS[mechanic].map(chainStageLabel);

describe('цепочки без Luna и Vertex, не хуже текущих по замеру 02.12 (круг 7)', () => {
  it.each(Object.keys(MODEL_CHAINS) as (keyof typeof MODEL_CHAINS)[])('%s: три ступени, только OpenRouter', (mechanic) => {
    const chain = labels(mechanic);
    expect(chain.length).toBeGreaterThanOrEqual(3);
    for (const stage of chain) expect(stage.startsWith('openrouter:')).toBe(true);
  });

  it('порядок ступеней по правилу приёмки: не хуже по годности, p50 и цене', () => {
    // Строго лучше текущих по замеру:
    expect(labels('contactMessages')).toEqual([GLM, V41, M1017]);
    expect(labels('experienceBullets')).toEqual([GLM, M1017, V41]);
    expect(labels('resumeParsing')).toEqual([GLM, V41, M1017]);
    expect(labels('linkedinDrafts')).toEqual([M1017, V41, GLM]);
    expect(labels('skillQuizzes')).toEqual([M1017, V41, GLM]);
    expect(labels('goalTaskSuggestions')).toEqual([V41, GLM, M1017]);
    // Текущая цепочка, Luna или Vertex в хвосте заменены третьей моделью:
    expect(labels('coach')).toEqual([M1017, V41, GLM]);
    expect(labels('coachFree')).toEqual([GLM, V41, M1017]);
    expect(labels('kpiImport')).toEqual([GLM, V41, M1017]);
    expect(labels('coverLetters')).toEqual([V41, GLM, M1017]);
    expect(labels('roleNames')).toEqual([V41, M1017, GLM]);
    expect(labels('systemDesignTasks')).toEqual([V41, GLM, M1017]);
    // Свои цепочки (замер 02.12, круг 8): те же модели, что у письма, но на пуле fp8.
    expect(labels('interviewDebriefs')).toEqual([V41, GLM, M1017]);
    expect(labels('interviewAnswerJudges')).toEqual([V41, GLM, M1017]);
    // Без Luna и так — прежняя:
    expect(labels('campaignRoles')).toEqual([V4, V4, GLM]);
    // Фон: голова прежняя, запасные ступени — на пулах.
    expect(labels('bulk')).toEqual([V4, M1017, GLM]);
    // Скользящая сводка диалога: самая дешёвая модель первой.
    expect(labels('dialogSummary')).toEqual([V4, GLM, M1017]);
  });

  it('пул fp8 — только там, где он выиграл замер: квиз и оценка ответа по задержке, разбор интервью по цене', () => {
    const pools = Object.fromEntries(Object.entries(MODEL_CHAINS).map(([mechanic, chain]) =>
      [mechanic, [...new Set(chainRoutes(chain, { openrouter: 'k' }).map((route) => route.pool ?? 'none'))].join()]));
    expect(pools).toMatchObject({ skillQuizzes: 'latency', interviewAnswerJudges: 'latency', interviewDebriefs: 'price', coverLetters: 'none', coach: 'none' });
    const pooled = Object.entries(pools).filter(([, pool]) => pool !== 'none').map(([mechanic]) => mechanic).sort();
    expect(pooled).toEqual(['dialogSummary', 'interviewAnswerJudges', 'interviewDebriefs', 'skillQuizzes']);
  });
});

describe('маршрут OpenRouter', () => {
  it('без пула — прежний блок: только запрет сбора данных', () => {
    expect(openRouterRouting({ personal: true, model: 'z-ai/glm-5.3-flash' }).provider).toEqual({ data_collection: 'deny' });
  });

  it('письмо по-прежнему выбирает хост по задержке', () => {
    expect(openRouterRouting({ personal: true, fastest: true, model: 'deepseek/deepseek-v4.1-flash' }).provider).toEqual({ data_collection: 'deny', sort: 'latency' });
  });

  it('пул: fp8 под потолком цены, по задержке, переход между хостами — и без данных кандидата', () => {
    expect(openRouterRouting({ personal: false, pool: 'latency', model: 'deepseek/deepseek-v4.1-flash-1017' }).provider).toEqual({
      quantizations: ['fp8'],
      max_price: { prompt: 0.12, completion: 0.5 },
      sort: 'latency',
      allow_fallbacks: true,
    });
  });

  it('пул по цене: самый дешёвый хост fp8 с порогом задержки p90', () => {
    expect(openRouterRouting({ personal: true, pool: 'price', model: 'z-ai/glm-5.3-flash' }).provider).toEqual({
      data_collection: 'deny',
      quantizations: ['fp8'],
      max_price: { prompt: 0.15, completion: 0.5 },
      sort: 'price',
      preferred_max_latency: { p90: 3 },
      allow_fallbacks: true,
    });
  });

  it('фон: голова V4 на прежних хостах, 1017 и GLM — на пулах (закреплённые GLM отвечали 429)', () => {
    expect(BULK_LANE_PINS['deepseek/deepseek-v4-flash']!.pool).toBeUndefined();
    expect(BULK_LANE_PINS['deepseek/deepseek-v4.1-flash-1017']!.pool).toBeDefined();
    expect(BULK_LANE_PINS['z-ai/glm-5.3-flash']!.pool).toBeDefined();
    expect(OPENROUTER_POOLS['z-ai/glm-5.3-flash']!.quantization).toBe('fp8');
  });
});
