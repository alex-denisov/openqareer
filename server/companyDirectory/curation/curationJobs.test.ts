import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { COMPANY_DIRECTORY_MIGRATION } from '../../data/companyDirectorySchema';
import { PLACEMENT_TABLES } from '../placement/placementSchema';
import { CompanyCuration } from './companyCuration';
import { CurationJobsTicker, CURATION_TICK_BUDGET_MS } from './curationJobs';
import { curationQueues } from './curationQueues';
import { renameProgress } from './renameApply';
import { visibilityProgress, type VisibilityOps } from './visibilityJobs';

const ACTOR = { id: 'u', name: 'admin' };
const KEY = Buffer.alloc(32, 3);

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(COMPANY_DIRECTORY_MIGRATION);
  db.exec('ALTER TABLE company_directory ADD COLUMN evidence TEXT');
  db.exec(PLACEMENT_TABLES);
  db.exec(`CREATE TABLE vacancy_pool (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, published_at TEXT, stored_at TEXT, payload TEXT NOT NULL, expired_at TEXT);
    CREATE TABLE vacancy_pool_index (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, expired INTEGER NOT NULL DEFAULT 0, url TEXT NOT NULL DEFAULT '', search_text TEXT NOT NULL DEFAULT '');
    CREATE TABLE vacancy_clusters (id TEXT PRIMARY KEY, company TEXT NOT NULL, cluster_json TEXT NOT NULL);
    CREATE TABLE catalog_entries (cluster_id TEXT PRIMARY KEY, company TEXT NOT NULL);`);
  db.prepare(
    `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at) VALUES ('orion', '12jlkfsk', 'ats_direct', 'x', 'x')`,
  ).run();
  db.prepare(
    `INSERT INTO company_placement (placement_id, company_key, type, provider, slug, url, priority, source_id, discovered_by, updated_at)
    VALUES ('ats:greenhouse:orion', 'orion', 'ats', 'greenhouse', 'orion', NULL, 2, 'ats-greenhouse-orion', 'freehire', 1)`,
  ).run();
  const addVacancy = (id: string, source: string, company: string) => {
    db.prepare('INSERT INTO vacancy_pool (id, source_id, payload) VALUES (?, ?, ?)').run(
      id,
      source,
      JSON.stringify({ id, company, title: 'QA' }),
    );
    db.prepare(
      'INSERT INTO vacancy_pool_index (id, source_id, url, search_text) VALUES (?, ?, ?, ?)',
    ).run(id, source, `https://x/${id}`, `qa ${company.toLowerCase()}`);
  };
  for (let i = 0; i < 250; i += 1) addVacancy(`v${i}`, 'ats-greenhouse-orion', '12jlkfsk');
  addVacancy('hh1', 'hh', 'Other Ltd');
  db.prepare(
    `INSERT INTO vacancy_clusters (id, company, cluster_json) VALUES ('c1', '12jlkfsk', ?), ('c2', 'Other Ltd', ?)`,
  ).run(
    JSON.stringify({ canonicalCompany: '12jlkfsk', sources: [{ company: '12jlkfsk' }] }),
    JSON.stringify({ canonicalCompany: 'Other Ltd', sources: [] }),
  );
  db.exec("INSERT INTO catalog_entries VALUES ('c1', '12jlkfsk'), ('c2', 'Other Ltd')");
  const calls = { retired: [] as string[], reinstated: [] as string[] };
  const ops: VisibilityOps = {
    retire: (refs) => {
      for (const r of refs) {
        db.prepare('UPDATE vacancy_pool_index SET expired = 1 WHERE id = ?').run(r.id);
        calls.retired.push(r.id);
      }
      return refs.length;
    },
    reinstate: (ids) => {
      for (const id of ids)
        db.prepare('UPDATE vacancy_pool_index SET expired = 0 WHERE id = ?').run(id);
      calls.reinstated.push(...ids);
      return ids.length;
    },
  };
  const curation = new CompanyCuration(db, curationQueues(db, { encryptionKey: KEY }));
  const ticker = new CurationJobsTicker(db, ops);
  const drain = () => {
    for (let i = 0; i < 400; i += 1) if (!ticker.tick()) break;
  };
  return { db, curation, ticker, drain, calls };
}

describe('B817 rename is applied to collected vacancies in portions', () => {
  it('rewrites the company in pool payload, search text, clusters and catalog, and leaves others', () => {
    const { db, curation, drain } = setup();
    curation.editFields('orion', { name: 'Orion Global Solutions' }, ACTOR);
    expect(renameProgress(db, 'orion')).toMatchObject({ status: 'pending', phase: 'pool' });
    drain();
    expect(renameProgress(db, 'orion')).toMatchObject({ status: 'done', phase: 'done' });
    const names = db
      .prepare(
        "SELECT DISTINCT json_extract(payload, '$.company') AS c FROM vacancy_pool ORDER BY c",
      )
      .all();
    expect(names).toEqual([{ c: 'Orion Global Solutions' }, { c: 'Other Ltd' }]);
    expect(
      (
        db.prepare("SELECT search_text FROM vacancy_pool_index WHERE id = 'v1'").get() as {
          search_text: string;
        }
      ).search_text,
    ).toBe('qa orion global solutions');
    expect(db.prepare("SELECT company FROM vacancy_clusters WHERE id = 'c1'").get()).toEqual({
      company: 'Orion Global Solutions',
    });
    expect(db.prepare('SELECT company FROM catalog_entries ORDER BY cluster_id').all()).toEqual([
      { company: 'Orion Global Solutions' },
      { company: 'Other Ltd' },
    ]);
    expect(
      JSON.parse(
        (
          db.prepare("SELECT cluster_json AS j FROM vacancy_clusters WHERE id = 'c1'").get() as {
            j: string;
          }
        ).j,
      ).sources[0].company,
    ).toBe('Orion Global Solutions');
  });

  it('a tick stays inside its budget and makes progress across ticks', () => {
    const { db, curation, ticker } = setup();
    curation.editFields('orion', { name: 'Orion' }, ACTOR);
    const started = Date.now();
    const first = ticker.tick();
    expect(Date.now() - started).toBeLessThan(CURATION_TICK_BUDGET_MS + 200);
    expect(first?.renamed).toBeGreaterThan(0);
    expect((renameProgress(db, 'orion') as { rowsDone: number }).rowsDone).toBeGreaterThan(0);
  });

  it('reverting the rename applies the old name again', () => {
    const { db, curation, drain } = setup();
    curation.editFields('orion', { name: 'Orion' }, ACTOR);
    drain();
    const editId = (
      db.prepare("SELECT edit_id FROM company_edit_log WHERE field = 'company_name'").get() as {
        edit_id: number;
      }
    ).edit_id;
    curation.revert('orion', editId, ACTOR);
    drain();
    expect(
      db
        .prepare(
          "SELECT DISTINCT json_extract(payload, '$.company') AS c FROM vacancy_pool WHERE source_id = 'ats-greenhouse-orion'",
        )
        .all(),
    ).toEqual([{ c: '12jlkfsk' }]);
  });

  it('a rename without the candidate data key is refused as a whole', () => {
    const { db } = setup();
    const noKey = new CompanyCuration(db, curationQueues(db));
    expect(() => noKey.editFields('orion', { name: 'Orion' }, ACTOR)).toThrow(
      'candidate_migration_unavailable',
    );
    expect(
      (
        db
          .prepare("SELECT company_name AS n FROM company_directory WHERE company_key = 'orion'")
          .get() as { n: string }
      ).n,
    ).toBe('12jlkfsk');
  });
});

describe('B817 vacancies of a removed link and a hidden company leave lists, and return', () => {
  const live = (db: DatabaseSync, source: string) =>
    (
      db
        .prepare('SELECT COUNT(*) AS n FROM vacancy_pool_index WHERE source_id = ? AND expired = 0')
        .get(source) as { n: number }
    ).n;

  it('switching a link off hides its vacancies; switching on shows them', () => {
    const { db, curation, drain } = setup();
    curation.setLink('orion', 'ats:greenhouse:orion', { polled: false }, ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(0);
    expect(visibilityProgress(db, 'orion')).toMatchObject({ open: 0, hiddenTotal: 250 });
    expect(live(db, 'hh')).toBe(1);
    curation.setLink('orion', 'ats:greenhouse:orion', { polled: true }, ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(250);
    expect(visibilityProgress(db, 'orion').hiddenTotal).toBe(0);
  });

  it('removing a link hides, reverting the removal shows', () => {
    const { db, curation, drain } = setup();
    const editId = curation.removeLink('orion', 'ats:greenhouse:orion', ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(0);
    curation.revert('orion', editId, ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(250);
  });

  it('hiding a company hides its boards and the aggregator vacancies linked to it, not other companies', () => {
    const { db, curation, drain } = setup();
    db.exec("INSERT INTO vacancy_company VALUES ('hh1', 'orion', 'exact_name', 1)");
    db.prepare(
      "INSERT INTO vacancy_pool_index (id, source_id, url) VALUES ('hh2', 'hh', 'https://x/hh2')",
    ).run();
    curation.editFields('orion', { status: 'hidden' }, ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(0);
    expect(db.prepare("SELECT expired FROM vacancy_pool_index WHERE id = 'hh1'").get()).toEqual({
      expired: 1,
    });
    expect(db.prepare("SELECT expired FROM vacancy_pool_index WHERE id = 'hh2'").get()).toEqual({
      expired: 0,
    });
    curation.editFields('orion', { status: 'active' }, ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(250);
    expect(db.prepare("SELECT expired FROM vacancy_pool_index WHERE id = 'hh1'").get()).toEqual({
      expired: 0,
    });
  });

  it('a persisted source switch (the old «выключить» button) hides that source', () => {
    const { db, curation, drain } = setup();
    curation.setSourceSwitch('ats-greenhouse-orion', false, ACTOR);
    drain();
    expect(live(db, 'ats-greenhouse-orion')).toBe(0);
  });
});
