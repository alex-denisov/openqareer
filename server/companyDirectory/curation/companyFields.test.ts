import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { COMPANY_DIRECTORY_MIGRATION } from '../../data/companyDirectorySchema';
import { PLACEMENT_TABLES } from '../placement/placementSchema';
import { editCompanyFields, revertFieldEdit, CurationError } from './companyFields';
import { applyCurationLayer } from './curationSchema';

const ACTOR = { id: 'u1', name: 'admin' };

function db(): DatabaseSync {
  const d = new DatabaseSync(':memory:');
  d.exec(COMPANY_DIRECTORY_MIGRATION);
  d.exec('ALTER TABLE company_directory ADD COLUMN evidence TEXT');
  d.exec(PLACEMENT_TABLES);
  applyCurationLayer(d);
  const add = d.prepare(
    `INSERT INTO company_directory (company_key, company_name, industry, source_type, created_at, updated_at) VALUES (?, ?, ?, 'ats_direct', 'x', 'x')`,
  );
  add.run('12jlkfsk', '12jlkfsk', 'IT');
  add.run('x5-group', 'X5 Group', null);
  return d;
}
const name = (d: DatabaseSync, k = '12jlkfsk'): string =>
  (
    d.prepare('SELECT company_name AS n FROM company_directory WHERE company_key = ?').get(k) as {
      n: string;
    }
  ).n;

describe('B817 company field edits', () => {
  it('renames, keeps the old name as an alias and survives an import', () => {
    const d = db();
    const changes = editCompanyFields(
      d,
      '12jlkfsk',
      { name: 'Orion Global Solutions' },
      ACTOR,
      1000,
    );
    expect(changes.map((c) => c.field)).toEqual(['company_name', 'alias']);
    d.prepare(
      `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at) VALUES ('12jlkfsk','12jlkfsk','ats_direct','x','y') ON CONFLICT(company_key) DO UPDATE SET company_name = excluded.company_name`,
    ).run();
    expect(name(d)).toBe('Orion Global Solutions');
    expect(d.prepare('SELECT alias FROM company_alias').all()).toEqual([{ alias: '12jlkfsk' }]);
  });

  it('reports a rename to the hook and does nothing when the value is the same', () => {
    const d = db();
    const seen: string[] = [];
    editCompanyFields(d, '12jlkfsk', { name: 'Orion' }, ACTOR, 1, (c) =>
      seen.push(`${c.before}>${c.after}`),
    );
    expect(seen).toEqual(['12jlkfsk>Orion']);
    expect(editCompanyFields(d, '12jlkfsk', { name: 'Orion' }, ACTOR, 2)).toEqual([]);
  });

  it('reverts an edit to the exact previous state and frees the field for imports', () => {
    const d = db();
    const [change] = editCompanyFields(d, '12jlkfsk', { industry: 'Finance' }, ACTOR, 1);
    revertFieldEdit(d, change.editId, ACTOR, 2);
    expect(
      (
        d.prepare("SELECT industry FROM company_directory WHERE company_key='12jlkfsk'").get() as {
          industry: string;
        }
      ).industry,
    ).toBe('IT');
    expect(d.prepare('SELECT COUNT(*) AS n FROM company_field_override').get()).toEqual({ n: 0 });
    expect(() => revertFieldEdit(d, change.editId, ACTOR, 3)).toThrow(CurationError);
  });

  it('refuses to revert an older edit under a newer one', () => {
    const d = db();
    const [a] = editCompanyFields(d, '12jlkfsk', { industry: 'A' }, ACTOR, 1);
    editCompanyFields(d, '12jlkfsk', { industry: 'B' }, ACTOR, 2);
    expect(() => revertFieldEdit(d, a.editId, ACTOR, 3)).toThrow(/более новую/);
  });

  it('sets and clears a parent company, rejecting loops and unknown parents', () => {
    const d = db();
    editCompanyFields(d, '12jlkfsk', { parentKey: 'x5-group' }, ACTOR, 1);
    expect(d.prepare('SELECT parent_key FROM company_parent').all()).toEqual([
      { parent_key: 'x5-group' },
    ]);
    expect(() => editCompanyFields(d, 'x5-group', { parentKey: '12jlkfsk' }, ACTOR, 2)).toThrow(
      /уже ссылается/,
    );
    expect(() => editCompanyFields(d, '12jlkfsk', { parentKey: 'nope' }, ACTOR, 3)).toThrow(
      /не найдена/,
    );
    editCompanyFields(d, '12jlkfsk', { parentKey: null }, ACTOR, 4);
    expect(d.prepare('SELECT COUNT(*) AS n FROM company_parent').get()).toEqual({ n: 0 });
  });

  it('rejects an empty name and an alias owned by another company, rolling back the whole patch', () => {
    const d = db();
    expect(() => editCompanyFields(d, '12jlkfsk', { name: '  ' }, ACTOR, 1)).toThrow(/пустым/);
    editCompanyFields(d, 'x5-group', { aliases: ['Пятерочка'] }, ACTOR, 1);
    expect(() =>
      editCompanyFields(d, '12jlkfsk', { industry: 'Z', aliases: ['Пятерочка'] }, ACTOR, 2),
    ).toThrow(/другой компанией/);
    expect(
      (
        d.prepare("SELECT industry FROM company_directory WHERE company_key='12jlkfsk'").get() as {
          industry: string;
        }
      ).industry,
    ).toBe('IT');
  });

  it('hides and restores a company through the status field', () => {
    const d = db();
    const [c] = editCompanyFields(d, 'x5-group', { status: 'hidden' }, ACTOR, 1);
    expect(
      (
        d.prepare("SELECT status FROM company_directory WHERE company_key='x5-group'").get() as {
          status: string;
        }
      ).status,
    ).toBe('hidden');
    revertFieldEdit(d, c.editId, ACTOR, 2);
    expect(
      (
        d.prepare("SELECT status FROM company_directory WHERE company_key='x5-group'").get() as {
          status: string;
        }
      ).status,
    ).toBe('active');
  });
});
