// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoachApiError } from '../../coach/apiClient';
import type { AuthUser, CandidateMemory } from '../../coach/coachApi';
import { click, mount, press, type Mounted } from '../kit/testDom';
import { ShellProvider } from '../shell/ShellContext';
import { ConsultantPanel, type PanelView } from './ConsultantPanel';
import { panelPath, panelViewOf } from './panelRoute';

const api = vi.hoisted(() => ({
  getCandidateWithMessages: vi.fn(),
  sendCoachTurn: vi.fn(),
  changeMemory: vi.fn(),
  fetchTariffQuotas: vi.fn(),
  fetchConversationPage: vi.fn(),
  fetchConversation: vi.fn(),
  fetchCurrentConversation: vi.fn(),
  closeCurrentConversation: vi.fn(),
  resumeConversation: vi.fn(),
  confirmFact: vi.fn(),
}));

vi.mock('../../coach/candidateSnapshotApi', () => ({
  getCandidateWithMessages: api.getCandidateWithMessages,
  getCandidate: api.getCandidateWithMessages,
}));
vi.mock('../../coach/coachApi', async (original) => ({
  ...(await original<typeof import('../../coach/coachApi')>()),
  sendCoachTurn: api.sendCoachTurn,
  changeMemory: api.changeMemory,
}));
vi.mock('../../tariffs/tariffQuotaApi', async (original) => ({
  ...(await original<typeof import('../../tariffs/tariffQuotaApi')>()),
  fetchTariffQuotas: api.fetchTariffQuotas,
}));
vi.mock('./consultantApi', () => ({
  fetchConversationPage: api.fetchConversationPage,
  fetchConversation: api.fetchConversation,
  fetchCurrentConversation: api.fetchCurrentConversation,
  closeCurrentConversation: api.closeCurrentConversation,
  resumeConversation: api.resumeConversation,
  confirmFact: api.confirmFact,
}));

const session: AuthUser = {
  username: 'flagged.test',
  email: null,
  displayName: 'Мария Соколова',
  role: 'candidate',
  isTest: true,
  candidateId: 'candidate-1',
  features: { cabinetB640: true },
};

const fact: CandidateMemory = {
  id: 'fact-1',
  kind: 'fact',
  domain: 'outcome',
  statement: 'Сфера Платежи — команда 18 человек',
  confidence: 'candidate-reported',
  sourceMessageIds: ['u1'],
  sensitive: false,
  status: 'proposed',
};

const feed = [
  { id: 'u1', role: 'user', content: 'Команда была 18 человек.' },
  {
    id: 'a1',
    role: 'assistant',
    content:
      'Принято.\n\nЭто нужно **записать в профиль**.\n1. Команда 18 человек\n2. **Платёжная** платформа',
  },
];

function quotas(state: 'ok' | 'full' | 'dialog_full', used = 1) {
  return {
    plan: 'free',
    unlimited: false,
    period: { startedAt: '2026-10-20T00:00:00.000Z', endsAt: '2026-11-20T09:00:00.000Z' },
    quotas: [],
    fitPercentLimit: null,
    consultation: {
      dialogsUsed: used,
      dialogsLimit: 3,
      state,
      resetsAt: '2026-11-20T09:00:00.000Z',
      upgradePlan: 'basic',
    },
  };
}

let view: Mounted | null = null;
const navigate = vi.fn();
const onView = vi.fn();
const onClose = vi.fn();

async function open(panel: PanelView): Promise<HTMLElement> {
  const value = {
    session,
    path: '/app/consultant',
    search: '',
    match: null,
    consultantRoute: null,
    navigate,
    signOut: async () => undefined,
    theme: 'light' as const,
    setTheme: () => undefined,
  };
  view = mount(
    <ShellProvider value={value}>
      <ConsultantPanel
        view={panel}
        stage="vacancies"
        named
        pathOf={panelPath}
        onView={onView}
        onClose={onClose}
      />
    </ShellProvider>,
  );
  await settle();
  return view.container;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

function ask(root: HTMLElement, value: string): HTMLTextAreaElement {
  const area = root.querySelector('textarea.cmp-in') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  press(area, 'Enter');
  return area;
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getCandidateWithMessages.mockResolvedValue({ messages: feed, memory: [fact] });
  api.fetchTariffQuotas.mockResolvedValue(quotas('ok', 1));
  api.changeMemory.mockResolvedValue(undefined);
  api.confirmFact.mockResolvedValue(undefined);
  api.closeCurrentConversation.mockResolvedValue(undefined);
  api.fetchCurrentConversation.mockResolvedValue({
    id: 'current',
    stage: 'vacancies',
    messages: feed,
    replies: [],
  });
});
afterEach(() => {
  view?.unmount();
  view = null;
});

describe('панель консультанта: действия, ссылки и записи на проверку (B688)', () => {
  it('под ответом — своя запись с источником и шаг в раздел из закрытого списка', async () => {
    const imported: CandidateMemory = {
      ...fact,
      id: 'imp-1',
      statement: 'Руководитель группы бэкенда — Сфера Платежи',
      status: 'confirmed',
      provenance: { kind: 'import', platform: 'hh', at: '2026-10-02T10:00:00.000Z' },
    };
    api.getCandidateWithMessages.mockResolvedValue({ messages: feed, memory: [fact, imported] });
    api.fetchCurrentConversation.mockResolvedValue({
      id: 'current',
      stage: 'vacancies',
      messages: feed,
      replies: [{ messageId: 'a1', actions: ['profile', 'vacancies'], memoryIds: ['imp-1', 'foreign'] }],
    });
    const root = await open({ kind: 'dialog' });
    const bot = root.querySelector('.msg.bot') as HTMLElement;
    const refs = [...bot.querySelectorAll('.ref')];
    expect(refs).toHaveLength(1);
    expect(refs[0]?.querySelector('b')?.textContent).toBe('Руководитель группы бэкенда — Сфера Платежи');
    expect(refs[0]?.querySelector('.from')?.textContent).toMatch(/^из hh\.ru/u);
    const acts = [...bot.querySelectorAll('.msg-acts a.btn')];
    expect(acts.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Открыть в профиле', '/app/profile'],
      ['Открыть вакансии', '/app/vacancies'],
    ]);
    expect(acts[1]?.classList.contains('is-quiet')).toBe(true);
    expect(root.querySelectorAll('.btn.is-primary')).toHaveLength(0);
  });

  it('строка «ждут проверки» открывает записи в панели, «Верно» решает там', async () => {
    const root = await open({ kind: 'dialog' });
    click(root.querySelector('.ptop a.pend'));
    expect(onView).toHaveBeenCalledWith({ kind: 'review' });
    view?.unmount();
    const review = await open({ kind: 'review' });
    const back = review.querySelector('a.ph-back') as HTMLAnchorElement;
    expect(back.textContent).toBe('К разговору');
    expect(back.getAttribute('href')).toBe('/app/consultant');
    expect(review.querySelector('.ph-new')).toBeNull();
    const card = review.querySelector('.rv-list section.ec.fc') as HTMLElement;
    expect(card.querySelector('.ec-title')?.textContent).toBe(
      'Записать в профиль: Сфера Платежи — команда 18 человек',
    );
    click(card.querySelector('.btn.is-write'));
    await settle();
    expect(api.confirmFact).toHaveBeenCalledWith('fact-1');
    expect(review.querySelector('.rv-list .res-row')?.textContent).toBe('Записано в профиль');
    click(back);
    expect(onView).toHaveBeenCalledWith({ kind: 'dialog' });
  });

  it('пустой список и сбой загрузки — на месте', async () => {
    api.getCandidateWithMessages.mockResolvedValueOnce({ messages: [], memory: [] });
    const empty = await open({ kind: 'review' });
    expect(empty.querySelector('.chat')?.textContent).toBe('Все записи проверены');
    view?.unmount();
    api.getCandidateWithMessages.mockRejectedValueOnce(new Error('down'));
    const failed = await open({ kind: 'review' });
    expect(failed.querySelector('.res-row.is-err')?.textContent).toMatch('Записи не загрузились');
  });

  it('записи на проверку идут по 20, «Показать ещё» открывает остальные', async () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      ...fact,
      id: `fact-${index}`,
      statement: `Запись ${index}`,
    }));
    api.getCandidateWithMessages.mockResolvedValueOnce({ messages: [], memory: many });
    const root = await open({ kind: 'review' });
    expect(root.querySelectorAll('.rv-list section.ec.fc')).toHaveLength(20);
    expect(root.querySelector('.ct-count')?.textContent).toBe('20 из 25');
    click(root.querySelector('.vl-foot .btn'));
    expect(root.querySelectorAll('.rv-list section.ec.fc')).toHaveLength(25);
  });

  it('адрес записей на проверку', () => {
    expect(panelPath({ kind: 'review' })).toBe('/app/consultant?review=1');
    expect(panelViewOf('k01', '?review=1')).toEqual({ kind: 'review' });
  });
});

describe('панель консультанта: разговор (K1)', () => {
  it('шапка и лента открытого разговора по макету, без названий моделей', async () => {
    const root = await open({ kind: 'dialog' });
    expect(api.fetchCurrentConversation).toHaveBeenCalledWith('vacancies');
    const panel = root.querySelector('aside.panel-col') as HTMLElement;
    // Панель — окно с подписью: экранный чтец называет её по заголовку.
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(document.getElementById(panel.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
      'ИИ-консультант · Вакансии',
    );
    expect(panel.querySelector('.panel-head.ph2 .ph-title.ph-conv')?.textContent).toBe(
      'ИИ-консультант · Вакансии',
    );
    const back = panel.querySelector('a.ph-back') as HTMLAnchorElement;
    expect(back.getAttribute('aria-label')).toBe('Все разговоры');
    expect(back.getAttribute('href')).toBe('/app/consultant/history');
    click(back);
    expect(onView).toHaveBeenCalledWith({ kind: 'history' });
    expect(panel.querySelector('.ph-new')?.getAttribute('aria-label')).toBe('Новый разговор');
    expect(panel.querySelector('.msg.me')?.textContent).toBe('Команда была 18 человек.');
    expect(panel.querySelectorAll('.msg.bot p')).toHaveLength(2);
    expect(panel.querySelector('.msg.bot strong')?.textContent).toBe('записать в профиль');
    expect([...panel.querySelectorAll('.msg.bot ol > li')].map((li) => li.textContent)).toEqual([
      'Команда 18 человек',
      'Платёжная платформа',
    ]);
    expect(panel.querySelector('.msg.bot')?.textContent).not.toMatch(/\*\*|^\d\./mu);
    expect(panel.textContent).not.toMatch(/gemini|gpt|claude|openrouter|vertex/iu);
    click(panel.querySelector('[aria-label="Свернуть"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
    press(document, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('запись из разговора: строка сверху и карточка; «Верно» пишет в профиль на месте', async () => {
    const root = await open({ kind: 'dialog' });
    const pend = root.querySelector('.ptop a.pend') as HTMLAnchorElement;
    expect(pend.textContent).toBe('1 запись ждёт проверки');
    expect(pend.getAttribute('href')).toBe('/app/consultant?review=1');
    const card = root.querySelector('section.ec.fc') as HTMLElement;
    expect(card.querySelector('.ec-title')?.textContent).toBe(
      'Записать в профиль: Сфера Платежи — команда 18 человек',
    );
    const labels = [...card.querySelectorAll('.msg-acts.act-row .btn')].map((b) => b.textContent);
    expect(labels).toEqual(['Верно', 'Исправить', 'Не нужно']);
    click(card.querySelector('.btn.is-write'));
    await settle();
    expect(api.confirmFact).toHaveBeenCalledWith('fact-1');
    expect(api.changeMemory).not.toHaveBeenCalled();
    expect(root.querySelector('section.ec.fc')).toBeNull();
    expect(root.querySelector('.chat .res-row')?.textContent).toBe('Записано в профиль');
    expect(root.querySelector('.ptop')).toBeNull();
  });

  it('«Не нужно» убирает запись, сбой показан в карточке', async () => {
    const root = await open({ kind: 'dialog' });
    api.changeMemory.mockRejectedValueOnce(new Error('сеть'));
    click(root.querySelectorAll('section.ec.fc .btn.is-line')[1]);
    await settle();
    expect(root.querySelector('section.ec.fc .res-row.is-err')?.textContent).toBe('Не сохранилось');
    click(root.querySelectorAll('section.ec.fc .btn.is-line')[1]);
    await settle();
    expect(api.changeMemory).toHaveBeenLastCalledWith('fact-1', { action: 'delete' });
    expect(root.querySelector('section.ec.fc')).toBeNull();
  });

  it('вопрос сразу в ленте, ответ пишется на месте и остаётся в ленте', async () => {
    let finish: (value: { message: string }) => void = () => undefined;
    let stream: (text: string) => void = () => undefined;
    api.sendCoachTurn.mockImplementation((input: { onMessageText: (text: string) => void }) => {
      stream = input.onMessageText;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const root = await open({ kind: 'dialog' });
    const area = ask(root, 'А что с Гринкодом?');
    expect(area.value).toBe('');
    expect([...root.querySelectorAll('.msg.me')].at(-1)?.textContent).toBe('А что с Гринкодом?');
    expect(root.querySelector('.typing')?.textContent).toBe('ИИ-консультант печатает');
    expect(api.sendCoachTurn.mock.calls[0][0]).toMatchObject({
      content: 'А что с Гринкодом?',
      stage: 'vacancies',
    });
    act(() => stream('Гринкод просит'));
    expect(root.querySelector('.msg.bot[aria-busy="true"]')?.textContent).toBe('Гринкод просит');
    await act(async () => finish({ message: 'Гринкод просит собрать команду.' }));
    await settle();
    expect(root.querySelector('.typing')).toBeNull();
    expect(root.querySelector('.msg.bot[aria-busy]')).toBeNull();
  });

  it('ответ не пришёл: вопрос остаётся, «Повторить» шлёт его тем же ключом', async () => {
    api.sendCoachTurn.mockRejectedValueOnce(new CoachApiError('сбой', 'provider_failed', true));
    const root = await open({ kind: 'dialog' });
    ask(root, 'Как это сформулировать?');
    await settle();
    const error = root.querySelector('.chat > .res-row.is-err') as HTMLElement;
    expect(error.querySelector('.res-t')?.textContent).toBe('Ответ не пришёл');
    expect([...root.querySelectorAll('.msg.me')].at(-1)?.textContent).toBe(
      'Как это сформулировать?',
    );
    // Пока вопрос без ответа, набранное следом не уходит и не теряется.
    const area = ask(root, 'Ещё вопрос');
    expect(area.value).toBe('Ещё вопрос');
    expect(api.sendCoachTurn).toHaveBeenCalledTimes(1);
    api.sendCoachTurn.mockResolvedValueOnce({ message: 'Вот формулировка.' });
    click(error.querySelector('.res-act'));
    await settle();
    expect(api.sendCoachTurn).toHaveBeenCalledTimes(2);
    const [first, second] = api.sendCoachTurn.mock.calls.map((call) => call[0]);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(second.messageId).toBe(first.messageId);
    expect(root.querySelector('.chat > .res-row.is-err')).toBeNull();
  });

  it('предел (K3): ввод закрыт, строка называет дату и ведёт к тарифам', async () => {
    api.sendCoachTurn.mockRejectedValueOnce(
      new CoachApiError('Лимит', 'quota_exhausted', false, {}, { upgradePlan: 'basic' }),
    );
    const root = await open({ kind: 'dialog' });
    ask(root, 'Как это сформулировать?');
    await settle();
    const form = root.querySelector('form.compose.cmp.is-off') as HTMLFormElement;
    expect(form.querySelector('.cmp-line-t')?.textContent).toBe(
      'Лимит диалогов исчерпан · обновится 20 ноября',
    );
    const link = form.querySelector('a.cmp-line-a') as HTMLAnchorElement;
    expect(link.textContent).toBe('Перейти на Standard');
    expect(link.getAttribute('href')).toBe('/app/tariffs');
    expect((form.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true);
    expect((form.querySelector('.cmp-send') as HTMLButtonElement).disabled).toBe(true);
    expect(root.querySelector('.chat > .res-row.is-err')).toBeNull();
  });

  it('«Новый разговор» закрывает текущий и показывает пустую ленту; сбой — на месте', async () => {
    const root = await open({ kind: 'dialog' });
    api.closeCurrentConversation.mockRejectedValueOnce(new Error('сеть'));
    click(root.querySelector('.ph-new'));
    await settle();
    expect(root.querySelector('aside > .res-row.is-err .res-t')?.textContent).toBe(
      'Новый разговор не начался',
    );
    api.fetchCurrentConversation.mockResolvedValue(null);
    click(root.querySelector('aside > .res-row.is-err .res-act'));
    await settle();
    expect(api.closeCurrentConversation).toHaveBeenCalledTimes(2);
    expect(onView).toHaveBeenCalledWith({ kind: 'dialog' });
    expect(root.querySelector('aside > .res-row.is-err')).toBeNull();
    expect(root.querySelector('.msg')).toBeNull();
  });

  it('B786: вопрос сразу после «Новый разговор» уходит в новый разговор, ответ виден без перезагрузки', async () => {
    const root = await open({ kind: 'dialog' });
    let closed = () => undefined as void;
    api.closeCurrentConversation.mockReturnValueOnce(
      new Promise<void>((done) => {
        closed = done;
      }),
    );
    api.fetchCurrentConversation.mockResolvedValue(null);
    const question = 'Поправь в резюме формулировку опыта';
    api.sendCoachTurn.mockImplementationOnce(async () => {
      // После хода сервер отдаёт новый разговор с вопросом и ответом.
      api.fetchCurrentConversation.mockResolvedValue({
        id: 'new',
        stage: 'vacancies',
        messages: [
          { id: 'q', role: 'user', content: question },
          { id: 'r', role: 'assistant', content: 'Правка готова ниже.' },
        ],
      });
      return { message: 'Правка готова ниже.' };
    });
    click(root.querySelector('.ph-new'));
    ask(root, 'Поправь в резюме формулировку опыта');
    await settle();
    expect(api.sendCoachTurn).not.toHaveBeenCalled();
    closed();
    await settle();
    await settle();
    expect(api.sendCoachTurn).toHaveBeenCalledTimes(1);
    const shown = [...root.querySelectorAll('.msg')].map((item) => item.textContent ?? '');
    expect(shown.some((text) => text.includes('Поправь в резюме формулировку опыта'))).toBe(true);
    expect(shown.some((text) => text.includes('Правка готова ниже.'))).toBe(true);
  });

  it('продолженный разговор другой темы: вопросы идут в его тему', async () => {
    api.fetchCurrentConversation.mockResolvedValue({ id: 'old', stage: 'profile', messages: feed });
    api.sendCoachTurn.mockResolvedValueOnce({ message: 'Да.' });
    const root = await open({ kind: 'dialog' });
    ask(root, 'Продолжим?');
    await settle();
    expect(api.sendCoachTurn.mock.calls[0][0]).toMatchObject({ stage: 'profile' });
  });

  it('диалогов нет (full): пустая лента — ввод закрыт, открытый диалог дописывается', async () => {
    api.fetchTariffQuotas.mockResolvedValue(quotas('full', 3));
    api.getCandidateWithMessages.mockResolvedValueOnce({ messages: [], memory: [] });
    api.fetchCurrentConversation.mockResolvedValueOnce({
      id: 'current',
      stage: 'vacancies',
      messages: [],
      replies: [],
    });
    const empty = await open({ kind: 'dialog' });
    expect(empty.querySelector('form.compose.is-off .cmp-line')).not.toBeNull();
    view?.unmount();
    view = null;
    const opened = await open({ kind: 'dialog' });
    expect(opened.querySelector('form.compose.is-off')).toBeNull();
  });

  it('строка остатка: «осталось N из M в этом месяце»', async () => {
    const root = await open({ kind: 'dialog' });
    expect(root.textContent).toContain('Диалоги с консультантом: осталось 2 из 3 в этом месяце');
  });

  it('диалог заполнен: «Начать новый» открывает новый разговор', async () => {
    api.fetchTariffQuotas.mockResolvedValue(quotas('dialog_full', 2));
    const root = await open({ kind: 'dialog' });
    const form = root.querySelector('form.compose.is-off') as HTMLFormElement;
    expect(form.querySelector('.cmp-line-t')?.textContent).toBe('Диалог заполнен');
    click(form.querySelector('button.cmp-line-a'));
    await settle();
    expect(api.closeCurrentConversation).toHaveBeenCalled();
  });

  it('отказ consultation_dialog_full: ввод закрыт строкой «Диалог заполнен»', async () => {
    api.sendCoachTurn.mockRejectedValueOnce(
      new CoachApiError('Заполнен', 'consultation_dialog_full', false, {}, {}),
    );
    const root = await open({ kind: 'dialog' });
    ask(root, 'Продолжим?');
    await settle();
    const form = root.querySelector('form.compose.cmp.is-off') as HTMLFormElement;
    expect(form.querySelector('.cmp-line-t')?.textContent).toBe('Диалог заполнен');
  });

  it('отказ consultation_dialogs_exhausted: «Лимит диалогов исчерпан» и тариф', async () => {
    api.sendCoachTurn.mockRejectedValueOnce(
      new CoachApiError('Лимит', 'consultation_dialogs_exhausted', false, {}, { upgradePlan: 'pro' }),
    );
    const root = await open({ kind: 'dialog' });
    ask(root, 'Как это сформулировать?');
    await settle();
    const form = root.querySelector('form.compose.cmp.is-off') as HTMLFormElement;
    expect((form.querySelector('a.cmp-line-a') as HTMLAnchorElement).textContent).toBe('Перейти на Pro');
  });

  it('лента не загрузилась: строка с «Повторить» на месте ленты', async () => {
    api.getCandidateWithMessages.mockRejectedValueOnce(new Error('сеть'));
    const root = await open({ kind: 'dialog' });
    const error = root.querySelector('.chat > .res-row.is-err') as HTMLElement;
    expect(error.querySelector('.res-t')?.textContent).toBe('Разговор не загрузился');
    click(error.querySelector('.res-act'));
    await settle();
    expect(root.querySelector('.chat > .res-row.is-err')).toBeNull();
    expect(root.querySelector('.msg.me')).not.toBeNull();
  });
});

describe('панель консультанта: все разговоры (K5)', () => {
  const row = (id: string, firstPhrase: string) => ({
    id,
    stage: 'vacancies',
    openedAt: '2026-11-10T10:00:00.000Z',
    lastMessageAt: '2026-11-10T10:05:00.000Z',
    closedAt: '2026-11-10T11:00:00.000Z',
    messageCount: 4,
    firstPhrase,
    summary: null,
  });

  it('темы одной строкой, «Показать ещё» дочитывает следующую порцию', async () => {
    api.fetchConversationPage
      .mockResolvedValueOnce({ items: [row('c1', 'С чего начать поиск')], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [row('c2', 'Что писать о себе')], nextCursor: null });
    const root = await open({ kind: 'history' });
    expect(root.querySelector('.ph-title')?.textContent).toBe('Все разговоры');
    expect(root.querySelector('.ph-back')).toBeNull();
    const first = root.querySelector('ul.hist.hist2 a.hist-t.hist-row') as HTMLAnchorElement;
    expect(first.querySelector('.hist-tt')?.textContent).toBe('С чего начать поиск');
    expect(first.getAttribute('href')).toBe('/app/consultant?conversation=c1');
    click(first);
    expect(onView).toHaveBeenCalledWith({ kind: 'conversation', id: 'c1' });
    expect(navigate).not.toHaveBeenCalled();
    click(root.querySelector('.vl-foot .btn'));
    await settle();
    expect(api.fetchConversationPage).toHaveBeenLastCalledWith('next');
    expect(root.querySelectorAll('ul.hist li')).toHaveLength(2);
    expect(root.querySelector('.vl-foot')).toBeNull();
  });

  it('пусто (K5b): одна строка, в шапке только ×, «Начать» открывает новый разговор', async () => {
    api.fetchConversationPage.mockResolvedValueOnce({ items: [], nextCursor: null });
    const root = await open({ kind: 'history' });
    expect(root.querySelector('.vl-empty-t')?.textContent).toBe('Разговоров пока нет');
    expect(root.querySelector('.ph-new')).toBeNull();
    click(root.querySelector('.vl-empty .btn.is-primary'));
    await settle();
    expect(api.closeCurrentConversation).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledWith({ kind: 'dialog' });
  });

  it('сбой списка: «Повторить» на месте', async () => {
    api.fetchConversationPage
      .mockRejectedValueOnce(new Error('сеть'))
      .mockResolvedValueOnce({ items: [row('c1', 'Тема')], nextCursor: null });
    const root = await open({ kind: 'history' });
    expect(root.querySelector('.res-row.is-err .res-t')?.textContent).toBe(
      'Разговоры не загрузились',
    );
    click(root.querySelector('.res-row.is-err .res-act'));
    await settle();
    expect(root.querySelectorAll('ul.hist li')).toHaveLength(1);
  });

  it('прошлый разговор открывается лентой с датой и путём назад к списку', async () => {
    api.fetchConversation.mockResolvedValueOnce({
      ...row('c1', 'Тема'),
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'С чего начать поиск',
          createdAt: '2026-11-10T10:00:00.000Z',
        },
        {
          id: 'm2',
          role: 'assistant',
          content: 'С профиля.',
          createdAt: '2026-11-10T10:01:00.000Z',
        },
      ],
    });
    const root = await open({ kind: 'conversation', id: 'c1' });
    expect(api.fetchConversation).toHaveBeenCalledWith('c1');
    expect(root.querySelector('.chat .day')?.textContent).toBe('10 ноября');
    expect(root.querySelector('.msg.me')?.textContent).toBe('С чего начать поиск');
    expect(root.querySelector('a.ph-back')?.getAttribute('href')).toBe('/app/consultant/history');
    expect(root.querySelector('form.compose')).toBeNull();
    expect(root.querySelector('.ph-new')).toBeNull();
  });

  it('«Продолжить разговор» открывает его снова; сбой — на месте кнопки', async () => {
    api.fetchConversation.mockResolvedValueOnce({
      ...row('c1', 'Тема'),
      messages: [
        { id: 'm1', role: 'user', content: 'Тема', createdAt: '2026-11-10T10:00:00.000Z' },
      ],
    });
    const root = await open({ kind: 'conversation', id: 'c1' });
    api.resumeConversation.mockRejectedValueOnce(new Error('сеть'));
    const button = root.querySelector('.vl-foot .btn') as HTMLButtonElement;
    expect(button.textContent).toBe('Продолжить разговор');
    click(button);
    await settle();
    expect(root.querySelector('.vl-foot .res-row.is-err')?.textContent).toBe(
      'Разговор не продолжился',
    );
    expect(onView).not.toHaveBeenCalled();
    api.resumeConversation.mockResolvedValueOnce({});
    click(root.querySelector('.vl-foot .btn'));
    await settle();
    expect(api.resumeConversation).toHaveBeenLastCalledWith('c1');
    expect(onView).toHaveBeenCalledWith({ kind: 'dialog' });
  });
});

describe('адреса видов панели', () => {
  it('вид читается из узла и параметра адреса и собирается обратно', () => {
    expect(panelViewOf('k05', '')).toEqual({ kind: 'history' });
    expect(panelViewOf('k01', '')).toEqual({ kind: 'dialog' });
    expect(panelViewOf('k01', '?conversation=c%201')).toEqual({ kind: 'conversation', id: 'c 1' });
    expect(panelPath({ kind: 'conversation', id: 'c 1' })).toBe(
      '/app/consultant?conversation=c%201',
    );
    expect(panelPath({ kind: 'history' })).toBe('/app/consultant/history');
    expect(panelViewOf('k01', '?resume=m%201')).toEqual({ kind: 'dialog', resumeFactId: 'm 1' });
    expect(panelPath({ kind: 'dialog', resumeFactId: 'm 1' })).toBe('/app/consultant?resume=m%201');
    expect(panelPath({ kind: 'dialog' })).toBe('/app/consultant');
  });
});
