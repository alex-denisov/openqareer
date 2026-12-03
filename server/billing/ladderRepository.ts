import type { DatabaseSync } from 'node:sqlite';
import {
  ABUSE_GUARD,
  TARIFF_LADDER,
  consumeLadderUnit,
  consumeLadderUnits,
  fitCalculationLimitFor,
  readLadderUsage,
  readRoleSelectionState,
  recordGuardEvent,
  recordRoleChange,
  releaseLadderUnit,
  roleLimitFor,
  type GuardKind,
  type LadderBatchResult,
  type LadderConsumeResult,
  type RoleSelectionState,
} from './tariffLadder';
import { calendarMonthPeriod, type QuotaPeriod, type QuotaPlanId } from './tariffQuotas';

export interface LadderAccount {
  readonly plan: QuotaPlanId;
  readonly unlimited: boolean;
  readonly period: QuotaPeriod;
}

export interface LadderCounter {
  readonly limit: number | null;
  readonly used: number;
  readonly remaining: number | null;
  readonly resetsAt: string;
}

export interface LadderState {
  readonly roles: RoleSelectionState;
  /** Только Free: ручные проценты за календарный месяц. */
  readonly manualFit: LadderCounter | null;
  /** Платные тарифы: расчёты подбора за период подписки. */
  readonly fitCalculations: LadderCounter | null;
}

export type FitCalculationResult =
  | { readonly kind: 'allowed'; readonly charged: boolean }
  | { readonly kind: 'busy' }
  | {
      readonly kind: 'exhausted' | 'guarded';
      readonly used: number;
      readonly limit: number;
      readonly resetsAt: string;
    };

export type RoleSelectionRefusal =
  | {
      readonly kind: 'role_limit';
      readonly max: number;
      readonly plan: QuotaPlanId;
      readonly upgradePlan: 'basic' | 'pro';
    }
  | { readonly kind: 'role_change_locked'; readonly changeAvailableFrom: string };

/**
 * Лестница тарифов (03.12.2026): роли подбора, ручные проценты Free, платные расчёты подбора,
 * журнал защиты Max. Работает на базе биллинга; тариф и период берёт у него через `accountOf`.
 */
export class LadderRepository {
  constructor(
    private readonly database: DatabaseSync,
    private readonly accountOf: (candidateId: string, now: string) => LadderAccount,
  ) {}

  /** Тариф и период одним чтением: вызывающий передаёт его дальше, не читая базу заново. */
  account(candidateId: string, now: string): LadderAccount {
    return this.accountOf(candidateId, now);
  }

  getState(candidateId: string, selectedRoles: number, now: string): LadderState {
    const account = this.accountOf(candidateId, now);
    const roles = readRoleSelectionState(
      this.database,
      candidateId,
      account.plan,
      selectedRoles,
      now,
    );
    const period = account.plan === 'free' ? calendarMonthPeriod(now) : account.period;
    const counter = (limit: number | null, count: number): LadderCounter => ({
      limit,
      used: count,
      remaining: limit === null ? null : Math.max(0, limit - count),
      resetsAt: period.endsAt,
    });
    const used = (kind: 'manual_fit' | 'fit_calculation') =>
      readLadderUsage(this.database, candidateId, kind, period);
    return {
      roles: account.unlimited
        ? { ...roles, max: null, canChange: true, changeAvailableFrom: null }
        : roles,
      manualFit:
        account.plan === 'free' && !account.unlimited
          ? counter(TARIFF_LADDER.manualFitPerMonth, used('manual_fit'))
          : null,
      fitCalculations:
        account.plan === 'free'
          ? null
          : counter(
              account.unlimited ? null : fitCalculationLimitFor(account.plan),
              used('fit_calculation'),
            ),
    };
  }

  /** Free: процент считается вручную при открытии карточки; повтор той же вакансии не тратит попытку. */
  consumeManualFit(
    candidateId: string,
    vacancyId: string,
    now: string,
    known?: LadderAccount,
  ): LadderConsumeResult & { resetsAt: string } {
    const account = known ?? this.accountOf(candidateId, now);
    const period = calendarMonthPeriod(now);
    if (account.plan !== 'free' || account.unlimited)
      return { kind: 'allowed', charged: false, resetsAt: period.endsAt };
    const result = consumeLadderUnit(
      this.database,
      candidateId,
      'manual_fit',
      vacancyId,
      TARIFF_LADDER.manualFitPerMonth,
      period,
      now,
    );
    return { ...result, resetsAt: period.endsAt };
  }

  /** Лимит платных расчётов с учётом защиты от автоматизации (действует и на Max). */
  private fitLimit(plan: QuotaPlanId): number | null {
    const own = fitCalculationLimitFor(plan);
    return own === null
      ? ABUSE_GUARD.fitCalculationsPerMonth
      : Math.min(own, ABUSE_GUARD.fitCalculationsPerMonth);
  }

  /** Платный расчёт по новой или изменившейся паре; повтор пары не считается. */
  consumeFitCalculation(
    candidateId: string,
    pairKey: string,
    now: string,
    known?: LadderAccount,
  ): FitCalculationResult {
    const account = known ?? this.accountOf(candidateId, now);
    if (account.plan === 'free' || account.unlimited) return { kind: 'allowed', charged: false };
    const result = consumeLadderUnit(
      this.database,
      candidateId,
      'fit_calculation',
      pairKey,
      this.fitLimit(account.plan),
      account.period,
      now,
    );
    if (result.kind !== 'exhausted') return result;
    const guarded = fitCalculationLimitFor(account.plan) === null;
    if (guarded) this.recordGuard(candidateId, 'fit_calculations_per_month', now);
    return {
      kind: guarded ? 'guarded' : 'exhausted',
      used: result.used,
      limit: result.limit,
      resetsAt: account.period.endsAt,
    };
  }

  /** Страница пар за одну транзакцию; `allowed` — пары, которым хватило квоты. */
  consumeFitCalculations(
    candidateId: string,
    pairKeys: readonly string[],
    now: string,
    known?: LadderAccount,
  ): LadderBatchResult {
    const account = known ?? this.accountOf(candidateId, now);
    if (account.plan === 'free') return { allowed: new Set(), charged: new Set(), busy: false };
    if (account.unlimited) return { allowed: new Set(pairKeys), charged: new Set(), busy: false };
    return consumeLadderUnits(
      this.database,
      candidateId,
      'fit_calculation',
      pairKeys,
      this.fitLimit(account.plan),
      account.period,
      now,
    );
  }

  /** Возврат единицы, если расчёт не удалось поставить в очередь; `false` — не вернулась (запись в журнал). */
  releaseFitCalculation(candidateId: string, pairKey: string, now: string): boolean {
    const account = this.accountOf(candidateId, now);
    const released = releaseLadderUnit(
      this.database,
      candidateId,
      'fit_calculation',
      pairKey,
      account.period,
    );
    if (!released) this.recordGuard(candidateId, 'release_failed', now);
    return released;
  }

  releaseManualFit(candidateId: string, unitKey: string, now: string): boolean {
    const released = releaseLadderUnit(
      this.database,
      candidateId,
      'manual_fit',
      unitKey,
      calendarMonthPeriod(now),
    );
    if (!released) this.recordGuard(candidateId, 'release_failed', now);
    return released;
  }

  /** Сколько ролей подбора действует на тарифе; `null` — все. */
  roleLimit(candidateId: string, now: string): number | null {
    const account = this.accountOf(candidateId, now);
    return account.unlimited ? null : roleLimitFor(account.plan);
  }

  /**
   * Проверка выбора ролей до записи кампании; `null` — можно. Набор, который не расширяется,
   * проходит даже при превышении лимита (иначе нельзя поменять регионы); первый выбор из пустого
   * набора сменой не считается.
   */
  checkRoleSelection(
    candidateId: string,
    current: readonly string[],
    next: readonly string[],
    now: string,
  ): RoleSelectionRefusal | null {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited) return null;
    const max = roleLimitFor(account.plan);
    if (max !== null && next.length > max && next.length > current.length) {
      return {
        kind: 'role_limit',
        max,
        plan: account.plan,
        upgradePlan: account.plan === 'free' ? 'basic' : 'pro',
      };
    }
    const changed = current.length !== next.length || next.some((role) => !current.includes(role));
    if (!changed || current.length === 0) return null;
    const state = readRoleSelectionState(
      this.database,
      candidateId,
      account.plan,
      current.length,
      now,
    );
    if (state.canChange) return null;
    return {
      kind: 'role_change_locked',
      changeAvailableFrom: state.changeAvailableFrom ?? calendarMonthPeriod(now).endsAt,
    };
  }

  /** `false` — база занята и смена не записана: вызывающий пишет предупреждение. */
  noteRoleChange(candidateId: string, now: string): boolean {
    return recordRoleChange(this.database, candidateId, now);
  }

  /** Отклики за текущие сутки (UTC) из квот. */
  usedToday(candidateId: string, now: string): number {
    const dayStart = `${now.slice(0, 10)}T00:00:00.000Z`;
    const sql =
      "SELECT COUNT(*) AS n FROM billing_quota_events WHERE candidate_id = ? AND quota_key = 'applications' AND created_at >= ?";
    return (this.database.prepare(sql).get(candidateId, dayStart) as { n: number }).n;
  }

  /** Дата обновления, если расчёты исчерпаны; `null` — можно считать. Ничего не списывает. */
  limitedUntil(candidateId: string, now: string): string | null {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited) return null;
    if (account.plan === 'free') {
      const period = calendarMonthPeriod(now);
      return readLadderUsage(this.database, candidateId, 'manual_fit', period) >=
        TARIFF_LADDER.manualFitPerMonth
        ? period.endsAt
        : null;
    }
    const limit = this.fitLimit(account.plan);
    return limit !== null &&
      readLadderUsage(this.database, candidateId, 'fit_calculation', account.period) >= limit
      ? account.period.endsAt
      : null;
  }

  /**
   * Защита Max от автоматизации (мягкая блокировка и запись в журнал): больше 30 новых откликов
   * в сутки. Повтор уже учтённой единицы не блокируется; аккаунты без квот не трогаем.
   */
  applicationsGuarded(candidateId: string, unitKey: string, now: string): boolean {
    const account = this.accountOf(candidateId, now);
    if (account.unlimited || account.plan !== 'max') return false;
    if (this.usedToday(candidateId, now) < ABUSE_GUARD.applicationsPerDay) return false;
    const counted = this.database
      .prepare(
        "SELECT 1 FROM billing_quota_events WHERE candidate_id = ? AND quota_key = 'applications' AND unit_key = ? AND period_started_at = ?",
      )
      .get(candidateId, unitKey, account.period.startedAt);
    if (counted) return false;
    this.recordGuard(candidateId, 'applications_per_day', now);
    return true;
  }

  recordGuard(candidateId: string, kind: GuardKind, now: string): void {
    recordGuardEvent(this.database, candidateId, kind, now);
  }
}
