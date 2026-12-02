import { describe, expect, it } from 'vitest';
import type { CoachTurnInput } from './coach';
import { coachInputComposition } from './coachInputComposition';
import { serializeCoachInput } from './coachInputSerialization';

const input: CoachTurnInput = {
  candidateReference: 'candidate-test-001',
  dataClass: 'personal',
  locale: 'ru-RU',
  phase: 'discovery',
  stageContext: 'Экран «Сегодня»: черновик письма'.repeat(20),
  resumeContext: { experiences: [{ id: 'e1', title: 'Руководитель платформы' }] } as never,
  messages: [
    { id: 'm1', role: 'user', content: 'Расскажу про опыт руководства платформой' },
    { id: 'm2', role: 'assistant', content: 'Сколько человек было в команде?' },
  ],
};

describe('coachInputComposition (B-H0)', () => {
  it('splits the serialized input into named blocks that add up to its size', () => {
    const composition = coachInputComposition(input);
    const serialized = Buffer.byteLength(serializeCoachInput(input), 'utf8');

    expect(composition.blocks.stageContext).toBeGreaterThan(0);
    expect(composition.blocks.resumeContext).toBeGreaterThan(0);
    expect(composition.blocks.conversation).toBeGreaterThan(0);
    expect(composition.blocks.outputContract).toBeGreaterThan(1_000);
    expect(composition.blocks.instructions).toBeGreaterThan(1_000);
    expect(composition.blocks.careerContext).toBeUndefined();
    const inputBlocks = Object.entries(composition.blocks)
      .filter(([name]) => name !== 'instructions')
      .reduce((sum, [, tokens]) => sum + tokens, 0);
    // bytes/4 rounded up per block: within one token per block of the whole.
    expect(Math.abs(inputBlocks * 4 - serialized)).toBeLessThan(4 * 16);
    expect(composition.estimatedTokens).toBe(
      Object.values(composition.blocks).reduce((sum, tokens) => sum + tokens, 0),
    );
  });

  it('carries sizes only, never any text of the turn', () => {
    const json = JSON.stringify(coachInputComposition(input));
    expect(json).not.toContain('руководства');
    expect(json).not.toContain('черновик');
    expect(json).not.toContain('candidate-test-001');
  });
});
