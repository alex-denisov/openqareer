import type { CoachMessage, CoachTurnInput } from './coach';

/**
 * Скользящая сводка диалога (02.12, решение владельца, часть 2 из 2). Реплики, которые не
 * помещаются в окно хода (потолок входа B580), не пропадают: сворачиваются в короткую сводку,
 * и она стоит в стабильной части входа вместо отброшенного. Сводку обновляет дешёвая модель
 * раз в несколько реплик; сбой обновления оставляет прежнюю сводку.
 */
export interface DialogSummary {
  readonly text: string;
  /** Последняя реплика, уже вошедшая в сводку: всё до неё включительно в ход не нужно. */
  readonly throughMessageId: string;
  /** Сводка стоит во входе: часть беседы уже не помещается в окно (ставит бюджет входа). */
  readonly applied?: boolean;
}

/** Сколько вытесненных и не покрытых реплик копим, прежде чем звать модель: два хода. */
export const DIALOG_SUMMARY_REFRESH_AFTER = 4;
/** 300–600 токенов: русский текст даёт около 4 символов на токен. */
export const DIALOG_SUMMARY_MAX_CHARS = 2_400;
const FOLDED_MESSAGE_CHARS = 1_500;
const FOLDED_TOTAL_CHARS = 12_000;

/**
 * Реплики, вышедшие из окна хода (`evictedCount` первых) и ещё не вошедшие в сводку.
 * Если сводка названа, но её реплики уже не среди вытесненных, покрытие считаем нулевым.
 */
export function uncoveredEvicted(
  all: readonly CoachMessage[],
  evictedCount: number,
  summary: DialogSummary | undefined,
): CoachMessage[] {
  const evicted = all.slice(0, Math.max(0, evictedCount));
  const through = summary
    ? evicted.findIndex((message) => message.id === summary.throughMessageId)
    : -1;
  return evicted.slice(through + 1);
}

export function buildDialogSummaryInput(
  base: Pick<CoachTurnInput, 'candidateReference' | 'dataClass' | 'locale'>,
  previous: string | undefined,
  folded: readonly CoachMessage[],
): CoachTurnInput {
  let budget = FOLDED_TOTAL_CHARS;
  const messages: CoachMessage[] = [];
  for (const message of folded) {
    const content = message.content.slice(0, FOLDED_MESSAGE_CHARS);
    if (budget - content.length < 0 && messages.length > 0) break;
    budget -= content.length;
    messages.push({ ...message, content });
  }
  return {
    candidateReference: base.candidateReference,
    dataClass: base.dataClass,
    locale: base.locale,
    phase: 'evidence',
    internalPurpose: 'dialog-summary',
    stageContext: `Прежняя сводка диалога:\n${previous?.trim() || 'пока нет'}`,
    messages,
  };
}
