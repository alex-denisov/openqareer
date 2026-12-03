import { describe, expect, it } from 'vitest';
import type { CoachTurnInput } from '../domain/coach';
import { CoachProviderError, type CoachProvider, type CoachProviderResult } from './coachProvider';
import { MeteredCoachProvider, type CoachCallRecord } from './meteredCoachProvider';

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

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
    expect(rows).toHaveLength(0);
    await settle();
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
    await settle();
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
    await settle();
  });

  it('counts the contract block only when the answering stage put it in the input', async () => {
    const rows: CoachCallRecord[] = [];
    const shaped = (contractInInput: boolean) =>
      new MeteredCoachProvider({
        inner: {
          createTurn: async () =>
            ({
              ...answer,
              requestShape: { contractInInput, schemaName: 'career_coach_turn' },
            }) as CoachProviderResult,
        },
        sink: (row) => rows.push(row),
      });
    await shaped(true).createTurn(input, 'key-4');
    await shaped(false).createTurn(input, 'key-5');
    await settle();

    expect(rows[0]!.schemaInInput).toBe(true);
    expect(rows[0]!.blocks.outputContract).toBeGreaterThan(1_000);
    expect(rows[1]!.schemaInInput).toBe(false);
    expect(rows[1]!.blocks.outputContract).toBeUndefined();
    expect(rows[0]!.estimatedTokens - rows[1]!.estimatedTokens).toBe(
      rows[0]!.blocks.outputContract,
    );
  });

  it('keeps the result of every stage of the queue, for a success and for a refusal', async () => {
    const rows: CoachCallRecord[] = [];
    const attempts = [
      { provider: 'openrouter', model: 'a', status: 'failed', code: 'provider_output_invalid' },
      { provider: 'openrouter', model: 'b', status: 'succeeded' },
    ] as const;
    const ok = new MeteredCoachProvider({
      inner: {
        createTurn: async () =>
          ({
            ...answer,
            routing: { fallbackUsed: true, attempts: [...attempts] },
          }) as CoachProviderResult,
      },
      sink: (row) => rows.push(row),
    });
    const refused = new MeteredCoachProvider({
      inner: {
        createTurn: async () => {
          throw new CoachProviderError('provider_output_invalid', 502, true, undefined, undefined, [
            ...attempts,
          ]);
        },
      },
      sink: (row) => rows.push(row),
    });
    await ok.createTurn(input, 'key-6');
    await refused.createTurn(input, 'key-7').catch(() => undefined);
    await settle();

    expect(rows[0]!.attempts).toEqual([
      { provider: 'openrouter', model: 'a', status: 'failed', code: 'provider_output_invalid' },
      { provider: 'openrouter', model: 'b', status: 'succeeded', code: null },
    ]);
    expect(rows[1]!.attempts).toHaveLength(2);
  });

  it('counts the short contract when the answering stage asked for the short schema', async () => {
    const rows: CoachCallRecord[] = [];
    const shaped = (schemaName: string) =>
      new MeteredCoachProvider({
        inner: {
          createTurn: async () =>
            ({
              ...answer,
              requestShape: { contractInInput: true, schemaName },
            }) as CoachProviderResult,
        },
        sink: (row) => rows.push(row),
      });
    await shaped('career_coach_turn').createTurn(input, 'key-8');
    await shaped('career_coach_reply').createTurn(input, 'key-9');
    await settle();

    expect(rows[1]!.schemaName).toBe('career_coach_reply');
    expect(rows[1]!.blocks.outputContract!).toBeLessThan(rows[0]!.blocks.outputContract! * 0.4);
  });
});
