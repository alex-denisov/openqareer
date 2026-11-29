// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HhChatQuestionnaire } from '../../../../shared/hhChatQuestionnaire';
import { click, mount, type Mounted } from '../kit/testDom';

vi.mock('../shell/ShellContext', () => ({
  useShell: () => ({ path: '/app/responses/a1/letter', navigate: () => undefined }),
  useScreenChrome: () => undefined,
}));

vi.stubGlobal('matchMedia', () => ({
  matches: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
}));

const api = vi.hoisted(() => ({
  getChatQuestionnaire: vi.fn(),
  saveChatAnswers: vi.fn(),
  markChatSubmitted: vi.fn(),
}));
vi.mock('./data/hhChatQuestionnaireApi', () => api);

const opened = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../../services/desktop/openExternalLink', () => ({ openExternalLink: opened }));

const { ChatFormScreen } = await import('./ChatFormScreen');

/** Фикстура o04t: 4 вопроса Т-Технологии, 2 ответа из профиля. */
const FORM: HhChatQuestionnaire = {
  applicationId: 'a1',
  vacancyId: 'cluster-1',
  vacancyTitle: 'Engineering Manager',
  vacancyCompany: 'Т-Технологии',
  state: 'ready',
  formUrl: 'https://chatik.hh.ru/chat/4512345',
  chatUrl: 'https://chatik.hh.ru/chat/4512345',
  receivedAt: '2026-11-12T09:30:00.000Z',
  appliedAt: '2026-11-10T10:00:00.000Z',
  source: 'hh.ru',
  questions: [
    { id: 'q0', text: 'Сколько человек в вашей команде сейчас?', required: true, kind: 'text' },
    { id: 'q1', text: 'Почему рассматриваете смену работы?', required: true, kind: 'text' },
    { id: 'q2', text: 'Когда готовы выйти на работу?', required: true, kind: 'text' },
    { id: 'q3', text: 'Есть ли опыт найма руководителей команд?', required: true, kind: 'text' },
  ],
  answers: [
    { questionId: 'q0', text: '9 человек' },
    { questionId: 'q1', text: 'Хочу вести платформу целиком' },
  ],
  suggestions: [],
  answered: 2,
  total: 4,
  missingRequired: 2,
  readAt: '2026-11-12T09:30:00.000Z',
  submittedAt: null,
};

let view: Mounted | null = null;
const writeText = vi.fn(async () => undefined);
beforeEach(() => {
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  api.getChatQuestionnaire.mockResolvedValue(FORM);
  api.saveChatAnswers.mockImplementation(async () => FORM);
  api.markChatSubmitted.mockResolvedValue(undefined);
});
afterEach(() => {
  view?.unmount();
  vi.clearAllMocks();
});

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const buttons = (text: string) =>
  [...view!.container.querySelectorAll('button')].filter((item) => item.textContent === text);

function type(field: HTMLTextAreaElement, value: string): void {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('B807: o04t — анкета из чата hh.ru', () => {
  it('показывает вопросы, готовые ответы из профиля и шапку отклика по макету', async () => {
    view = mount(<ChatFormScreen applicationId="a1" />);
    await flush();
    const text = view.container.textContent ?? '';
    expect(view.container.querySelector('h2')?.textContent).toBe('2 ответа из 4 готовы');
    expect(text).toContain('Engineering Manager · Т-Технологии');
    expect(text).toContain('отклик 10 ноября, hh.ru');
    expect(text).toContain('анкета в чате hh.ru 12 ноября');
    expect(view.container.querySelector('.qa-count')?.textContent).toBe('2 из 4 готовы');
    const fields = [...view.container.querySelectorAll('textarea')];
    expect(fields.map((field) => field.value)).toEqual([
      '9 человек',
      'Хочу вести платформу целиком',
      '',
      '',
    ]);
    expect(buttons('Ответьте на 2 вопроса')).toHaveLength(2);
    expect(buttons('Отправить анкету').every((button) => button.disabled)).toBe(true);
    const tabs = [...view.container.querySelectorAll('.sec-tabs-in a')].map(
      (tab) => tab.textContent,
    );
    expect(tabs).toEqual(['Резюме', 'Письмо', 'Анкета', 'Отправка']);
  });

  it('отправляет только по кнопке кандидата: копирует ответы и открывает чат', async () => {
    view = mount(<ChatFormScreen applicationId="a1" />);
    await flush();
    const fields = [...view.container.querySelectorAll('textarea')];
    type(fields[2]!, 'Через месяц');
    type(fields[3]!, 'Да, нанимала двух тимлидов');
    expect(view.container.querySelector('h2')?.textContent).toBe('4 ответа из 4 готовы');
    expect(api.markChatSubmitted).not.toHaveBeenCalled();
    const send = buttons('Отправить анкету')[0]!;
    expect(send.disabled).toBe(false);
    click(send);
    await flush();
    await flush();
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('Когда готовы выйти на работу?\nЧерез месяц'),
    );
    expect(opened).toHaveBeenCalledWith('https://chatik.hh.ru/chat/4512345');
    expect(api.markChatSubmitted).toHaveBeenCalledWith('a1');
    expect(view.container.textContent).toContain(
      'Ответы скопированы: вставьте их в открытом чате hh.ru',
    );
  });

  it('без анкеты в чате не оставляет тупика', async () => {
    api.getChatQuestionnaire.mockResolvedValue({ ...FORM, state: 'none', questions: [], total: 0 });
    view = mount(<ChatFormScreen applicationId="a1" />);
    await flush();
    expect(view.container.textContent).toContain('Анкеты в чате hh.ru пока нет');
    expect(view.container.textContent).toContain('Открыть: отклик');
  });
});
