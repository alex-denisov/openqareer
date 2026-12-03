import type { DatabaseSync } from 'node:sqlite';
import { calendarMonthPeriod, type QuotaPlanId } from './tariffQuotas';

/**
 * Месячный объём консультации (решение владельца 03.12.2026). Единица внутри — «ход-эквивалент»:
 * токены хода / токены среднего хода. Пользователю показывается только шкала в процентах и дата
 * обновления. Все числа — стартовые гипотезы, менять здесь.
 */
export const CONSULTATION = {
  /** Бюджет в ходах-эквивалентах за календарный месяц; `null` — без счёта. */
  budgets: { free: 45, basic: 150, pro: 600, max: null },
  /** Токены среднего хода консультанта: вес хода = токены хода / это число. */
  averageTurnTokens: 6_000,
  softAt: 0.8,
  fullAt: 1,
  /** Жёсткий предохранитель: вдвое выше прежних месячных квот, действует и в режиме `warn`. */
  fuse: { free: 60, basic: 600, pro: 2_000, max: null },
  /** Суточный потолок ходов для всех тарифов. */
  dailyTurnCeiling: 100,
} as const satisfies {
  readonly budgets: Readonly<Record<QuotaPlanId, number | null>>;
  readonly averageTurnTokens: number;
  readonly softAt: number;
  readonly fullAt: number;
  readonly fuse: Readonly<Record<QuotaPlanId, number | null>>;
  readonly dailyTurnCeiling: number;
};

/** Решение владельца о поведении при 100 % ещё не принято: по умолчанию ответ продолжается. */
export type ConsultationOnFull = 'warn' | 'block';

export type ConsultationLevel = 'ok' | 'soft' | 'full';

export interface ConsultationState {
  readonly usedPercent: number;
  readonly state: ConsultationLevel;
  readonly resetsAt: string;
}

/** Ход без данных об usage считается одним средним ходом. */
export function consultationWeight(totalTokens: number | null | undefined): number {
  return totalTokens && totalTokens > 0 ? totalTokens / CONSULTATION.averageTurnTokens : 1;
}

/** `null` — у тарифа нет шкалы (Max). */
export function consultationState(
  plan: QuotaPlanId,
  used: number,
  now: string,
): ConsultationState | null {
  const budget = CONSULTATION.budgets[plan];
  if (budget === null) return null;
  const ratio = used / budget;
  const state: ConsultationLevel =
    ratio >= CONSULTATION.fullAt ? 'full' : ratio >= CONSULTATION.softAt ? 'soft' : 'ok';
  return {
    usedPercent: Math.min(100, Math.floor((used * 100) / budget)),
    state,
    resetsAt: calendarMonthPeriod(now).endsAt,
  };
}

/**
 * Дописывает вес завершённого хода в журнал. Ход завершается один раз на строку `turns`; если беседу
 * удалили и тот же ключ отработал снова, вес и счётчик прибавляются, а не теряются.
 */
export function recordConsultationUsage(
  database: DatabaseSync,
  candidateId: string,
  idempotencyKey: string,
  totalTokens: number | null | undefined,
  now: string,
): void {
  database
    .prepare(
      `INSERT INTO consultation_usage_events
         (candidate_id, idempotency_key, period_started_at, weight, uses, created_at)
       VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT (candidate_id, idempotency_key) DO UPDATE SET
         weight = weight + excluded.weight, uses = uses + 1, created_at = excluded.created_at`,
    )
    .run(
      candidateId,
      idempotencyKey,
      calendarMonthPeriod(now).startedAt,
      consultationWeight(totalTokens),
      now,
    );
}

/** Сумма весов ходов кандидата за календарный месяц из журнала. */
export function readConsultationUsed(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): number {
  const row = database
    .prepare(
      'SELECT COALESCE(SUM(weight), 0) AS used FROM consultation_usage_events WHERE candidate_id = ? AND period_started_at = ?',
    )
    .get(candidateId, calendarMonthPeriod(now).startedAt) as { used: number };
  return row.used;
}

/** Ходы за текущие сутки (UTC) для суточного потолка. */
export function countConsultationToday(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): number {
  const row = database
    .prepare(
      'SELECT COALESCE(SUM(uses), 0) AS n FROM consultation_usage_events WHERE candidate_id = ? AND created_at >= ?',
    )
    .get(candidateId, `${now.slice(0, 10)}T00:00:00.000Z`) as { n: number };
  return row.n;
}
