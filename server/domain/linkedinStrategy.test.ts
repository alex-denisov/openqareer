import { describe, expect, it } from 'vitest';
import { strategyForWriter, strategyInstruction, strategySchema } from './linkedinStrategy';

const valid = {
  voiceSamples: [{ title: 'Пост', kind: 'post', text: 'Мы убрали сверку.' }],
  audience: 'Руководители логистики',
  topics: ['Склад', 'Транспорт', 'Команда'],
  frequency: 'weekly',
};

describe('strategySchema', () => {
  it('принимает «Раз в неделю» и «Раз в 2 недели», чаще нельзя', () => {
    expect(strategySchema.safeParse(valid).success).toBe(true);
    expect(strategySchema.safeParse({ ...valid, frequency: 'biweekly' }).success).toBe(true);
    expect(strategySchema.safeParse({ ...valid, frequency: 'daily' }).success).toBe(false);
    expect(strategySchema.safeParse({ ...valid, frequency: 'twice_weekly' }).success).toBe(false);
  });
  it('тем от 3 до 5 без повторов, текстов не больше трёх', () => {
    expect(strategySchema.safeParse({ ...valid, topics: ['А', 'Б'] }).success).toBe(false);
    expect(
      strategySchema.safeParse({ ...valid, topics: ['1', '2', '3', '4', '5', '6'] }).success,
    ).toBe(false);
    expect(
      strategySchema.safeParse({ ...valid, topics: ['Склад', 'склад', 'Команда'] }).success,
    ).toBe(false);
    const four = Array.from({ length: 4 }, () => valid.voiceSamples[0]);
    expect(strategySchema.safeParse({ ...valid, voiceSamples: four }).success).toBe(false);
  });
});

describe('prompt', () => {
  const strategy = {
    ...valid,
    voiceSamples: valid.voiceSamples as never,
    frequency: 'weekly' as const,
  };
  it('передаёт голос, аудиторию и темы модели', () => {
    const input = strategyForWriter(strategy);
    expect(input).toEqual({
      voiceSamples: ['Мы убрали сверку.'],
      audience: 'Руководители логистики',
      topics: valid.topics,
    });
    const text = strategyInstruction(input);
    expect(text).toContain('voiceSamples');
    expect(text).toContain('audience');
  });
  it('без стратегии — пусто', () => {
    expect(strategyForWriter(null)).toBeUndefined();
    expect(strategyInstruction(undefined)).toBe('');
  });
});
