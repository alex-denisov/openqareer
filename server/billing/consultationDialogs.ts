import type { DatabaseSync } from 'node:sqlite';
import { calendarMonthPeriod, type QuotaPlanId } from './tariffQuotas';

/**
 * Консультация считается диалогами (решение владельца 06.12.2026): Free 3, Standard 10, Pro 40 в месяц,
 * Max без счёта. Все числа — стартовые гипотезы, менять здесь. Диалог считается с первой завершённой
 * реплики; продолжение начатого диалога квоту не тратит; закрытый и удалённый диалог остаётся посчитанным.
 */
export const CONSULTATION_DIALOGS = {
  limits: { free: 3, basic: 10, pro: 40, max: null },
  /** Суточный потолок ходов на любом тарифе: защита от скрипта, а не квота в интерфейсе. */
  dailyTurnCeiling: 100,
  /** Жёсткий предохранитель: месячных ходов не больше 2 × лимит диалогов × потолок хода в диалоге. */
  fuseFactor: 2,
} as const satisfies {
  readonly limits: Readonly<Record<QuotaPlanId, number | null>>;
  readonly dailyTurnCeiling: number;
  readonly fuseFactor: number;
};

export type ConsultationLevel = 'ok' | 'full' | 'dialog_full';
export type UpgradePlan = 'basic' | 'pro' | 'max';

const NEXT_PLAN: Readonly<Record<QuotaPlanId, UpgradePlan | null>> = {
  free: 'basic',
  basic: 'pro',
  pro: 'max',
  max: null,
};

/** Контракт для клиента: `meta` хода консультанта и GET квот. */
export interface ConsultationState {
  readonly dialogsUsed: number;
  /** `null` — без лимита (Max). */
  readonly dialogsLimit: number | null;
  /** `full` — новый диалог недоступен; `dialog_full` — текущий диалог достиг потолка длины. */
  readonly state: ConsultationLevel;
  readonly resetsAt: string;
  readonly upgradePlan: UpgradePlan | null;
}

export function nextPlanOf(plan: QuotaPlanId): UpgradePlan | null {
  return NEXT_PLAN[plan];
}

export function dialogsLimitOf(plan: QuotaPlanId): number | null {
  return CONSULTATION_DIALOGS.limits[plan];
}

/** Месячный предел ходов: `null` — у тарифа нет счёта. */
export function monthlyTurnFuse(plan: QuotaPlanId, dialogTurnCeiling: number): number | null {
  const limit = dialogsLimitOf(plan);
  return limit === null ? null : CONSULTATION_DIALOGS.fuseFactor * limit * dialogTurnCeiling;
}

export function consultationState(
  plan: QuotaPlanId,
  dialogsUsed: number,
  currentDialogTurns: number,
  dialogTurnCeiling: number,
  now: string,
): ConsultationState {
  const dialogsLimit = dialogsLimitOf(plan);
  const exhausted = dialogsLimit !== null && dialogsUsed >= dialogsLimit;
  const state: ConsultationLevel = exhausted
    ? 'full'
    : currentDialogTurns >= dialogTurnCeiling
      ? 'dialog_full'
      : 'ok';
  return {
    dialogsUsed,
    dialogsLimit,
    state,
    resetsAt: calendarMonthPeriod(now).endsAt,
    upgradePlan: state === 'full' ? NEXT_PLAN[plan] : null,
  };
}

/**
 * Дописывает завершённый ход в журнал. Повтор ключа после удаления беседы прибавляет счётчик, а не
 * теряется. `conversationId` пуст у служебных ходов без диалога: они не считаются диалогом.
 */
export function recordConsultationUsage(
  database: DatabaseSync,
  candidateId: string,
  idempotencyKey: string,
  conversationId: string | null,
  now: string,
): void {
  database
    .prepare(
      `INSERT INTO consultation_usage_events
         (candidate_id, idempotency_key, conversation_id, period_started_at, uses, created_at)
       VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT (candidate_id, idempotency_key) DO UPDATE SET
         uses = uses + 1, created_at = excluded.created_at`,
    )
    .run(
      candidateId,
      idempotencyKey,
      conversationId ?? '',
      calendarMonthPeriod(now).startedAt,
      now,
    );
}

/** Диалоги месяца, в которых была хотя бы одна завершённая реплика. */
export function countDialogsInMonth(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): number {
  const row = database
    .prepare(
      `SELECT COUNT(DISTINCT conversation_id) AS n FROM consultation_usage_events
       WHERE candidate_id = ? AND period_started_at = ? AND conversation_id != ''`,
    )
    .get(candidateId, calendarMonthPeriod(now).startedAt) as { n: number };
  return row.n;
}

/** Завершённые ходы диалога за всё время: длина диалога не зависит от удаления ходов. */
export function countDialogTurns(
  database: DatabaseSync,
  candidateId: string,
  conversationId: string,
): number {
  const row = database
    .prepare(
      `SELECT COALESCE(SUM(uses), 0) AS n FROM consultation_usage_events
       WHERE candidate_id = ? AND conversation_id = ?`,
    )
    .get(candidateId, conversationId) as { n: number };
  return row.n;
}

export function dialogCountedThisMonth(
  database: DatabaseSync,
  candidateId: string,
  conversationId: string,
  now: string,
): boolean {
  return (
    database
      .prepare(
        'SELECT 1 FROM consultation_usage_events WHERE candidate_id = ? AND period_started_at = ? AND conversation_id = ? LIMIT 1',
      )
      .get(candidateId, calendarMonthPeriod(now).startedAt, conversationId) !== undefined
  );
}

export function countTurnsInMonth(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): number {
  const row = database
    .prepare(
      'SELECT COALESCE(SUM(uses), 0) AS n FROM consultation_usage_events WHERE candidate_id = ? AND period_started_at = ?',
    )
    .get(candidateId, calendarMonthPeriod(now).startedAt) as { n: number };
  return row.n;
}

/** Ходы за текущие сутки (UTC) для суточного потолка. */
export function countTurnsToday(database: DatabaseSync, candidateId: string, now: string): number {
  const row = database
    .prepare(
      'SELECT COALESCE(SUM(uses), 0) AS n FROM consultation_usage_events WHERE candidate_id = ? AND created_at >= ?',
    )
    .get(candidateId, `${now.slice(0, 10)}T00:00:00.000Z`) as { n: number };
  return row.n;
}

/** Дописывает ход в журнал вместе с его диалогом из истории консультанта (если ход к диалогу привязан). */
export function recordCompletedTurn(
  database: DatabaseSync,
  candidateId: string,
  idempotencyKey: string,
  now: string,
): void {
  const mapping = database
    .prepare(
      'SELECT conversation_id FROM consultant_conversation_turns WHERE candidate_id = ? AND idempotency_key = ?',
    )
    .get(candidateId, idempotencyKey) as { conversation_id: string } | undefined;
  recordConsultationUsage(
    database,
    candidateId,
    idempotencyKey,
    mapping?.conversation_id ?? null,
    now,
  );
}

/** Служебные ходы месяца (без диалога): их присылает клиент, потолок у них свой. */
export function countServiceTurnsInMonth(
  database: DatabaseSync,
  candidateId: string,
  now: string,
): number {
  const row = database
    .prepare(
      "SELECT COALESCE(SUM(uses), 0) AS n FROM consultation_usage_events WHERE candidate_id = ? AND period_started_at = ? AND conversation_id = ''",
    )
    .get(candidateId, calendarMonthPeriod(now).startedAt) as { n: number };
  return row.n;
}
