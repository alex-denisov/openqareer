import type { DatabaseSync } from 'node:sqlite';
import { calendarMonthPeriod, type QuotaPeriod, type QuotaPlanId } from './tariffQuotas';

/**
 * Лестница тарифов (решение владельца 03.12.2026). Все числа — стартовые гипотезы, менять здесь,
 * без выкатки макетов. `null` — без лимита. Отклики, тренировки и LinkedIn лежат в
 * `TARIFF_QUOTAS` (tariffQuotas.ts).
 */
export const TARIFF_LADDER = {
  /** Сколько ролей участвует в подборе. */
  roles: { free: 1, basic: 3, pro: null, max: null },
  /** Платные расчёты подбора в месяц: только платные вызовы модели по новым или изменившимся парам. */
  fitCalculations: { free: 0, basic: 3_000, pro: 6_000, max: null },
  /** Free: проценты считаются вручную при открытии карточки, не больше стольких в месяц. */
  manualFitPerMonth: 20,
} as const satisfies {
  readonly roles: Readonly<Record<QuotaPlanId, number | null>>;
  readonly fitCalculations: Readonly<Record<QuotaPlanId, number | null>>;
  readonly manualFitPerMonth: number;
};

/** Защита от автоматизации: мягкая блокировка и журнал, не квота в интерфейсе. Действует и на Max. */
export const ABUSE_GUARD = {
  fitCalculationsPerMonth: 26_000,
  applicationsPerDay: 30,
  coachTurnsPerDay: 100,
} as const;

export type LadderEventKind = 'manual_fit' | 'fit_calculation';

export function roleLimitFor(plan: QuotaPlanId): number | null {
  return TARIFF_LADDER.roles[plan];
}

export function fitCalculationLimitFor(plan: QuotaPlanId): number | null {
  return TARIFF_LADDER.fitCalculations[plan];
}

export type LadderConsumeResult =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'exhausted'; readonly used: number; readonly limit: number };

export function readLadderUsage(
  database: DatabaseSync,
  candidateId: string,
  kind: LadderEventKind,
  period: QuotaPeriod,
): number {
  const row = database
    .prepare(
      `SELECT COUNT(*) AS used FROM billing_ladder_events
       WHERE candidate_id = ? AND kind = ? AND period_started_at = ?`,
    )
    .get(candidateId, kind, period.startedAt) as { used: number };
  return row.used;
}

/** Списывает единицу; повтор той же единицы (`unitKey`) в периоде не тратит ничего. */
export function consumeLadderUnit(
  database: DatabaseSync,
  candidateId: string,
  kind: LadderEventKind,
  unitKey: string,
  limit: number | null,
  period: QuotaPeriod,
  now: string,
): LadderConsumeResult {
  database.exec('BEGIN IMMEDIATE');
  try {
    const counted = database
      .prepare(
        `SELECT 1 FROM billing_ladder_events
         WHERE candidate_id = ? AND kind = ? AND period_started_at = ? AND unit_key = ?`,
      )
      .get(candidateId, kind, period.startedAt, unitKey);
    let result: LadderConsumeResult = { kind: 'allowed' };
    if (!counted) {
      const used = readLadderUsage(database, candidateId, kind, period);
      if (limit !== null && used >= limit) {
        result = { kind: 'exhausted', used, limit };
      } else {
        database
          .prepare(
            `INSERT INTO billing_ladder_events (candidate_id, kind, period_started_at, unit_key, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(candidateId, kind, period.startedAt, unitKey, now);
      }
    }
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export interface RoleSelectionState {
  readonly selected: number;
  /** `null` — все роли. */
  readonly max: number | null;
  readonly canChange: boolean;
  /** Дата, с которой роль можно сменить (ISO), только пока смена закрыта. */
  readonly changeAvailableFrom: string | null;
}

export function recordRoleChange(database: DatabaseSync, candidateId: string, now: string): void {
  database
    .prepare(
      'INSERT OR IGNORE INTO candidate_role_changes (candidate_id, changed_at) VALUES (?, ?)',
    )
    .run(candidateId, now);
}

/** Free меняет роль раз в календарный месяц (UTC); другие тарифы без месячной блокировки. */
export function readRoleSelectionState(
  database: DatabaseSync,
  candidateId: string,
  plan: QuotaPlanId,
  selected: number,
  now: string,
): RoleSelectionState {
  const max = roleLimitFor(plan);
  if (plan !== 'free') return { selected, max, canChange: true, changeAvailableFrom: null };
  const period = calendarMonthPeriod(now);
  const row = database
    .prepare(
      'SELECT 1 FROM candidate_role_changes WHERE candidate_id = ? AND changed_at >= ? AND changed_at < ? LIMIT 1',
    )
    .get(candidateId, period.startedAt, period.endsAt);
  return row
    ? { selected, max, canChange: false, changeAvailableFrom: period.endsAt }
    : { selected, max, canChange: true, changeAvailableFrom: null };
}
