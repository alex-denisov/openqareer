import { describe, expect, it, vi } from 'vitest';

vi.mock('../../routes/vacancyFitContext', () => ({
  vacancyFitContext: (
    _deps: unknown,
    candidateId: string,
    target: { id: string },
    requirements: unknown[],
  ) => ({ candidateId, vacancyId: target.id, profileContextHash: 'h', requirements }),
  readVacancyFitTarget: () => null,
  createVacancyFitContextReader: () => () => null,
}));

const { ownVacancyDetail, ownVacancySummary, startOwnVacancyComparison } =
  await import('./ownVacancyComparison');

const RECORD = {
  id: 'own-1',
  createdAt: '2026-12-01T00:00:00.000Z',
  title: 'Product manager',
  company: null,
  location: null,
  workFormat: null,
  url: null,
  text: 'Требования:\n- SQL\n- Python\n- Kubernetes\n- Go',
} as never;

type Plan = 'free' | 'basic';

function setup(
  plan: Plan,
  options: {
    limitedUntil?: string | null;
    manual?: 'allowed' | 'exhausted';
    previousVersion?: boolean;
  } = {},
) {
  const enqueue = vi.fn();
  const ladder = {
    account: vi.fn(() => ({ plan, unlimited: false, period: { startedAt: 'a', endsAt: 'b' } })),
    limitedUntil: vi.fn(() => options.limitedUntil ?? null),
    consumeManualFit: vi.fn(() =>
      options.manual === 'exhausted'
        ? { kind: 'exhausted', used: 20, limit: 20, resetsAt: '2027-01-01T00:00:00.000Z' }
        : { kind: 'allowed', charged: true, resetsAt: '2027-01-01T00:00:00.000Z' },
    ),
    consumeFitCalculation: vi.fn(() => ({ kind: 'allowed', charged: true })),
    releaseManualFit: vi.fn(),
    releaseFitCalculation: vi.fn(),
  };
  const deps = {
    config: { billingEnforcement: true },
    billingRepository: { ladder },
    vacancyMechanics: {
      fit: {
        getCache: () => undefined,
        getJobStatus: () => undefined,
        hasPreviousVersionCache: () => options.previousVersion ?? false,
        enqueue,
      },
    },
  } as never;
  return { deps, ladder, enqueue };
}

describe('своя вакансия: просмотр списка ничего не списывает (лестница 03.12)', () => {
  it('Free: просмотр не тратит ручные попытки и не ставит расчёт', () => {
    const { deps, ladder, enqueue } = setup('free');
    expect(ownVacancySummary(deps, 'c1', RECORD)).toBeDefined();
    expect(ladder.consumeManualFit).not.toHaveBeenCalled();
    expect(ladder.consumeFitCalculation).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('исчерпанный период — явное состояние limited с датой, а не вечное «сравнивается»', () => {
    const { deps } = setup('free', { limitedUntil: '2027-01-01T00:00:00.000Z' });
    const detail = ownVacancyDetail(deps, 'c1', RECORD);
    expect(detail.fit).toMatchObject({ state: 'limited', resetsAt: '2027-01-01T00:00:00.000Z' });
  });

  it('платный тариф: смена версии алгоритма пересчитывается без списания квоты', () => {
    const { deps, ladder, enqueue } = setup('basic', { previousVersion: true });
    ownVacancySummary(deps, 'c1', RECORD);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(ladder.consumeFitCalculation).not.toHaveBeenCalled();
  });

  it('платный тариф: правка профиля списывает квоту на новую пару', () => {
    const { deps, ladder, enqueue } = setup('basic', { previousVersion: false });
    ownVacancySummary(deps, 'c1', RECORD);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(ladder.consumeFitCalculation).toHaveBeenCalledTimes(1);
  });
});

describe('своя вакансия: добавление — ручное действие', () => {
  it('Free тратит одну ручную попытку и ставит расчёт', () => {
    const { deps, ladder, enqueue } = setup('free');
    startOwnVacancyComparison(deps, 'c1', RECORD);
    expect(ladder.consumeManualFit).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('исчерпанные попытки — расчёт не ставится', () => {
    const { deps, enqueue } = setup('free', { manual: 'exhausted' });
    startOwnVacancyComparison(deps, 'c1', RECORD);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('сбой постановки возвращает единицу', () => {
    const { deps, ladder, enqueue } = setup('free');
    enqueue.mockImplementation(() => {
      throw new Error('down');
    });
    expect(() => startOwnVacancyComparison(deps, 'c1', RECORD)).toThrow('down');
    expect(ladder.releaseManualFit).toHaveBeenCalledTimes(1);
  });
});
