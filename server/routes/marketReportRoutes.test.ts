import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { SALARY_MARKET_TEMPLATE } from '../../src/features/site/SalaryMarketPage';
import type { MarketReport } from '../../shared/marketReport';
import { resetMarketReports, setMarketReports } from '../seo/marketReportSnapshot';
import { setLandingStats } from '../landing/landingStatsCache';
import { LANDING_STATS_SNAPSHOT } from '../../shared/landingStats';
import { registerMarketReportRoutes } from './marketReportRoutes';

const REPORT: MarketReport = {
  year: '2026',
  generatedAt: '2026-11-01',
  vacancies: 1200,
  sourceRecords: 1900,
  remote: 300,
  withPeriodisedRange: 140,
  salaryGroups: [
    { currency: 'USD', period: 'year', sample: 90, medianLow: 120_000, medianHigh: 160_000 },
  ],
  hiddenSalaryGroups: 2,
  topRoles: [{ slug: 'dev', label: 'Разработчик', count: 200 }],
};

const TEMPLATE =
  '<html><head><title>x</title><meta name="description" content="x"><link rel="canonical" href="x"></head><body>%%SALARY_CONTENT%%</body></html>';

async function app() {
  const root = mkdtempSync(join(tmpdir(), 'oq-reports-'));
  const file = join(root, SALARY_MARKET_TEMPLATE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, TEMPLATE);
  const server = Fastify();
  registerMarketReportRoutes(server, { staticRoot: root });
  await server.ready();
  return server;
}

afterEach(() => resetMarketReports());

describe('market report routes', () => {
  it('renders the yearly report with live counts, sample, date and Dataset markup', async () => {
    setMarketReports([REPORT]);
    setLandingStats({
      ...LANDING_STATS_SNAPSHOT,
      activeCount: 1_072_319,
      remoteCount: 232_586,
      updatedAt: '2026-12-02',
      reach: { companies: 115_070, careerSites: 62_548, newToday: 4_347 },
    });
    const server = await app();
    const page = await server.inject('/reports');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Рынок труда и вакансии 2026');
    expect(page.body).toContain('"@type":"Dataset"');
    expect(page.body).toContain('"temporalCoverage":"2026-01-01/2026-11-01"');
    expect(page.body).toContain('/authors/alexey-denisov');
    expect(page.body).toContain('1 072 319');
    expect(page.body).toContain('02.12.2026');
    expect(page.body).toContain('выборка 140');
    expect(page.body).toContain('120 000');
    expect(page.body).not.toContain('Как считали');
  });

  it('sends every retired per-month address to the yearly report with 301', async () => {
    setMarketReports([REPORT]);
    const server = await app();
    for (const slug of ['job-market-2026-10', 'rynok-vakansiy-2026-10']) {
      const moved = await server.inject(`/reports/${slug}`);
      expect(moved.statusCode).toBe(301);
      expect(moved.headers.location).toBe('/reports');
    }
  });

  it('answers 404 for an address that was never a monthly report', async () => {
    setMarketReports([REPORT]);
    const server = await app();
    const missing = await server.inject('/reports/anything');
    expect(missing.statusCode).toBe(404);
  });

  it('answers a temporary 503 with Retry-After while the report is being built', async () => {
    const server = await app();
    const empty = await server.inject('/reports');
    expect(empty.statusCode).toBe(503);
    expect(empty.headers['retry-after']).toBe('600');
    expect(empty.headers['x-robots-tag']).toBe('noindex');
  });
});

describe('report cells on a phone', () => {
  it('every number cell carries its column label', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(
      new URL('../../src/features/site/MarketReportPage.tsx', import.meta.url),
      'utf8',
    );
    expect(source.match(/<td>\{num\(/gu) ?? []).toHaveLength(0);
  });
});
