import { describe, expect, it, vi } from 'vitest';
import {
  admitBackgroundBatch,
  admitBackgroundFit,
  admitFitCalculation,
  enqueueTicketed,
  fitPairKey,
} from './fitCalculationGate';

const INPUT = { vacancyId: 'v1', profileContextHash: 'h1' };

type PlanId = 'free' | 'basic' | 'pro' | 'max';

function fakeDeps(plan: PlanId, overrides: Record<string, unknown> = {}) {
  const ladder = {
    account: vi.fn(() => ({ plan, unlimited: false, period: { startedAt: 'a', endsAt: 'b' } })),
    consumeManualFit: vi.fn(() => ({
      kind: 'allowed',
      charged: true,
      resetsAt: '2027-01-01T00:00:00.000Z',
    })),
    consumeFitCalculation: vi.fn(() => ({ kind: 'allowed', charged: true })),
    consumeFitCalculations: vi.fn((_c: string, keys: readonly string[]) => ({
      allowed: new Set(keys.slice(0, 1)),
      charged: new Set(keys.slice(0, 1)),
      busy: false,
    })),
    releaseFitCalculation: vi.fn(),
    releaseManualFit: vi.fn(),
    ...overrides,
  };
  return {
    ladder,
    deps: { config: { billingEnforcement: true }, billingRepository: { ladder } } as never,
  };
}

describe('ворота расчёта процента: фон', () => {
  it('Free фоном не считает вообще', () => {
    const { deps, ladder } = fakeDeps('free');
    expect(admitBackgroundFit(deps, 'c1', INPUT)).toBeNull();
    expect(admitBackgroundFit(deps, 'c1', INPUT, 'system')).toBeNull();
    expect(ladder.consumeFitCalculation).not.toHaveBeenCalled();
  });

  it('платный тариф тратит квоту на новую пару и возвращает её при сбое постановки', () => {
    const { deps, ladder } = fakeDeps('basic');
    const ticket = admitBackgroundFit(deps, 'c1', INPUT);
    expect(ladder.consumeFitCalculation).toHaveBeenCalledWith(
      'c1',
      fitPairKey(INPUT),
      expect.any(String),
      expect.anything(),
    );
    ticket?.release();
    expect(ladder.releaseFitCalculation).toHaveBeenCalledWith(
      'c1',
      fitPairKey(INPUT),
      expect.any(String),
    );
  });

  it('системный пересчёт по смене версии платную квоту не списывает', () => {
    const { deps, ladder } = fakeDeps('pro');
    expect(admitBackgroundFit(deps, 'c1', INPUT, 'system')).not.toBeNull();
    expect(ladder.consumeFitCalculation).not.toHaveBeenCalled();
  });

  it('откат возвращает только то, что списал этот вызов', () => {
    const { deps, ladder } = fakeDeps('basic', {
      consumeFitCalculation: vi.fn(() => ({ kind: 'allowed', charged: false })),
    });
    admitBackgroundFit(deps, 'c1', INPUT)?.release();
    expect(ladder.releaseFitCalculation).not.toHaveBeenCalled();
  });

  it('возврат единицы сообщает результат: false, если база была занята и единица не вернулась', () => {
    const lost = fakeDeps('basic', { releaseFitCalculation: vi.fn(() => false) });
    expect(admitBackgroundFit(lost.deps, 'c1', INPUT)?.release()).toBe(false);
    const ok = fakeDeps('basic', { releaseFitCalculation: vi.fn(() => true) });
    expect(admitBackgroundFit(ok.deps, 'c1', INPUT)?.release()).toBe(true);
  });

  it('постановка со статусом failed тоже возвращает единицу', () => {
    const release = vi.fn();
    enqueueTicketed({ release }, () => ({ status: 'failed' }));
    expect(release).toHaveBeenCalledTimes(1);
    enqueueTicketed({ release }, () => ({ status: 'pending' }));
    expect(release).toHaveBeenCalledTimes(1);
    expect(() =>
      enqueueTicketed({ release }, () => {
        throw new Error('x');
      }),
    ).toThrow();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('исчерпанная квота или занятая база — расчёт не ставится', () => {
    const exhausted = fakeDeps('basic', {
      consumeFitCalculation: vi.fn(() => ({ kind: 'exhausted' })),
    });
    expect(admitBackgroundFit(exhausted.deps, 'c1', INPUT)).toBeNull();
    const busy = fakeDeps('basic', { consumeFitCalculation: vi.fn(() => ({ kind: 'busy' })) });
    expect(admitBackgroundFit(busy.deps, 'c1', INPUT)).toBeNull();
  });

  it('без включённого биллинга ворота открыты', () => {
    expect(
      admitBackgroundFit({ config: { billingEnforcement: false } } as never, 'c1', INPUT),
    ).not.toBeNull();
  });

  it('страница: Free — пусто, платный — только то, что прошло квоту, одной транзакцией', () => {
    const free = fakeDeps('free');
    expect(admitBackgroundBatch(free.deps, 'c1', [INPUT]).admitted).toEqual([]);
    const paid = fakeDeps('pro');
    const second = { vacancyId: 'v2', profileContextHash: 'h1' };
    const batch = admitBackgroundBatch(paid.deps, 'c1', [INPUT, second]);
    expect(batch.admitted).toEqual([INPUT]);
    expect(paid.ladder.consumeFitCalculations).toHaveBeenCalledTimes(1);
    // Допущена, но не поставлена в очередь — единица возвращается.
    batch.releaseUnqueued(new Set());
    expect(paid.ladder.releaseFitCalculation).toHaveBeenCalledWith(
      'c1',
      fitPairKey(INPUT),
      expect.any(String),
    );
    paid.ladder.releaseFitCalculation.mockClear();
    batch.releaseUnqueued(new Set([fitPairKey(INPUT)]));
    expect(paid.ladder.releaseFitCalculation).not.toHaveBeenCalled();
  });
});

describe('ворота расчёта процента: открытая карточка', () => {
  it('уже посчитанная карточка попытку не тратит', () => {
    const { deps, ladder } = fakeDeps('free');
    for (const state of ['ready', 'processing', 'no_description']) {
      expect(admitFitCalculation(deps, 'c1', INPUT, state).refusal).toBeNull();
    }
    expect(ladder.consumeManualFit).not.toHaveBeenCalled();
  });

  it('Free: исчерпанные 20 попыток — 402 с датой обновления, без технических слов', () => {
    const { deps } = fakeDeps('free', {
      consumeManualFit: vi.fn(() => ({
        kind: 'exhausted',
        used: 20,
        limit: 20,
        resetsAt: '2027-01-01T00:00:00.000Z',
      })),
    });
    const { refusal } = admitFitCalculation(deps, 'c1', INPUT, 'not_requested');
    expect(refusal).toMatchObject({ status: 402, code: 'fit_limit_reached' });
    expect(refusal?.details).toMatchObject({ resetsAt: '2027-01-01T00:00:00.000Z', limit: 20 });
    expect(refusal?.message).not.toMatch(/токен|модел|расчёт/iu);
  });

  it.each(['not_requested', 'failed', 'refreshing'])(
    'состояние %s проходит ворота и откатывается при сбое',
    (state) => {
      const { deps, ladder } = fakeDeps('free');
      const { refusal, ticket } = admitFitCalculation(deps, 'c1', INPUT, state);
      expect(refusal).toBeNull();
      ticket.release();
      expect(ladder.releaseManualFit).toHaveBeenCalledWith('c1', 'v1|h1', expect.any(String));
    },
  );

  it('защита Max отдаёт 429, а не 402', () => {
    const { deps } = fakeDeps('max', {
      consumeFitCalculation: vi.fn(() => ({
        kind: 'guarded',
        used: 26_000,
        limit: 26_000,
        resetsAt: 'x',
      })),
    });
    expect(admitFitCalculation(deps, 'c1', INPUT, 'not_requested').refusal).toMatchObject({
      status: 429,
      code: 'fit_guarded',
    });
  });
});
