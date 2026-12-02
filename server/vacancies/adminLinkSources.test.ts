import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { COMPANY_DIRECTORY_MIGRATION } from '../data/companyDirectorySchema';
import { detectLink } from '../companyDirectory/curation/adminUrl';
import { CompanyCuration } from '../companyDirectory/curation/companyCuration';
import { curationQueues } from '../companyDirectory/curation/curationQueues';
import type { NewLink } from '../companyDirectory/curation/linkEdits';
import { PLACEMENT_TABLES } from '../companyDirectory/placement/placementSchema';
import { VACANCY_POOL_INDEX_TABLE } from '../data/sqliteSchema';
import { readAdminRequestedSource, readAdminSources } from './adminLinkSources';
import { holdSwitchedOff } from './composeVacancyEngine';
import { SwitchedOffCache, readSwitchedOffSources } from './switchedOffSources';

const ACTOR = { id: 'u', name: 'admin' };
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fixture(): { path: string; db: DatabaseSync; curation: CompanyCuration } {
  const dir = mkdtempSync(join(tmpdir(), 'b817-queue-'));
  dirs.push(dir);
  const path = join(dir, 'app.db');
  const db = new DatabaseSync(path);
  db.exec(COMPANY_DIRECTORY_MIGRATION);
  db.exec('ALTER TABLE company_directory ADD COLUMN evidence TEXT');
  db.exec(PLACEMENT_TABLES);
  db.exec(VACANCY_POOL_INDEX_TABLE);
  db.exec(`CREATE TABLE vacancy_source_state (source_id TEXT PRIMARY KEY, last_sync_at TEXT, last_status TEXT, last_error_message TEXT,
    items_found_total INTEGER NOT NULL DEFAULT 0, items_active_total INTEGER NOT NULL DEFAULT 0, observations TEXT,
    sync_requested_at TEXT, sync_started_at TEXT)`);
  db.prepare(
    `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at) VALUES ('acme', 'Acme', 'ats_direct', 'x', 'x')`,
  ).run();
  return {
    path,
    db,
    curation: new CompanyCuration(
      db,
      curationQueues(db, { now: () => Date.parse('2026-12-02T10:00:00Z') }),
      () => 1,
    ),
  };
}
const link = (type: NewLink['type'], url: string): NewLink => ({
  type,
  url,
  detected: detectLink(new URL(url)),
  polled: true,
  comment: null,
});
const requested = (db: DatabaseSync): unknown[] =>
  db.prepare('SELECT source_id, sync_requested_at FROM vacancy_source_state').all();

describe('B817 queue for admin links', () => {
  it('queues a new link for the next pass and the worker loads it without a restart', () => {
    const { path, db, curation } = fixture();
    const site = curation.addLink('acme', link('site', 'https://acme.com/careers'), ACTOR);
    const ats = curation.addLink('acme', link('ats', 'https://boards.greenhouse.io/acme'), ACTOR);
    expect(requested(db)).toHaveLength(2);
    const loadedSite = readAdminRequestedSource(path, site.sourceId as string);
    expect(loadedSite).toMatchObject({
      id: site.sourceId,
      name: 'Acme',
      targetUrl: 'https://acme.com/careers',
      companyKey: 'acme',
      enabled: true,
    });
    expect(readAdminRequestedSource(path, ats.sourceId as string)).toMatchObject({
      id: 'ats-greenhouse-acme',
      name: 'Acme',
    });
    expect(
      readAdminSources(db)
        .map((s) => s.id)
        .sort(),
    ).toEqual(['ats-greenhouse-acme', site.sourceId]);
  });

  it('does not load a switched-off link, a hidden company, or an unknown id', () => {
    const { path, db, curation } = fixture();
    const site = curation.addLink('acme', link('site', 'https://acme.com/careers'), ACTOR);
    curation.setLink('acme', site.placementId, { polled: false }, ACTOR);
    expect(readAdminRequestedSource(path, site.sourceId as string)).toBeUndefined();
    curation.setLink('acme', site.placementId, { polled: true }, ACTOR);
    expect(readAdminRequestedSource(path, site.sourceId as string)).toBeDefined();
    curation.editFields('acme', { status: 'hidden' }, ACTOR);
    expect(readAdminRequestedSource(path, site.sourceId as string)).toBeUndefined();
    expect(readAdminRequestedSource(path, 'src-company-site-acme')).toBeUndefined();
    expect(readAdminSources(db)).toHaveLength(0);
  });

  it('a switched-off source is held in the worker, whatever put it off', () => {
    const { path, db, curation } = fixture();
    const site = curation.addLink('acme', link('site', 'https://acme.com/careers'), ACTOR);
    curation.setLink('acme', site.placementId, { polled: false }, ACTOR);
    curation.setSourceSwitch('src-fh-x5', false, ACTOR);
    db.prepare(
      `INSERT INTO company_directory (company_key, company_name, source_type, status, created_at, updated_at) VALUES ('gone', 'Gone', 'x', 'hidden', 'x', 'x')`,
    ).run();
    const off = readSwitchedOffSources(path);
    expect([...off].sort()).toEqual(
      [site.sourceId, 'src-company-li-gone', 'src-company-site-gone', 'src-fh-x5'].sort(),
    );
    let at = 0;
    const cache = new SwitchedOffCache(
      () => readSwitchedOffSources(path),
      () => at,
    );
    const hold = holdSwitchedOff(() => false, cache);
    expect(hold({ id: 'src-fh-x5' } as never)).toBe(true);
    curation.setSourceSwitch('src-fh-x5', true, ACTOR);
    expect(hold({ id: 'src-fh-x5' } as never)).toBe(true);
    at = 31_000;
    expect(hold({ id: 'src-fh-x5' } as never)).toBe(false);
  });
});
