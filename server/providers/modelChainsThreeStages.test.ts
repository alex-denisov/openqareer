import { describe, expect, it } from 'vitest';
import { BULK_LANE_PINS } from './bulkLlmConfig';
import { chainStageLabel, MODEL_CHAINS } from './modelChains';
import { OPENROUTER_POOLS } from './openRouterPools';
import { openRouterRouting } from './openRouterPrivacy';

const V41 = 'openrouter:deepseek/deepseek-v4.1-flash';
const M1017 = 'openrouter:deepseek/deepseek-v4.1-flash-1017';
const GLM = 'openrouter:z-ai/glm-5.3-flash';
const V4 = 'openrouter:deepseek/deepseek-v4-flash';
const labels = (mechanic: keyof typeof MODEL_CHAINS) => MODEL_CHAINS[mechanic].map(chainStageLabel);

describe('цепочки в три ступени без Luna и Vertex (решение владельца 01.12)', () => {
  it.each(Object.keys(MODEL_CHAINS) as (keyof typeof MODEL_CHAINS)[])('%s: не меньше трёх разных моделей, только OpenRouter', (mechanic) => {
    const chain = labels(mechanic);
    expect(new Set(chain).size).toBe(chain.length);
    expect(chain.length).toBeGreaterThanOrEqual(3);
    for (const stage of chain) expect(stage.startsWith('openrouter:')).toBe(true);
  });

  it('порядок ступеней по замеру круга 5', () => {
    expect(labels('coach')).toEqual([M1017, V41, GLM]);
    expect(labels('coachFree')).toEqual([GLM, M1017, V41]);
    expect(labels('resumeParsing')).toEqual([M1017, V41, GLM]);
    expect(labels('experienceBullets')).toEqual([GLM, M1017, V41]);
    expect(labels('kpiImport')).toEqual([GLM, M1017, V41]);
    expect(labels('bulk')).toEqual([M1017, V41, GLM]);
    expect(labels('roleNames')).toEqual([V41, M1017, GLM]);
    expect(labels('linkedinDrafts')).toEqual([V41, M1017, GLM]);
    expect(labels('coverLetters')).toEqual([V41, M1017, GLM]);
    expect(labels('contactMessages')).toEqual([GLM, V41, M1017]);
    expect(labels('skillQuizzes')).toEqual([M1017, V41, GLM]);
    expect(labels('goalTaskSuggestions')).toEqual([V41, GLM, M1017]);
    expect(labels('systemDesignTasks')).toEqual([V41, GLM, M1017]);
    expect(labels('campaignRoles')).toEqual([V4, M1017, GLM]);
  });

  it('у каждой модели цепочек есть пул fp8 с потолком цены', () => {
    for (const chain of Object.values(MODEL_CHAINS)) {
      for (const stage of chain) {
        if (stage.provider !== 'openrouter') continue;
        expect(OPENROUTER_POOLS[stage.model], stage.model).toMatchObject({ quantization: 'fp8' });
      }
    }
  });
});

describe('пул хостов вместо закреплённого списка', () => {
  it('кандидатский запрос: fp8, потолок, по цене с порогом задержки, переход между хостами, без сбора данных', () => {
    expect(openRouterRouting({ personal: true, model: 'z-ai/glm-5.3-flash' }).provider).toEqual({
      data_collection: 'deny',
      quantizations: ['fp8'],
      max_price: { prompt: 0.15, completion: 0.5 },
      sort: 'price',
      preferred_max_latency: { p90: 3 },
      allow_fallbacks: true,
    });
  });

  it('письмо и сообщения (кандидат ждёт): без пула, по задержке — замер 01.12 на пуле fp8 3–4 из 6 против 6 из 6', () => {
    const { provider } = openRouterRouting({ personal: true, fastest: true, model: 'deepseek/deepseek-v4.1-flash' });
    expect(provider).toEqual({ data_collection: 'deny', sort: 'latency' });
  });

  it('модель вне пулов: прежний блок', () => {
    expect(openRouterRouting({ personal: true, model: 'other/model' }).provider).toEqual({ data_collection: 'deny' });
  });

  it('фон: ни одной закреплённой полосы, все модели в пуле', () => {
    for (const [model, lane] of Object.entries(BULK_LANE_PINS)) {
      expect(lane.pool, model).toBeDefined();
      expect(lane.quantization).toBe('fp8');
    }
  });
});
