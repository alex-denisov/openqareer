import { describe, expect, it } from 'vitest';
import { CompanyCard } from './companyCard';
import { CompanyListQuery, buildFilterWhere } from './companyListQuery';
import { CompanySummaryBuilder } from './summaryBuilder';
import { adminTestDb } from './adminTestDb';

const NOW = Date.parse('2026-12-01T12:00:00Z');

function seeded() {
  const db = adminTestDb();
  const dir = db.prepare(
    'INSERT INTO company_directory (company_key, company_name, website_url, industry, geo) VALUES (?,?,?,?,?)',
  );
  dir.run('x5-group', 'X5 Group', 'https://x5.ru', 'Retail', 'RU');
  dir.run('orion', '12jlkfsk', null, null, null);
  dir.run('aksioma-soft', 'Аксиома-Софт Careers', 'https://aksioma.ru', null, null);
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
    NOW - 10,
  );
  place.run(
    'ats:greenhouse:orion',
    'orion',
    'ats',
    'greenhouse',
    'orion',
    null,
    2,
    'ats-greenhouse-orion',
    'source',
    1,
    NOW - 20,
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
    NOW - 30,
  );
  const st = db.prepare(
    'INSERT INTO vacancy_source_state (source_id, last_sync_at, last_status, last_error_message, items_active_total) VALUES (?,?,?,?,?)',
  );
  st.run('src-company-site-x5-group', '2026-12-01T10:00:00Z', 'healthy', null, 0);
  st.run('ats-greenhouse-orion', '2026-12-01T10:00:00Z', 'healthy', null, 3);
  st.run(
    'src-company-site-aksioma-soft',
    '2026-12-01T10:00:00Z',
    'error',
    'corporate_source_quality_failed: kept 0, bad_title 1',
    0,
  );
  const pool = db.prepare(
    'INSERT INTO vacancy_pool_index (id, source_id, observed_ms, url) VALUES (?,?,?,?)',
  );
  for (let i = 0; i < 3; i += 1)
    pool.run(`o${i}`, 'ats-greenhouse-orion', i, `https://orion.test/${i}`);
  db.exec(
    'CREATE TABLE vacancy_pool (id TEXT PRIMARY KEY, source_id TEXT, published_at TEXT, stored_at TEXT, payload TEXT)',
  );
  db.prepare('INSERT INTO vacancy_pool VALUES (?,?,?,?,?)').run(
    'o0',
    'ats-greenhouse-orion',
    '',
    '',
    JSON.stringify({ title: 'QA Engineer' }),
  );
  const builder = new CompanySummaryBuilder(db, { chunk: 10, now: () => NOW });
  while (!builder.step().done) {
    /* pass */
  }
  return db;
}

const base = { sort: 'vacancies' as const, limit: 50 };

describe('CompanyListQuery', () => {
  it('lists by vacancies with a total, and pages by cursor', async () => {
    const query = new CompanyListQuery(seeded());
    const first = await query.list({ ...base, limit: 2 });
    expect(first.items.map((i) => i.companyKey)).toEqual(['orion', 'aksioma-soft']);
    expect(first.total).toBe(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await query.list({ ...base, limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((i) => i.companyKey)).toEqual(['x5-group']);
    expect(second.nextCursor).toBeNull();
    expect(second.total).toBeNull();
  });

  it('filters by link state paired with its type', async () => {
    const query = new CompanyListQuery(seeded());
    expect(
      (await query.list({ ...base, linkState: ['site:unparsed'] })).items.map((i) => i.companyKey),
    ).toEqual(['aksioma-soft']);
    expect((await query.list({ ...base, linkState: ['ats:unparsed'] })).items).toEqual([]);
    expect(
      (await query.list({ ...base, linkState: ['any:empty'] })).items.map((i) => i.companyKey),
    ).toEqual(['x5-group']);
  });

  it('filters by link presence, platform, empty field, suspicious name and search', async () => {
    const query = new CompanyListQuery(seeded());
    const keys = async (f: object) =>
      (await query.list({ ...base, ...f })).items.map((i) => i.companyKey);
    expect(await keys({ hasLink: ['ats'] })).toEqual(['orion']);
    expect(await keys({ noLink: ['ats'] })).toEqual(['aksioma-soft', 'x5-group']);
    expect(await keys({ ats: 'greenhouse' })).toEqual(['orion']);
    expect(await keys({ emptyField: ['industry'] })).toEqual(['orion', 'aksioma-soft']);
    expect(await keys({ suspiciousName: true })).toEqual(['aksioma-soft']);
    expect(await keys({ q: 'x5.ru' })).toEqual(['x5-group']);
    expect(await keys({ q: 'аксиома' })).toEqual(['aksioma-soft']);
  });

  it('rejects a broken cursor and ignores unsafe filter tokens', async () => {
    const query = new CompanyListQuery(seeded());
    await expect(query.list({ ...base, cursor: 'zzz' })).rejects.toThrow('invalid_cursor');
    expect(buildFilterWhere({ hasLink: ["x'; DROP TABLE a;--"] }).clauses).toEqual([]);
  });

  it('sorts by oldest check first', async () => {
    const query = new CompanyListQuery(seeded());
    const page = await query.list({ ...base, sort: 'checked' });
    expect(page.items.map((i) => i.companyKey)).toEqual(['aksioma-soft', 'orion', 'x5-group']);
  });
});

describe('CompanyCard', () => {
  it('returns links with state, reason and sample titles', () => {
    const card = new CompanyCard(seeded(), () => NOW).read('orion');
    expect(card?.links).toHaveLength(1);
    expect(card?.links[0]).toMatchObject({
      type: 'ats',
      platform: 'greenhouse',
      boardId: 'orion',
      vacancies: 3,
    });
    expect(card?.links[0]?.state.code).toBe('working');
    expect(card?.links[0]?.samples[0]).toMatchObject({ id: 'o2' });
    expect(card?.links[0]?.samples.map((s) => s.title)).toContain('QA Engineer');
  });

  it('explains the failed Аксиома-Софт page and flags the name', () => {
    const card = new CompanyCard(seeded(), () => NOW).read('aksioma-soft');
    expect(card?.links[0]?.state.code).toBe('unparsed');
    expect(card?.company.suspicious).toContain('careers_tail');
  });

  it('returns null for an unknown key', () => {
    expect(new CompanyCard(seeded(), () => NOW).read('nope')).toBeNull();
  });
});
