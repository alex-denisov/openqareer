import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  chatDataUrl,
  chatQuestionnaire,
  jsonBlocks,
  negotiationChats,
  questionsOf,
} from './hhChatParse';
import { findChatForms, HH_CHAT_READS_MAX } from './hhChatReading';

// Вымышленные данные в форме, снятой с hh.ru 29.11 (карта полей B807).
const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8');
const NEGOTIATIONS = fixture('hhNegotiations.html');
const CHAT = fixture('hhChatData.html');

function chatJson(items: readonly object[]): string {
  return JSON.stringify({ chat: { id: 1, messages: { items } } });
}
const employer = (text: string, creationTime = '2026-11-12T12:30:00.000+03:00') => ({
  text,
  creationTime,
  participantId: '38000001-EMPLOYER_USER',
});
const applicant = (text: string, creationTime = '2026-11-13T10:00:00.000+03:00') => ({
  text,
  creationTime,
  participantId: '1200001-APPLICANT_USER',
});

describe('B807 jsonBlocks', () => {
  it('reads raw JSON, an escaped <template> and an escaped <pre>', () => {
    expect(jsonBlocks('{"a":1}')).toEqual([{ a: 1 }]);
    expect(jsonBlocks('<template>{&quot;b&quot;:2}</template>')).toEqual([{ b: 2 }]);
    expect(jsonBlocks('<pre>{"c":"&lt;3"}</pre>')).toEqual([{ c: '<3' }]);
    expect(jsonBlocks('<div>не json</div><pre>{broken</pre>')).toEqual([]);
  });
});

describe('B807 negotiationChats', () => {
  it('maps topicList to chats and marks archived ones', () => {
    expect(negotiationChats(NEGOTIATIONS)).toEqual([
      {
        vacancyId: '120000001',
        chatId: '5100000001',
        lastState: 'RESPONSE',
        archived: false,
        messages: 2,
      },
      {
        vacancyId: '120000002',
        chatId: '5100000002',
        lastState: 'DISCARD',
        archived: true,
        messages: 3,
      },
    ]);
  });

  it('falls back to communicationContext.chatData.id and skips broken items', () => {
    const body = JSON.stringify({
      applicantNegotiations: {
        topicList: [
          { vacancyId: 7, communicationContext: { chatData: { id: 8 } } },
          { vacancyId: 'x', chatId: 9 },
          null,
        ],
      },
    });
    expect(negotiationChats(body)).toEqual([
      { vacancyId: '7', chatId: '8', lastState: '', archived: false, messages: 0 },
    ]);
  });

  it('treats a chat closed by the employer as unavailable', () => {
    const body = JSON.stringify({
      applicantNegotiations: {
        topicList: [{ vacancyId: 1, chatId: 2, inboxAvailabilityState: 'DISABLED_BY_EMPLOYER' }],
      },
    });
    expect(negotiationChats(body)[0]!.archived).toBe(true);
  });

  it('returns nothing for a page without the list', () => {
    expect(negotiationChats('<main>Войдите</main>')).toEqual([]);
  });
});

describe('B807 questionsOf', () => {
  it('keeps question lines, strips numbering and bullets, drops duplicates', () => {
    expect(
      questionsOf('Добрый день!\n1. Опыт?\n2) Опыт?\n- Когда выйдете?\n• Зарплата?\nСпасибо.'),
    ).toEqual(['Опыт?', 'Когда выйдете?', 'Зарплата?']);
  });
});

describe('B807 chatQuestionnaire', () => {
  it('reads the employer questionnaire from the chat_data page', () => {
    expect(chatQuestionnaire(CHAT, '5100000001')).toEqual({
      chatUrl: 'https://hh.ru/chat/5100000001',
      receivedAt: '2026-11-12T09:30:00.000Z',
      questions: [
        { text: 'Сколько человек в вашей команде сейчас?' },
        { text: 'Почему рассматриваете смену работы?' },
        { text: 'Когда готовы выйти на работу?' },
        { text: 'Есть ли опыт найма руководителей команд?' },
      ],
    });
  });

  it('ignores a questionnaire the candidate already answered', () => {
    const body = chatJson([employer('Опыт?\nКоманда?'), applicant('Ответил.')]);
    expect(chatQuestionnaire(body, '1')).toBeNull();
  });

  it('needs at least two questions from the employer', () => {
    expect(chatQuestionnaire(chatJson([employer('Удобно созвониться завтра?')]), '1')).toBeNull();
    expect(chatQuestionnaire(chatJson([applicant('Опыт?\nКоманда?')]), '1')).toBeNull();
  });

  it('tells authors apart by resources.participants when ids are bare numbers', () => {
    const participants = {
      '1200001': { type: 'APPLICANT_USER', isCurrentUser: true },
      '38000001': { type: 'EMPLOYER_USER', isCurrentUser: false },
    };
    const body = (items: readonly object[]) =>
      JSON.stringify({ chat: { id: 1, messages: { items } }, resources: { participants } });
    const asked = { text: 'Опыт?\nКоманда?', creationTime: '2026-11-12T12:30:00.123456+03:00' };
    expect(chatQuestionnaire(body([{ ...asked, participantId: '38000001' }]), '1')).toMatchObject({
      receivedAt: '2026-11-12T09:30:00.123Z',
      questions: [{ text: 'Опыт?' }, { text: 'Команда?' }],
    });
    // Вопросы кандидата работодателю — не анкета.
    expect(chatQuestionnaire(body([{ ...asked, participantId: '1200001' }]), '1')).toBeNull();
  });

  it('skips chats where the candidate cannot write', () => {
    const body = JSON.stringify({
      chat: {
        id: 1,
        writePossibility: { name: 'DISABLED_FOR_APPLICANT_BY_VACANCY_SETTINGS' },
        messages: { items: [employer('Опыт?\nКоманда?')] },
      },
    });
    expect(chatQuestionnaire(body, '1')).toBeNull();
  });

  it('skips hidden messages and returns null without a chat', () => {
    const body = chatJson([{ ...employer('Опыт?\nКоманда?'), hidden: true }]);
    expect(chatQuestionnaire(body, '1')).toBeNull();
    expect(chatQuestionnaire('{}', '1')).toBeNull();
  });
});

describe('B807 chatDataUrl', () => {
  it('reads chat history as JSON, without opening the chat page', () => {
    expect(chatDataUrl('5100000001')).toBe(
      'https://chatik.hh.ru/chatik/api/chat_data?chatId=5100000001&reason=connect&do_not_track_session_events=true',
    );
  });
});

describe('B807 findChatForms', () => {
  it('reads only active chats of known responses and maps them to applications', async () => {
    const urls: string[] = [];
    const read = async (url: string) => {
      urls.push(url);
      return url.includes('negotiations') ? NEGOTIATIONS : CHAT;
    };
    const found = await findChatForms(
      [
        { applicationId: 'a-1', hhVacancyId: '120000001' },
        { applicationId: 'a-2', hhVacancyId: '120000002' },
      ],
      read,
    );
    expect(found.map((item) => item.applicationId)).toEqual(['a-1']);
    expect(found[0]!.form.questions).toHaveLength(4);
    expect(urls).toEqual(['https://hh.ru/applicant/negotiations', chatDataUrl('5100000001')]);
  });

  it('reads nothing without targets and stops when the list is unreadable', async () => {
    const urls: string[] = [];
    const read = async (url: string) => {
      urls.push(url);
      return null;
    };
    expect(await findChatForms([], read)).toEqual([]);
    expect(await findChatForms([{ applicationId: 'a', hhVacancyId: '1' }], read)).toEqual([]);
    expect(urls).toEqual(['https://hh.ru/applicant/negotiations']);
  });

  it(`reads at most ${HH_CHAT_READS_MAX} chats per pass`, async () => {
    const topics = Array.from({ length: HH_CHAT_READS_MAX + 5 }, (_, index) => ({
      vacancyId: 100 + index,
      chatId: 200 + index,
      conversationMessagesCount: 2,
    }));
    const list = JSON.stringify({ applicantNegotiations: { topicList: topics } });
    let chats = 0;
    const read = async (url: string) => {
      if (url.includes('negotiations')) return list;
      chats += 1;
      return CHAT;
    };
    const targets = topics.map((topic) => ({
      applicationId: `a-${topic.vacancyId}`,
      hhVacancyId: String(topic.vacancyId),
    }));
    const found = await findChatForms(targets, read);
    expect(chats).toBe(HH_CHAT_READS_MAX);
    expect(found).toHaveLength(HH_CHAT_READS_MAX);
  });
});
