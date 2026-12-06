import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { SqliteCandidateAutomationRepository } from '../../candidate/sqliteCandidateAutomationRepository';
import { SqliteCandidateCompanyWantsRepository } from '../../data/sqliteCandidateCompanyWantsRepository';
import { adminTestDb } from '../adminCompanies/adminTestDb';
import {
  applyDecisions,
  applySafeBatches,
  defaultRunOptions,
  refreshAll,
  rollbackCleanup,
  writeBackup,
  writeReport,
} from './cleanupRun';
import { CompanyCuration } from './companyCuration';
import { isPlaceholderName } from './nameCleanup';
import { curationQueues } from './curationQueues';

const KEY = Buffer.alloc(32, 9);
const NOW = Date.parse('2026-12-06T10:00:00Z');
const opts = defaultRunOptions({ portion: 2, pauseMs: 0 });
let db: DatabaseSync;
let curation: CompanyCuration;

const dir = (key: string, name: string): void => {
  db.prepare(
    `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at)
     VALUES (?, ?, 'ats_direct', 'x', 'x')`,
  ).run(key, name);
};
const nameOf = (key: string): string =>
  (
    db
      .prepare('SELECT company_name AS n FROM company_directory WHERE company_key = ?')
      .get(key) as {
      n: string;
    }
  ).n;
const logCount = (): number =>
  Number((db.prepare('SELECT count(*) AS n FROM company_edit_log').get() as { n: number }).n);

beforeEach(() => {
  db = adminTestDb();
  db.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY);
    CREATE TABLE vacancy_pool (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, payload TEXT NOT NULL);`);
  db.exec('DROP TABLE candidate_company_wants');
  new SqliteCandidateCompanyWantsRepository(db, KEY);
  new SqliteCandidateAutomationRepository(db, KEY);
  db.exec(
    'ALTER TABLE company_directory ADD COLUMN source_type TEXT; ALTER TABLE company_directory ADD COLUMN created_at TEXT; ALTER TABLE company_directory ADD COLUMN updated_at TEXT;',
  );
  curation = new CompanyCuration(
    db,
    curationQueues(db, { encryptionKey: KEY, now: () => NOW }),
    () => NOW,
  );
  dir('a', '«Аксиома-Софт» Careers');
  dir('b', 'Acme Careers');
  dir('c', 'Fine Co');
  dir('d', 'Beta Jobs');
});

describe('cleanup run', () => {
  it('report writes a file and changes nothing', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cl-')), 'r.ndjson');
    const before = logCount();
    const result = writeReport(db, file, opts);
    expect(result.total).toBe(3);
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(3);
    expect(logCount()).toBe(before);
    expect(nameOf('a')).toBe('«Аксиома-Софт» Careers');
  });

  it('apply-safe in portions logs each edit and is idempotent', async () => {
    const first = await applySafeBatches(db, curation, opts);
    expect(first).toMatchObject({ applied: 2, failed: 0 });
    expect(nameOf('a')).toBe('Аксиома-Софт');
    expect(nameOf('c')).toBe('Fine Co');
    expect(logCount()).toBe(4);
    const second = await applySafeBatches(db, curation, opts);
    expect(second.applied).toBe(0);
    const file = join(mkdtempSync(join(tmpdir(), 'cl-')), 'r.ndjson');
    expect(writeReport(db, file, opts).counts.safe).toBe(0);
  });

  it('stops on high load and resumes', async () => {
    const r = await applySafeBatches(db, curation, { ...opts, maxLoad: 1, load: () => 5 });
    expect(r).toMatchObject({ applied: 0, stoppedByLoad: true });
  });

  it('keeps hand-edited names', async () => {
    curation.editFields('b', { name: 'Acme Careers Hand' }, { id: 'u', name: 'admin' });
    await applySafeBatches(db, curation, opts);
    expect(nameOf('b')).toBe('Acme Careers Hand');
  });

  it('rollback dry-run lists, real rollback restores names', async () => {
    await applySafeBatches(db, curation, opts);
    const dry = rollbackCleanup(db, curation, { dryRun: true });
    expect(dry).toEqual({ candidates: 4, reverted: 0, blocked: 0 });
    expect(nameOf('a')).toBe('Аксиома-Софт');
    const real = rollbackCleanup(db, curation, { dryRun: false });
    expect(real.reverted).toBe(4);
    expect(nameOf('a')).toBe('«Аксиома-Софт» Careers');
  });

  it('backup dumps names and the layer; proposals and decisions run', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cl-')), 'b.ndjson');
    expect(writeBackup(db, file).company_directory).toBe(4);
    await refreshAll(db, opts, NOW);
    expect(applyDecisions(db, curation, { reject: [], accept: [] }, NOW)).toEqual({});
  });
});

describe('skip keys and placeholders', () => {
  it('leaves skipped keys untouched', async () => {
    const r = await applySafeBatches(db, curation, opts, '', Infinity, new Set(['a']));
    expect(r.applied).toBe(1);
    expect(nameOf('a')).toBe('«Аксиома-Софт» Careers');
  });
  it('a placeholder is never a name', () => {
    expect(isPlaceholderName(' UNAVAILABLE ')).toBe(true);
    expect(isPlaceholderName('Orion')).toBe(false);
  });
});

describe('merge decisions', () => {
  it('merges a decorated duplicate into its target, skips stale evidence, rolls back', () => {
    dir('acme', 'Acme');
    dir('acme-careers', 'Acme Careers');
    const tally = applyDecisions(
      db,
      curation,
      {
        merge: [
          { source: 'acme-careers', target: 'acme', targetName: 'Acme' },
          { source: 'a', target: 'acme', targetName: 'Other' },
        ],
      },
      NOW,
    );
    expect(tally).toEqual({ merged: 1, merge_stale: 1 });
    const status = (key: string): string =>
      (
        db.prepare('SELECT status FROM company_directory WHERE company_key = ?').get(key) as {
          status: string;
        }
      ).status;
    expect(status('acme-careers')).toBe('hidden');
    expect(rollbackCleanup(db, curation, { dryRun: false }).blocked).toBe(0);
    expect(status('acme-careers')).not.toBe('hidden');
  });
});

describe('rename and parent decisions', () => {
  it('apply when the name still matches, skip otherwise', () => {
    dir('grp', 'Group');
    const tally = applyDecisions(
      db,
      curation,
      {
        rename: [
          { key: 'c', from: 'Fine Co', to: 'Fine' },
          { key: 'd', from: 'Wrong', to: 'Nope' },
        ],
        parent: [{ child: 'c', childName: 'Fine', parent: 'grp' }],
      },
      NOW,
    );
    expect(tally).toEqual({ renamed: 1, renamed_stale: 1, parented: 1 });
    expect(nameOf('c')).toBe('Fine');
    expect(nameOf('d')).toBe('Beta Jobs');
  });
});
