import { describe, expect, it } from 'vitest';
import { COACH_TURN_JSON_SCHEMA, coachProviderTurnResultSchema } from './coach';
import {
  COACH_REPLY_JSON_SCHEMA,
  coachOutputSchemaFor,
  coachReplySchemaEnabled,
} from './coachReplySchema';

const STRATEGIST_FIELDS = ['careerTrack', 'actionProposals'];

describe('COACH_REPLY_JSON_SCHEMA (B-H2)', () => {
  it('is the full schema minus the strategist fields, nothing else', () => {
    const fullKeys = Object.keys(COACH_TURN_JSON_SCHEMA.properties);
    const replyKeys = Object.keys(COACH_REPLY_JSON_SCHEMA.properties);

    expect(replyKeys).toEqual(fullKeys.filter((key) => !STRATEGIST_FIELDS.includes(key)));
    expect(COACH_REPLY_JSON_SCHEMA.required).toEqual(
      COACH_TURN_JSON_SCHEMA.required.filter((key) => !STRATEGIST_FIELDS.includes(key)),
    );
    for (const key of replyKeys) {
      expect(
        COACH_REPLY_JSON_SCHEMA.properties[key as keyof typeof COACH_REPLY_JSON_SCHEMA.properties],
      ).toBe(
        COACH_TURN_JSON_SCHEMA.properties[key as keyof typeof COACH_TURN_JSON_SCHEMA.properties],
      );
    }
    expect(COACH_REPLY_JSON_SCHEMA.additionalProperties).toBe(false);
  });

  it('is at least 60 % shorter than the full schema', () => {
    const full = JSON.stringify(COACH_TURN_JSON_SCHEMA).length;
    const reply = JSON.stringify(COACH_REPLY_JSON_SCHEMA).length;
    expect(reply).toBeLessThan(full * 0.4);
  });
});

describe('coachOutputSchemaFor (B-H2)', () => {
  const consultant = { activeRole: 'career_consultant' as const };

  it('gives the short schema only to the consultant reply', () => {
    expect(coachOutputSchemaFor(consultant, { split: 'reply' }, true).name).toBe(
      'career_coach_reply',
    );
    expect(coachOutputSchemaFor({}, { split: 'reply' }, true).name).toBe('career_coach_reply');
  });

  it('keeps the full schema everywhere else', () => {
    const full = { name: 'career_coach_turn', schema: COACH_TURN_JSON_SCHEMA };
    expect(coachOutputSchemaFor(consultant, undefined, true)).toEqual(full);
    expect(coachOutputSchemaFor(consultant, { split: 'analysis' }, true)).toEqual(full);
    expect(
      coachOutputSchemaFor({ activeRole: 'career_strategist' }, { split: 'reply' }, true),
    ).toEqual(full);
    expect(coachOutputSchemaFor({ activeRole: 'career_expert' }, { split: 'reply' }, true)).toEqual(
      full,
    );
    expect(
      coachOutputSchemaFor(
        { ...consultant, internalPurpose: 'consultant-summary' },
        { split: 'reply' },
        true,
      ),
    ).toEqual(full);
  });
});

describe('the short schema has its own switch (B-H2)', () => {
  const consultant = { activeRole: 'career_consultant' as const };

  it('is off by default: even the split reply keeps the full schema', () => {
    expect(coachReplySchemaEnabled({})).toBe(false);
    expect(coachReplySchemaEnabled({ OPENQAREER_COACH_REPLY_SCHEMA: 'off' })).toBe(false);
    expect(coachOutputSchemaFor(consultant, { split: 'reply' }, false).name).toBe(
      'career_coach_turn',
    );
  });

  it('is on only with the explicit value', () => {
    expect(coachReplySchemaEnabled({ OPENQAREER_COACH_REPLY_SCHEMA: 'on' })).toBe(true);
    expect(coachReplySchemaEnabled({ OPENQAREER_COACH_REPLY_SCHEMA: '1' })).toBe(true);
    expect(coachReplySchemaEnabled({ OPENQAREER_COACH_REPLY_SCHEMA: 'yes' })).toBe(false);
  });
});

describe('a reply-shaped answer parses to the same result as the full one (B-H2)', () => {
  const base = {
    message: 'Какой результат дал запуск?',
    phase: 'evidence',
    memoryCandidates: [
      {
        kind: 'fact',
        domain: 'responsibility',
        statement: 'Кандидат запускал продукт.',
        confidence: 'candidate-reported',
        sourceMessageIds: ['m1'],
        sensitive: false,
      },
    ],
    nextQuestion: 'Какой был результат?',
    completeness: { known: ['запуск'], unknown: ['результат'] },
    safety: { needsHuman: false, reason: null },
    adaptationTask: null,
    nextSection: null,
  };
  const fixtures = [
    base,
    { ...base, quickReplies: ['Расскажу', 'Не помню', 'Пропустить'], nextSection: 'profile' },
    { ...base, memoryCandidates: [], nextQuestion: null, phase: 'discovery' },
    {
      ...base,
      adaptationTask: { targetTaskId: null, title: 'Письмо', description: '', dueDate: null },
    },
  ];

  it.each(fixtures.map((fixture, index) => [index, fixture] as const))(
    'seed turn %i',
    (_index, replyShaped) => {
      const fromReply = coachProviderTurnResultSchema.parse(replyShaped);
      const fromFull = coachProviderTurnResultSchema.parse({
        ...replyShaped,
        careerTrack: null,
        actionProposals: [],
      });

      expect(fromReply).toEqual(fromFull);
      expect(fromReply.careerTrack).toBeNull();
      expect(fromReply.actionProposals).toEqual([]);
    },
  );
});
