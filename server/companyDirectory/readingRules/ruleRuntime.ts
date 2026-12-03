import { DatabaseSync } from 'node:sqlite';
import type { UnifiedVacancy, VacancySourceConfig } from '../../domain/unifiedVacancy';
import { applyCurationLayer } from '../curation/curationSchema';
import { activeRuleSources, degradedRuleExists, noteRuleRun, type StoredRule } from './reviewStore';
import { runRule, type RuleReadDeps } from './ruleRunner';

/**
 * B817 stage 4: what the crawler asks about a career-site link. An active rule
 * reads the link; a rule that stopped giving vacancies makes the link «не
 * разобрана» and, after two empty passes, goes back to the queue. One link
 * failing never stops the others (the error is the link's own state).
 */
export interface ReadingRuleRuntime {
  read(
    source: VacancySourceConfig,
    generic: () => Promise<UnifiedVacancy[]>,
  ): Promise<UnifiedVacancy[]>;
}

const CACHE_MS = 60_000;

export interface RuleRuntimeOptions {
  readonly now?: () => number;
  readonly io?: RuleReadDeps;
}

export class DatabaseRuleRuntime implements ReadingRuleRuntime {
  private cache: { at: number; rules: Map<string, StoredRule> } | null = null;
  private db: DatabaseSync | null = null;
  private readonly now: () => number;

  constructor(
    private readonly databasePath: string,
    private readonly options: RuleRuntimeOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  private open(): DatabaseSync {
    if (!this.db) {
      this.db = new DatabaseSync(this.databasePath);
      this.db.exec('PRAGMA busy_timeout = 5000;');
      applyCurationLayer(this.db);
    }
    return this.db;
  }

  private rules(): Map<string, StoredRule> {
    const at = this.now();
    if (!this.cache || at - this.cache.at > CACHE_MS) {
      this.cache = { at, rules: activeRuleSources(this.open()) };
    }
    return this.cache.rules;
  }

  /** A broken rule table must never stop the usual reading. */
  private lookup(sourceId: string): { stored?: StoredRule; degraded: boolean } {
    try {
      const stored = this.rules().get(sourceId);
      if (stored) return { stored, degraded: false };
      return { degraded: degradedRuleExists(this.open(), sourceId) };
    } catch {
      return { degraded: false };
    }
  }

  async read(
    source: VacancySourceConfig,
    generic: () => Promise<UnifiedVacancy[]>,
  ): Promise<UnifiedVacancy[]> {
    const { stored, degraded } = this.lookup(source.id);
    if (!stored) {
      const found = await generic();
      if (degraded && found.length === 0)
        throw ruleStoppedError('нет правила и страница не читается обычным способом');
      return found;
    }
    const run = await runRule(
      stored.rule,
      { id: source.id, name: source.name, targetUrl: source.targetUrl },
      { ...this.options.io, now: this.now },
    );
    if (run.check.verdict === 'unreachable')
      throw new Error(`reading_rule_unreachable: ${run.check.reason}`);
    const at = this.now();
    if (run.check.verdict !== 'working') {
      this.note(source.id, { ok: false, reason: run.check.reason }, at);
      throw ruleStoppedError(run.check.reason);
    }
    this.note(source.id, { ok: true, vacancies: run.check.vacancies }, at);
    return [...run.kept];
  }

  private note(sourceId: string, outcome: Parameters<typeof noteRuleRun>[2], at: number): void {
    try {
      const result = noteRuleRun(this.open(), sourceId, outcome, at);
      if (result === 'degraded') this.cache = null;
    } catch {
      // the pass result matters more than the bookkeeping; the next pass counts again
    }
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}

/** The message the link-state mapping reads as «Не разобрана». */
function ruleStoppedError(reason: string): Error {
  return new Error(`corporate_source_quality_failed: reading_rule_stopped: ${reason}`);
}
