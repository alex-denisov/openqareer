import type { DatabaseSync } from 'node:sqlite';
import {
  CONSULTATION_DIALOGS,
  consultationState,
  countDialogTurns,
  countDialogsInMonth,
  countTurnsInMonth,
  countServiceTurnsInMonth,
  countTurnsToday,
  dialogCountedThisMonth,
  dialogsLimitOf,
  monthlyTurnFuse,
  nextPlanOf,
  type ConsultationState,
  type UpgradePlan,
} from './consultationDialogs';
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

/** Окно, в течение которого ход в работе держит место под диалог. */
const PENDING_WINDOW_MS = 10 * 60_000;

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

  /** Ход считается «в работе» не дольше этого окна: зависший `pending` (сбой до завершения) место не держит. */
  private pendingSince(now: string): string {
    return new Date(Date.parse(now) - PENDING_WINDOW_MS).toISOString();
  }

  /**
   * Резерв места под диалоги, которые уже идут, но ещё не записаны в журнал (гонка параллельных новых
   * диалогов): ходы в работе, чей диалог в этом месяце не посчитан, по одному на диалог.
   */
  private pendingNewDialogs(candidateId: string, idempotencyKey: string, now: string): number {
    const rows = this.database
      .prepare(
        `SELECT COALESCE(c.conversation_id, t.idempotency_key) AS dialog
         FROM turns t
         LEFT JOIN consultant_conversation_turns c
           ON c.candidate_id = t.candidate_id AND c.idempotency_key = t.idempotency_key
         WHERE t.candidate_id = ? AND t.status = 'pending' AND t.idempotency_key != ? AND t.updated_at >= ?`,
      )
      .all(candidateId, idempotencyKey, this.pendingSince(now)) as Array<{ dialog: string }>;
    const dialogs = new Set(rows.map((row) => row.dialog));
    let fresh = 0;
    for (const dialog of dialogs) {
      if (!dialogCountedThisMonth(this.database, candidateId, dialog, now)) fresh += 1;
    }
    return fresh;
  }

  /** Служебный ход приходит от клиента и диалога не открывает: у него свой месячный потолок. */
  private serviceGate(
    candidateId: string,
    plan: QuotaPlanId,
    now: string,
    dialogTurnCeiling: number,
  ): ConsultationGateDecision {
    if (countServiceTurnsInMonth(this.database, candidateId, now) < dialogTurnCeiling)
      return { kind: 'ok' };
    recordGuardEvent(this.database, candidateId, 'coach_turns_per_day', now);
    return { kind: 'fuse', plan };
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
    if (target.service) return this.serviceGate(candidateId, account.plan, now, dialogTurnCeiling);
    const limit = dialogsLimitOf(account.plan);
    const used = countDialogsInMonth(this.database, candidateId, now);
    const reserved = this.pendingNewDialogs(candidateId, idempotencyKey, now);
    const counted =
      target.conversationId !== null &&
      !target.opensNew &&
      dialogCountedThisMonth(this.database, candidateId, target.conversationId, now);
    if (!counted && limit !== null && used + reserved >= limit) {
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
