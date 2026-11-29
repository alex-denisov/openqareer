import {
  HH_CHAT_QUESTION_MAX_LENGTH,
  type HhChatFormInput,
} from '../../../../../shared/hhChatQuestionnaire';

/**
 * B807: разбор чата отклика hh.ru по снятой разметке (карта полей B807-hh-chat-field-map.md).
 * Список откликов — `HH-Lux-InitialState` страницы `/applicant/negotiations`; история чата — JSON
 * `chatik.hh.ru/chatik/api/chat_data` (GET; страница чата не открывается: она ставит «прочитано»).
 */

/** Отклик из списка hh.ru: по нему находится чат вакансии. */
export interface HhNegotiationChat {
  readonly vacancyId: string;
  readonly chatId: string;
  readonly lastState: string;
  /** Чат в архиве или отклик удалён: туда уже не пишут, анкету не ищем. */
  readonly archived: boolean;
  readonly messages: number;
}

const QUESTIONS_MIN = 2;
const QUESTIONS_MAX = 40;
const ENTITIES: Readonly<Record<string, string>> = {
  quot: '"',
  amp: '&',
  lt: '<',
  gt: '>',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, code: string) => {
    if (code[0] === '#') {
      const value =
        code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** JSON из тела страницы: как есть, из `<template>` (InitialState) или из `<pre>` (ответ API). */
export function jsonBlocks(body: string): readonly unknown[] {
  // outerHTML экранирует текст внутри `<template>` и `<pre>`: блоки раскодируются всегда.
  const blocks = [...body.matchAll(/<(template|pre)[^>]*>([\s\S]*?)<\/\1>/giu)].map((m) =>
    decodeEntities(m[2]!).trim(),
  );
  return [body.trim(), ...blocks].flatMap((text) => {
    const parsed = parseObject(text);
    return parsed === null ? [] : [parsed];
  });
}

/** Объект JSON или `null`. */
function parseObject(text: string): unknown {
  if (!text.startsWith('{')) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const idOf = (value: unknown): string | null =>
  typeof value === 'number' || (typeof value === 'string' && /^\d+$/u.test(value))
    ? String(value)
    : null;

function topicChat(item: unknown): HhNegotiationChat | null {
  const topic = record(item);
  const vacancyId = idOf(topic?.vacancyId);
  const chatId =
    idOf(topic?.chatId) ?? idOf(record(record(topic?.communicationContext)?.chatData)?.id);
  if (!topic || !vacancyId || !chatId) return null;
  return {
    vacancyId,
    chatId,
    lastState: typeof topic.lastState === 'string' ? topic.lastState : '',
    archived:
      topic.chatIsArchived === true ||
      topic.archived === true ||
      topic.inboxAvailabilityState === 'ARCHIVED_TOPIC',
    messages:
      typeof topic.conversationMessagesCount === 'number' ? topic.conversationMessagesCount : 0,
  };
}

/** Чаты откликов из страницы `/applicant/negotiations`. */
export function negotiationChats(body: string): readonly HhNegotiationChat[] {
  for (const block of jsonBlocks(body)) {
    const list = record(record(block)?.applicantNegotiations)?.topicList;
    if (Array.isArray(list)) return list.flatMap((item) => topicChat(item) ?? []);
  }
  return [];
}

/** Вопросы сообщения: строки с «?»; нумерация и маркеры списка снимаются. */
export function questionsOf(text: string): readonly string[] {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*(?:\d{1,2}[.)]|[-•*–])\s*/u, '').trim())
    .filter((line) => line.endsWith('?') && line.length > 3);
  return [...new Set(lines)]
    .slice(0, QUESTIONS_MAX)
    .map((line) => line.slice(0, HH_CHAT_QUESTION_MAX_LENGTH));
}

interface ChatMessage {
  readonly text: string;
  readonly creationTime: string;
  readonly fromEmployer: boolean;
  readonly fromApplicant: boolean;
}

function messagesOf(data: Record<string, unknown>): readonly ChatMessage[] {
  const items = record(record(data.chat)?.messages)?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const message = record(item);
    const author = typeof message?.participantId === 'string' ? message.participantId : '';
    if (!message || typeof message.text !== 'string' || message.hidden === true) return [];
    return [
      {
        text: message.text,
        creationTime: typeof message.creationTime === 'string' ? message.creationTime : '',
        fromEmployer: author.endsWith('-EMPLOYER_USER'),
        fromApplicant: author.endsWith('-APPLICANT_USER'),
      },
    ];
  });
}

/**
 * Анкета из истории чата: последнее сообщение работодателя с двумя и более вопросами, на которое
 * кандидат ещё не ответил. Время — ISO в UTC.
 */
export function chatQuestionnaire(body: string, chatId: string): HhChatFormInput | null {
  const data =
    jsonBlocks(body)
      .map(record)
      .find((block) => record(block?.chat)) ?? null;
  if (!data) return null;
  const messages = messagesOf(data);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.fromApplicant) return null;
    const questions = message.fromEmployer ? questionsOf(message.text) : [];
    const at = Date.parse(message.creationTime);
    if (questions.length >= QUESTIONS_MIN && Number.isFinite(at)) {
      return {
        chatUrl: `https://hh.ru/chat/${chatId}`,
        receivedAt: new Date(at).toISOString(),
        questions: questions.map((text) => ({ text })),
      };
    }
  }
  return null;
}

/** История чата — только JSON, без открытия страницы чата. */
export function chatDataUrl(chatId: string): string {
  return `https://chatik.hh.ru/chatik/api/chat_data?chatId=${encodeURIComponent(chatId)}&reason=connect&do_not_track_session_events=true`;
}
