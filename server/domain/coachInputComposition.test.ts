import { describe, expect, it } from 'vitest';
import type { CoachTurnInput } from './coach';
import { coachInputComposition, compositionOfSerializedInput } from './coachInputComposition';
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

  it('drops the contract block when the stage does not send the contract in the input', () => {
    const withContract = coachInputComposition(input);
    const without = coachInputComposition(input, { outputContract: false });
    expect(without.blocks.outputContract).toBeUndefined();
    expect(withContract.estimatedTokens - without.estimatedTokens).toBe(
      withContract.blocks.outputContract,
    );
  });

  it('knows every key of a full input: nothing falls into the unknown block', () => {
    const full = {
      ...input,
      activeRole: 'career_strategist',
      internalPurpose: 'structured-stage',
      careerContext: { roles: [] },
      rejectedProposals: ['x'],
      priorRoleContributions: [
        { role: 'career_expert', summary: 's', evidenceRefs: [], unknowns: [] },
      ],
      marketObservations: [],
      correctionCards: [{ place: 'p', from: 'a', to: 'b' }],
      resumeEditCard: { place: 'p' },
      knowledgeContext: {
        confirmedFacts: [],
        documents: [],
        openQuestions: [],
        consultantHistory: {
          summaries: [],
          messageSnippets: [{ conversationId: 'c', role: 'user', excerpt: 'e' }],
        },
      },
    } as unknown as CoachTurnInput;
    const keys = Object.keys(JSON.parse(serializeCoachInput(full)) as object);

    const composition = coachInputComposition(full);
    expect(composition.unknownKeys).toEqual([]);
    expect(composition.blocks.unknown).toBeUndefined();
    expect(keys.length).toBeGreaterThan(14);
  });

  it('puts a key it does not know into the unknown block, counted by name', () => {
    const composition = compositionOfSerializedInput(
      { phase: 'x', brandNewBlock: 'y'.repeat(400) },
      0,
    );
    expect(composition.unknownKeys).toEqual(['brandNewBlock']);
    expect(composition.blocks.unknown).toBeGreaterThanOrEqual(100);
    expect(composition.blocks.turnTail).toBeLessThan(10);
  });

  it('maps the running dialog summary key of the summary branch', () => {
    const composition = compositionOfSerializedInput({ earlierDialogSummary: 'сводка' }, 0);
    expect(composition.unknownKeys).toEqual([]);
    expect(composition.blocks.dialogSummary).toBeGreaterThan(0);
  });
});
