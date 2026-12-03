import type { DatabaseSync } from 'node:sqlite';
import {
  CONSULTATION,
  consultationState,
  countConsultationToday,
  readConsultationUsed,
  type ConsultationOnFull,
  type ConsultationState,
} from './consultationVolume';
import { recordGuardEvent } from './tariffLadder';
import { calendarMonthPeriod, type QuotaPlanId } from './tariffQuotas';

/** Ход в работе дольше этого окна не считается (сбой до завершения). */
const PENDING_WINDOW_MS = 10 * 60_000;

export type ConsultationGateDecision =
  | { readonly kind: 'ok' }
  | { readonly kind: 'daily' }
  | { readonly kind: 'full'; readonly state: ConsultationState; readonly plan: QuotaPlanId };

interface ConsultationAccount {
  readonly plan: QuotaPlanId;
  readonly unlimited: boolean;
}

/** Месячный объём консультации: шкала, предохранитель и суточный потолок по журналу использования. */
export class ConsultationRepository {
  constructor(
    private readonly database: DatabaseSync,
    private readonly accountOf: (candidateId: string, now: string) => ConsultationAccount,
  ) {}

  /** Шкала за месяц; `null` — у тарифа нет шкалы (Max, аккаунты без квот). */
  getState(candidateId: string, now: string): ConsultationState | null {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited) return null;
    return consultationState(
      account.plan,
      readConsultationUsed(this.database, candidateId, now),
      now,
    );
  }

  /** Ходы, начатые, но ещё не записанные в журнал: считаются по среднему ходу (гонка параллельных ходов). */
  private pendingTurns(candidateId: string, idempotencyKey: string, now: string): number {
    const period = calendarMonthPeriod(now);
    // Зависший `pending` (сбой до завершения) через окно перестаёт считаться ходом в работе.
    const since = new Date(Date.parse(now) - PENDING_WINDOW_MS).toISOString();
    const row = this.database
      .prepare(
        `SELECT COUNT(*) AS n FROM turns
         WHERE candidate_id = ? AND status = 'pending' AND idempotency_key != ?
           AND created_at >= ? AND created_at < ? AND updated_at >= ?`,
      )
      .get(candidateId, idempotencyKey, period.startedAt, period.endsAt, since) as { n: number };
    return row.n;
  }

  /**
   * Повтор ключа не получает отказ, только пока ход жив в `turns`: тогда ответ отдаётся из сохранённого.
   * Журнал для этого не годится: после удаления беседы ключ в журнале остаётся, а модель вызвалась бы снова.
   */
  private keyKnown(candidateId: string, idempotencyKey: string): boolean {
    return (
      this.database
        .prepare('SELECT 1 FROM turns WHERE candidate_id = ? AND idempotency_key = ?')
        .get(candidateId, idempotencyKey) !== undefined
    );
  }

  /**
   * Решение перед ходом. Повтор с тем же ключом не получает отказ. Суточный потолок и месячный
   * предохранитель действуют всегда; исчерпанный объём (`full`) отказывает только в режиме `block`.
   * Аккаунты без квот не трогаем.
   */
  gate(
    candidateId: string,
    idempotencyKey: string,
    now: string,
    onFull: ConsultationOnFull,
  ): ConsultationGateDecision {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited || this.keyKnown(candidateId, idempotencyKey)) return { kind: 'ok' };
    const pending = this.pendingTurns(candidateId, idempotencyKey, now);
    if (
      countConsultationToday(this.database, candidateId, now) + pending >=
      CONSULTATION.dailyTurnCeiling
    ) {
      recordGuardEvent(this.database, candidateId, 'coach_turns_per_day', now);
      return { kind: 'daily' };
    }
    const used = readConsultationUsed(this.database, candidateId, now) + pending;
    const state = consultationState(account.plan, used, now);
    const fuse = CONSULTATION.fuse[account.plan];
    if (
      state &&
      ((fuse !== null && used >= fuse) || (onFull === 'block' && state.state === 'full'))
    ) {
      return { kind: 'full', state: { ...state, state: 'full' }, plan: account.plan };
    }
    return { kind: 'ok' };
  }
}
