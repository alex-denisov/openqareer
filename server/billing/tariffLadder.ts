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
} as const;

export type LadderEventKind = 'manual_fit' | 'fit_calculation';

export function roleLimitFor(plan: QuotaPlanId): number | null {
  return TARIFF_LADDER.roles[plan];
}

export function fitCalculationLimitFor(plan: QuotaPlanId): number | null {
  return TARIFF_LADDER.fitCalculations[plan];
}

export type LadderConsumeResult =
  /** `charged` — единицу списал именно этот вызов (повтор уже учтённой её не списывает). */
  | { readonly kind: 'allowed'; readonly charged: boolean }
  | { readonly kind: 'exhausted'; readonly used: number; readonly limit: number }
  /** База занята: единица не списана, расчёт не ставим (не 500). */
  | { readonly kind: 'busy' };

const BUSY_RETRIES = 3;
const BUSY_PAUSE_MS = 30;

/** Короткий повтор при занятой базе; `false` — не удалось, вызывающий пишет предупреждение. */
function writeWithBusyRetry(operation: () => void): boolean {
  for (let attempt = 0; attempt < BUSY_RETRIES; attempt += 1) {
    try {
      operation();
      return true;
    } catch (error) {
      if (!isSqliteBusy(error)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, BUSY_PAUSE_MS);
    }
  }
  return false;
}

export function isSqliteBusy(error: unknown): boolean {
  const text =
    error instanceof Error ? `${error.message} ${(error as { code?: string }).code ?? ''}` : '';
  return /SQLITE_BUSY|database is locked/iu.test(text);
}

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
  try {
    database.exec('BEGIN IMMEDIATE');
  } catch (error) {
    if (isSqliteBusy(error)) return { kind: 'busy' };
    throw error;
  }
  try {
    const counted = database
      .prepare(
        `SELECT 1 FROM billing_ladder_events
         WHERE candidate_id = ? AND kind = ? AND period_started_at = ? AND unit_key = ?`,
      )
      .get(candidateId, kind, period.startedAt, unitKey);
    let result: LadderConsumeResult = { kind: 'allowed', charged: false };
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
        result = { kind: 'allowed', charged: true };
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

/** `false` — запись смены не удалась (база занята): вызывающий пишет предупреждение, а не отвечает 500. */
export function recordRoleChange(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): boolean {
  return writeWithBusyRetry(() => {
    database
      .prepare(
        'INSERT OR IGNORE INTO candidate_role_changes (candidate_id, changed_at) VALUES (?, ?)',
      )
      .run(candidateId, now);
  });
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

/** Возвращает единицу, если расчёт не поставлен в очередь (сбой до работы модели). */
export function releaseLadderUnit(
  database: DatabaseSync,
  candidateId: string,
  kind: LadderEventKind,
  unitKey: string,
  period: QuotaPeriod,
): boolean {
  return writeWithBusyRetry(() => {
    database
      .prepare(
        'DELETE FROM billing_ladder_events WHERE candidate_id = ? AND kind = ? AND period_started_at = ? AND unit_key = ?',
      )
      .run(candidateId, kind, period.startedAt, unitKey);
  });
}

export interface LadderBatchResult {
  /** Единицы, которым хватило квоты (включая уже посчитанные). */
  readonly allowed: ReadonlySet<string>;
  /** Из них списанные именно этим вызовом: только их можно вернуть. */
  readonly charged: ReadonlySet<string>;
  readonly busy: boolean;
}

/** Страница строк за одну транзакцию вместо `BEGIN IMMEDIATE` на каждую строку. */
export function consumeLadderUnits(
  database: DatabaseSync,
  candidateId: string,
  kind: LadderEventKind,
  unitKeys: readonly string[],
  limit: number | null,
  period: QuotaPeriod,
  now: string,
): LadderBatchResult {
  try {
    database.exec('BEGIN IMMEDIATE');
  } catch (error) {
    if (isSqliteBusy(error)) return { allowed: new Set(), charged: new Set(), busy: true };
    throw error;
  }
  try {
    const allowed = new Set<string>();
    const charged = new Set<string>();
    let used = readLadderUsage(database, candidateId, kind, period);
    const has = database.prepare(
      'SELECT 1 FROM billing_ladder_events WHERE candidate_id = ? AND kind = ? AND period_started_at = ? AND unit_key = ?',
    );
    const add = database.prepare(
      'INSERT INTO billing_ladder_events (candidate_id, kind, period_started_at, unit_key, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const key of unitKeys) {
      if (has.get(candidateId, kind, period.startedAt, key)) {
        allowed.add(key);
      } else if (limit === null || used < limit) {
        add.run(candidateId, kind, period.startedAt, key, now);
        used += 1;
        allowed.add(key);
        charged.add(key);
      }
    }
    database.exec('COMMIT');
    return { allowed, charged, busy: false };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export type GuardKind =
  | 'applications_per_day'
  | 'coach_turns_per_day'
  | 'fit_calculations_per_month'
  | 'release_failed';

/** Одна запись на кандидата и вид не чаще раза в 10 минут: журнал не раздувается повторными отказами. */
const GUARD_DEDUP_MS = 10 * 60_000;

/** Постоянный журнал мягких блокировок: кандидат, вид, время; без содержимого. Не даёт 500 при занятой базе. */
export function recordGuardEvent(
  database: DatabaseSync,
  candidateId: string,
  kind: GuardKind,
  now: string,
): void {
  try {
    const since = new Date(Date.parse(now) - GUARD_DEDUP_MS).toISOString();
    const recent = database
      .prepare(
        'SELECT 1 FROM automation_guard_events WHERE candidate_id = ? AND kind = ? AND created_at >= ? LIMIT 1',
      )
      .get(candidateId, kind, since);
    if (recent) return;
    database
      .prepare(
        'INSERT INTO automation_guard_events (candidate_id, kind, created_at) VALUES (?, ?, ?)',
      )
      .run(candidateId, kind, now);
  } catch (error) {
    if (!isSqliteBusy(error)) throw error;
  }
}
