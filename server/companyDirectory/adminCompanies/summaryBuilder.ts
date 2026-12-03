import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { candidateCompanyKey } from '../../domain/candidateCompanies';
import { PLACEMENT_TABLES } from '../placement/placementSchema';
import {
  PlacementBackfillTicker,
  type PlacementBackfill,
  type PlacementBackfillReport,
} from '../placement/placementBackfill';
import { loadCompanyLinks, loadDirectoryRows } from './companyLinks';
import { buildSummaryRow, type SummaryRow } from './summaryRow';
import { ensureSummarySchema } from './summarySchema';

/**
 * B817 stage 1: incremental recompute of `company_admin_summary`. A pass walks
 * companies that have a placement or an aggregator link in key order, a small
 * chunk per step (one short transaction); `finish` removes vanished rows and
 * marks duplicates. The ticker keeps a tick under the maintenance budget.
 */
export interface SummaryStepReport {
  readonly done: boolean;
  readonly processed: number;
  readonly written: number;
  readonly removed: number;
  readonly ms: number;
}

const DEFAULT_CHUNK = 100;
/** A company with more aggregator links than this shows the cap; the count stays one cheap index range. */
const AGGREGATOR_COUNT_CAP = 100_000;
const DELETE_BATCH = 500;

export class CompanySummaryBuilder {
  private cursor = '';
  private passStartedAt = 0;
  private readonly keyPage: StatementSync;
  private readonly aggregatorCount: (keys: readonly string[]) => Map<string, number>;
  private hasWants: boolean | undefined;

  constructor(
    private readonly database: DatabaseSync,
    private readonly options: { readonly chunk?: number; readonly now?: () => number } = {},
  ) {
    database.exec(PLACEMENT_TABLES);
    ensureSummarySchema(database);
    // Each side takes its own first page by index, so the union never materialises a whole table.
    this.keyPage = database.prepare(`SELECT company_key FROM (
        SELECT company_key FROM (SELECT DISTINCT company_key FROM company_placement
          WHERE company_key > ?1 ORDER BY company_key LIMIT ?2)
        UNION
        SELECT company_key FROM (SELECT DISTINCT company_key FROM vacancy_company
          WHERE company_key > ?1 ORDER BY company_key LIMIT ?2)
      ) ORDER BY company_key LIMIT ?2`);
    const capped = database.prepare(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM vacancy_company WHERE company_key = ? LIMIT ${AGGREGATOR_COUNT_CAP})`,
    );
    this.aggregatorCount = (keys) =>
      new Map(keys.map((key) => [key, (capped.get(key) as unknown as { n: number }).n]));
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private demandFor(rows: readonly { companyKey: string; name: string }[]): Map<string, number> {
    if (this.hasWants === false) return new Map();
    this.hasWants ??=
      this.database
        .prepare(
          "SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'candidate_company_wants'",
        )
        .get() !== undefined;
    if (!this.hasWants || rows.length === 0) return new Map();
    const byWantKey = new Map(rows.map((r) => [candidateCompanyKey(r.name), r.companyKey]));
    const wantKeys = [...byWantKey.keys()];
    const found = this.database
      .prepare(
        `SELECT company_key, COUNT(*) AS n FROM candidate_company_wants
         WHERE company_key IN (${wantKeys.map(() => '?').join(',')}) GROUP BY company_key`,
      )
      .all(...wantKeys) as unknown as { company_key: string; n: number }[];
    const demand = new Map<string, number>();
    for (const { company_key: wantKey, n } of found) {
      const companyKey = byWantKey.get(wantKey);
      if (companyKey) demand.set(companyKey, n);
    }
    return demand;
  }

  private rowsFor(keys: readonly string[], now: number): SummaryRow[] {
    const directory = loadDirectoryRows(this.database, keys);
    const links = loadCompanyLinks(this.database, directory, now);
    const aggregator = this.aggregatorCount(keys);
    const demand = this.demandFor(directory);
    return directory.map((dir) =>
      buildSummaryRow(dir, links.get(dir.companyKey) ?? [], {
        boardlessVacancies: aggregator.get(dir.companyKey) ?? 0,
        demand: demand.get(dir.companyKey) ?? 0,
        now,
      }),
    );
  }

  private write(rows: readonly SummaryRow[]): void {
    const upsert = this.database.prepare(`INSERT INTO company_admin_summary
      (company_key, name, name_key, aliases, search_text, vacancies, demand, link_types, link_states, ats_providers,
       worst_state, best_state, empty_fields, suspicious, added_by, last_checked_at, computed_at,
       src_site, src_ats, src_hh, src_linkedin, source_vacancies, is_reviewed, has_problem)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(company_key) DO UPDATE SET name=excluded.name, name_key=excluded.name_key, aliases=excluded.aliases,
        search_text=excluded.search_text, vacancies=excluded.vacancies, demand=excluded.demand,
        link_types=excluded.link_types, link_states=excluded.link_states, ats_providers=excluded.ats_providers,
        worst_state=excluded.worst_state, best_state=excluded.best_state, empty_fields=excluded.empty_fields,
        suspicious=excluded.suspicious, added_by=excluded.added_by, last_checked_at=excluded.last_checked_at,
        computed_at=excluded.computed_at, src_site=excluded.src_site, src_ats=excluded.src_ats,
        src_hh=excluded.src_hh, src_linkedin=excluded.src_linkedin, source_vacancies=excluded.source_vacancies,
        is_reviewed=excluded.is_reviewed, has_problem=excluded.has_problem`);
    for (const r of rows) {
      upsert.run(
        r.companyKey,
        r.name,
        r.nameKey,
        r.aliases,
        r.searchText,
        r.vacancies,
        r.demand,
        r.linkTypes,
        r.linkStates,
        r.atsProviders,
        r.worstState,
        r.bestState,
        r.emptyFields,
        r.suspicious,
        r.addedBy,
        r.lastCheckedAt,
        r.computedAt,
        r.sourceRanks.site,
        r.sourceRanks.ats,
        r.sourceRanks.hh,
        r.sourceRanks.linkedin,
        r.sourceVacancies,
        r.isReviewed ? 1 : 0,
        r.hasProblem ? 1 : 0,
      );
    }
  }

  /** Duplicate flag of the given name keys, by the name_key index (no whole-table pass). */
  private refreshDuplicates(nameKeys: readonly string[]): void {
    const unique = [...new Set(nameKeys.filter((k) => k !== ''))];
    if (unique.length === 0) return;
    this.database
      .prepare(
        `UPDATE company_admin_summary SET is_duplicate = CASE WHEN
           (SELECT COUNT(*) FROM company_admin_summary s WHERE s.name_key = company_admin_summary.name_key) > 1
           THEN 1 ELSE 0 END
         WHERE name_key IN (${unique.map(() => '?').join(',')})`,
      )
      .run(...unique);
  }

  private groupedThisPass = false;

  /**
   * B817 stage 3: a group's row shows the vacancies of the whole group (its own plus its
   * child companies'). Runs once per pass, after every row carries its own count again.
   */
  private addGroupTotals(): void {
    const linked = this.database
      .prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = 'company_parent'")
      .get();
    if (!linked) return;
    this.database
      .prepare(
        `UPDATE company_admin_summary SET vacancies = vacancies + COALESCE((
           SELECT SUM(c.vacancies) FROM company_parent cp JOIN company_admin_summary c ON c.company_key = cp.company_key
           WHERE cp.parent_key = company_admin_summary.company_key), 0)
         WHERE computed_at >= ? AND company_key IN (SELECT parent_key FROM company_parent)`,
      )
      .run(this.passStartedAt);
  }

  /** One batch of rows that were not seen in this pass (companies that left); returns how many went. */
  private removeStale(): number {
    const stale = this.database
      .prepare(
        'SELECT company_key, name_key FROM company_admin_summary WHERE computed_at < ? LIMIT ?',
      )
      .all(this.passStartedAt, DELETE_BATCH) as unknown as {
      company_key: string;
      name_key: string;
    }[];
    if (stale.length === 0) return 0;
    const remove = this.database.prepare('DELETE FROM company_admin_summary WHERE company_key = ?');
    for (const row of stale) remove.run(row.company_key);
    this.refreshDuplicates(stale.map((r) => r.name_key));
    return stale.length;
  }

  /** A broken company must not stall the pass: retry a failed chunk key by key and skip the culprit. */
  private safeRows(keys: readonly string[], now: number): SummaryRow[] {
    try {
      return this.rowsFor(keys, now);
    } catch {
      return keys.flatMap((key) => {
        try {
          return this.rowsFor([key], now);
        } catch {
          return [];
        }
      });
    }
  }

  step(): SummaryStepReport {
    const startedAt = this.now();
    if (this.passStartedAt === 0) this.passStartedAt = startedAt;
    const keys = (
      this.keyPage.all(this.cursor, this.options.chunk ?? DEFAULT_CHUNK) as unknown as {
        company_key: string;
      }[]
    ).map((r) => r.company_key);
    const rows = keys.length > 0 ? this.safeRows(keys, startedAt) : [];
    let removed = 0;
    this.database.exec('BEGIN IMMEDIATE');
    try {
      this.write(rows);
      this.refreshDuplicates(rows.map((r) => r.nameKey));
      if (keys.length === 0 && !this.groupedThisPass) {
        this.addGroupTotals();
        this.groupedThisPass = true;
      }
      if (keys.length === 0) removed = this.removeStale();
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    // After the last key page the pass only drains stale rows, one batch per step.
    const done = keys.length === 0 && removed < DELETE_BATCH;
    this.cursor = keys.length === 0 ? '' : (keys[keys.length - 1] ?? '');
    if (done) {
      this.passStartedAt = 0;
      this.groupedThisPass = false;
    }
    return {
      done,
      processed: keys.length,
      written: rows.length,
      removed,
      ms: this.now() - startedAt,
    };
  }
}

/** Same shape as `PlacementBackfillTicker`: a tick never runs past its budget, passes are spaced out. */
export const SUMMARY_TICK_BUDGET_MS = 300;
export const SUMMARY_PASS_PAUSE_MS = 20 * 60_000;

export class CompanySummaryTicker {
  private nextPassAt = 0;

  constructor(
    private readonly builder: Pick<CompanySummaryBuilder, 'step'>,
    private readonly now: () => number = Date.now,
  ) {}

  tick(): SummaryStepReport | undefined {
    const startedAt = this.now();
    if (startedAt < this.nextPassAt) return undefined;
    while (this.now() - startedAt < SUMMARY_TICK_BUDGET_MS) {
      const report = this.builder.step();
      if (report.done) {
        this.nextPassAt = this.now() + SUMMARY_PASS_PAUSE_MS;
        return report;
      }
    }
    return undefined;
  }
}

/**
 * The maintenance worker already ticks the placement job inside its budgeted
 * step; the summary rides on the same tick instead of a new worker timer. Each
 * part keeps its own budget and pass pause; a failing summary never blocks the
 * placement pass (it is reported through `onError`).
 */
export class PlacementWithSummaryTicker extends PlacementBackfillTicker {
  constructor(
    backfill: Pick<PlacementBackfill, 'step'>,
    private readonly summary: CompanySummaryTicker,
    private readonly report: {
      onPass: (report: SummaryStepReport) => void;
      onError: (error: unknown) => void;
    },
    /** B817: the admin's rename and show/hide jobs ride on the same tick, with their own budget. */
    private readonly curation?: { tick(): unknown },
  ) {
    super(backfill);
  }

  override tick(): PlacementBackfillReport | undefined {
    const placement = super.tick();
    try {
      const pass = this.summary.tick();
      if (pass) this.report.onPass(pass);
      this.curation?.tick();
    } catch (error: unknown) {
      this.report.onError(error);
    }
    return placement;
  }
}
