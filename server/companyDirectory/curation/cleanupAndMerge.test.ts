import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { SqliteCandidateAutomationRepository } from '../../candidate/sqliteCandidateAutomationRepository';
import { SqliteCandidateCompanyWantsRepository } from '../../data/sqliteCandidateCompanyWantsRepository';
import { candidateCompanyKey } from '../../domain/candidateCompanies';
import { adminTestDb } from '../adminCompanies/adminTestDb';
import { AUTO_ACTOR, applySafe, scanNames } from './cleanupScan';
import { decideProposals, listProposals, refreshProposals } from './cleanupProposals';
import { CompanyCuration } from './companyCuration';
import { curationQueues } from './curationQueues';

const KEY = Buffer.alloc(32, 9);
const ADMIN = { id: 'u1', name: 'admin' };
const NOW = Date.parse('2026-12-02T10:00:00Z');

let db: DatabaseSync;
let curation: CompanyCuration;

const dir = (key: string, name: string, extra = ''): void => {
  db.prepare(
    `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at${extra ? ', status' : ''})
     VALUES (?, ?, 'ats_direct', 'x', 'x'${extra ? ', ?' : ''})`,
  ).run(...(extra ? [key, name, extra] : [key, name]));
};

const nameOf = (key: string): string =>
  (
    db
      .prepare('SELECT company_name AS n FROM company_directory WHERE company_key = ?')
      .get(key) as { n: string }
  ).n;

beforeEach(() => {
  db = adminTestDb();
  db.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY); INSERT INTO candidates VALUES ('c1');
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
});

describe('name scan', () => {
  it('reports safe changes without writing anything', () => {
    dir('axioma', '«Аксиома-Софт» Careers');
    dir('fine', 'Fine Co');
    const before = db.prepare('SELECT count(*) AS n FROM company_edit_log').get();
    const page = scanNames(db, { afterKey: '', limit: 50 });
    expect(page.items).toEqual([
      expect.objectContaining({ companyKey: 'axioma', after: 'Аксиома-Софт', kind: 'safe' }),
    ]);
    expect(db.prepare('SELECT count(*) AS n FROM company_edit_log').get()).toEqual(before);
    expect(nameOf('axioma')).toBe('«Аксиома-Софт» Careers');
  });

  it('takes a slug name from vacancies only when they agree', () => {
    dir('12jlkfsk', '12jlkfsk');
    dir('9zzz-1', '9zzz-1');
    db.exec(`INSERT INTO company_placement (placement_id, company_key, type, source_id, priority, discovered_by, updated_at)
      VALUES ('p1','12jlkfsk','ats','src-a',1,'t',1), ('p2','9zzz-1','ats','src-b',1,'t',1)`);
    for (let i = 0; i < 3; i += 1)
      db.prepare('INSERT INTO vacancy_pool VALUES (?, ?, ?)').run(
        `a${i}`,
        'src-a',
        '{"company":"Orion Global Solutions"}',
      );
    db.prepare('INSERT INTO vacancy_pool VALUES (?, ?, ?)').run(
      'b1',
      'src-b',
      '{"company":"Alpha"}',
    );
    db.prepare('INSERT INTO vacancy_pool VALUES (?, ?, ?)').run(
      'b2',
      'src-b',
      '{"company":"Beta"}',
    );
    const byKey = new Map(
      scanNames(db, { afterKey: '', limit: 50 }).items.map((i) => [i.companyKey, i]),
    );
    expect(byKey.get('12jlkfsk')).toMatchObject({
      kind: 'slug_agree',
      after: 'Orion Global Solutions',
    });
    expect(byKey.get('9zzz-1')).toMatchObject({ kind: 'slug_conflict' });
  });

  it('skips names an administrator edited by hand, and hidden companies', () => {
    dir('a', 'Acme Careers');
    dir('b', 'Beta Careers');
    dir('c', 'Gamma Careers', 'hidden');
    curation.editFields('a', { name: 'Acme Careers' }, ADMIN);
    const keys = scanNames(db, { afterKey: '', limit: 50 }).items.map((i) => i.companyKey);
    expect(keys).toEqual(['b']);
  });
});

describe('safe apply', () => {
  it('writes through the edit layer, moves «Хочу», is reversible and not repeated', () => {
    dir('axioma', 'Аксиома-Софт Careers');
    const wants = new SqliteCandidateCompanyWantsRepository(db, KEY);
    wants.setWanted('c1', candidateCompanyKey('Аксиома-Софт Careers'), 'Аксиома-Софт Careers');
    const result = applySafe(db, curation, { afterKey: '', limit: 50 });
    expect(result).toMatchObject({ applied: 1, failed: 0 });
    expect(nameOf('axioma')).toBe('Аксиома-Софт');
    expect(wants.get('c1', candidateCompanyKey('Аксиома-Софт'))).not.toBeNull();
    expect(applySafe(db, curation, { afterKey: '', limit: 50 }).applied).toBe(0);
    const edit = db
      .prepare("SELECT edit_id, actor FROM company_edit_log WHERE field = 'company_name'")
      .get() as { edit_id: number; actor: string };
    expect(edit.actor).toBe(AUTO_ACTOR.name);
    curation.revert('axioma', edit.edit_id, ADMIN);
    expect(nameOf('axioma')).toBe('Аксиома-Софт Careers');
    expect(wants.get('c1', candidateCompanyKey('Аксиома-Софт Careers'))).not.toBeNull();
  });

  it('does not change a company edited by hand again, even when the importer rewrites it', () => {
    dir('a', 'Acme Careers');
    curation.editFields('a', { name: 'Acme Careers' }, ADMIN);
    expect(applySafe(db, curation, { afterKey: '', limit: 50 }).applied).toBe(0);
    db.prepare("UPDATE company_directory SET company_name = 'Other' WHERE company_key = 'a'").run();
    expect(nameOf('a')).toBe('Acme Careers');
  });
});

describe('what the clean-up only offers', () => {
  const kinds = () =>
    scanNames(db, { afterKey: '', limit: 50 }).items.map((i) => [i.companyKey, i.kind]);

  it('does not apply a short or colliding result by itself', () => {
    dir('fis', 'FIS Careers');
    dir('fis-real', 'FIS Group');
    dir('acme-big', 'Acme Corp');
    dir('acme', 'Acme Corp Careers');
    db.exec(`CREATE TABLE company_admin_summary (company_key TEXT PRIMARY KEY, name TEXT, name_key TEXT, vacancies INTEGER, demand INTEGER, is_duplicate INTEGER);
      INSERT INTO company_admin_summary VALUES ('acme-big','Acme Corp','acme',9,0,0);`);
    expect(kinds()).toEqual([
      ['acme', 'collision'],
      ['fis', 'short'],
    ]);
    expect(applySafe(db, curation, { afterKey: '', limit: 50 }).applied).toBe(0);
    expect(nameOf('fis')).toBe('FIS Careers');
  });

  it('offers a held tail and a hanging quote as renames, and the legal form as its own kind', () => {
    dir('job', 'Find My New Job');
    dir('senko', "'SENKO' D.O.O.");
    dir('bieker', '.bieker AG');
    refreshProposals(db, '', NOW);
    const page = listProposals(db, { offset: 0, limit: 50 });
    expect(page.items.map((i) => [i.companyKey, i.kind, i.after])).toEqual([
      ['bieker', 'legal', 'bieker'],
      ['job', 'rename', 'Find My New'],
      ['senko', 'rename', 'SENKO D.O.O.'],
    ]);
    expect(nameOf('job')).toBe('Find My New Job');
  });

  it('accepts the legal-form proposal after the safe fix already ran', () => {
    dir('bieker', '.bieker AG');
    refreshProposals(db, '', NOW);
    expect(applySafe(db, curation, { afterKey: '', limit: 50 }).applied).toBe(1);
    expect(nameOf('bieker')).toBe('bieker AG');
    const legal = listProposals(db, { offset: 0, limit: 50 }).items[0];
    expect(decideProposals(db, curation, [legal!.id], 'accept', ADMIN, NOW)[0].outcome).toBe(
      'accepted',
    );
    expect(nameOf('bieker')).toBe('bieker');
  });

  it('proposes a capitalised slug name instead of applying a lowercase one', () => {
    dir('12jlkfsk', '12jlkfsk');
    db.prepare(
      "INSERT INTO company_placement (placement_id, company_key, type, provider, slug, priority, source_id, discovered_by, updated_at) VALUES ('ats:greenhouse:12jlkfsk','12jlkfsk','ats','greenhouse','12jlkfsk',2,'ats-greenhouse-12jlkfsk','source',1)",
    ).run();
    for (let i = 0; i < 3; i += 1)
      db.prepare('INSERT INTO vacancy_pool VALUES (?,?,?)').run(
        `v${i}`,
        'ats-greenhouse-12jlkfsk',
        JSON.stringify({ company: 'orion global solutions' }),
      );
    expect(scanNames(db, { afterKey: '', limit: 5 }).items[0]).toMatchObject({
      kind: 'slug_cased',
      after: 'Orion Global Solutions',
      note: 'lowercase',
    });
    expect(applySafe(db, curation, { afterKey: '', limit: 50 }).applied).toBe(0);
  });
});

describe('proposals', () => {
  it('offers duplicates and groups, remembers a rejection, applies an accept', () => {
    dir('x5', 'Пятерочка');
    dir('big', 'Acme Corp');
    dir('small', 'ACME corp.');
    db.exec(`CREATE TABLE IF NOT EXISTS company_admin_summary (company_key TEXT PRIMARY KEY, name TEXT, name_key TEXT, vacancies INTEGER, demand INTEGER, is_duplicate INTEGER);
      INSERT INTO company_admin_summary VALUES ('big','Acme Corp','acme',10,0,1), ('small','ACME corp.','acme',1,0,1);`);
    refreshProposals(db, '', NOW);
    const page = listProposals(db, { offset: 0, limit: 50 });
    expect(page.counts).toMatchObject({ merge: 1, group: 1 });
    const merge = page.items.find((p) => p.kind === 'merge');
    const group = page.items.find((p) => p.kind === 'group');
    expect(merge).toMatchObject({ companyKey: 'small', targetKey: 'big' });
    const results = decideProposals(db, curation, [group!.id], 'accept', ADMIN, NOW);
    expect(results[0].outcome).toBe('accepted');
    expect(nameOf('x5')).toBe('X5');
    expect(
      db.prepare("SELECT origin FROM company_alias WHERE company_key = 'x5' ORDER BY alias").all(),
    ).toHaveLength(3);
    decideProposals(db, curation, [merge!.id], 'reject', ADMIN, NOW);
    refreshProposals(db, '', NOW);
    expect(listProposals(db, { offset: 0, limit: 50 }).items).toHaveLength(0);
  });
});

describe('group X5', () => {
  it('links the brands that live as separate companies under the group on accept', () => {
    dir('x5', 'Пятерочка');
    dir('perekrestok', 'Перекресток');
    dir('piaterochka', 'Пятерочка');
    refreshProposals(db, '', NOW);
    const group = listProposals(db, { kind: 'group', offset: 0, limit: 5 }).items[0];
    expect(group?.detail.children).toEqual(['perekrestok']);
    expect(decideProposals(db, curation, [group!.id], 'accept', ADMIN, NOW)[0].outcome).toBe(
      'accepted',
    );
    expect(nameOf('x5')).toBe('X5');
    expect(
      db.prepare("SELECT parent_key FROM company_parent WHERE company_key = 'perekrestok'").get(),
    ).toEqual({ parent_key: 'x5' });
  });

  it('still offers to link a brand when the group is already named X5', () => {
    dir('x5', 'X5');
    dir('perekrestok', 'Перекресток');
    refreshProposals(db, '', NOW);
    const group = listProposals(db, { kind: 'group', offset: 0, limit: 5 }).items[0];
    expect(group).toBeDefined();
    expect(decideProposals(db, curation, [group!.id], 'accept', ADMIN, NOW)[0].outcome).toBe(
      'accepted',
    );
    expect(
      db.prepare("SELECT parent_key FROM company_parent WHERE company_key = 'perekrestok'").get(),
    ).toEqual({ parent_key: 'x5' });
  });
});

describe('merge', () => {
  it('moves links, other names and candidate data, then undoes it', () => {
    dir('big', 'Acme Corp');
    dir('small', 'Acme Corporation');
    db.exec(`INSERT INTO company_placement (placement_id, company_key, type, source_id, priority, discovered_by, updated_at)
      VALUES ('p1','small','ats','src-s',1,'t',1)`);
    const wants = new SqliteCandidateCompanyWantsRepository(db, KEY);
    wants.setWanted('c1', candidateCompanyKey('Acme Corporation'), 'Acme Corporation');
    wants.setNextStep('c1', candidateCompanyKey('Acme Corporation'), 'письмо', '2026-12-10');
    const { editId } = curation.merge('small', 'big', ADMIN);
    expect(
      db.prepare("SELECT company_key FROM company_placement WHERE placement_id='p1'").get(),
    ).toEqual({ company_key: 'big' });
    expect(
      db.prepare("SELECT status FROM company_directory WHERE company_key='small'").get(),
    ).toEqual({ status: 'hidden' });
    expect(wants.get('c1', candidateCompanyKey('Acme Corp'))).toMatchObject({ nextStep: 'письмо' });
    expect(
      db.prepare("SELECT company_key FROM company_alias WHERE alias = 'Acme Corporation'").get(),
    ).toEqual({ company_key: 'big' });
    expect(() => curation.merge('small', 'big', ADMIN)).toThrow();

    curation.revert('big', editId, ADMIN);
    expect(
      db.prepare("SELECT company_key FROM company_placement WHERE placement_id='p1'").get(),
    ).toEqual({ company_key: 'small' });
    expect(
      db.prepare("SELECT status FROM company_directory WHERE company_key='small'").get(),
    ).toEqual({ status: 'active' });
    expect(wants.get('c1', candidateCompanyKey('Acme Corporation'))).toMatchObject({
      nextStep: 'письмо',
    });
    expect(
      db.prepare("SELECT count(*) AS n FROM company_alias WHERE alias = 'Acme Corporation'").get(),
    ).toEqual({ n: 0 });
  });

  it('refuses to merge a company into itself', () => {
    dir('a', 'A Co');
    expect(() => curation.merge('a', 'a', ADMIN)).toThrow();
  });
});
