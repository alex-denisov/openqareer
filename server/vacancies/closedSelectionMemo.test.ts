import { describe, expect, it, vi } from 'vitest';
import { memoizeClosedSelection } from './closedSelectionMemo';

const set = (...ids: string[]): ReadonlySet<string> => new Set(ids);

describe('B702: снятые записи подборки читаются вне цикла и живут минуту', () => {
  it('одно чтение на окно: второй вызов в окне не идёт в базу', async () => {
    let now = 0;
    const read = vi.fn(async () => set('a'));
    const closed = memoizeClosedSelection(read, { ttlMs: 60_000, now: () => now });
    expect([...(await closed())]).toEqual(['a']);
    now = 59_000;
    expect([...(await closed())]).toEqual(['a']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('после окна читает заново', async () => {
    let now = 0;
    const read = vi.fn(async () => set(String(now)));
    const closed = memoizeClosedSelection(read, { ttlMs: 60_000, now: () => now });
    await closed();
    now = 61_000;
    expect([...(await closed())]).toEqual(['61000']);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('одновременные сборки ждут одно чтение', async () => {
    let release: (value: ReadonlySet<string>) => void = () => undefined;
    const read = vi.fn(() => new Promise<ReadonlySet<string>>((resolve) => (release = resolve)));
    const closed = memoizeClosedSelection(read, { ttlMs: 60_000, now: () => 0 });
    const both = Promise.all([closed(), closed()]);
    release(set('x'));
    const [first, second] = await both;
    expect(first).toBe(second);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('ошибка чтения уходит вызывающему и не запоминается: следующий вызов читает снова', async () => {
    let fail = true;
    const read = vi.fn(async () => {
      if (fail) throw new Error('disk');
      return set('b');
    });
    const closed = memoizeClosedSelection(read, { ttlMs: 60_000, now: () => 0 });
    await expect(closed()).rejects.toThrow('disk');
    fail = false;
    expect([...(await closed())]).toEqual(['b']);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
