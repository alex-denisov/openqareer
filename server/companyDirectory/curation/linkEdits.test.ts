import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { COMPANY_DIRECTORY_MIGRATION } from '../../data/companyDirectorySchema';
import { recordCompanyPlacements } from '../placement/placementWriter';
import { PLACEMENT_TABLES } from '../placement/placementSchema';
import { detectLink } from './adminUrl';
import { CurationError } from './companyFields';
import { applyCurationLayer } from './curationSchema';
import { addLink, removeLink, revertLinkEdit, updateLinkFlags, type NewLink } from './linkEdits';

const ACTOR = { id: 'u1', name: 'admin' };

function db(): DatabaseSync {
  const d = new DatabaseSync(':memory:');
  d.exec(COMPANY_DIRECTORY_MIGRATION);
  d.exec('ALTER TABLE company_directory ADD COLUMN evidence TEXT');
  d.exec(PLACEMENT_TABLES);
  applyCurationLayer(d);
  const add = d.prepare(
    `INSERT INTO company_directory (company_key, company_name, source_type, created_at, updated_at) VALUES (?, ?, 'ats_direct', 'x', 'x')`,
  );
  add.run('acme', 'Acme');
  add.run('other', 'Other');
  return d;
}

const link = (type: NewLink['type'], url: string): NewLink => ({
  type,
  url,
  detected: detectLink(new URL(url)),
  polled: true,
  comment: null,
});
const count = (d: DatabaseSync): number =>
  (d.prepare('SELECT COUNT(*) AS n FROM company_placement').get() as { n: number }).n;

describe('B817 link edits', () => {
  it('adds a site link read by the generic adapter, owned by admin', () => {
    const d = db();
    const ref = addLink(d, 'acme', link('site', 'https://acme.com/careers'), ACTOR, 1);
    expect(ref.sourceId).toMatch(/^src-admin-[0-9a-f]{12}$/);
    expect(
      d
        .prepare('SELECT discovered_by FROM company_placement WHERE placement_id = ?')
        .get(ref.placementId),
    ).toEqual({ discovered_by: 'admin' });
  });

  it('recognises an ATS board and gives it the registry source id', () => {
    const d = db();
    const ref = addLink(d, 'acme', link('ats', 'https://boards.greenhouse.io/Acme'), ACTOR, 1);
    expect(ref).toMatchObject({
      placementId: 'ats:greenhouse:acme',
      sourceId: 'ats-greenhouse-acme',
    });
  });

  it('refuses a board that belongs to another company', () => {
    const d = db();
    addLink(d, 'other', link('ats', 'https://boards.greenhouse.io/acme'), ACTOR, 1);
    expect(() =>
      addLink(d, 'acme', link('ats', 'https://boards.greenhouse.io/acme'), ACTOR, 2),
    ).toThrow(CurationError);
  });

  it('removing a link rejects it for discovery; adding it again lifts the rejection', () => {
    const d = db();
    const ref = addLink(d, 'acme', link('ats', 'https://boards.greenhouse.io/acme'), ACTOR, 1);
    removeLink(d, 'acme', ref.placementId, ACTOR, 2);
    expect(count(d)).toBe(0);
    recordCompanyPlacements(
      d,
      'acme',
      { boards: [{ provider: 'greenhouse', slug: 'acme' }], discoveredBy: 'freehire' },
      3,
    );
    expect(count(d)).toBe(0);
    addLink(d, 'acme', link('ats', 'https://boards.greenhouse.io/acme'), ACTOR, 4);
    expect(count(d)).toBe(1);
  });

  it('switches polling off for an automatic link and back', () => {
    const d = db();
    recordCompanyPlacements(
      d,
      'acme',
      { boards: [], siteUrl: 'https://acme.com/', discoveredBy: 'site_discovery' },
      1,
    );
    updateLinkFlags(d, 'acme', 'site:acme.com', { polled: false }, ACTOR, 2);
    expect(d.prepare('SELECT polled, added_by FROM company_link_admin').get()).toEqual({
      polled: 0,
      added_by: 'auto',
    });
    updateLinkFlags(d, 'acme', 'site:acme.com', { polled: true }, ACTOR, 3);
    expect(d.prepare('SELECT polled FROM company_link_admin').get()).toEqual({ polled: 1 });
  });

  it('reverts a removal to the exact previous rows', () => {
    const d = db();
    recordCompanyPlacements(
      d,
      'acme',
      { boards: [{ provider: 'lever', slug: 'acme' }], discoveredBy: 'freehire' },
      1,
    );
    const { editId } = removeLink(d, 'acme', 'ats:lever:acme', ACTOR, 2);
    revertLinkEdit(d, editId, ACTOR, 3);
    expect(
      d
        .prepare(
          "SELECT company_key, discovered_by FROM company_placement WHERE placement_id = 'ats:lever:acme'",
        )
        .get(),
    ).toEqual({ company_key: 'acme', discovered_by: 'freehire' });
    recordCompanyPlacements(
      d,
      'acme',
      { boards: [{ provider: 'lever', slug: 'acme' }], discoveredBy: 'freehire' },
      4,
    );
    expect(count(d)).toBe(1);
  });

  it('reverts an add by deleting the link', () => {
    const d = db();
    const ref = addLink(d, 'acme', link('site', 'https://acme.com/careers'), ACTOR, 1);
    revertLinkEdit(d, ref.editId, ACTOR, 2);
    expect(count(d)).toBe(0);
  });

  it('cannot touch a link of another company', () => {
    const d = db();
    const ref = addLink(d, 'other', link('site', 'https://other.com/careers'), ACTOR, 1);
    expect(() => removeLink(d, 'acme', ref.placementId, ACTOR, 2)).toThrow(/не найдена/);
  });
});
