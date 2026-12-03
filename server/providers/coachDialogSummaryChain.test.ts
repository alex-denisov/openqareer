import { describe, expect, it } from 'vitest';
import type { CoachTurnInput } from '../domain/coach';
import { buildCoachChainProvider, chainRoutes, MODEL_CHAINS } from './modelChains';
import type { CoachProvider } from './coachProvider';
import { output } from '../data/sqliteTestHarness';

const input = (extra: Partial<CoachTurnInput>): CoachTurnInput => ({
  candidateReference: 'candidate-test-001',
  dataClass: 'personal',
  locale: 'ru-RU',
  phase: 'discovery',
  messages: [{ id: 'm1', role: 'user', content: 'Привет' }],
  ...extra,
});

describe('цепочка скользящей сводки', () => {
  it('ступени дешёвые: пул по цене и низкое рассуждение', () => {
    const routes = chainRoutes(MODEL_CHAINS.dialogSummary, { openrouter: 'k' });
    expect(routes.map((route) => route.model)).toEqual([
      'deepseek/deepseek-v4-flash',
      'z-ai/glm-5.3-flash',
      'deepseek/deepseek-v4.1-flash-1017',
    ]);
    for (const route of routes) {
      expect(route.pool).toBe('price');
      expect(route.reasoningEffort).toBe('low');
    }
  });

  it('служебный шаг сводки идёт по своей цепочке, ходы Free и платного — по прежним', async () => {
    const seen: string[] = [];
    const queue = buildCoachChainProvider({
      credentials: { openrouter: 'k' },
      buildStage: (route): CoachProvider => ({
        createTurn: async () => {
          seen.push(`${route.model}:${route.reasoningEffort ?? 'registry'}`);
          return output;
        },
      }),
    });
    await queue.createTurn(input({ internalPurpose: 'dialog-summary' }), 'k1');
    await queue.createTurn(input({}), 'k2');
    await queue.createTurn(input({ modelTier: 'free' }), 'k3');
    expect(seen).toEqual([
      'deepseek/deepseek-v4-flash:low',
      'deepseek/deepseek-v4.1-flash-1017:registry',
      'z-ai/glm-5.3-flash:registry',
    ]);
  });
});
