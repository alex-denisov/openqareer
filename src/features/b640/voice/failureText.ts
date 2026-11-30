import type { DictationFailure } from '../consultant/useDictation';

/** Строка об отказе голосового ввода: нет доступа, запись не началась, не распознано. */
export const VOICE_FAILURE_TEXT: Record<NonNullable<DictationFailure>, string> = {
  mic: 'Нет доступа к микрофону',
  record: 'Запись не началась',
  speech: 'Не удалось распознать запись',
};
