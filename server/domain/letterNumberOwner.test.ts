import { describe, expect, it } from 'vitest';
import { reviewLetterBody, type LetterGateSources } from './letterModelGate';

const SOURCES: LetterGateSources = {
  language: 'ru',
  candidate: [
    '## Директор по ИТ | Вектор Банк | 2019–2022',
    'Отвечал за P&L и бюджет направления.',
    '## Chief Information Officer | Fishance | 2022–2024',
    'Выручка компании выросла до $50M+.',
  ],
  vacancy: ['Chief Information Officer'],
};

const rules = (body: string, sources = SOURCES) =>
  reviewLetterBody(`${body}\n\nРезюме приложено.`, sources).map((item) => item.rule);

describe('B815: сумма из профиля стоит только рядом со своим фактом', () => {
  it('отклоняет выручку, приписанную P&L и бюджету', () => {
    expect(rules('Управлял P&L и бюджетом $50M+.')).toContain('number');
  });

  it('отклоняет то же в английском письме', () => {
    expect(rules('I managed a P&L and budget of $50M+.', { ...SOURCES, language: 'en' })).toContain(
      'number',
    );
  });

  it('общий глагол не переносит выручку на бюджет', () => {
    expect(rules('Бюджет вырос до $50M+.')).toContain('number');
  });

  it.each([
    ['свой факт', 'Выручка выросла до $50M+.'],
    ['своя компания', 'В Fishance довёл показатель до $50M+.'],
    ['факт на другом языке', 'I grew revenue to $50M+.'],
  ])('пропускает: %s', (_name, body) => {
    expect(rules(body)).not.toContain('number');
  });
});
