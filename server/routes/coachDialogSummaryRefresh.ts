import { createHash } from 'node:crypto';
import type { CoachTurnInput } from '../domain/coach';
import { fitCoachTurnInput } from '../domain/coachInputBudget';
import { CoachProviderError, type CoachProvider } from '../providers/coachProvider';
import type { CandidateStore } from '../data/candidateStore';

interface RefreshDeps {
  readonly store: Pick<
    CandidateStore,
    'planConsultantDialogSummary' | 'saveConsultantDialogSummary'
  >;
  readonly provider: CoachProvider;
  readonly log: { warn(context: object, message: string): void };
  /** Для тестов: сколько последних реплик остаётся в окне вместо расчёта по потолку входа. */
  readonly keepLast?: number;
}

const running = new Set<string>();

/**
 * После хода сворачивает реплики, ушедшие из окна, в скользящую сводку беседы. Идёт фоном: ответ
 * кандидату уже отдан. Сбой оставляет прежнюю сводку и ход не трогает.
 */
export async function refreshDialogSummary(
  deps: RefreshDeps,
  candidateId: string,
  key: string,
  input: CoachTurnInput,
): Promise<void> {
  if (input.internalPurpose || running.has(candidateId)) return;
  running.add(candidateId);
  try {
    const kept = deps.keepLast ?? fitCoachTurnInput(input).messages.length;
    const task = deps.store.planConsultantDialogSummary(candidateId, key, kept);
    if (!task) return;
    const idempotencyKey = createHash('sha256')
      .update(`dialog-summary:${candidateId}:${task.conversationId}:${task.throughMessageId}`)
      .digest('hex');
    // Сводка идёт по той же цепочке, что и ход: Free остаётся на своей, дешёвой.
    const summaryInput = input.modelTier
      ? { ...task.input, modelTier: input.modelTier }
      : task.input;
    const result = await deps.provider.createTurn(summaryInput, idempotencyKey);
    deps.store.saveConsultantDialogSummary(candidateId, task, result.result.message);
  } catch (error) {
    deps.log.warn(
      { errorCode: error instanceof CoachProviderError ? error.code : 'internal_error' },
      'consultant dialog summary failed',
    );
  } finally {
    running.delete(candidateId);
  }
}
