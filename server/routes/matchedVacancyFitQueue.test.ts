import { describe, expect, it, vi } from 'vitest';

vi.mock('./vacancyFitContext', () => ({
  readVacancyFitTarget: (_deps: unknown, id: string) => ({ id }),
  createVacancyFitContextReader: () => (target: { id: string }) => ({
    vacancyId: target.id,
    profileContextHash: 'h',
  }),
}));

const { requestFitForShownPage, requeueStaleRows } = await import('./matchedVacancyFitQueue');

type Plan = 'free' | 'basic';

function item(id: string, state: string) {
  return { cluster: { id }, explanation: { fitView: { state } } } as never;
}

function deps(
  plan: Plan,
  enqueue: (input: unknown) => unknown,
  allowedKeys?: string[],
  previousVersion = false,
) {
  const ladder = {
    account: vi.fn(() => ({ plan, unlimited: false, period: { startedAt: 'a', endsAt: 'b' } })),
    consumeFitCalculations: vi.fn((_c: string, keys: readonly string[]) => {
      const allowed = new Set(allowedKeys ?? keys);
      return { allowed, charged: new Set(allowed), busy: false };
    }),
    consumeFitCalculation: vi.fn(() => ({ kind: 'allowed', charged: true })),
    releaseFitCalculation: vi.fn(),
  };
  return {
    ladder,
    deps: {
      config: { billingEnforcement: true },
      billingRepository: { ladder },
      vacancyMechanics: { enqueue, hasPreviousVersionResult: () => previousVersion },
    } as never,
  };
}

describe('очередь расчётов страницы: ворота лестницы', () => {
  it('Free фоном не считает: в очередь ничего не ставится, квота не трогается', async () => {
    const enqueue = vi.fn();
    const { deps: free, ladder } = deps('free', enqueue);
    await requestFitForShownPage(free, 'c1', [item('a', 'not_requested'), item('b', 'failed')]);
    expect(enqueue).not.toHaveBeenCalled();
    expect(ladder.consumeFitCalculations).not.toHaveBeenCalled();
  });

  it('платный тариф: страница списывается одной транзакцией, ставятся только допущенные пары', async () => {
    const enqueue = vi.fn();
    const { deps: paid, ladder } = deps('basic', enqueue, ['a|h']);
    await requestFitForShownPage(paid, 'c1', [item('a', 'not_requested'), item('b', 'failed')]);
    expect(ladder.consumeFitCalculations).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls).toEqual([[{ vacancyId: 'a', profileContextHash: 'h' }]]);
  });

  it('сбой постановки возвращает единицы пар, которые не попали в очередь', async () => {
    const enqueue = vi.fn((input: unknown) => {
      if ((input as { vacancyId: string }).vacancyId === 'b') throw new Error('queue down');
    });
    const { deps: paid, ladder } = deps('basic', enqueue);
    await expect(
      requestFitForShownPage(paid, 'c1', [
        item('a', 'not_requested'),
        item('b', 'not_requested'),
        item('c', 'not_requested'),
      ]),
    ).rejects.toThrow('queue down');
    const released = ladder.releaseFitCalculation.mock.calls.map((call) => call[1]).sort();
    expect(released).toEqual(['b|h', 'c|h']);
  });

  it('постановка со статусом failed возвращает единицу', async () => {
    const enqueue = vi.fn(() => ({ status: 'failed' }));
    const { deps: paid, ladder } = deps('basic', enqueue);
    await requestFitForShownPage(paid, 'c1', [item('a', 'not_requested')]);
    expect(ladder.releaseFitCalculation).toHaveBeenCalledWith('c1', 'a|h', expect.any(String));
  });

  it('refreshing по смене версии алгоритма (тот же профиль) квоту платного тарифа не тратит', async () => {
    const enqueue = vi.fn();
    const paid = deps('basic', enqueue, undefined, true);
    await requestFitForShownPage(paid.deps, 'c1', [item('a', 'refreshing')]);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(paid.ladder.consumeFitCalculations).toHaveBeenCalledWith(
      'c1',
      [],
      expect.any(String),
      expect.anything(),
    );
  });

  it('refreshing после правки профиля (результат другого профиля) списывает квоту как новая пара', async () => {
    const enqueue = vi.fn();
    const paid = deps('basic', enqueue, undefined, false);
    await requestFitForShownPage(paid.deps, 'c1', [item('a', 'refreshing')]);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(paid.ladder.consumeFitCalculations).toHaveBeenCalledWith(
      'c1',
      ['a|h'],
      expect.any(String),
      expect.anything(),
    );
  });

  it('Free не получает пересчёт ни по версии, ни после правки профиля', async () => {
    for (const previousVersion of [true, false]) {
      const enqueue = vi.fn();
      const free = deps('free', enqueue, undefined, previousVersion);
      await requestFitForShownPage(free.deps, 'c1', [item('a', 'refreshing')]);
      expect(enqueue).not.toHaveBeenCalled();
    }
  });

  it('слот пересчётов берётся после допуска: отказ Free слот не сжигает, отказ слота возвращает билет', async () => {
    const takeFitRefreshSlot = vi.fn(() => true);
    requeueStaleRows({ enqueue: vi.fn(), takeFitRefreshSlot }, [{ input: { v: 1 } }], () => null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(takeFitRefreshSlot).not.toHaveBeenCalled();
    const release = vi.fn();
    const enqueue = vi.fn();
    requeueStaleRows({ enqueue, takeFitRefreshSlot: () => false }, [{ input: { v: 1 } }], () => ({
      release,
    }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(release).toHaveBeenCalledTimes(1);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('requeueStaleRows: билет возвращается при сбое постановки и не берётся при отказе допуска', async () => {
    const release = vi.fn();
    const runtime = {
      enqueue: vi.fn(() => {
        throw new Error('x');
      }),
    };
    const warn = vi.fn();
    requeueStaleRows(runtime, [{ input: { v: 1 } }], () => ({ release }), { warn });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(release).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    const refused = { enqueue: vi.fn() };
    requeueStaleRows(refused, [{ input: { v: 1 } }], () => null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(refused.enqueue).not.toHaveBeenCalled();
  });
});
