import type { CoachMessage, CoachTurnInput } from './coach';

/**
 * Скользящая сводка диалога (02.12, решение владельца, часть 2 из 2). Окно беседы живёт между
 * `WINDOW_MIN` и `WINDOW_MAX` репликами после сводки: когда оно дорастает до верхней границы,
 * самые старые реплики пачкой сворачиваются в сводку, и окно с сводкой меняются вместе, раз в
 * несколько ходов. Между обновлениями начало входа не сдвигается, и кэш префикса у провайдера
 * держится. Сбой обновления оставляет прежнюю сводку и прежнее окно.
 */
export interface DialogSummary {
  readonly text: string;
  /** Последняя реплика, уже вошедшая в сводку: всё до неё включительно в ход не идёт. */
  readonly throughMessageId: string;
}

/** Меньше реплик после сводки в окне не оставляем (потолок входа B580 держит те же восемь). */
export const DIALOG_WINDOW_MIN = 8;
/** Когда окно дорастает до этого числа, самые старые реплики сворачиваются. */
export const DIALOG_WINDOW_MAX = 14;
/** Сколько реплик сворачивается за раз: окно и сводка меняются раз в три хода. */
export const DIALOG_FOLD_BATCH = DIALOG_WINDOW_MAX - DIALOG_WINDOW_MIN;
/** 300–600 токенов: русский текст даёт около 4 символов на токен. Длиннее — не сохраняем. */
export const DIALOG_SUMMARY_MAX_CHARS = 2_400;
/** Реплики, поданные модели за один проход; одна реплика целиком не режется (≤ 8 000 знаков). */
const FOLD_CHARS = 12_000;

/** Реплики хода: всё после сводки, но не меньше `DIALOG_WINDOW_MIN` последних. */
export function windowAfterSummary(
  messages: readonly CoachMessage[],
  summary: DialogSummary | undefined,
): CoachMessage[] {
  const through = summary
    ? messages.findIndex((message) => message.id === summary.throughMessageId)
    : -1;
  const after = messages.slice(through + 1);
  return after.length >= DIALOG_WINDOW_MIN ? after : messages.slice(-DIALOG_WINDOW_MIN);
}

/**
 * Пачка для сворачивания из реплик после сводки (от старых к новым): пусто, пока окно не доросло.
 * Реплики не режутся: пачка короче, если не влезла в бюджет, остаток уйдёт на следующий проход.
 */
export function foldBatch(unfolded: readonly CoachMessage[]): CoachMessage[] {
  if (unfolded.length < DIALOG_WINDOW_MAX) return [];
  const batch: CoachMessage[] = [];
  let chars = 0;
  for (const message of unfolded.slice(0, DIALOG_FOLD_BATCH)) {
    if (batch.length > 0 && chars + message.content.length > FOLD_CHARS) break;
    batch.push(message);
    chars += message.content.length;
  }
  return batch;
}

export function buildDialogSummaryInput(
  base: Pick<CoachTurnInput, 'candidateReference' | 'dataClass' | 'locale'>,
  previous: string | undefined,
  folded: readonly CoachMessage[],
  tooLong = false,
): CoachTurnInput {
  const hint = tooLong
    ? `\nПрошлая попытка вышла длиннее ${DIALOG_SUMMARY_MAX_CHARS} знаков: сожми до 1 800, не теряя фактов, решений и отклонённого.`
    : '';
  return {
    candidateReference: base.candidateReference,
    dataClass: base.dataClass,
    locale: base.locale,
    phase: 'evidence',
    internalPurpose: 'dialog-summary',
    stageContext: `Прежняя сводка диалога:\n${previous?.trim() || 'пока нет'}${hint}`,
    messages: [...folded],
  };
}

/**
 * Сводка короче половины прежней, когда прежняя уже длинная, — модель потеряла факты: такую не
 * сохраняем, остаётся прежняя (живой замер 02.12: однажды вернулось 47 знаков вместо ~300).
 */
export function looksLossy(previous: string | undefined, next: string): boolean {
  const before = previous?.trim().length ?? 0;
  return before >= 200 && next.trim().length < before / 2;
}
