import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { candidateCompanyKey } from '../../domain/candidateCompanies';
import { applyCurationLayer } from '../curation/curationSchema';
import { adminTestDb } from './adminTestDb';
import { CompanySummaryBuilder, CompanySummaryTicker } from './summaryBuilder';

const NOW = Date.parse('2026-12-01T12:00:00Z');

function seed(db: DatabaseSync): void {
  const dir = db.prepare(
    'INSERT INTO company_directory (company_key, company_name, website_url, ats_provider, ats_slug, industry) VALUES (?,?,?,?,?,?)',
  );
  dir.run('x5-group', 'X5 Group', 'https://x5.ru', null, null, 'Retail');
  dir.run('12jlkfsk', '12jlkfsk', null, 'greenhouse', '12jlkfsk', null);
  dir.run('aksioma-soft', 'Аксиома-Софт Careers', 'https://aksioma.ru', null, null, null);
  dir.run('acme', 'Acme', null, null, null, null);
  dir.run('acme-inc', 'ACME Inc.', null, null, null, null);
  const place = db.prepare(`INSERT INTO company_placement
    (placement_id, company_key, type, provider, slug, url, priority, source_id, discovered_by, updated_at, last_checked_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  place.run(
    'site:x5.ru',
    'x5-group',
    'employer_site',
    null,
    null,
    'https://x5.ru/jobs',
    1,
    'src-company-site-x5-group',
    'source',
    1,
    NOW - 1000,
  );
  place.run(
    'ats:greenhouse:12jlkfsk',
    '12jlkfsk',
    'ats',
    'greenhouse',
    '12jlkfsk',
    null,
    2,
    'ats-greenhouse-12jlkfsk',
    'source',
    1,
    NOW - 2000,
  );
  place.run(
    'site:aksioma.ru',
    'aksioma-soft',
    'employer_site',
    null,
    null,
    'https://aksioma.ru/careers',
    1,
    'src-company-site-aksioma-soft',
    'source',
    1,
    NOW - 3000,
  );
  place.run(
    'site:acme.com',
    'acme',
    'employer_site',
    null,
    null,
    null,
    1,
    null,
    'directory',
    1,
    null,
  );
  place.run(
    'site:acme-inc.com',
    'acme-inc',
    'employer_site',
    null,
    null,
    null,
    1,
    null,
    'directory',
    1,
    null,
  );
  const state = db.prepare(`INSERT INTO vacancy_source_state
    (source_id, last_sync_at, last_status, last_error_message, items_active_total) VALUES (?,?,?,?,?)`);
  state.run('src-company-site-x5-group', '2026-12-01T10:00:00Z', 'healthy', null, 0);
  state.run('ats-greenhouse-12jlkfsk', '2026-12-01T10:00:00Z', 'healthy', null, 5);
  state.run(
    'src-company-site-aksioma-soft',
    '2026-12-01T10:00:00Z',
    'error',
    'corporate_source_quality_failed: kept 0, bad_title 1',
    0,
  );
  const pool = db.prepare('INSERT INTO vacancy_pool_index (id, source_id) VALUES (?,?)');
  for (let i = 0; i < 5; i += 1) pool.run(`v${i}`, 'ats-greenhouse-12jlkfsk');
  db.prepare(
    'INSERT INTO vacancy_company (vacancy_id, company_key, match_how, linked_at) VALUES (?,?,?,?)',
  ).run('agg1', 'aksioma-soft', 'name', 1);
  db.prepare(
    'INSERT INTO candidate_company_wants (candidate_id, company_key, company_name) VALUES (?,?,?)',
  ).run('c1', candidateCompanyKey('X5 Group'), 'X5 Group');
}

let clock = NOW;
function runPass(db: DatabaseSync, chunk = 2) {
  const builder = new CompanySummaryBuilder(db, { chunk, now: () => (clock += 1000) });
  while (!builder.step().done) {
    /* walk the whole pass */
  }
}

describe('CompanySummaryBuilder', () => {
  it('summarises every company with a placement or an aggregator link, in small chunks', () => {
    const db = adminTestDb();
    seed(db);
    runPass(db);
    const rows = db
      .prepare('SELECT * FROM company_admin_summary ORDER BY company_key')
      .all() as Record<string, string | number>[];
    expect(rows.map((r) => r.company_key)).toEqual([
      '12jlkfsk',
      'acme',
      'acme-inc',
      'aksioma-soft',
      'x5-group',
    ]);
    const byKey = Object.fromEntries(rows.map((r) => [r.company_key, r]));
    expect(byKey['x5-group'].link_states).toBe(',site:empty,');
    expect(byKey['x5-group'].demand).toBe(1);
    expect(byKey['aksioma-soft'].worst_state).toBe('unparsed');
    expect(byKey['aksioma-soft'].vacancies).toBe(1);
    expect(byKey['12jlkfsk'].vacancies).toBe(5);
    expect(byKey['12jlkfsk'].suspicious).toContain(',slug,');
    expect(byKey['aksioma-soft'].suspicious).toContain(',careers_tail,');
    expect(byKey['x5-group'].empty_fields).not.toContain(',website,');
    expect(byKey['12jlkfsk'].empty_fields).toContain(',website,');
  });

  it('marks possible duplicates and is idempotent', () => {
    const db = adminTestDb();
    seed(db);
    runPass(db);
    runPass(db);
    const dups = db
      .prepare('SELECT company_key FROM company_admin_summary WHERE is_duplicate = 1 ORDER BY 1')
      .all();
    expect(dups).toEqual([{ company_key: 'acme' }, { company_key: 'acme-inc' }]);
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM company_admin_summary').get() as { n: number }).n,
    ).toBe(5);
  });

  it('shows a group with the vacancies of its child companies, once per pass', () => {
    const db = adminTestDb();
    seed(db);
    applyCurationLayer(db);
    db.prepare(
      "INSERT INTO company_parent (company_key, parent_key, actor, created_at) VALUES ('12jlkfsk', 'aksioma-soft', 'a', 1)",
    ).run();
    runPass(db);
    runPass(db);
    const vacancies = (key: string) =>
      (
        db
          .prepare('SELECT vacancies AS n FROM company_admin_summary WHERE company_key = ?')
          .get(key) as { n: number }
      ).n;
    expect(vacancies('aksioma-soft')).toBe(6);
    expect(vacancies('12jlkfsk')).toBe(5);
  });

  it('drops rows of companies that no longer have a link', () => {
    const db = adminTestDb();
    seed(db);
    runPass(db);
    db.prepare("DELETE FROM company_placement WHERE company_key = 'acme-inc'").run();
    runPass(db);
    expect(
      db.prepare("SELECT 1 FROM company_admin_summary WHERE company_key = 'acme-inc'").get(),
    ).toBeUndefined();
  });
});

describe('CompanySummaryTicker', () => {
  it('stays inside the tick budget and waits between passes', () => {
    let clock = 0;
    const step = () => {
      clock += 100;
      return { done: false, processed: 1, written: 1, removed: 0, ms: 100 };
    };
    const ticker = new CompanySummaryTicker({ step }, () => clock);
    expect(ticker.tick()).toBeUndefined();
    expect(clock).toBeLessThanOrEqual(400);
  });
});
