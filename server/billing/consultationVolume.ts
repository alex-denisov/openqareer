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
} as const satisfies {
  readonly budgets: Readonly<Record<QuotaPlanId, number | null>>;
  readonly averageTurnTokens: number;
  readonly softAt: number;
  readonly fullAt: number;
};

export type ConsultationOnFull = 'warn' | 'block';

/** Решение владельца о поведении при 100 % ещё не принято: по умолчанию ответ продолжается. */
export function consultationOnFull(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ConsultationOnFull {
  return env.OPENQAREER_CONSULTATION_ON_FULL === 'block' ? 'block' : 'warn';
}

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
    usedPercent: Math.min(100, Math.floor(ratio * 100)),
    state,
    resetsAt: calendarMonthPeriod(now).endsAt,
  };
}

/** Сумма весов завершённых ходов кандидата за календарный месяц; usage ответа лежит в `turns`. */
export function readConsultationUsed(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): number {
  const period = calendarMonthPeriod(now);
  const rows = database
    .prepare(
      `SELECT total_tokens AS tokens FROM turns
       WHERE candidate_id = ? AND status = 'completed' AND created_at >= ? AND created_at < ?`,
    )
    .all(candidateId, period.startedAt, period.endsAt) as Array<{ tokens: number | null }>;
  return rows.reduce((sum, row) => sum + consultationWeight(row.tokens), 0);
}
