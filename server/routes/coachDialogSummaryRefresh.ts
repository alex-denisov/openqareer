import { createHash } from 'node:crypto';
import type { CoachTurnInput } from '../domain/coach';
import {
  DIALOG_SUMMARY_MAX_CHARS,
  buildDialogSummaryInput,
  looksLossy,
} from '../domain/coachDialogSummary';
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
} from '../providers/coachProvider';
import type { CandidateStore } from '../data/candidateStore';
import type { DialogSummaryTask } from '../data/store/consultantDialogSummaryStore';

interface RefreshDeps {
  readonly store: Pick<
    CandidateStore,
    'planConsultantDialogSummary' | 'saveConsultantDialogSummary'
  >;
  readonly provider: CoachProvider;
  readonly log: { warn(context: object, message: string): void };
  /** Для тестов: часы. */
  readonly now?: () => number;
}

/** После неудачи беседу не трогаем 10 минут; три неудачи подряд — до конца беседы. */
const RETRY_PAUSE_MS = 10 * 60_000;
const MAX_FAILURES = 3;
const failures = new Map<string, { count: number; retryAt: number }>();

/** Проходов за один вызов: хвост, не влезший в бюджет реплик, уходит на следующий проход. */
const MAX_PASSES = 3;
const running = new Set<string>();

/**
 * После хода сворачивает самые старые реплики окна в скользящую сводку беседы. Идёт фоном: ответ
 * кандидату уже отдан. Сбой оставляет прежнюю сводку и прежнее окно; ход не затрагивает.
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
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      if (!(await foldOnce(deps, candidateId, key))) return;
    }
  } catch (error) {
    deps.log.warn(
      { errorCode: error instanceof CoachProviderError ? error.code : 'internal_error' },
      'consultant dialog summary failed',
    );
  } finally {
    running.delete(candidateId);
  }
}

/** Один проход; `false` — сворачивать больше нечего или сводка не получилась. */
async function foldOnce(deps: RefreshDeps, candidateId: string, key: string): Promise<boolean> {
  const task = deps.store.planConsultantDialogSummary(candidateId, key);
  if (!task) return false;
  const failureKey = `${candidateId}:${task.conversationId}`;
  const failed = failures.get(failureKey);
  if (failed && (failed.count >= MAX_FAILURES || (deps.now ?? Date.now)() < failed.retryAt))
    return false;
  try {
    const saved = await fold(deps, candidateId, task);
    if (saved) failures.delete(failureKey);
    else noteFailure(deps, failureKey);
    return saved;
  } catch (error) {
    noteFailure(deps, failureKey);
    throw error;
  }
}

function noteFailure(deps: RefreshDeps, failureKey: string): void {
  const count = (failures.get(failureKey)?.count ?? 0) + 1;
  failures.set(failureKey, { count, retryAt: (deps.now ?? Date.now)() + RETRY_PAUSE_MS });
}

async function fold(
  deps: RefreshDeps,
  candidateId: string,
  task: DialogSummaryTask,
): Promise<boolean> {
  const idempotencyKey = createHash('sha256')
    .update(`dialog-summary:${candidateId}:${task.conversationId}:${task.throughMessageId}`)
    .digest('hex');
  let result = await deps.provider.createTurn(task.input, idempotencyKey);
  if (result.result.message.trim().length > DIALOG_SUMMARY_MAX_CHARS) {
    // Обрезка с конца съела бы «Отклонено» и «Открыто»: просим сжать, а не режем.
    const shorter = buildDialogSummaryInput(
      {
        candidateReference: candidateId,
        dataClass: task.input.dataClass,
        locale: task.input.locale,
      },
      task.previousText,
      task.input.messages,
      true,
    );
    result = withSummedUsage(
      await deps.provider.createTurn(shorter, `${idempotencyKey}:shorter`),
      result,
    );
  }
  if (looksLossy(task.previousText, result.result.message)) {
    deps.log.warn({ errorCode: 'summary_lost_facts' }, 'consultant dialog summary dropped');
    return false;
  }
  const saved = deps.store.saveConsultantDialogSummary(candidateId, task, result);
  if (!saved)
    deps.log.warn(
      { errorCode: 'summary_too_long_or_empty' },
      'consultant dialog summary not saved',
    );
  return saved;
}

function withSummedUsage(
  result: CoachProviderResult,
  earlier: CoachProviderResult,
): CoachProviderResult {
  const cost = (result.usage.costUsd ?? 0) + (earlier.usage.costUsd ?? 0);
  return {
    ...result,
    usage: {
      ...result.usage,
      inputTokens: result.usage.inputTokens + earlier.usage.inputTokens,
      outputTokens: result.usage.outputTokens + earlier.usage.outputTokens,
      totalTokens: result.usage.totalTokens + earlier.usage.totalTokens,
      ...(result.usage.costUsd !== undefined || earlier.usage.costUsd !== undefined
        ? { costUsd: cost }
        : {}),
    },
  };
}
