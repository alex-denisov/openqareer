import { describe, expect, it } from 'vitest';
import type { CoachMessage, CoachTurnInput } from './coach';
import {
  DIALOG_SUMMARY_REFRESH_AFTER,
  buildDialogSummaryInput,
  uncoveredEvicted,
} from './coachDialogSummary';
import {
  COACH_TURN_INPUT_TOKEN_LIMIT,
  estimateCoachTurnTokens,
  fitCoachTurnInput,
} from './coachInputBudget';
import { serializeCoachInput } from './coachInputSerialization';

const filler = (label: string, chars: number) =>
  `${label} ${'обсуждали рынок и сроки поиска работы '.repeat(Math.ceil(chars / 38))}`.slice(
    0,
    chars,
  );

const dialog = (count: number, chars = 1_500): CoachMessage[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: filler(`реплика ${index}`, chars),
  }));

const base = (messages: CoachMessage[], extra: Partial<CoachTurnInput> = {}): CoachTurnInput => ({
  candidateReference: 'candidate-test-001',
  dataClass: 'personal',
  locale: 'ru-RU',
  phase: 'market',
  messages,
  ...extra,
});

describe('скользящая сводка диалога в бюджете входа', () => {
  it('сворачивает покрытые сводкой реплики раньше непокрытых и ставит сводку в вход', () => {
    const input = base(dialog(30), {
      dialogSummary: { text: 'СВОДКА: минимум зарплаты 450 000', throughMessageId: 'm11' },
    });
    const fitted = fitCoachTurnInput(input);
    expect(estimateCoachTurnTokens(fitted)).toBeLessThanOrEqual(COACH_TURN_INPUT_TOKEN_LIMIT);
    expect(fitted.messages.map((m) => m.id)).not.toContain('m11');
    expect(fitted.messages.length).toBeGreaterThan(8);
    expect(serializeCoachInput(fitted)).toContain('earlierDialogSummary');
    expect(serializeCoachInput(fitted)).toContain('минимум зарплаты 450 000');
  });

  it('не кладёт сводку во вход, пока вся беседа помещается', () => {
    const input = base(dialog(6, 400), {
      dialogSummary: { text: 'СВОДКА-ЛИШНЯЯ', throughMessageId: 'm1' },
    });
    const fitted = fitCoachTurnInput(input);
    expect(fitted.messages).toHaveLength(6);
    expect(serializeCoachInput(fitted)).not.toContain('СВОДКА-ЛИШНЯЯ');
  });

  it('кладёт сводку, если окно уже обрезало начало беседы', () => {
    const input = base(dialog(6, 400), {
      dialogSummary: { text: 'СВОДКА-НАЧАЛО', throughMessageId: 'gone', applied: true },
    });
    expect(serializeCoachInput(fitCoachTurnInput(input))).toContain('СВОДКА-НАЧАЛО');
  });

  it('без сводки поведение прежнее: старые реплики просто отбрасываются', () => {
    const fitted = fitCoachTurnInput(base(dialog(30)));
    expect(serializeCoachInput(fitted)).not.toContain('earlierDialogSummary');
    expect(fitted.messages.length).toBeGreaterThanOrEqual(8);
  });

  it('держит не меньше восьми последних реплик, даже если сводка покрывает почти всё', () => {
    const input = base(dialog(30), {
      dialogSummary: { text: 'СВОДКА', throughMessageId: 'm28' },
    });
    expect(fitCoachTurnInput(input).messages.length).toBeGreaterThanOrEqual(8);
  });
});

describe('когда сводку пора обновлять', () => {
  const all = dialog(30, 100);

  it('берёт вытесненные и ещё не покрытые реплики', () => {
    const fold = uncoveredEvicted(all, 10, { text: 't', throughMessageId: 'm4' });
    expect(fold.map((m) => m.id)).toEqual(['m5', 'm6', 'm7', 'm8', 'm9']);
  });

  it('без сводки покрытия нет: вытеснено всё, что ушло за окно', () => {
    expect(uncoveredEvicted(all, 6, undefined).map((m) => m.id)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3',
      'm4',
      'm5',
    ]);
  });

  it('обновляет не чаще, чем раз в несколько реплик', () => {
    expect(DIALOG_SUMMARY_REFRESH_AFTER).toBeGreaterThanOrEqual(4);
    expect(uncoveredEvicted(all, 6, { text: 't', throughMessageId: 'm4' })).toHaveLength(1);
  });

  it('строит вход сводки: прежний текст в контексте, реплики в сообщениях, без чужого содержимого', () => {
    const input = buildDialogSummaryInput(
      { candidateReference: 'candidate-test-001', dataClass: 'personal', locale: 'ru-RU' },
      'ПРЕЖНЯЯ СВОДКА',
      all.slice(0, 5),
    );
    expect(input.internalPurpose).toBe('dialog-summary');
    expect(input.stageContext).toContain('ПРЕЖНЯЯ СВОДКА');
    expect(input.messages).toHaveLength(5);
    expect(input.dataClass).toBe('personal');
  });
});
