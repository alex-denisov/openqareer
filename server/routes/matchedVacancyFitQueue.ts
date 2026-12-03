import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import type { MatchedVacancyItem } from '../vacancies/multiSourceVacancyEngine';
import type { RouteDeps } from './deps';
import {
  admitBackgroundBatch,
  admitBackgroundFit,
  enqueueTicketed,
  fitPairKey,
  type FitTicket,
} from './fitCalculationGate';
import { queueRowsYielding } from './queueRowsYielding';
import { createVacancyFitContextReader, readVacancyFitTarget } from './vacancyFitContext';

/**
 * B562: a vacancy with a stored result whose profile key changed (imported facts now count) has a
 * completed queue row, so the shown page never asks again. One read re-queues at most this many;
 * the worker spends within the B522 budget.
 */
export const STALE_REFIT_LIMIT = 50;
const FIT_PAGE_LIMIT = 20;

/** Where a failed background write of the fit order goes (the request's logger on the route). */
export interface FitOrderLog {
  warn(details: { readonly errorName: string; readonly rows: number }, message: string): void;
}

/** PRB-041: each row retries, seals and writes, so it runs after the read and in slices. */
export function requeueStaleRows<Input extends { readonly input: unknown }>(
  runtime: {
    enqueue(input: Input['input']): unknown;
    fitJobHoldsKey?(input: Input['input']): boolean;
    takeFitRefreshSlot?(): boolean;
  },
  inputs: readonly Input[],
  admit: (entry: Input) => FitTicket | null,
  log?: FitOrderLog,
): void {
  if (inputs.length === 0) return;
  const rows = inputs.slice(0, STALE_REFIT_LIMIT);
  void yieldToEventLoop()
    .then(() =>
      queueRowsYielding(rows, (entry) => {
        // B794: a reread selection spends the day's ceiling too; the shown page and the card do not.
        if (runtime.fitJobHoldsKey?.(entry.input)) return;
        // Сначала допуск: Free его не проходит, и общий дневной слот пересчётов не сгорает впустую.
        const ticket = admit(entry);
        if (!ticket) return;
        if (!(runtime.takeFitRefreshSlot?.() ?? true)) {
          ticket.release();
          return;
        }
        enqueueTicketed(ticket, () => runtime.enqueue(entry.input));
      }),
    )
    .catch((error: unknown) =>
      log?.warn(
        { errorName: error instanceof Error ? error.name : 'UnknownError', rows: rows.length },
        'fit-requeue-failed',
      ),
    );
}

/** Вакансии страницы без расчёта или с упавшим расчётом (B524). */
export function vacanciesAwaitingFit(items: readonly MatchedVacancyItem[]): string[] {
  return (
    items
      // Упавший расчёт (провайдер недоступен) повторяется при следующем показе, а не ждёт нажатия.
      // `refreshing` shows the previous version's percent: the current one still has to be queued (B562-r).
      .filter((item) =>
        ['not_requested', 'failed', 'refreshing'].includes(item.explanation.fitView?.state ?? ''),
      )
      .slice(0, FIT_PAGE_LIMIT)
      .map((item) => item.cluster.id)
  );
}

/**
 * Показанная страница сама ставит расчёт в очередь фонового воркера: процент появляется по мере
 * обработки, без кнопки на каждой вакансии. Расход ограничен бюджетом B522 в воркере.
 *
 * PRB-041: each row's enqueue retries, seals and writes; a 100-row page did it in one piece
 * (1.3 s, 6 s at offset 333 on prod 03.11), so rows go in slices with turns between them.
 *
 * Лестница 03.12: Free фоном не считает; платные тарифы списывают страницу одной транзакцией, пересчёт
 * по смене версии (`refreshing`) квоту не тратит; единицы допущенных, но не поставленных пар
 * возвращаются.
 */
export async function requestFitForShownPage(
  deps: RouteDeps,
  candidateId: string,
  items: readonly MatchedVacancyItem[],
  slicing: { readonly sliceMs?: number; readonly now?: () => number } = {},
): Promise<void> {
  const runtime = deps.vacancyMechanics;
  if (!runtime) return;
  const refreshingIds = new Set(
    items
      .filter((item) => item.explanation.fitView?.state === 'refreshing')
      .map((item) => item.cluster.id),
  );
  const context = createVacancyFitContextReader(deps, candidateId);
  const inputs = vacanciesAwaitingFit(items).flatMap((id) => {
    const target = readVacancyFitTarget(deps, id);
    if (!target) return [];
    const input = context(target, []);
    // Бесплатен только пересчёт по смене версии: у пары есть результат старой версии под тем же профилем.
    const versionBump =
      refreshingIds.has(id) && (runtime.hasPreviousVersionResult?.(input) ?? false);
    return [{ input, refreshing: versionBump }];
  });
  const system = inputs
    .filter((entry) => entry.refreshing)
    .map((entry) => entry.input)
    .filter((input) => admitBackgroundFit(deps, candidateId, input, 'system'));
  const charged = admitBackgroundBatch(
    deps,
    candidateId,
    inputs.filter((entry) => !entry.refreshing).map((entry) => entry.input),
  );
  const queued = new Set<string>();
  try {
    await queueRowsYielding(
      [...system, ...charged.admitted],
      (input) => {
        const result = runtime.enqueue(input) as { status?: string } | undefined;
        // Расчёт, поставленный со статусом `failed`, не считается поставленным: единица вернётся.
        if (result?.status !== 'failed') queued.add(fitPairKey(input));
      },
      slicing,
    );
  } finally {
    charged.releaseUnqueued(queued);
  }
}
