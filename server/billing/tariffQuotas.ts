import type { DatabaseSync } from 'node:sqlite';

/**
 * B579 (решение владельца 28.10): месячные квоты тарифов — рычаг перехода между
 * тарифами и потолок себестоимости. Это не ограничение частоты (B557): квота
 * считает работу за период подписки, а не запросы в минуту.
 */
export type QuotaPlanId = 'free' | 'basic' | 'pro' | 'max';

export const QUOTA_KEYS = [
  'applications',
  'auto_applications',
  'coach_turns',
  'interview_trainings',
  'linkedin_drafts',
] as const;
export type QuotaKey = (typeof QUOTA_KEYS)[number];

const PLAN_ORDER: readonly QuotaPlanId[] = ['free', 'basic', 'pro', 'max'];

/**
 * 0 — квоты на тарифе нет, `null` — без лимита. coach_turns без числа: консультация считается диалогами (consultationDialogs.ts). Автоотклики — часть откликов с резюме и письмом.
 * 03.12 (решение владельца, спека tariff-grid; значения совпадают с PR 1486): отклики 2 / 30 / 150 /
 * без лимита, тренировки 0 / 3 / 15 / без лимита. У Max квоты не ведутся (`unlimited`), `null` — без лимита. Решение владельца 06.12 (сетка лендинга): LinkedIn и автоотклики только на Max, у Pro 0. Остальные поля лестницы (роли, расчёты подбора) — в tariffLadder.ts.
 */
export const TARIFF_QUOTAS: Readonly<
  Record<QuotaPlanId, Readonly<Record<QuotaKey, number | null>>>
> = {
  free: {
    applications: 2,
    auto_applications: 0,
    coach_turns: null,
    interview_trainings: 0,
    linkedin_drafts: 0,
  },
  basic: {
    applications: 30,
    auto_applications: 0,
    coach_turns: null,
    interview_trainings: 3,
    linkedin_drafts: 0,
  },
  pro: {
    applications: 150,
    auto_applications: 0,
    coach_turns: null,
    interview_trainings: 15,
    linkedin_drafts: 0,
  },
  max: {
    applications: null,
    auto_applications: 2_000,
    coach_turns: null,
    interview_trainings: null,
    linkedin_drafts: 210,
  },
};

export const QUOTA_LABELS: Readonly<Record<QuotaKey, string>> = {
  applications: 'Отклики с резюме и письмом',
  auto_applications: 'Автоотклики',
  coach_turns: 'Ходы ИИ-консультанта',
  interview_trainings: 'Тренировки интервью',
  linkedin_drafts: 'Черновики LinkedIn',
};

const PLAN_NAMES: Readonly<Record<QuotaPlanId, string>> = {
  free: 'Free',
  basic: 'Standard',
  pro: 'Pro',
  max: 'Max',
};

/** Тестовые аккаунты работают без квот (B435), кроме аккаунта приёмки квот. */
export const QUOTA_ENFORCED_TEST_USERNAMES: ReadonlySet<string> = new Set(['adenisov.test']);

/**
 * Без квот, хотя аккаунт не тестовый: демо-аккаунт приёмки макетов
 * (OPENQAREER_QA_CANDIDATE_*) зарегистрирован обычным путём, а `is_test`
 * ставит только сид при старте и заодно меняет пароль и проверку почты.
 * Здесь `users.username`, не почта для входа.
 */
export const QUOTA_EXEMPT_USERNAMES: ReadonlySet<string> = new Set([
  'qa-pilot-2026-09-07-b98b5f',
]);

export interface QuotaPeriod {
  readonly startedAt: string;
  readonly endsAt: string;
}

export interface QuotaStatus {
  readonly key: QuotaKey;
  readonly label: string;
  /** `null` — без лимита. */
  readonly limit: number | null;
  readonly used: number;
  /** `null` — без лимита. */
  readonly remaining: number | null;
  readonly upgradePlan: QuotaPlanId | null;
}

export interface QuotaSummary {
  readonly plan: QuotaPlanId;
  readonly unlimited: boolean;
  readonly period: QuotaPeriod;
  readonly quotas: readonly QuotaStatus[];
}

export type QuotaConsumeResult =
  | { readonly kind: 'allowed'; readonly status: QuotaStatus | null }
  | { readonly kind: 'exhausted'; readonly status: QuotaStatus; readonly plan: QuotaPlanId };

/** Первый тариф выше текущего, где этой квоты больше. */
export function upgradePlanFor(plan: QuotaPlanId, key: QuotaKey): QuotaPlanId | null {
  const current = TARIFF_QUOTAS[plan][key];
  if (current === null) return null;
  return (
    PLAN_ORDER.slice(PLAN_ORDER.indexOf(plan) + 1).find((next) => {
      const candidate = TARIFF_QUOTAS[next][key];
      return candidate === null || candidate > current;
    }) ?? null
  );
}

/** Календарный месяц UTC: период Free и старых тарифов без подписки. */
export function calendarMonthPeriod(now: string): QuotaPeriod {
  const date = new Date(now);
  const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return { startedAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() };
}

/** Сообщение 402: название квоты и тариф, где её больше. */
export function quotaExhaustedMessage(status: QuotaStatus): string {
  const base =
    status.limit === null
      ? `${status.label}: без лимита.`
      : status.limit === 0
        ? `${status.label} не входят в ваш тариф.`
        : `${status.label}: квота месяца исчерпана (${status.limit}).`;
  return status.upgradePlan
    ? `${base} Больше — на тарифе ${PLAN_NAMES[status.upgradePlan]}.`
    : base;
}

interface QuotaAccount {
  readonly plan: QuotaPlanId;
  readonly unlimited: boolean;
  readonly period: QuotaPeriod;
}

export function countQuotaUse(
  database: DatabaseSync,
  candidateId: string,
  key: QuotaKey,
  period: QuotaPeriod,
): number {
  const row = database
    .prepare(
      `SELECT COUNT(*) AS used FROM billing_quota_events
     WHERE candidate_id = ? AND quota_key = ? AND period_started_at = ?`,
    )
    .get(candidateId, key, period.startedAt) as { used: number };
  return row.used;
}

function statusOf(
  database: DatabaseSync,
  candidateId: string,
  account: QuotaAccount,
  key: QuotaKey,
): QuotaStatus {
  const limit = TARIFF_QUOTAS[account.plan][key];
  const used = countQuotaUse(database, candidateId, key, account.period);
  return {
    key,
    label: QUOTA_LABELS[key],
    limit,
    used,
    remaining: limit === null ? null : Math.max(0, limit - used),
    upgradePlan: upgradePlanFor(account.plan, key),
  };
}

export function readQuotaSummary(
  database: DatabaseSync,
  candidateId: string,
  account: QuotaAccount,
): QuotaSummary {
  return {
    plan: account.plan,
    unlimited: account.unlimited,
    period: account.period,
    quotas: QUOTA_KEYS.map((key) => statusOf(database, candidateId, account, key)),
  };
}

/**
 * Списывает единицу квоты до вызова модели. Повтор той же единицы (тот же ход
 * по ключу идемпотентности, то же письмо к вакансии) не списывается второй раз.
 */
export function consumeQuotaUnit(
  database: DatabaseSync,
  candidateId: string,
  account: QuotaAccount,
  key: QuotaKey,
  unitKey: string,
  now: string,
): QuotaConsumeResult {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = consumeInTransaction(database, candidateId, account, key, unitKey, now);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function consumeInTransaction(
  database: DatabaseSync,
  candidateId: string,
  account: QuotaAccount,
  key: QuotaKey,
  unitKey: string,
  now: string,
): QuotaConsumeResult {
  const counted = database
    .prepare(
      `SELECT 1 FROM billing_quota_events
     WHERE candidate_id = ? AND quota_key = ? AND period_started_at = ? AND unit_key = ?`,
    )
    .get(candidateId, key, account.period.startedAt, unitKey);
  if (counted || account.unlimited) {
    if (!counted) insertQuotaEvent(database, candidateId, account.period, key, unitKey, now);
    return { kind: 'allowed', status: null };
  }
  const status = statusOf(database, candidateId, account, key);
  if (status.remaining !== null && status.remaining <= 0) {
    return { kind: 'exhausted', status, plan: account.plan };
  }
  insertQuotaEvent(database, candidateId, account.period, key, unitKey, now);
  return {
    kind: 'allowed',
    status: {
      ...status,
      used: status.used + 1,
      remaining: status.remaining === null ? null : status.remaining - 1,
    },
  };
}

/** Возвращает единицу, если работа не состоялась (модель не ответила). */
export function releaseQuotaUnit(
  database: DatabaseSync,
  candidateId: string,
  key: QuotaKey,
  unitKey: string,
): void {
  database
    .prepare('DELETE FROM billing_quota_events WHERE candidate_id = ? AND quota_key = ? AND unit_key = ?')
    .run(candidateId, key, unitKey);
}

function insertQuotaEvent(
  database: DatabaseSync,
  candidateId: string,
  period: QuotaPeriod,
  key: QuotaKey,
  unitKey: string,
  now: string,
): void {
  database
    .prepare(
      `INSERT INTO billing_quota_events (candidate_id, quota_key, period_started_at, unit_key, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    )
    .run(candidateId, key, period.startedAt, unitKey, now);
}
