import type { HhChatFormInput } from '../../../../../shared/hhChatQuestionnaire';

/**
 * B807: чтение анкеты из чата отклика hh.ru в окне приложения. Чат читается только в сессии
 * кандидата и только на чтение: приложение ничего в него не пишет.
 *
 * Разбор чата ещё не подключён: разметку чата hh.ru сначала снимают в окне приложения
 * (правило «сначала изучить страницу»), и только по снятой разметке пишется чтение.
 */
export interface HhChatReader {
  /** Анкета из чата отклика; `null` — анкеты нет или чат не читается. */
  read(application: HhChatTarget): Promise<HhChatFormInput | null>;
}

/** Отклик, чей чат читается: адрес вакансии на hh.ru и, если известен, чат. */
export interface HhChatTarget {
  readonly applicationId: string;
  readonly vacancyUrl: string | null;
  readonly chatUrl: string | null;
}

/** Пока разбор чата не подключён, анкет из чата нет. */
export const hhChatReader: HhChatReader = {
  read: async () => null,
};

/**
 * Ответы уходят в чат только по кнопке кандидата. Приложение вставит их в поле чата, когда
 * разбор чата будет подключён; до тех пор — `unavailable`, и кнопка копирует ответы и открывает чат.
 */
export interface HhChatAnswerPlacer {
  place(chatUrl: string, text: string): Promise<'placed' | 'unavailable'>;
}

export const hhChatAnswerPlacer: HhChatAnswerPlacer = {
  place: async () => 'unavailable',
};
