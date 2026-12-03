import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { BulkLlmInput, BulkLlmResult } from '../../providers/bulkLlmClient';
import { requestSourceRead } from '../curation/curationQueues';
import { fetchPageText, type GuardedFetch } from '../curation/adminUrl';
import { limitTokenRuns } from '../curation/linkCheck';
import { AGENT_SYSTEM_PROMPT, blockedReason, buildPageDigest } from './pageDigest';
import {
  budgetLeft,
  DEFAULT_LIMITS,
  recordUsage,
  reserveCall,
  type AgentLimits,
} from './reviewBudget';
import {
  claimNextReview,
  failAttempt,
  finishReview,
  logReview,
  readStoredRule,
  saveRule,
  type ReviewItem,
} from './reviewStore';
import { runRule, type RuleCheck, type RuleReadDeps } from './ruleRunner';
import { parseRule, ruleHostProblem, type ReadingRule } from './ruleTypes';

/**
 * B817 stage 4: the agent that takes a hard link from the queue, reads the
 * page, asks a model for a reading rule and lets the platform's own code
 * check it. The model only proposes; a rule becomes active when the check
 * finds vacancies. No person and no Claude Code in the loop.
 */
export interface ReviewModel {
  complete(input: BulkLlmInput): Promise<BulkLlmResult>;
}

export interface RobotsGate {
  policyFor(url: string): Promise<{ verdict: 'allowed' | 'disallowed' | 'unconfirmed' }>;
}

export interface ReviewAgentDeps {
  readonly db: DatabaseSync;
  readonly model: ReviewModel;
  readonly robots: RobotsGate;
  readonly io?: RuleReadDeps;
  readonly limits?: AgentLimits;
  readonly now?: () => number;
  readonly day?: () => string;
}

export type ReviewOutcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'budget' }
  | {
      readonly kind: 'rule_active' | 'rule_failed' | 'blocked' | 'unreadable' | 'no_rule';
      readonly sourceId: string;
    };

const MAX_CANDIDATES = 3;
const answerSchema = z.object({ rules: z.array(z.unknown()).max(10) });

/** The answer must be an object with a `rules` list; anything else moves the call to the next model of the chain. */
export function isRulesAnswer(content: string): boolean {
  try {
    return answerSchema.safeParse(JSON.parse(content)).success;
  } catch {
    return false;
  }
}

interface Target {
  readonly url: string;
  readonly company: string;
}

function targetOf(db: DatabaseSync, item: ReviewItem): Target | null {
  const row = db
    .prepare(
      `SELECT p.url AS url, d.company_name AS company FROM company_placement p
       JOIN company_directory d ON d.company_key = p.company_key
       WHERE p.source_id = ? AND p.url IS NOT NULL LIMIT 1`,
    )
    .get(item.sourceId) as { url: string; company: string } | undefined;
  return row ? { url: row.url, company: row.company } : null;
}

export class ReviewAgent {
  private readonly limits: AgentLimits;
  private readonly now: () => number;

  constructor(private readonly deps: ReviewAgentDeps) {
    this.limits = deps.limits ?? DEFAULT_LIMITS;
    this.now = deps.now ?? Date.now;
  }

  /** One link per run. Never throws: a failing link must not stop the worker. */
  async runOnce(): Promise<ReviewOutcome> {
    const { db } = this.deps;
    if (!budgetLeft(db, this.limits, this.now())) return { kind: 'budget' };
    const item = claimNextReview(db, this.now());
    if (!item) return { kind: 'idle' };
    try {
      return await this.review(item);
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 200) : 'неизвестная ошибка';
      failAttempt(db, item.sourceId, `Сбой при разборе: ${reason}`, this.now());
      return { kind: 'rule_failed', sourceId: item.sourceId };
    }
  }

  private async review(item: ReviewItem): Promise<ReviewOutcome> {
    const { db } = this.deps;
    const target = targetOf(db, item);
    if (!target) {
      finishReview(db, item.sourceId, 'failed', 'У ссылки нет адреса страницы.', this.now());
      return { kind: 'unreadable', sourceId: item.sourceId };
    }
    const refused = await this.refusal(item, target);
    if (refused) return refused;
    const page = await this.readPage(item, target);
    if ('outcome' in page) return page.outcome;
    reserveCall(db, this.now());
    const candidates = await this.propose(item, target, page.html);
    return this.verify(item, target, candidates);
  }

  private async refusal(item: ReviewItem, target: Target): Promise<ReviewOutcome | null> {
    const { db } = this.deps;
    const policy = await this.deps.robots
      .policyFor(target.url)
      .catch(() => ({ verdict: 'unconfirmed' as const }));
    if (policy.verdict !== 'disallowed') return null;
    finishReview(
      db,
      item.sourceId,
      'failed',
      'Сайт запрещает роботам читать эту страницу (robots.txt).',
      this.now(),
    );
    logReview(db, item.sourceId, 'failed', 'Запрет robots.txt', this.now());
    return { kind: 'blocked', sourceId: item.sourceId };
  }

  private async readPage(
    item: ReviewItem,
    target: Target,
  ): Promise<{ html: string } | { outcome: ReviewOutcome }> {
    const { db, io } = this.deps;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), io?.timeoutMs ?? 15_000);
    try {
      const page = await fetchPageText(new URL(target.url), {
        fetchImpl: io?.fetchImpl as GuardedFetch | undefined,
        resolve: io?.resolve,
        signal: controller.signal,
      });
      if ('error' in page || page.status >= 400) {
        const why = 'error' in page ? page.error : `Сайт ответил ошибкой (код ${page.status}).`;
        failAttempt(db, item.sourceId, `Страница не открылась. ${why}`, this.now());
        return { outcome: { kind: 'unreadable', sourceId: item.sourceId } };
      }
      const html = limitTokenRuns(page.html);
      const blocked = blockedReason(html);
      if (blocked) {
        finishReview(db, item.sourceId, 'failed', blocked, this.now());
        logReview(db, item.sourceId, 'failed', blocked, this.now());
        return { outcome: { kind: 'blocked', sourceId: item.sourceId } };
      }
      logReview(
        db,
        item.sourceId,
        'page_read',
        `Страница прочитана, ${html.length} знаков.`,
        this.now(),
      );
      return { html };
    } catch {
      failAttempt(db, item.sourceId, 'Страница не открылась: сайт не ответил вовремя.', this.now());
      return { outcome: { kind: 'unreadable', sourceId: item.sourceId } };
    } finally {
      clearTimeout(timer);
    }
  }

  private async propose(item: ReviewItem, target: Target, html: string): Promise<ReadingRule[]> {
    const { db, model } = this.deps;
    const previous = readStoredRule(db, item.sourceId);
    const input = buildPageDigest({
      pageUrl: target.url,
      company: target.company,
      html,
      ownerComment: item.comment,
      previousRule: previous && previous.status !== 'active' ? previous.plain : null,
    });
    const result = await model.complete({
      runId: `link-review-${this.deps.day?.() ?? new Date(this.now()).toISOString().slice(0, 10)}`,
      task: 'link_reading_rule',
      dataClass: 'public',
      prefix: AGENT_SYSTEM_PROMPT,
      input,
      maxTokens: this.limits.answerTokens,
      accept: isRulesAnswer,
    });
    recordUsage(db, result.usage, this.now());
    logReview(db, item.sourceId, 'proposal', `Модель ${result.model}: ответ получен.`, this.now());
    const parsed = answerSchema.parse(JSON.parse(result.content));
    return parsed.rules
      .map(parseRule)
      .filter((rule): rule is ReadingRule => rule !== null && !ruleHostProblem(rule, target.url))
      .slice(0, MAX_CANDIDATES);
  }

  private async verify(
    item: ReviewItem,
    target: Target,
    candidates: ReadingRule[],
  ): Promise<ReviewOutcome> {
    const { db, io } = this.deps;
    const source = { id: item.sourceId, name: target.company, targetUrl: target.url };
    let firstFailure: { rule: ReadingRule; check: RuleCheck } | null = null;
    for (const rule of candidates) {
      const run = await runRule(rule, source, { ...io, now: this.now });
      if (run.check.verdict === 'working') return this.activate(item, rule, run.check);
      logReview(db, item.sourceId, 'check_failed', run.check.reason, this.now());
      firstFailure ??= { rule, check: run.check };
    }
    if (firstFailure) {
      saveRule(db, {
        sourceId: item.sourceId,
        companyKey: item.companyKey,
        rule: firstFailure.rule,
        status: 'proposed',
        check: firstFailure.check,
        by: 'agent',
        now: this.now(),
      });
      failAttempt(
        db,
        item.sourceId,
        `Правило предложено, но проверка не прошла: ${firstFailure.check.reason}`,
        this.now(),
      );
      return { kind: 'rule_failed', sourceId: item.sourceId };
    }
    failAttempt(db, item.sourceId, 'Модель не предложила пригодного правила.', this.now());
    return { kind: 'no_rule', sourceId: item.sourceId };
  }

  private activate(item: ReviewItem, rule: ReadingRule, check: RuleCheck): ReviewOutcome {
    const { db } = this.deps;
    const now = this.now();
    saveRule(db, {
      sourceId: item.sourceId,
      companyKey: item.companyKey,
      rule,
      status: 'active',
      check,
      by: 'agent',
      now,
    });
    finishReview(db, item.sourceId, 'done', null, now);
    // The crawler reads the link by its rule on the next pass, outside the daily batches.
    requestSourceRead(db, item.sourceId, new Date(now).toISOString());
    logReview(db, item.sourceId, 'check_passed', check.reason, now);
    logReview(db, item.sourceId, 'rule_active', 'Правило включено, ждёт ответа владельца.', now);
    return { kind: 'rule_active', sourceId: item.sourceId };
  }
}
