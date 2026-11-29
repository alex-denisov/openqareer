/**
 * B807: анкета, которую работодатель прислал в чат отклика hh.ru (узел o04t). Вопросы читает
 * приложение в окне hh.ru кандидата; ответы платформа предлагает из профиля, кандидат правит их
 * и отправляет сам — своей кнопкой, в своём чате.
 */

import type { ApplicationQuestionnaire } from './applicationQuestionnaire';

export const HH_CHAT_QUESTION_MAX_LENGTH = 500;
export const HH_CHAT_URL_MAX_LENGTH = 2048;

/** Вопросы из чата, как их прочитало приложение. */
export interface HhChatFormInput {
  /** Чат отклика на hh.ru. */
  readonly chatUrl: string;
  /** Когда работодатель прислал анкету. */
  readonly receivedAt: string;
  readonly questions: readonly { readonly text: string }[];
}

export interface HhChatQuestionnaire extends ApplicationQuestionnaire {
  readonly applicationId: string;
  /** Чат отклика: в нём кандидат отправляет ответы. */
  readonly chatUrl: string | null;
  readonly receivedAt: string | null;
  /** Когда ушёл отклик и с какой площадки — для шапки экрана. */
  readonly appliedAt: string | null;
  readonly source: string | null;
}

/** Строка «Откликов»: анкета в чате ждёт ответов. */
export interface HhChatQuestionnaireMark {
  readonly applicationId: string;
  readonly answered: number;
  readonly total: number;
  readonly receivedAt: string;
  readonly submittedAt: string | null;
}

const HH_HOST = /^(?:[a-z0-9-]+\.)*hh\.ru$/u;

/** Адрес чата hh.ru: только https на hh.ru и его поддоменах, без логина в адресе; прочее — `null`. */
export function hhChatUrl(value: string): string | null {
  if (value.length > HH_CHAT_URL_MAX_LENGTH || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return HH_HOST.test(url.hostname) ? url.href : null;
}
