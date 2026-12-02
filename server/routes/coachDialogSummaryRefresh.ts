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

interface RefreshDeps {
  readonly store: Pick<
    CandidateStore,
    'planConsultantDialogSummary' | 'saveConsultantDialogSummary'
  >;
  readonly provider: CoachProvider;
  readonly log: { warn(context: object, message: string): void };
}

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
  const idempotencyKey = createHash('sha256')
    .update(`dialog-summary:${candidateId}:${task.conversationId}:${task.throughMessageId}`)
    .digest('hex');
  let result = await deps.provider.createTurn(task.input, idempotencyKey);
  if (result.result.message.trim().length > DIALOG_SUMMARY_MAX_CHARS) {
    // Обрезка с конца съела бы «Отклонено» и «Открыто»: просим сжать, а не режем.
    const previous = task.input.stageContext?.replace('Прежняя сводка диалога:\n', '') ?? '';
    const shorter = buildDialogSummaryInput(
      {
        candidateReference: candidateId,
        dataClass: task.input.dataClass,
        locale: task.input.locale,
      },
      previous,
      task.input.messages,
      true,
    );
    result = withSummedUsage(
      await deps.provider.createTurn(shorter, `${idempotencyKey}:shorter`),
      result,
    );
  }
  const previous = task.input.stageContext
    ?.replace('Прежняя сводка диалога:\n', '')
    .replace('пока нет', '');
  if (looksLossy(previous, result.result.message)) {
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
