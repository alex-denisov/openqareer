// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPanel } from './NotificationsPanel';

const api = vi.hoisted(() => ({ listB640Notifications: vi.fn() }));
vi.mock('./b640NotificationsApi', () => api);
const reads = vi.hoisted(() => ({
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));
vi.mock('../../notifications/notificationsApi', () => reads);
const navigate = vi.fn();
vi.mock('../shell/ShellContext', () => ({ useShell: () => ({ navigate }) }));

const now = new Date().toISOString();
const row = (id: string, title: string, readAt: string | null = null) => ({
  id,
  kind: 'employer_reply',
  category: 'responses',
  important: false,
  title,
  company: 'Арка',
  role: null,
  eventAt: null,
  createdAt: now,
  readAt,
  sourceType: 'response',
  sourceId: 'r1',
});

const roots: Array<ReturnType<typeof createRoot>> = [];
let host: HTMLDivElement;
afterEach(() => {
  roots.splice(0).forEach((root) => act(() => root.unmount()));
  host?.remove();
  vi.clearAllMocks();
});

async function mount(onClose = vi.fn()) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(<NotificationsPanel onClose={onClose} />));
  return onClose;
}

describe('NotificationsPanel (n01, n01c)', () => {
  it('n01: заголовок, вкладки, события и «Все уведомления»', async () => {
    api.listB640Notifications.mockResolvedValue({
      items: [row('a', 'Арка Холдинг: интервью'), row('b', 'Нова Брокер ответила', now)],
      pinned: [],
      unreadCount: 1,
      nextCursor: null,
    });
    await mount();
    const pop = host.querySelector('#notif-pop')!;
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.textContent).toContain('Уведомления');
    expect(pop.textContent).toContain('Отметить всё прочитанным');
    expect([...pop.querySelectorAll('.chip')].map((c) => c.textContent)).toEqual([
      'Все',
      'Приглашения',
      'Отклики',
      'Вакансии',
    ]);
    expect(pop.querySelectorAll('.np-row').length).toBe(2);
    expect(pop.querySelector('.np-row.is-unread')!.textContent).toContain('Арка Холдинг');
    expect(pop.querySelector('.np-foot')!.textContent).toContain('Все уведомления');
  });

  it('n01c: «Отметить всё прочитанным» ведёт к «Новых уведомлений нет»', async () => {
    api.listB640Notifications.mockResolvedValue({
      items: [row('a', 'Арка')],
      pinned: [],
      unreadCount: 1,
      nextCursor: null,
    });
    reads.markAllNotificationsRead.mockResolvedValue(undefined);
    await mount();
    const markAll = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Отметить всё'),
    )!;
    await act(async () => markAll.click());
    expect(host.textContent).toContain('Новых уведомлений нет');
    expect(host.querySelector('.np-row')).toBeNull();
    expect(host.textContent).not.toContain('Отметить всё прочитанным');
  });

  it('Esc закрывает панель', async () => {
    api.listB640Notifications.mockResolvedValue({
      items: [],
      pinned: [],
      unreadCount: 0,
      nextCursor: null,
    });
    const onClose = await mount();
    expect(host.textContent).toContain('Новых уведомлений нет');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('после закрытия фокус возвращается на колокольчик', async () => {
    api.listB640Notifications.mockResolvedValue({
      items: [],
      pinned: [],
      unreadCount: 0,
      nextCursor: null,
    });
    const bell = document.createElement('a');
    bell.setAttribute('aria-controls', 'notif-pop');
    bell.href = '#';
    document.body.append(bell);
    await mount();
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    expect(document.activeElement).toBe(bell);
    bell.remove();
  });
});
