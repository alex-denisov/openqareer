import type { DatabaseSync } from 'node:sqlite';
import {
  CONSULTATION_DIALOGS,
  consultationState,
  countDialogTurns,
  countDialogsInMonth,
  countTurnsInMonth,
  countTurnsToday,
  dialogCountedThisMonth,
  dialogsLimitOf,
  monthlyTurnFuse,
  nextPlanOf,
  type ConsultationState,
  type UpgradePlan,
} from './consultationDialogs';
import { IDLE_CLOSE_MS } from '../data/store/consultantHistoryStore';
import { recordGuardEvent } from './tariffLadder';
import type { QuotaPlanId } from './tariffQuotas';

interface ConsultationAccount {
  readonly plan: QuotaPlanId;
  /** Служебные и тестовые аккаунты без квот: консультацию не считаем. */
  readonly unlimited: boolean;
}

/** Диалог, в который попадёт ход: `null` — диалога ещё нет, его создаст этот ход. */
export interface DialogTarget {
  readonly conversationId: string | null;
  /** Ход создаст новый диалог (нет открытого, сменился раздел или он простоял). */
  readonly opensNew: boolean;
  /** Служебный ход без диалога: диалоговая квота и потолок длины его не касаются. */
  readonly service?: boolean;
}

export type ConsultationGateDecision =
  | { readonly kind: 'ok' }
  | { readonly kind: 'daily' }
  | { readonly kind: 'fuse'; readonly plan: QuotaPlanId }
  | {
      readonly kind: 'dialogs_exhausted';
      readonly state: ConsultationState;
      readonly upgradePlan: UpgradePlan | null;
    }
  | { readonly kind: 'dialog_full'; readonly state: ConsultationState };

/** Объём консультации диалогами: счёт, потолок диалога, суточный потолок и предохранитель. */
export class ConsultationRepository {
  constructor(
    private readonly database: DatabaseSync,
    private readonly accountOf: (candidateId: string, now: string) => ConsultationAccount,
  ) {}

  /**
   * В какой диалог попадёт ход, до его записи. Повторяет решение истории консультанта (`recordUserTurn`):
   * ключ уже записан — тот же диалог; открытого нет, сменился раздел или он простоял — ход откроет новый.
   * Смену темы внутри раздела (компания) не угадываем: ошибка там даёт не более одного лишнего диалога.
   */
  predictTarget(
    candidateId: string,
    idempotencyKey: string,
    stage: string,
    now: string,
    service = false,
  ): DialogTarget {
    if (service) return { conversationId: null, opensNew: false, service: true };
    const mapped = this.database
      .prepare(
        'SELECT conversation_id FROM consultant_conversation_turns WHERE candidate_id = ? AND idempotency_key = ?',
      )
      .get(candidateId, idempotencyKey) as { conversation_id: string } | undefined;
    if (mapped) return { conversationId: mapped.conversation_id, opensNew: false };
    const active = this.database
      .prepare(
        'SELECT id, stage, last_message_at FROM consultant_conversations WHERE candidate_id = ? AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1',
      )
      .get(candidateId) as { id: string; stage: string; last_message_at: string } | undefined;
    if (!active) return { conversationId: null, opensNew: true };
    const idle =
      Date.parse(now) -
        Math.max(Date.parse(active.last_message_at), this.resumedAt(candidateId, active.id)) >
      IDLE_CLOSE_MS;
    return active.stage !== stage || idle
      ? { conversationId: null, opensNew: true }
      : { conversationId: active.id, opensNew: false };
  }

  private resumedAt(candidateId: string, conversationId: string): number {
    try {
      const row = this.database
        .prepare(
          'SELECT resumed_at FROM consultant_conversation_resumes WHERE candidate_id = ? AND conversation_id = ?',
        )
        .get(candidateId, conversationId) as { resumed_at: string } | undefined;
      return row ? Date.parse(row.resumed_at) : 0;
    } catch {
      return 0; // таблица возобновлений создаётся лениво: нет таблицы — не возобновляли
    }
  }

  /** Открытый диалог кандидата: на нём строится шкала `dialog_full`. */
  private activeConversationId(candidateId: string): string | null {
    const row = this.database
      .prepare(
        'SELECT id FROM consultant_conversations WHERE candidate_id = ? AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1',
      )
      .get(candidateId) as { id: string } | undefined;
    return row?.id ?? null;
  }

  /** Шкала диалогов за месяц; `null` — аккаунт без квот. */
  getState(candidateId: string, now: string, dialogTurnCeiling: number): ConsultationState | null {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited) return null;
    const active = this.activeConversationId(candidateId);
    return consultationState(
      account.plan,
      countDialogsInMonth(this.database, candidateId, now),
      active === null ? 0 : countDialogTurns(this.database, candidateId, active),
      dialogTurnCeiling,
      now,
    );
  }

  /** Повтор ключа не получает отказ, только пока ход жив в `turns` и завершён: ответ берётся из сохранённого. */
  private completedKeyAlive(candidateId: string, idempotencyKey: string): boolean {
    return (
      this.database
        .prepare(
          "SELECT 1 FROM turns WHERE candidate_id = ? AND idempotency_key = ? AND status = 'completed'",
        )
        .get(candidateId, idempotencyKey) !== undefined
    );
  }

  /**
   * Решение перед ходом. Суточный потолок и месячный предохранитель действуют на всех тарифах. Новый
   * диалог после исчерпания квоты не создаётся; открытый, уже посчитанный диалог дописывается, пока не
   * достиг потолка длины. Аккаунты без квот не трогаем.
   */
  gate(
    candidateId: string,
    idempotencyKey: string,
    target: DialogTarget,
    now: string,
    dialogTurnCeiling: number,
  ): ConsultationGateDecision {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited || this.completedKeyAlive(candidateId, idempotencyKey))
      return { kind: 'ok' };
    if (countTurnsToday(this.database, candidateId, now) >= CONSULTATION_DIALOGS.dailyTurnCeiling) {
      recordGuardEvent(this.database, candidateId, 'coach_turns_per_day', now);
      return { kind: 'daily' };
    }
    const fuse = monthlyTurnFuse(account.plan, dialogTurnCeiling);
    if (fuse !== null && countTurnsInMonth(this.database, candidateId, now) >= fuse) {
      recordGuardEvent(this.database, candidateId, 'coach_turns_per_day', now);
      return { kind: 'fuse', plan: account.plan };
    }
    if (target.service) return { kind: 'ok' };
    const limit = dialogsLimitOf(account.plan);
    const used = countDialogsInMonth(this.database, candidateId, now);
    const counted =
      target.conversationId !== null &&
      !target.opensNew &&
      dialogCountedThisMonth(this.database, candidateId, target.conversationId, now);
    if (!counted && limit !== null && used >= limit) {
      const state = consultationState(account.plan, used, 0, dialogTurnCeiling, now);
      return { kind: 'dialogs_exhausted', state, upgradePlan: nextPlanOf(account.plan) };
    }
    if (target.conversationId !== null && !target.opensNew) {
      const turns = countDialogTurns(this.database, candidateId, target.conversationId);
      if (turns >= dialogTurnCeiling) {
        return {
          kind: 'dialog_full',
          state: {
            ...consultationState(account.plan, used, turns, dialogTurnCeiling, now),
            state: 'dialog_full',
          },
        };
      }
    }
    return { kind: 'ok' };
  }
}
