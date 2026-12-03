import { describe, expect, it } from 'vitest';
import type { CoachMessage, CoachTurnInput } from './coach';
import {
  DIALOG_FOLD_BATCH,
  DIALOG_WINDOW_MAX,
  DIALOG_WINDOW_MIN,
  buildDialogSummaryInput,
  foldBatch,
  windowAfterSummary,
} from './coachDialogSummary';
import { serializeCoachInput } from './coachInputSerialization';

const dialog = (count: number, chars = 100): CoachMessage[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: `реплика ${index} ${'x'.repeat(chars)}`,
  }));

describe('окно беседы после сводки', () => {
  it('без сводки окно прежнее', () => {
    expect(windowAfterSummary(dialog(20), undefined)).toHaveLength(20);
  });

  it('со сводкой во вход идёт всё после последней покрытой реплики', () => {
    const window = windowAfterSummary(dialog(20), { text: 'S', throughMessageId: 'm9' });
    expect(window[0]?.id).toBe('m10');
    expect(window).toHaveLength(10);
  });

  it('не оставляет меньше восьми последних реплик', () => {
    const window = windowAfterSummary(dialog(20), { text: 'S', throughMessageId: 'm17' });
    expect(window.map((m) => m.id)).toEqual(
      dialog(20)
        .slice(-DIALOG_WINDOW_MIN)
        .map((m) => m.id),
    );
  });

  it('если покрытая реплика старше окна, весь хвост идёт как есть', () => {
    expect(windowAfterSummary(dialog(12), { text: 'S', throughMessageId: 'gone' })).toHaveLength(
      12,
    );
  });
});

describe('пачка для сворачивания', () => {
  it('пусто, пока окно не доросло до верхней границы', () => {
    expect(foldBatch(dialog(DIALOG_WINDOW_MAX - 1))).toEqual([]);
  });

  it('сворачивает самые старые реплики пачкой, оставляя окно не короче нижней границы', () => {
    const batch = foldBatch(dialog(DIALOG_WINDOW_MAX));
    expect(batch).toHaveLength(DIALOG_FOLD_BATCH);
    expect(DIALOG_WINDOW_MAX - batch.length).toBeGreaterThanOrEqual(DIALOG_WINDOW_MIN);
    expect(batch[0]?.id).toBe('m0');
  });

  it('при переполнении бюджета берёт только поместившиеся реплики целиком, остаток уходит на следующий проход', () => {
    const heavy = dialog(DIALOG_WINDOW_MAX, 5_000);
    const batch = foldBatch(heavy);
    expect(batch.length).toBeGreaterThanOrEqual(1);
    expect(batch.length).toBeLessThan(DIALOG_FOLD_BATCH);
    // Ни одна реплика не обрезана молча: содержимое совпадает с исходным.
    for (const message of batch)
      expect(message.content).toBe(heavy.find((m) => m.id === message.id)?.content);
    // Покрытие кончается на последней поданной реплике, а не на последней в списке.
    expect(batch[batch.length - 1]?.id).not.toBe(heavy[heavy.length - 1]?.id);
  });

  it('одна реплика максимальной длины подаётся целиком', () => {
    const huge = dialog(DIALOG_WINDOW_MAX, 100).map((m, i) =>
      i === 0 ? { ...m, content: 'я'.repeat(8_000) } : m,
    );
    const batch = foldBatch(huge);
    expect(batch[0]?.content).toHaveLength(8_000);
  });
});

describe('вход сводки и сериализация', () => {
  const identity = {
    candidateReference: 'candidate-test-001',
    dataClass: 'personal' as const,
    locale: 'ru-RU' as const,
  };

  it('вход сводки: прежний текст в контексте, реплики целиком, служебная цель', () => {
    const input = buildDialogSummaryInput(identity, 'ПРЕЖНЯЯ', dialog(3));
    expect(input.internalPurpose).toBe('dialog-summary');
    expect(input.stageContext).toContain('ПРЕЖНЯЯ');
    expect(input.messages).toHaveLength(3);
  });

  it('просьба сжать попадает в контекст', () => {
    expect(buildDialogSummaryInput(identity, 'П', dialog(1), true).stageContext).toContain('сожми');
  });

  it('сводка стоит сразу за постоянной частью, до динамических полей и реплик', () => {
    const input: CoachTurnInput = {
      ...identity,
      phase: 'market',
      messages: dialog(2),
      dialogSummary: { text: 'СВОДКА-ТЕКСТ', throughMessageId: 'm0' },
    };
    const text = serializeCoachInput(input);
    expect(text.indexOf('earlierDialogSummary')).toBeGreaterThan(text.indexOf('knowledgeContext'));
    expect(text.indexOf('earlierDialogSummary')).toBeLessThan(text.indexOf('"phase":"market"'));
    expect(text.indexOf('earlierDialogSummary')).toBeLessThan(text.indexOf('"conversation"'));
  });

  it('без сводки поле не появляется', () => {
    expect(
      serializeCoachInput({ ...identity, phase: 'market', messages: dialog(2) }),
    ).not.toContain('earlierDialogSummary');
  });
});
