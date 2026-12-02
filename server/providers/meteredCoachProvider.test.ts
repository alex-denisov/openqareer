import { describe, expect, it } from 'vitest';
import type { CoachTurnInput } from '../domain/coach';
import { CoachProviderError, type CoachProvider, type CoachProviderResult } from './coachProvider';
import { MeteredCoachProvider, type CoachCallRecord } from './meteredCoachProvider';

const input: CoachTurnInput = {
  candidateReference: 'candidate-test-001',
  dataClass: 'personal',
  locale: 'ru-RU',
  phase: 'market',
  activeRole: 'career_strategist',
  messages: [{ id: 'm1', role: 'user', content: 'Секретная реплика про зарплату' }],
};
const answer = {
  provider: 'openrouter',
  model: 'deepseek/x',
  responseId: 'r1',
  usage: {
    inputTokens: 9_000,
    outputTokens: 1_500,
    totalTokens: 10_500,
    cachedInputTokens: 6_000,
    reasoningTokens: 700,
    costUsd: 0.002,
  },
  result: {},
} as unknown as CoachProviderResult;

describe('MeteredCoachProvider (B-H0)', () => {
  it('records one row per role call with blocks, usage and turn key, without content', async () => {
    const rows: CoachCallRecord[] = [];
    const provider = new MeteredCoachProvider({
      inner: { createTurn: async () => answer },
      sink: (row) => rows.push(row),
    });

    const result = await provider.createTurn(input, 'key-1', {
      split: 'analysis',
      turnKey: 'turn-77',
    });

    expect(result).toBe(answer);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      role: 'career_strategist',
      split: 'analysis',
      phase: 'market',
      outcome: 'ok',
      provider: 'openrouter',
      model: 'deepseek/x',
      inputTokens: 9_000,
      outputTokens: 1_500,
      cachedInputTokens: 6_000,
      reasoningTokens: 700,
    });
    expect(rows[0]!.blocks.conversation).toBeGreaterThan(0);
    expect(rows[0]!.turnKey).toMatch(/^[0-9a-f]{16}$/);
    expect(rows[0]!.turnKey).not.toContain('turn-77');
    expect(JSON.stringify(rows[0])).not.toContain('Секретная');
  });

  it('records a refused call with its error code and rethrows', async () => {
    const rows: CoachCallRecord[] = [];
    const inner: CoachProvider = {
      createTurn: async () => {
        throw new CoachProviderError('provider_output_invalid', 502, true);
      },
    };
    const provider = new MeteredCoachProvider({ inner, sink: (row) => rows.push(row) });

    await expect(provider.createTurn(input, 'key-2')).rejects.toBeInstanceOf(CoachProviderError);
    expect(rows[0]).toMatchObject({ outcome: 'provider_output_invalid', split: null });
  });

  it('never fails the turn when the journal does', async () => {
    const provider = new MeteredCoachProvider({
      inner: { createTurn: async () => answer },
      sink: () => {
        throw new Error('disk full');
      },
    });
    await expect(provider.createTurn(input, 'key-3')).resolves.toBe(answer);
  });
});
