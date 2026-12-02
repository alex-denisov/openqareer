// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, mount } from '../../kit/testDom';
import { nodeByCode } from '../../routes';
import Section from '../index';

const shell = vi.hoisted(() => ({ search: '', navigate: vi.fn() }));
vi.mock('../../../../services/desktop/desktopBridge', () => ({ isTauriEnvironment: () => true }));
vi.mock('../../shell/ShellContext', () => ({
  useShell: () => shell,
  useScreenChrome: () => undefined,
}));
vi.mock('../../../today/linkedinDraftApi', async (original) => ({
  ...(await original<typeof import('../../../today/linkedinDraftApi')>()),
  listDrafts: vi.fn().mockResolvedValue([]),
  listDraftTopics: vi.fn(),
  createDraft: vi.fn(),
}));
vi.mock('./strategyApi', () => ({ getStrategy: vi.fn(), saveStrategy: vi.fn() }));
vi.mock('./linkedinQueueApi', () => ({
  getRhythm: vi.fn().mockResolvedValue(null),
  listQueue: vi.fn().mockResolvedValue({ items: [], total: 0, offset: 0, limit: 20 }),
}));

const api = await import('../../../today/linkedinDraftApi');
const strategyApi = await import('./strategyApi');
const flush = () =>
  act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  onchange: null,
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
const posts = () => <Section node={nodeByCode('a03b')!} params={{}} />;
const buttonOf = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === text);
const filled = {
  voiceSamples: [
    { title: 'Оборот контейнера', kind: 'post' as const, text: 'Мы сократили оборот.' },
  ],
  audience: 'Руководители логистики',
  topics: ['Склад', 'Транспорт', 'Команда'],
  frequency: 'biweekly' as const,
};

afterEach(() => {
  vi.clearAllMocks();
  shell.search = '';
});

describe('B820: стратегия и новый пост', () => {
  it('над списком — «Настроить стратегию» и «Новый пост»; они открывают свои экраны', async () => {
    const view = mount(posts());
    await flush();
    click(buttonOf(view.container, 'Настроить стратегию')!);
    expect(shell.navigate).toHaveBeenCalledWith('/app/profile/linkedin/posts?view=strategy');
    click(buttonOf(view.container, 'Новый пост')!);
    expect(shell.navigate).toHaveBeenCalledWith('/app/profile/linkedin/posts?view=new');
    view.unmount();
  });

  it('стратегия: частота только «Раз в 2 недели» / «Раз в неделю», темы 3–5, сохранение на сервер', async () => {
    shell.search = '?view=strategy';
    vi.mocked(strategyApi.getStrategy).mockResolvedValue({
      ...filled,
      topics: ['Склад', 'Транспорт'],
    });
    vi.mocked(strategyApi.saveStrategy).mockImplementation(async (value) => value);
    const view = mount(posts());
    await flush();
    const root = view.container;
    const radios = [...root.querySelectorAll<HTMLInputElement>('input[name="st-freq"]')];
    expect(radios.map((radio) => radio.nextElementSibling?.textContent)).toEqual([
      'Раз в 2 недели',
      'Раз в неделю',
    ]);
    expect(buttonOf(root, 'Сохранить стратегию')!.disabled).toBe(true);
    expect(root.textContent).toContain('От 3 до 5 тем');
    const topic = root.querySelector<HTMLInputElement>('#st-nt')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(topic, 'Команда');
      topic.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(buttonOf(root, 'Добавить тему')!);
    await act(async () => click(radios[1]));
    expect(buttonOf(root, 'Сохранить стратегию')!.disabled).toBe(false);
    await act(async () => click(buttonOf(root, 'Сохранить стратегию')!));
    await flush();
    expect(strategyApi.saveStrategy).toHaveBeenCalledWith({
      ...filled,
      frequency: 'weekly',
    });
    expect(root.textContent).toContain('Стратегия сохранена');
    view.unmount();
  });

  it('новый пост: тема из профиля, из стратегии или своя → черновик с темой', async () => {
    shell.search = '?view=new';
    vi.mocked(strategyApi.getStrategy).mockResolvedValue(filled);
    vi.mocked(api.listDraftTopics).mockResolvedValue({
      items: [{ id: 'a'.repeat(64), title: 'Бюджет 140 млн ₽ в год', source: 'x', sourceRef: 'r' }],
      total: 1,
      cadence: { timezone: 'UTC', lastPublishedAt: null, nextAllowedAt: null, canPublish: true },
    });
    vi.mocked(api.createDraft).mockResolvedValue({} as never);
    const view = mount(posts());
    await flush();
    const root = view.container;
    expect(root.textContent).toContain('Из вашего профиля');
    expect(root.textContent).toContain('Из ваших тем');
    expect(buttonOf(root, 'Подготовить черновик')!.disabled).toBe(true);
    const radio = [...root.querySelectorAll<HTMLInputElement>('input[name="np-topic"]')].find(
      (item) => item.nextElementSibling?.textContent === 'Склад',
    )!;
    await act(async () => click(radio));
    await act(async () => click(buttonOf(root, 'Подготовить черновик')!));
    await flush();
    expect(api.createDraft).toHaveBeenCalledWith({
      kind: 'post',
      topic: 'Склад',
      inputType: 'topic',
    });
    expect(shell.navigate).toHaveBeenCalledWith('/app/profile/linkedin/posts');
    view.unmount();
  });

  it('новый пост: тема из профиля уходит с topicId', async () => {
    shell.search = '?view=new';
    vi.mocked(strategyApi.getStrategy).mockRejectedValue(new Error('x'));
    const id = 'b'.repeat(64);
    vi.mocked(api.listDraftTopics).mockResolvedValue({
      items: [{ id, title: 'Бюджет 140 млн ₽ в год', source: 'x', sourceRef: 'r' }],
      total: 1,
      cadence: { timezone: 'UTC', lastPublishedAt: null, nextAllowedAt: null, canPublish: true },
    });
    vi.mocked(api.createDraft).mockResolvedValue({} as never);
    const view = mount(posts());
    await flush();
    const root = view.container;
    await act(async () => click(root.querySelector('input[name="np-topic"]')));
    await act(async () => click(buttonOf(root, 'Подготовить черновик')!));
    await flush();
    expect(api.createDraft).toHaveBeenCalledWith({
      kind: 'post',
      topic: 'Бюджет 140 млн ₽ в год',
      inputType: 'topic',
      topicId: id,
    });
    view.unmount();
  });
});
