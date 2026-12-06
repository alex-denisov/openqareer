import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { VACANCY_CATALOG_ENTRIES_TABLE, VACANCY_CLUSTERS_TABLE } from '../data/sqliteSchema';
import {
  computeMarketReport,
  marketReportPages,
  readMarketDashboardExtras,
  readMarketReports,
  refreshMarketReports,
} from './marketReport';
import { getMarketReportPages, resetMarketReports, setMarketReports } from './marketReportSnapshot';
import { buildSitemapFiles } from './sitemapXml';
import { buildLlmsTxt } from '../../shared/aeoSurface';

const OCT = Date.UTC(2026, 9, 10);

function yearly(from: number, to: number, currency = 'USD') {
  return {
    from,
    to,
    currency,
    period: 'year',
    periodEvidence: { field: 'lever.salaryRange.interval', value: 'per-year-salary' },
  };
}

function seed(
  database: DatabaseSync,
  rows: ReadonlyArray<{ remote?: boolean; role?: string; salary?: unknown; ms?: number }>,
): void {
  const entry = database.prepare(
    `INSERT INTO catalog_entries (cluster_id, entry_key, path, title, company, is_remote, summary,
      skills_json, source_url, published_at, last_seen_at, source_count, status, role_slug, role_label,
      published_ms, last_seen_ms) VALUES (?, ?, ?, 't', 'c', ?, '', '[]', 'u', '', '', 2, 'active', ?, ?, ?, ?)`,
  );
  const cluster = database.prepare(
    `INSERT INTO vacancy_clusters VALUES (?, 'f', 't', 'c', ?, 1, 0)`,
  );
  rows.forEach((row, index) => {
    const id = `c${String(index).padStart(4, '0')}`;
    entry.run(
      id,
      id,
      `/v/${id}`,
      row.remote ? 1 : 0,
      row.role ?? null,
      row.role ? `Role ${row.role}` : null,
      row.ms ?? OCT,
      row.ms ?? OCT,
    );
    cluster.run(id, JSON.stringify(row.salary === undefined ? {} : { salary: row.salary }));
  });
}

function db(): DatabaseSync {
  const database = new DatabaseSync(':memory:');
  database.exec(VACANCY_CATALOG_ENTRIES_TABLE);
  database.exec(VACANCY_CLUSTERS_TABLE);
  return database;
}

afterEach(() => resetMarketReports());

describe('computeMarketReport', () => {
  it('counts the year, prints a median only for periodised groups of 5+', () => {
    const database = db();
    seed(database, [
      ...Array.from({ length: 5 }, (_v, i) => ({
        role: 'dev',
        remote: i < 2,
        salary: yearly(100_000 + i * 10_000, 150_000 + i * 10_000),
      })),
      // 4 EUR ranges: below the floor, hidden.
      ...Array.from({ length: 4 }, () => ({ role: 'qa', salary: yearly(50_000, 60_000, 'EUR') })),
      // no period evidence: never in a median.
      { role: 'qa', salary: { from: 1, to: 2, currency: 'USD', period: 'year' } },
      // another month of the same year: in.
      { role: 'dev', ms: Date.UTC(2026, 10, 2) },
      // another year: out.
      { role: 'dev', ms: Date.UTC(2025, 10, 2), salary: yearly(1, 2) },
    ]);
    const report = computeMarketReport(database, '2026', new Date('2026-11-01T03:00:00Z'));
    expect(report.year).toBe('2026');
    expect(report.vacancies).toBe(11);
    expect(report.sourceRecords).toBe(22);
    expect(report.remote).toBe(2);
    expect(report.withPeriodisedRange).toBe(9);
    expect(report.salaryGroups).toEqual([
      { currency: 'USD', period: 'year', sample: 5, medianLow: 120_000, medianHigh: 170_000 },
    ]);
    expect(report.hiddenSalaryGroups).toBe(1);
    expect(report.topRoles).toEqual([
      { slug: 'dev', label: 'Role dev', count: 6 },
      { slug: 'qa', label: 'Role qa', count: 5 },
    ]);
  });

  it('builds the current year once a day and exposes one page to sitemap and llms.txt', () => {
    const database = db();
    seed(
      database,
      Array.from({ length: 6 }, () => ({ role: 'dev' })),
    );
    const now = new Date('2026-11-01T03:00:00Z');
    expect(refreshMarketReports(database, now)).toBe(1);
    expect(refreshMarketReports(database, now)).toBe(0);
    expect(refreshMarketReports(database, new Date('2026-11-02T03:00:00Z'))).toBe(1);
    const pages = marketReportPages(database);
    expect(pages.map((page) => page.path)).toEqual(['/reports']);
    expect(pages[0]!.title).toBe('Рынок труда и вакансии 2026');
    expect(pages.every((page) => page.description.length > 0)).toBe(true);

    const [staticFile] = buildSitemapFiles({ listings: [], jobs: [], extraPages: pages });
    expect(staticFile!.xml).toContain('https://openqareer.com/reports');
    expect(staticFile!.xml).not.toContain('/reports/job-market');

    setMarketReports(readMarketReports(database));
    const llms = buildLlmsTxt(undefined, getMarketReportPages());
    expect(llms).toContain('(https://openqareer.com/reports)');
  });

  it('drops the retired monthly rows and closes the finished year in early January', () => {
    const database = db();
    seed(database, [
      ...Array.from({ length: 6 }, () => ({ role: 'dev', ms: Date.UTC(2026, 11, 20) })),
      { role: 'dev', ms: Date.UTC(2027, 0, 2) },
    ]);
    refreshMarketReports(database, new Date('2026-12-31T03:00:00Z'));
    database.exec(
      `INSERT INTO market_reports VALUES ('2026-10', '{"month":"2026-10","vacancies":9}', '2026-11-01')`,
    );
    const written = refreshMarketReports(database, new Date('2027-01-03T03:00:00Z'));
    // 2027 has one vacancy (below the floor, not published); 2026 is closed once.
    expect(written).toBe(1);
    expect(readMarketReports(database).map((r) => r.year)).toEqual(['2026']);
    expect(refreshMarketReports(database, new Date('2027-01-04T03:00:00Z'))).toBe(0);
  });

  it('gives no page to a year below the sample floor', () => {
    const database = db();
    seed(
      database,
      Array.from({ length: 4 }, () => ({ role: 'dev' })),
    );
    refreshMarketReports(database, new Date('2026-11-01T03:00:00Z'));
    expect(marketReportPages(database)).toEqual([]);
  });

  it('reads prepared source groups cleanly', async () => {
    const database = db();
    database.exec(
      `CREATE TABLE IF NOT EXISTS catalog_sources (
        source_id TEXT PRIMARY KEY,
        vacancy_count INTEGER NOT NULL,
        computed_at TEXT NOT NULL
      ) STRICT`,
    );
    database.exec(
      `INSERT INTO catalog_sources VALUES ('ats-greenhouse-stripe', 42, '2026-11-27'), ('hh', 120, '2026-11-27')`,
    );
    seed(database, [
      ...Array.from({ length: 6 }, () => ({ role: 'dev', ms: Date.UTC(2026, 8, 10) })),
      ...Array.from({ length: 6 }, () => ({ role: 'qa', ms: Date.UTC(2026, 10, 5) })),
    ]);
    expect(refreshMarketReports(database, new Date('2026-11-27T08:00:00Z'))).toBe(1);
    expect(readMarketReports(database).map((r) => r.year)).toEqual(['2026']);
    const extras = await readMarketDashboardExtras(database, new Date('2026-11-27T08:00:00Z'));
    expect(extras?.sourcesCount).toBe(2);
    expect(extras?.activePoolVacancies).toBe(162);
    expect(extras?.topSources[0]?.name).toBe('hh.ru');
  });
});
