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

describe('CompanyListQuery: views and sources (stage 3b)', () => {
  const keysOf = async (f: object) =>
    (await new CompanyListQuery(seeded()).list({ ...base, ...f })).items.map((i) => i.companyKey);

  it('splits the list into all, reviewed and problem views and counts them from the summary', async () => {
    const db = seeded();
    db.prepare('INSERT INTO company_directory (company_key, company_name) VALUES (?,?)').run(
      'bare',
      'Bare',
    );
    const query = new CompanyListQuery(db);
    expect((await query.list({ ...base, view: 'reviewed' })).items).toHaveLength(3);
    // x5 (empty page) and aksioma (unparsed) need a human; orion works.
    expect((await query.list({ ...base, view: 'problem' })).items.map((i) => i.companyKey)).toEqual(
      ['aksioma-soft', 'x5-group'],
    );
    expect(await query.freshness()).toMatchObject({ reviewed: 3, problem: 2, pending: 0 });
  });

  it('shows a status per source with vacancies, and none where there is no link', async () => {
    const page = await new CompanyListQuery(seeded()).list({ ...base });
    const orion = page.items.find((i) => i.companyKey === 'orion');
    expect(orion?.sources.ats).toEqual({ code: 'working', vacancies: 3 });
    expect(orion?.sources.site).toEqual({ code: null, vacancies: 0 });
    expect(orion?.sources.hh.code).toBeNull();
    expect(orion?.sources.linkedin.code).toBeNull();
  });

  it('combines source filters: all pairs must hold', async () => {
    expect(await keysOf({ source: ['site:unparsed'] })).toEqual(['aksioma-soft']);
    expect(await keysOf({ source: ['site:problem'] })).toEqual(['aksioma-soft', 'x5-group']);
    expect(await keysOf({ source: ['ats:none', 'site:empty'] })).toEqual(['x5-group']);
    expect(await keysOf({ source: ['ats:working', 'site:none'] })).toEqual(['orion']);
    expect(await keysOf({ source: ['hh:none', 'ats:problem'] })).toEqual([]);
    expect(await keysOf({ source: ['ats:bogus', 'nonsense'] })).toHaveLength(3);
  });

  it('sorts by a source status, worst first, and back; no link goes last', async () => {
    expect(await keysOf({ sort: 'site' })).toEqual(['aksioma-soft', 'x5-group', 'orion']);
    expect(await keysOf({ sort: 'site_desc' })).toEqual(['orion', 'x5-group', 'aksioma-soft']);
    expect(await keysOf({ sort: 'ats' })).toEqual(['orion', 'aksioma-soft', 'x5-group']);
  });

  it('pages a source sort by cursor without repeating rows', async () => {
    const query = new CompanyListQuery(seeded());
    const first = await query.list({ ...base, sort: 'site', limit: 2 });
    const second = await query.list({ ...base, sort: 'site', limit: 2, cursor: first.nextCursor! });
    expect([...first.items, ...second.items].map((i) => i.companyKey)).toEqual([
      'aksioma-soft',
      'x5-group',
      'orion',
    ]);
  });

  it('finds a company by the address of its link', async () => {
    expect(await keysOf({ q: 'aksioma.ru/careers' })).toEqual(['aksioma-soft']);
  });

  it('uses the status indexes for a source filter and the problem view', () => {
    const db = seeded();
    const plan = (sql: string) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as unknown as { detail: string }[])
        .map((r) => r.detail)
        .join(' | ');
    expect(
      plan(
        'SELECT * FROM company_admin_summary WHERE src_ats = 3 ORDER BY src_ats, company_key LIMIT 51',
      ),
    ).toContain('company_admin_summary_src_ats');
    expect(
      plan(
        'SELECT * FROM company_admin_summary WHERE has_problem = 1 ORDER BY vacancies DESC, company_key LIMIT 51',
      ),
    ).toContain('company_admin_summary_problem');
  });

  it('adds the new columns to a summary table of the older release and flags rows not yet recomputed', async () => {
    const db = adminTestDb();
    db.exec(`CREATE TABLE company_admin_summary (company_key TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL,
      aliases TEXT NOT NULL DEFAULT '', search_text TEXT NOT NULL, vacancies INTEGER NOT NULL DEFAULT 0,
      demand INTEGER NOT NULL DEFAULT 0, link_types TEXT NOT NULL DEFAULT ',', link_states TEXT NOT NULL DEFAULT ',',
      ats_providers TEXT NOT NULL DEFAULT ',', worst_state TEXT, best_state TEXT, empty_fields TEXT NOT NULL DEFAULT ',',
      suspicious TEXT NOT NULL DEFAULT ',', is_duplicate INTEGER NOT NULL DEFAULT 0, added_by TEXT NOT NULL DEFAULT ',auto,',
      last_checked_at INTEGER, computed_at INTEGER NOT NULL) STRICT;
      INSERT INTO company_admin_summary (company_key, name, name_key, search_text, link_types, link_states, computed_at)
      VALUES ('old', 'Old', 'old', 'old', ',ats,', ',ats:working,', 1);`);
    const query = new CompanyListQuery(db);
    const page = await query.list({ ...base });
    expect(page.items[0]?.sources.ats).toEqual({ code: 'working', vacancies: null });
    expect((await query.freshness()).pending).toBe(1);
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
