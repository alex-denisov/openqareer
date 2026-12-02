import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SqliteCandidateAutomationRepository } from '../../candidate/sqliteCandidateAutomationRepository';
import { SqliteCandidateCompanyWantsRepository } from '../../data/sqliteCandidateCompanyWantsRepository';
import { candidateCompanyKey } from '../../domain/candidateCompanies';
import { migrateCandidateRename, revertCandidateRename } from './candidateRename';

const KEY = Buffer.alloc(32, 7);
const OLD = '12jlkfsk';
const NEW = 'Orion Global Solutions';
const NOW = Date.parse('2026-12-02T10:00:00Z');

function setup(): {
  db: DatabaseSync;
  wants: SqliteCandidateCompanyWantsRepository;
  auto: SqliteCandidateAutomationRepository;
} {
  const db = new DatabaseSync(':memory:');
  db.exec(
    "CREATE TABLE candidates (id TEXT PRIMARY KEY); INSERT INTO candidates VALUES ('c1'), ('c2');",
  );
  const wants = new SqliteCandidateCompanyWantsRepository(db, KEY);
  const auto = new SqliteCandidateAutomationRepository(db, KEY);
  return { db, wants, auto };
}

const run = (db: DatabaseSync, editId = 1) => {
  db.exec('BEGIN IMMEDIATE');
  const counts = migrateCandidateRename(db, KEY, { editId, oldName: OLD, newName: NEW, now: NOW });
  db.exec('COMMIT');
  return counts;
};

describe('B817 candidate data follows a rename', () => {
  it('moves «Хочу» with its sealed next step to the new key and re-seals it', () => {
    const { db, wants } = setup();
    const oldKey = candidateCompanyKey(OLD);
    const newKey = candidateCompanyKey(NEW);
    wants.setWanted('c1', oldKey, OLD);
    wants.setNextStep('c1', oldKey, 'написать рекрутеру', '2026-12-10');
    expect(run(db)).toMatchObject({ wants: 1, merged: 0 });
    expect(wants.get('c1', oldKey)).toBeNull();
    expect(wants.get('c1', newKey)).toMatchObject({
      companyName: NEW,
      nextStep: 'написать рекрутеру',
      nextStepDueAt: '2026-12-10',
    });
  });

  it('merges two «Хочу» into one holding both next steps and the earlier date', () => {
    const { db, wants } = setup();
    const oldKey = candidateCompanyKey(OLD);
    const newKey = candidateCompanyKey(NEW);
    wants.setWanted('c1', oldKey, OLD);
    wants.setNextStep('c1', oldKey, 'шаг А', '2026-12-20');
    wants.setWanted('c1', newKey, NEW);
    wants.setNextStep('c1', newKey, 'шаг Б', '2026-12-05');
    expect(run(db)).toMatchObject({ wants: 1, merged: 1 });
    expect(wants.list('c1')).toHaveLength(1);
    expect(wants.get('c1', newKey)).toMatchObject({
      nextStep: 'шаг А\n\nшаг Б',
      nextStepDueAt: '2026-12-05',
    });
  });

  it('keeps the auto-apply ban: the new name is added and the old one stays', () => {
    const { db, auto } = setup();
    auto.addStopCompany('c1', OLD, 'manual');
    run(db);
    const names = auto
      .listStopCompanies('c1')
      .map((s) => s.company)
      .sort();
    expect(names).toEqual([OLD, NEW].sort());
    expect(auto.listStopCompanyKeys('c1').has('orion global solutions')).toBe(true);
    expect(auto.listStopCompanyKeys('c1').has(OLD)).toBe(true);
  });

  it('does not touch another candidate or an unrelated stop', () => {
    const { db, wants, auto } = setup();
    auto.addStopCompany('c1', 'Other Corp', 'manual');
    wants.setWanted('c2', candidateCompanyKey('Other Corp'), 'Other Corp');
    expect(run(db)).toEqual({ wants: 0, merged: 0, stops: 0, dismissals: 0, edges: 0 });
    expect(auto.listStopCompanies('c1')).toHaveLength(1);
  });

  it('carries dismissed contact proposals', () => {
    const { db, wants } = setup();
    wants.dismissContactProposal('c1', candidateCompanyKey(OLD));
    expect(run(db).dismissals).toBe(1);
    expect(wants.listDismissedContactProposals('c1').has(candidateCompanyKey(NEW))).toBe(true);
  });

  it('revert restores the exact earlier state, merged rows included', () => {
    const { db, wants, auto } = setup();
    const oldKey = candidateCompanyKey(OLD);
    const newKey = candidateCompanyKey(NEW);
    wants.setWanted('c1', oldKey, OLD);
    wants.setNextStep('c1', oldKey, 'шаг А', '2026-12-20');
    wants.setWanted('c1', newKey, NEW);
    wants.setNextStep('c1', newKey, 'шаг Б', '2026-12-05');
    wants.dismissContactProposal('c2', oldKey);
    auto.addStopCompany('c1', OLD, 'rejection');
    run(db, 9);
    db.exec('BEGIN IMMEDIATE');
    revertCandidateRename(db, 9, NEW);
    db.exec('COMMIT');
    expect(wants.get('c1', oldKey)).toMatchObject({
      companyName: OLD,
      nextStep: 'шаг А',
      nextStepDueAt: '2026-12-20',
    });
    expect(wants.get('c1', newKey)).toMatchObject({
      companyName: NEW,
      nextStep: 'шаг Б',
      nextStepDueAt: '2026-12-05',
    });
    expect(wants.listDismissedContactProposals('c2').has(newKey)).toBe(false);
    expect(
      auto
        .listStopCompanies('c1')
        .map((s) => s.company)
        .sort(),
    ).toEqual([OLD, NEW].sort());
  });

  it('the journal and the database hold no plain text of a next step', () => {
    const { db, wants } = setup();
    wants.setWanted('c1', candidateCompanyKey(OLD), OLD);
    wants.setNextStep('c1', candidateCompanyKey(OLD), 'совершенно секретный шаг', null);
    run(db);
    const journal = JSON.stringify(db.prepare('SELECT snapshot FROM company_rename_journal').all());
    const wantsRows = JSON.stringify(db.prepare('SELECT * FROM candidate_company_wants').all());
    expect(journal + wantsRows).not.toContain('секретный');
  });
});
