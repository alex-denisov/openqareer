import type { DatabaseSync } from 'node:sqlite';
import { applyCurationLayer } from './curationSchema';
import { purgeRenameJournal } from './candidateRename';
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
    private readonly ops: VisibilityOps & {
      renameSources?: (sourceIds: readonly string[], name: string) => void;
    },
    private readonly now: () => number = Date.now,
  ) {
    applyCurationLayer(db);
  }

  /** One failing queue never stops the other; the failure is parked on its job and logged by the caller's next tick. */
  private guarded(step: () => { done: boolean; processed: number }): {
    done: boolean;
    processed: number;
  } {
    try {
      return step();
    } catch {
      return { done: true, processed: 0 };
    }
  }

  /** Portions of both queues until the budget is used; `undefined` when there was nothing to do. */
  tick(): CurationTickReport | undefined {
    const startedAt = this.now();
    if (startedAt - this.aliasesAt >= ALIASES_REFRESH_MS) {
      refreshRenamedAliases(this.db);
      purgeRenameJournal(this.db, startedAt);
      this.aliasesAt = startedAt;
    }
    let renamed = 0;
    let visibility = 0;
    let idle = false;
    while (!idle && this.now() - startedAt < CURATION_TICK_BUDGET_MS) {
      const rename = this.guarded(() => renameStep(this.db, this.ops.renameSources));
      renamed += rename.processed;
      const show = this.guarded(() => visibilityStep(this.db, this.ops, this.now));
      visibility += show.processed;
      idle = rename.done && show.done;
    }
    return renamed + visibility > 0 ? { renamed, visibility } : undefined;
  }
}
