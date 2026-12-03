import { describe, expect, it } from 'vitest';
import {
  buildCandidateCompanyRows,
  candidateCompanyKey,
  filterCandidateCompanyRows,
} from './candidateCompanies';

const vacancy = (id: string, companyName: string) => ({
  id,
  companyName,
  location: null,
  industry: null,
  sourceName: 'src',
  sourceDate: '2026-12-01T00:00:00Z',
  href: `https://x/${id}`,
  title: `Role ${id}`,
});
const x5 = { key: candidateCompanyKey('X5'), name: 'X5' };
const groups = new Map([
  [candidateCompanyKey('Пятерочка'), x5],
  [candidateCompanyKey('Перекрёсток'), x5],
]);
const base = {
  recruiters: [],
  jobs: [],
  vacancies: [vacancy('1', 'Пятерочка'), vacancy('2', 'Перекрёсток'), vacancy('3', 'Лента')],
};
const want = { companyKey: x5.key, companyName: 'X5', nextStep: null, nextStepDueAt: null };

describe('B817 company groups on the candidate side', () => {
  it('keeps the brand name and finds it by the group name', () => {
    const rows = buildCandidateCompanyRows({ ...base, wants: [], groups });
    expect(rows.map((r) => r.name).sort()).toEqual(['Лента', 'Перекрёсток', 'Пятерочка']);
    const found = filterCandidateCompanyRows(rows, 'all', 'x5');
    expect(found.map((r) => r.name).sort()).toEqual(['Перекрёсток', 'Пятерочка']);
  });

  it('«Хочу» on the group covers every brand and the group row counts their vacancies', () => {
    const rows = buildCandidateCompanyRows({ ...base, wants: [want], groups });
    const by = new Map(rows.map((r) => [r.name, r]));
    expect(by.get('Пятерочка')?.want).toBe(true);
    expect(by.get('Перекрёсток')?.want).toBe(true);
    expect(by.get('Лента')?.want).toBe(false);
    expect(by.get('X5')?.vacancyCount).toBe(2);
  });

  it('does nothing without groups', () => {
    const rows = buildCandidateCompanyRows({ ...base, wants: [want] });
    expect(rows.find((r) => r.name === 'Пятерочка')?.want).toBe(false);
  });
});
