import type { HhChatFormInput } from '../../../../../shared/hhChatQuestionnaire';
import { readSessionPage } from '../../../connections/connectorSession';
import { chatDataUrl, chatQuestionnaire, negotiationChats } from './hhChatParse';
import { ensureSettledHhWindow } from './hhWindow';

/**
 * B807: анкеты из чатов откликов hh.ru, прочитанные в окне hh.ru кандидата. Только чтение:
 * список откликов и JSON истории чата; страница чата не открывается (она ставит «прочитано»),
 * в чат приложение ничего не пишет.
 */
export interface HhChatTarget {
  readonly applicationId: string;
  /** Номер вакансии на hh.ru из адреса отклика. */
  readonly hhVacancyId: string;
}

export interface HhChatFound {
  readonly applicationId: string;
  readonly form: HhChatFormInput;
}

/** Чтение страницы в окне hh.ru; подменяется в тестах. */
export type HhPageReader = (url: string) => Promise<string | null>;

const NEGOTIATIONS_URL = 'https://hh.ru/applicant/negotiations';
/** Чатов за один проход: окно hh.ru одно, остальные действия ждут его. */
export const HH_CHAT_READS_MAX = 10;

const readInWindow: HhPageReader = async (url) => {
  const page = await readSessionPage('hh', url);
  return page.ok && page.body ? page.body : null;
};

/** Анкеты в активных чатах тех откликов, что знает кабинет. */
export async function findChatForms(
  targets: readonly HhChatTarget[],
  read: HhPageReader = readInWindow,
): Promise<readonly HhChatFound[]> {
  if (targets.length === 0) return [];
  const list = await read(NEGOTIATIONS_URL);
  if (!list) return [];
  const byVacancy = new Map(targets.map((target) => [target.hhVacancyId, target.applicationId]));
  const chats = negotiationChats(list)
    .filter((chat) => !chat.archived && chat.messages > 1 && byVacancy.has(chat.vacancyId))
    .slice(0, HH_CHAT_READS_MAX);
  const found: HhChatFound[] = [];
  for (const chat of chats) {
    const body = await read(chatDataUrl(chat.chatId));
    const form = body ? chatQuestionnaire(body, chat.chatId) : null;
    if (form) found.push({ applicationId: byVacancy.get(chat.vacancyId)!, form });
  }
  return found;
}

/** Проход в настольном приложении: без входа в hh.ru не читаем ничего. */
export async function readChatFormsInApp(
  targets: readonly HhChatTarget[],
): Promise<readonly HhChatFound[]> {
  if (targets.length === 0) return [];
  if ((await ensureSettledHhWindow()) !== 'ready') return [];
  return findChatForms(targets);
}

/**
 * Ответы уходят в чат только по кнопке кандидата. Вставка в поле чата из приложения не подключена:
 * страница чата при открытии ставит «прочитано», а отправку проверяем только на настоящем ответе
 * владельца. До тех пор — `unavailable`, и кнопка копирует ответы и открывает чат.
 */
export interface HhChatAnswerPlacer {
  place(chatUrl: string, text: string): Promise<'placed' | 'unavailable'>;
}

export const hhChatAnswerPlacer: HhChatAnswerPlacer = {
  place: async () => 'unavailable',
};
