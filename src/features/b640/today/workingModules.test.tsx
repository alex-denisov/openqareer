// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextMeetingModule, OnboardingPlanModule, RecordResultModule } from './workingModules';

const api = vi.hoisted(() => ({
  getOverview: vi.fn(),
  getAdaptation: vi.fn(),
  addResultLine: vi.fn(),
}));
vi.mock('../adaptation/adaptationApi', () => api);
vi.mock('../shell/ShellContext', () => ({ useShell: () => ({ navigate: vi.fn() }) }));

const workplace = { id: 'w1', company: 'Вектор Банк', startDate: '2026-12-01' };
const future = new Date(Date.now() + 3 * 86_400_000);
const pad = (n: number) => String(n).padStart(2, '0');
const at = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T11:00`;

let host: HTMLDivElement;
const roots: Array<ReturnType<typeof createRoot>> = [];
afterEach(() => {
  roots.splice(0).forEach((root) => act(() => root.unmount()));
  host?.remove();
  vi.clearAllMocks();
  sessionStorage.clear();
});

async function mount(node: React.ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(node));
}

function ready(meetings: readonly unknown[] = []) {
  api.getOverview.mockResolvedValue({ primaryWorkplace: workplace });
  api.getAdaptation.mockResolvedValue({ dayNumber: 12, meetings });
}

describe('s03d «Работаю»', () => {
  it('«День 12 из 90» и место работы', async () => {
    ready();
    await mount(<OnboardingPlanModule title="План" />);
    expect(host.querySelector('h2')!.textContent).toBe('День 12 из 90');
    expect(host.textContent).toContain('Вектор Банк, с ');
    expect(host.textContent).toContain('Открыть план');
  });

  it('ближайшая встреча: что и когда; без будущих — блока нет', async () => {
    ready([{ id: 'm', what: 'Один на один с руководителем', at }]);
    await mount(<NextMeetingModule title="Ближайшая встреча" />);
    expect(host.textContent).toContain('Один на один с руководителем');
    expect(host.textContent).toContain('11:00');
    expect(host.textContent).toContain('Подготовить');
  });

  it('без будущих встреч — пусто', async () => {
    ready([]);
    await mount(<NextMeetingModule title="Ближайшая встреча" />);
    expect(host.textContent).toBe('');
  });

  it('«Записать в профиль» отправляет строку и подтверждает запись', async () => {
    ready();
    api.addResultLine.mockResolvedValue({
      experienceId: 'e1',
      memoryId: 'x',
      line: 'Релиз раз в неделю',
    });
    await mount(<RecordResultModule title="В профиль: результат" />);
    const input = host.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Релиз раз в неделю');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector('form')!.requestSubmit());
    expect(api.addResultLine).toHaveBeenCalledWith('w1', 'Релиз раз в неделю');
    expect(host.textContent).toContain('Записано в профиль');
  });
});
