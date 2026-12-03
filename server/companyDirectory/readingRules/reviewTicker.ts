import type { DatabaseSync } from 'node:sqlite';
import { applyCurationLayer } from '../curation/curationSchema';
import { enqueueHardLinks } from './hardLinks';
import { ReviewAgent, type ReviewOutcome } from './reviewAgent';

/**
 * B817 stage 4: the maintenance schedule of the agent. At most one link per
 * `intervalMs`, a scan for hard links once per `scanIntervalMs`. The worker
 * does not wait for it: `tick` is started and guarded, so a slow page or a
 * slow model never holds up the crawl.
 */
export const REVIEW_INTERVAL_MS = 5 * 60_000;
export const SCAN_INTERVAL_MS = 60 * 60_000;

export interface ReviewTickReport {
  readonly outcome: ReviewOutcome;
  readonly enqueued: number;
}

export class ReviewTicker {
  private lastRun = Number.NEGATIVE_INFINITY;
  private lastScan = Number.NEGATIVE_INFINITY;
  private running = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly agent: ReviewAgent,
    private readonly options: {
      intervalMs?: number;
      scanIntervalMs?: number;
      now?: () => number;
    } = {},
  ) {
    applyCurationLayer(db);
  }

  async tick(): Promise<ReviewTickReport | undefined> {
    const now = (this.options.now ?? Date.now)();
    if (this.running || now - this.lastRun < (this.options.intervalMs ?? REVIEW_INTERVAL_MS))
      return undefined;
    this.running = true;
    this.lastRun = now;
    try {
      let enqueued = 0;
      if (now - this.lastScan >= (this.options.scanIntervalMs ?? SCAN_INTERVAL_MS)) {
        this.lastScan = now;
        enqueued = enqueueHardLinks(this.db, now);
      }
      const outcome = await this.agent.runOnce();
      return outcome.kind === 'idle' && enqueued === 0 ? undefined : { outcome, enqueued };
    } finally {
      this.running = false;
    }
  }
}
