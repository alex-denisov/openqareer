import type { DatabaseSync } from 'node:sqlite';

/**
 * B817 stage 4: what the agent may spend. A day is a UTC day; a call is
 * reserved before it is made, so a crash mid-call cannot hide spending.
 */
export interface AgentLimits {
  readonly dailyCalls: number;
  readonly dailyCostMicroUsd: number;
  /** Largest answer the model may give, in tokens. */
  readonly answerTokens: number;
  /** Attempts per link are `MAX_ATTEMPTS` of the store; this is the per-run ceiling of calls. */
  readonly callsPerRun: number;
}

export const DEFAULT_LIMITS: AgentLimits = {
  dailyCalls: 40,
  dailyCostMicroUsd: 500_000,
  answerTokens: 1_200,
  callsPerRun: 1,
};

export const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

export interface Spent {
  readonly calls: number;
  readonly costMicroUsd: number;
}

export function spentToday(db: DatabaseSync, now: number): Spent {
  const row = db
    .prepare('SELECT calls, cost_micro_usd AS cost FROM link_review_budget WHERE day = ?')
    .get(dayOf(now)) as { calls: number; cost: number } | undefined;
  return { calls: row?.calls ?? 0, costMicroUsd: row?.cost ?? 0 };
}

export function budgetLeft(db: DatabaseSync, limits: AgentLimits, now: number): boolean {
  const spent = spentToday(db, now);
  return spent.calls < limits.dailyCalls && spent.costMicroUsd < limits.dailyCostMicroUsd;
}

export function reserveCall(db: DatabaseSync, now: number): void {
  db.prepare(
    `INSERT INTO link_review_budget (day, calls) VALUES (?, 1)
     ON CONFLICT(day) DO UPDATE SET calls = calls + 1`,
  ).run(dayOf(now));
}

export function recordUsage(
  db: DatabaseSync,
  usage: { cost: number; promptTokens: number; completionTokens: number },
  now: number,
): void {
  db.prepare(
    `UPDATE link_review_budget SET prompt_tokens = prompt_tokens + ?, completion_tokens = completion_tokens + ?,
       cost_micro_usd = cost_micro_usd + ? WHERE day = ?`,
  ).run(
    Math.max(0, Math.round(usage.promptTokens)),
    Math.max(0, Math.round(usage.completionTokens)),
    Math.max(0, Math.round(usage.cost * 1_000_000)),
    dayOf(now),
  );
}
