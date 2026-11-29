// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LetterScreenState } from '../../vacancies/vacancyLetterController';
import type { ConnectionCirclePath } from '../../vacancies/vacancyLetterApi';
import { click, mount, type Mounted } from '../kit/testDom';
import type { ApplyHead } from './model/applyModel';
import type { LetterVariantsState } from './useLetterVariants';

vi.mock('../messages/contactMessageApi', () => ({
  createB640ContactMessage: vi.fn(async () => ({
    id: 'm1',
    kind: 'ask_introduction',
    text: 'Игорь, привет! Удобно ли познакомить с Анной?',
    recipient: { name: 'Игорь Шаталов', linkedinUrl: null },
    createdAt: '2026-11-29T10:00:00.000Z',
  })),
  createB640ContactMessageVariant: vi.fn(),
  discardB640ContactMessage: vi.fn(async () => undefined),
  editB640ContactMessage: vi.fn(),
  listB640ContactMessageVariants: vi.fn(async () => ({ variants: [], remaining: 3 })),
  approveB640ContactMessage: vi.fn(),
  markB640ContactMessageSent: vi.fn(),
  listB640ContactMessages: vi.fn(async () => [
    {
      id: 'old',
      kind: 'known_contact',
      text: 'Игорь, давно не общались!',
      recipient: { name: 'Игорь Шаталов', linkedinUrl: null },
      createdAt: '2026-10-01T10:00:00.000Z',
      sentAt: '2026-10-03T10:00:00.000Z',
    },
    {
      id: 'm1',
      kind: 'ask_introduction',
      text: 'черновик',
      recipient: { name: 'Игорь Шаталов', linkedinUrl: null },
      createdAt: '2026-11-29T10:00:00.000Z',
      sentAt: null,
    },
  ]),
}));
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
})) as unknown as typeof window.matchMedia;
const api = await import('../messages/contactMessageApi');
const { LetterStep } = await import('./LetterStep');

const me = { id: 'me', fullName: 'Марина Соколова', roleTitle: null, companyName: null };
const igor = { id: 'igor', fullName: 'Игорь Шаталов', roleTitle: 'CTO', companyName: 'Финтех Лаб' };
const anna = {
  id: 'rec1',
  fullName: 'Анна Ветрова',
  roleTitle: 'Рекрутёр',
  companyName: 'Гринкод',
};
const path: ConnectionCirclePath = {
  id: 'circle-2:igor:rec1',
  circle: 2,
  path: [me, igor, anna],
  recipient: anna,
  evidence: ['работали вместе в «Финтех Лаб», 2021–2023'],
  strength: 'strong',
  source: 'manual',
  nextStep: 'ask_for_introduction',
  contactId: 'igor',
};
const head = {
  title: 'Head of Engineering',
  company: 'Гринкод',
  url: '',
  source: 'hh.ru',
} as unknown as ApplyHead;
const variants = { total: 1, index: 0, locked: false } as unknown as LetterVariantsState;

function letterWith(selectedPathId: string | null) {
  const setCircle = vi.fn();
  const setSelectedPathId = vi.fn();
  const letter = {
    circles: {
      data: {
        vacancyId: 'c1',
        circles: [{ circle: 2, state: 'available', message: '', paths: [path] }],
      },
      loading: false,
      error: '',
      retry: vi.fn(),
    },
    circle: {
      circle: selectedPathId ? 2 : 3,
      selectedPathId,
      selectedPath: selectedPathId ? path : undefined,
      setCircle,
      setSelectedPathId,
    },
    tone: 'executive',
    language: 'auto',
    setTone: vi.fn(),
    setLanguage: vi.fn(),
    draft: {
      pitch: null,
      workplaces: [],
      text: 'Письмо работодателю',
      setText: vi.fn(),
      loading: false,
      error: '',
      retry: vi.fn(),
    },
    approval: {
      saved: null,
      busy: false,
      error: '',
      approve: vi.fn(),
      reset: vi.fn(),
      resumeFailure: null,
      prepareResume: vi.fn(),
      attachGeneralResume: vi.fn(),
    },
  } as unknown as LetterScreenState;
  return { letter, setCircle, setSelectedPathId };
}

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

let view: Mounted | null = null;
afterEach(() => {
  view?.unmount();
  view = null;
  vi.clearAllMocks();
});

describe('B808: o02g — письмо через знакомого', () => {
  it('выбор знакомого в «Кому» ставит его путь', () => {
    const { letter, setCircle, setSelectedPathId } = letterWith(null);
    view = mount(<LetterStep letter={letter} variants={variants} head={head} onSend={vi.fn()} />);
    const select = view.container.querySelector<HTMLSelectElement>('.lt-to select')!;
    expect([...select.options].map((option) => option.text)).toEqual([
      'Работодателю · через hh.ru',
      'Игорю Шаталову — попросить познакомить с Анной',
      'Игорю Шаталову — рекомендовать вас Анне',
    ]);
    act(() => {
      select.value = 'circle-2:igor:rec1|known_contact';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(setCircle).toHaveBeenCalledWith(2);
    expect(setSelectedPathId).toHaveBeenCalledWith('circle-2:igor:rec1');
  });

  it('цепочка, письмо знакомому, «Одобрить» и отправленные ему сообщения', async () => {
    const { letter } = letterWith('circle-2:igor:rec1');
    view = mount(<LetterStep letter={letter} variants={variants} head={head} onSend={vi.fn()} />);
    await flush();
    const root = view.container;
    expect([...root.querySelectorAll('.lt-chain li')].map((li) => li.textContent)).toEqual(
      expect.arrayContaining(['Вы', 'Игорь Шаталов', 'Анна Ветрова']),
    );
    expect(api.createB640ContactMessage).toHaveBeenCalledWith(
      { contactId: 'igor', vacancyId: 'c1' },
      'ask_introduction',
    );
    expect(root.querySelector<HTMLTextAreaElement>('textarea.ap-letter')?.value).toContain(
      'познакомить с Анной',
    );
    expect(root.textContent).not.toContain('Письмо работодателю');
    expect(root.textContent).not.toContain('К отправке');
    const buttons = [...root.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(expect.arrayContaining(['Одобрить', 'Не отправлять']));
    const msgs = root.querySelector('.lt-msgs')!;
    expect(msgs.textContent).toContain('Вы → Игорь Шаталов · 3 октября');
    expect(msgs.textContent).toContain('«Игорь, давно не общались!»');
    expect(msgs.textContent).not.toContain('черновик');
  });

  it('«Не отправлять» возвращает адресата к работодателю', async () => {
    const { letter, setSelectedPathId } = letterWith('circle-2:igor:rec1');
    view = mount(<LetterStep letter={letter} variants={variants} head={head} onSend={vi.fn()} />);
    await flush();
    click(
      [...view.container.querySelectorAll('button')].find(
        (b) => b.textContent === 'Не отправлять',
      )!,
    );
    await flush();
    expect(api.discardB640ContactMessage).toHaveBeenCalledWith('m1');
    expect(setSelectedPathId).toHaveBeenCalledWith(null);
  });
});
