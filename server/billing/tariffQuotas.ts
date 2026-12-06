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
 * 03.12 (решение владельца, B837): Free 2 / Standard 30 / Pro 150 откликов, тренировки
 * 0 / 3 / 15, диалоги с консультантом 3 / 10 / 40. Max: отклики, автоотклики, тренировки и
 * диалоги без лимита (`UNLIMITED_QUOTAS`); числа Max — лишь ориентир для `upgradePlanFor`.
 * Автоотклики и черновики LinkedIn — только Max (сетка лендинга, 06.12); автоотклики там пока «скоро».
 * 0 — квоты на тарифе нет. Автоотклики — часть откликов с резюме и письмом. */
export const TARIFF_QUOTAS: Readonly<Record<QuotaPlanId, Readonly<Record<QuotaKey, number>>>> = {
  free: {
    applications: 2,
    auto_applications: 0,
    coach_turns: 3,
    interview_trainings: 0,
    linkedin_drafts: 0,
  },
  basic: {
    applications: 30,
    auto_applications: 0,
    coach_turns: 10,
    interview_trainings: 3,
    linkedin_drafts: 0,
  },
  pro: {
    applications: 150,
    auto_applications: 0,
    coach_turns: 40,
    interview_trainings: 15,
    linkedin_drafts: 0,
  },
  max: {
    applications: 0,
    auto_applications: 0,
    coach_turns: 0,
    interview_trainings: 0,
    linkedin_drafts: 210,
  },
};

/** Квоты без лимита по тарифам: сервер не отказывает, экран пишет «без лимита». */
export const UNLIMITED_QUOTAS: Readonly<Record<QuotaPlanId, ReadonlySet<QuotaKey>>> = {
  free: new Set(),
  basic: new Set(),
  pro: new Set(),
  max: new Set<QuotaKey>(['applications', 'auto_applications', 'coach_turns', 'interview_trainings']),
};

/**
 * B837: единица квоты `coach_turns` — диалог (беседа консультанта), а не сообщение. Ключ
 * `dialog:<id беседы>`; прежние события по ключам ходов в счёт не идут. Имя ключа осталось
 * прежним: в базе на нём CHECK.
 */
export const COACH_DIALOG_UNIT_PREFIX = 'dialog:';

export function coachDialogUnitKey(conversationId: string): string {
  return `${COACH_DIALOG_UNIT_PREFIX}${conversationId}`;
}

export const QUOTA_LABELS: Readonly<Record<QuotaKey, string>> = {
  applications: 'Отклики с резюме и письмом',
  auto_applications: 'Автоотклики',
  coach_turns: 'Диалоги с консультантом',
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
  /** `null` — без лимита на этом тарифе. */
  readonly limit: number | null;
  readonly used: number;
  readonly remaining: number | null;
  readonly unlimited: boolean;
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

function isUnlimited(plan: QuotaPlanId, key: QuotaKey): boolean {
  return UNLIMITED_QUOTAS[plan].has(key);
}

function capacity(plan: QuotaPlanId, key: QuotaKey): number {
  return isUnlimited(plan, key) ? Number.POSITIVE_INFINITY : TARIFF_QUOTAS[plan][key];
}

/** Первый тариф выше текущего, где этой квоты больше. */
export function upgradePlanFor(plan: QuotaPlanId, key: QuotaKey): QuotaPlanId | null {
  const current = capacity(plan, key);
  return (
    PLAN_ORDER.slice(PLAN_ORDER.indexOf(plan) + 1).find((next) => capacity(next, key) > current) ?? null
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
    status.limit === 0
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
  const unitFilter = key === 'coach_turns' ? ` AND unit_key LIKE '${COACH_DIALOG_UNIT_PREFIX}%'` : '';
  const row = database
    .prepare(
      `SELECT COUNT(*) AS used FROM billing_quota_events
     WHERE candidate_id = ? AND quota_key = ? AND period_started_at = ?${unitFilter}`,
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
  const unlimited = isUnlimited(account.plan, key);
  const limit = unlimited ? null : TARIFF_QUOTAS[account.plan][key];
  const used = countQuotaUse(database, candidateId, key, account.period);
  return {
    key,
    label: QUOTA_LABELS[key],
    limit,
    used,
    remaining: limit === null ? null : Math.max(0, limit - used),
    unlimited,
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
  if (counted || account.unlimited || isUnlimited(account.plan, key)) {
    if (!counted) insertQuotaEvent(database, candidateId, account.period, key, unitKey, now);
    return { kind: 'allowed', status: null };
  }
  const status = statusOf(database, candidateId, account, key);
  const remaining = status.remaining ?? 0;
  if (remaining <= 0) return { kind: 'exhausted', status, plan: account.plan };
  insertQuotaEvent(database, candidateId, account.period, key, unitKey, now);
  return {
    kind: 'allowed',
    status: { ...status, used: status.used + 1, remaining: remaining - 1 },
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
