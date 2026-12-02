import type { DatabaseSync } from 'node:sqlite';
import { applyCurationLayer } from './curationSchema';
import { refreshRenamedAliases } from './renamedAliases';
import { renameStep } from './renameApply';
import { visibilityStep, type VisibilityOps } from './visibilityJobs';

/**
 * B817 stage 2: background portions of the admin's edits — applying a new
 * company name to collected vacancies and showing/hiding vacancies of links
 * and companies. One tick never runs past its budget (maintenance tick: ≤ 300 ms).
 */
export const CURATION_TICK_BUDGET_MS = 120;

export interface CurationTickReport {
  readonly renamed: number;
  readonly visibility: number;
}

const ALIASES_REFRESH_MS = 5 * 60_000;

export class CurationJobsTicker {
  private aliasesAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly db: DatabaseSync,
    private readonly ops: VisibilityOps,
    private readonly now: () => number = Date.now,
  ) {
    applyCurationLayer(db);
  }

  /** Portions of both queues until the budget is used; `undefined` when there was nothing to do. */
  tick(): CurationTickReport | undefined {
    const startedAt = this.now();
    if (startedAt - this.aliasesAt >= ALIASES_REFRESH_MS) {
      refreshRenamedAliases(this.db);
      this.aliasesAt = startedAt;
    }
    let renamed = 0;
    let visibility = 0;
    let idle = false;
    while (!idle && this.now() - startedAt < CURATION_TICK_BUDGET_MS) {
      const rename = renameStep(this.db);
      renamed += rename.processed;
      const show = visibilityStep(this.db, this.ops, this.now);
      visibility += show.processed;
      idle = rename.done && show.done;
    }
    return renamed + visibility > 0 ? { renamed, visibility } : undefined;
  }
}
