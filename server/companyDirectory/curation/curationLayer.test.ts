import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { COMPANY_DIRECTORY_MIGRATION } from '../../data/companyDirectorySchema';
import { SqliteCompanyDirectoryRepository } from '../../data/sqliteCompanyDirectoryRepository';
import { importRepoChunk, parseRepoBoards } from '../freehire/freehireRepoImport';
import { importCompany, loadDirectoryIndex } from '../freehire/freehireImport';
import { LinkedinOrgStore } from '../linkedinOrg/linkedinOrgStore';
import {
  resolveCompanyFromAggregator,
  updateCompanySiteFromAggregator,
} from '../placement/aggregatorCompanyResolve';
import { adoptBoardCompany } from '../placement/directoryFromBoards';
import { recordCompanyPlacements } from '../placement/placementWriter';
import { PLACEMENT_TABLES } from '../placement/placementSchema';
import { CareersPrune } from '../siteDiscovery/careersPrune';
import { writeDiscovery } from '../siteDiscovery/siteDiscovery';
import { applyCurationLayer } from './curationSchema';

const NOW = new Date('2026-12-02T10:00:00Z');

function db(): DatabaseSync {
  const d = new DatabaseSync(':memory:');
  d.exec(COMPANY_DIRECTORY_MIGRATION);
  d.exec('ALTER TABLE company_directory ADD COLUMN evidence TEXT');
  d.exec(PLACEMENT_TABLES);
  applyCurationLayer(d);
  d.prepare(
    `INSERT INTO company_directory (company_key, company_name, website_url, careers_url, linkedin_url, source_type, created_at, updated_at)
     VALUES ('acme', 'Acme Inc.', NULL, 'https://acme.com/jobs', NULL, 'corporate_portal', '2026-11-09', '2026-11-09')`,
  ).run();
  return d;
}

function override(d: DatabaseSync, field: string, value: string | null): void {
  d.prepare(
    `INSERT INTO company_field_override (company_key, field, value, actor, created_at) VALUES ('acme', ?, ?, 'admin', 1)`,
  ).run(field, value);
}

const field = (d: DatabaseSync, column: string): unknown =>
  (
    d.prepare(`SELECT ${column} AS v FROM company_directory WHERE company_key = 'acme'`).get() as {
      v: unknown;
    }
  ).v;

describe('B817 edit layer beats every writer', () => {
  it('upsertCompany and upsertBatch keep the edited name and cleared field', () => {
    const d = db();
    override(d, 'company_name', 'Orion Global Solutions');
    override(d, 'careers_url', null);
    const repo = new SqliteCompanyDirectoryRepository(d);
    const record = {
      ...repo.getCompany('acme')!,
      companyName: '12jlkfsk',
      careersUrl: 'https://x.test/c',
    };
    repo.upsertCompany(record);
    expect(field(d, 'company_name')).toBe('Orion Global Solutions');
    expect(field(d, 'careers_url')).toBeNull();
    repo.upsertBatch([{ ...record, companyName: 'Other' }]);
    expect(field(d, 'company_name')).toBe('Orion Global Solutions');
    expect(field(d, 'website_url')).toBeNull();
  });

  it('sync_remote style upsert (raw SQL ON CONFLICT) is overruled, and a prune delete is ignored', () => {
    const d = db();
    override(d, 'company_name', 'Orion');
    d.prepare(
      `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at)
       VALUES ('acme', 'Slug', 'ats_direct', 'x', 'x') ON CONFLICT(company_key) DO UPDATE SET company_name = excluded.company_name`,
    ).run();
    expect(field(d, 'company_name')).toBe('Orion');
    d.prepare("DELETE FROM company_directory WHERE company_key = 'acme'").run();
    expect(field(d, 'company_name')).toBe('Orion');
  });

  it('INSERT OR REPLACE of the row restores the edit', () => {
    const d = db();
    override(d, 'company_name', 'Orion');
    d.prepare(
      `INSERT OR REPLACE INTO company_directory (company_key, company_name, source_type, created_at, updated_at)
       VALUES ('acme', 'Slug', 'ats_direct', 'x', 'x')`,
    ).run();
    expect(field(d, 'company_name')).toBe('Orion');
  });

  it('freehire repo import and freehire API import', async () => {
    const d = db();
    override(d, 'company_name', 'Orion');
    override(d, 'website_url', null);
    importRepoChunk(d, parseRepoBoards('greenhouse\tacme\tAcme Inc.'), 0, 10, NOW);
    await importCompany(
      d,
      loadDirectoryIndex(d),
      { slug: 'acme', name: 'Acme Inc.', website: 'https://acme.com', jobs: [] } as never,
      async () => 3,
      NOW,
    );
    expect(field(d, 'company_name')).toBe('Orion');
    expect(field(d, 'website_url')).toBeNull();
  });

  it('aggregator resolve and site update', () => {
    const d = db();
    override(d, 'website_url', null);
    updateCompanySiteFromAggregator(d, 'acme', 'https://acme.com', NOW.getTime());
    resolveCompanyFromAggregator(
      d,
      { company: 'Acme', site: 'https://acme.com', sourceId: 'hh' } as never,
      NOW.getTime(),
    );
    expect(field(d, 'website_url')).toBeNull();
  });

  it('site discovery write and careers prune keep an edited careers page', () => {
    const d = db();
    override(d, 'careers_url', 'https://acme.com/jobs');
    writeDiscovery(
      d,
      { companyKey: 'acme', careersUrl: 'https://acme.com/other', evidence: {} },
      NOW.toISOString(),
    );
    expect(field(d, 'careers_url')).toBe('https://acme.com/jobs');
    d.exec(`CREATE TABLE vacancy_source_state (source_id TEXT PRIMARY KEY, last_status TEXT, last_error_message TEXT,
      items_found_total INTEGER, observations TEXT)`);
    d.prepare(
      `INSERT INTO vacancy_source_state VALUES ('src-company-site-acme', 'error', 'vacancy_source_unreachable: 403', 0, ?)`,
    ).run(
      JSON.stringify({
        firstReadingAt: '2026-11-01T00:00:00Z',
        lastNonEmptyReadingAt: null,
        windowReadings: 5,
        consecutiveEmptyReadings: 0,
        census: null,
      }),
    );
    new CareersPrune(d, { now: () => NOW.getTime() }).step();
    expect(field(d, 'careers_url')).toBe('https://acme.com/jobs');
  });

  it('LinkedIn org resolution keeps an edited id', () => {
    const d = db();
    override(d, 'linkedin_org_id', null);
    const store = new LinkedinOrgStore(d);
    store.record(
      'acme',
      { status: 'resolved', reason: 'ok', slug: 'acme', orgId: '123' } as never,
      NOW,
    );
    expect(field(d, 'linkedin_org_id')).toBeNull();
  });

  it('a key re-created by board adoption gets the edit before anyone reads it', () => {
    const d = db();
    d.prepare(
      `INSERT INTO company_field_override (company_key, field, value, actor, created_at) VALUES ('boardco', 'company_name', 'Orion', 'admin', 1)`,
    ).run();
    adoptBoardCompany(
      d,
      { sourceId: 'src-company-site-boardco', slug: 'boardco', type: 'employer_site' } as never,
      NOW.toISOString(),
      'Slug',
    );
    const row = d
      .prepare("SELECT company_name AS n FROM company_directory WHERE company_key LIKE 'boardco%'")
      .get() as { n: string } | undefined;
    expect(row === undefined || row.n === 'Orion').toBe(true);
  });
});

describe('B817 rejected links are not recreated', () => {
  const reject = (d: DatabaseSync, url: string, provider = '', slug = ''): void => {
    d.prepare(
      `INSERT INTO company_link_rejection (company_key, url_key, provider, slug, actor, created_at) VALUES ('acme', ?, ?, ?, 'admin', 1)`,
    ).run(url, provider, slug);
  };
  const count = (d: DatabaseSync): number =>
    (d.prepare('SELECT COUNT(*) AS n FROM company_placement').get() as { n: number }).n;

  it('a rejected site placement is not written by placement writer, a rejected board neither', () => {
    const d = db();
    reject(d, 'https://acme.com/jobs');
    reject(d, '', 'greenhouse', 'acme');
    recordCompanyPlacements(
      d,
      'acme',
      {
        boards: [{ provider: 'greenhouse', slug: 'acme' }],
        siteUrl: 'https://acme.com/jobs/',
        discoveredBy: 'freehire',
      },
      1,
    );
    expect(count(d)).toBe(0);
    recordCompanyPlacements(
      d,
      'acme',
      { boards: [{ provider: 'lever', slug: 'acme' }], discoveredBy: 'freehire' },
      1,
    );
    expect(count(d)).toBe(1);
  });
});

describe('B817 scripts/company_directory/sync_remote.cjs', () => {
  it('does not overwrite or prune an edited company', () => {
    const dir = mkdtempSync(join(tmpdir(), 'b817-'));
    const file = join(dir, 'db.sqlite');
    const d = new DatabaseSync(file);
    d.exec(COMPANY_DIRECTORY_MIGRATION);
    d.exec('ALTER TABLE company_directory ADD COLUMN evidence TEXT');
    applyCurationLayer(d);
    d.prepare(
      `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at) VALUES ('acme', 'Orion', 'ats_direct', 'x', 'x')`,
    ).run();
    d.prepare(
      `INSERT INTO company_field_override (company_key, field, value, actor, created_at) VALUES ('acme', 'company_name', 'Orion', 'admin', 1)`,
    ).run();
    d.close();
    const row = {
      companyKey: 'acme',
      companyName: 'slug',
      sourceType: 'ats_direct',
      createdAt: 'x',
      updatedAt: 'y',
    };
    const run = spawnSync(process.execPath, ['scripts/company_directory/sync_remote.cjs'], {
      input: `${JSON.stringify(row)}\n`,
      env: { ...process.env, DB: file, PRUNE: '1' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    const after = new DatabaseSync(file);
    const result = after
      .prepare("SELECT company_name AS n FROM company_directory WHERE company_key = 'acme'")
      .get() as { n: string };
    after.close();
    rmSync(dir, { recursive: true, force: true });
    expect(result.n).toBe('Orion');
  });
});

describe('B817 other names find the company', () => {
  it('a re-import under the old name matches the renamed company instead of adding a duplicate', () => {
    const d = db();
    d.prepare(
      `INSERT INTO company_alias (alias_key, company_key, alias, origin, created_at) VALUES ('old-name', 'acme', 'Old Name Ltd', 'rename', 1)`,
    ).run();
    expect(loadDirectoryIndex(d).byName.get('old-name')).toBe('acme');
    const totals = importRepoChunk(d, parseRepoBoards('lever\told-name\tOld Name Ltd'), 0, 10, NOW);
    expect(totals).toMatchObject({ added: 0, matched: 1 });
  });
});
