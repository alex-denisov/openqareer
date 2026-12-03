import { describe, expect, it } from 'vitest';
import { renderReport, summarizeJournal, summarizeTurns } from './measure-coach-input-lib.mjs';

const call = (turn, role, phase, input, output, extra = {}) => ({
  turn_key: turn,
  created_at: `2026-12-02T10:00:${String(turn.length).padStart(2, '0')}Z`,
  role,
  split: null,
  phase,
  outcome: 'ok',
  blocks_json: JSON.stringify({ instructions: 5_000, outputContract: 1_900, conversation: 600 }),
  estimated_tokens: 8_000,
  input_tokens: input,
  output_tokens: output,
  cached_input_tokens: 0,
  reasoning_tokens: 0,
  ...extra,
});

describe('measure-coach-input aggregation (B-H0)', () => {
  it('counts calls per turn by phase and the cache and reasoning shares', () => {
    const rows = [
      call('a', 'career_expert', 'market', 10_000, 1_000, {
        cached_input_tokens: 5_000,
        reasoning_tokens: 200,
      }),
      call('a', 'career_strategist', 'market', 10_000, 3_000, {
        cached_input_tokens: 5_000,
        reasoning_tokens: 600,
      }),
      call('a', 'career_consultant', 'market', 10_000, 1_000),
      call('bb', 'career_consultant', 'discovery', 6_000, 800),
    ];
    const journal = summarizeJournal(rows);

    expect(journal.turns).toBe(2);
    expect(journal.byPhase.find((row) => row.phase === 'market')).toMatchObject({
      callsPerTurn: 3,
      inputPerTurn: 30_000,
    });
    expect(journal.byPhase.find((row) => row.phase === 'discovery')?.callsPerTurn).toBe(1);
    expect(journal.cacheShare).toBeCloseTo(10_000 / 36_000);
    expect(journal.reasoningShare).toBeCloseTo(800 / 5_800);
    expect(journal.blocks[0]).toMatchObject({ block: 'instructions', meanPerCall: 5_000 });
  });

  it('keeps only the newest N turns', () => {
    const rows = ['a', 'bb', 'ccc'].map((turn) =>
      call(turn, 'career_consultant', 'discovery', 1, 1),
    );
    expect(summarizeJournal(rows, 2).turns).toBe(2);
  });

  it('summarizes the turns table per phase and renders without a journal', () => {
    const turns = summarizeTurns([
      { phase: 'market', input_tokens: 10_000, output_tokens: 2_000 },
      { phase: 'market', input_tokens: 20_000, output_tokens: 4_000 },
      { phase: 'market', input_tokens: null, output_tokens: null },
    ]);
    expect(turns).toEqual([
      {
        phase: 'market',
        turns: 2,
        inputMean: 15_000,
        inputP50: 10_000,
        inputP95: 20_000,
        outputMean: 3_000,
        outputP95: 4_000,
      },
    ]);
    expect(renderReport({ turns, journal: summarizeJournal([]) })).toContain(
      'заработает после выкатки B-H0',
    );
  });
});
