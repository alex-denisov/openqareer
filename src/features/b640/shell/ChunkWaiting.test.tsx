// @vitest-environment jsdom
import { act, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '../kit/testDom';
import { retryableChunk, type RetryableChunk } from './chunk';
import { ChunkBoundary, ChunkView } from './ChunkBoundary';
import { RETRY_PAUSES_MS } from './ChunkWaiting';
import { takeReopen } from './reopenConsultant';

const NETWORK = new TypeError('Failed to fetch dynamically imported module');
const loaded = { default: () => <p>Окно открыто</p> };
const reload = vi.fn();
let view: Mounted | null = null;
const text = () => view?.container.textContent ?? '';
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function open(chunk: RetryableChunk<object>) {
  view = mount(
    <ChunkBoundary
      chunk={chunk}
      resetKey="/app/profile"
      frame={(failure) => <div>{failure}</div>}
      waiting={{ label: 'Открываем ИИ-консультанта…', view: { kind: 'dialog' }, reload }}
    >
      <Suspense fallback={null}>
        <ChunkView chunk={chunk} props={{}} />
      </Suspense>
    </ChunkBoundary>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  window.sessionStorage.clear();
  reload.mockReset();
});
afterEach(() => {
  view?.unmount();
  view = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('B812: консультант не загрузился', () => {
  it('видимое ожидание без общей ошибки, повторы с паузами до открытия', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(NETWORK)
      .mockRejectedValueOnce(NETWORK)
      .mockRejectedValueOnce(NETWORK)
      .mockResolvedValue(loaded);
    open(retryableChunk(request));
    await pass(0);
    expect(view!.container.querySelector('[role="status"]')?.textContent).toBe(
      'Открываем ИИ-консультанта…',
    );
    expect(text()).not.toContain('Что-то пошло не так');
    expect(request).toHaveBeenCalledTimes(1);
    await pass(RETRY_PAUSES_MS[0]!);
    expect(request).toHaveBeenCalledTimes(2);
    await pass(RETRY_PAUSES_MS[1]!);
    expect(request).toHaveBeenCalledTimes(3);
    await pass(RETRY_PAUSES_MS[2]!);
    expect(text()).toContain('Окно открыто');
    expect(reload).not.toHaveBeenCalled();
  });

  it('после выкатки (сервер отвечает, куска нет) — одна перезагрузка, окно откроется снова', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    open(retryableChunk(vi.fn().mockRejectedValue(NETWORK)));
    await pass(0);
    await pass(RETRY_PAUSES_MS[0]!);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(takeReopen()).toEqual({ kind: 'dialog' });
    await pass(RETRY_PAUSES_MS[1]!);
    await pass(RETRY_PAUSES_MS[2]!);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Открываем ИИ-консультанта…');
  });

  it('сбой отрисовки повторяется с растущей паузой, а не по кругу без остановки', async () => {
    const broken = vi.fn(() => {
      throw new Error('render');
    });
    open(retryableChunk(vi.fn().mockResolvedValue({ default: broken })));
    await pass(0);
    const first = broken.mock.calls.length;
    await pass(RETRY_PAUSES_MS[0]!);
    const second = broken.mock.calls.length;
    expect(second).toBeGreaterThan(first);
    await pass(RETRY_PAUSES_MS[0]!);
    expect(broken.mock.calls.length).toBe(second);
    expect(text()).not.toContain('Что-то пошло не так');
  });
});
