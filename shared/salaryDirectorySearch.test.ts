import { describe, expect, it } from 'vitest';
import { filterSalaryDirectory, normalizeSalarySearchQuery } from './salaryDirectorySearch';
import type { SalaryMarketIndexEntry } from './salaryMarketSnapshot';

const entry = (role: string, roleLabel: string): SalaryMarketIndexEntry => ({
  role,
  roleLabel,
  sampleSize: 10,
  updatedAt: '2026-11-26T00:00:00Z',
  indexable: true,
});
const ROLES = [
  entry('frontend-engineer', 'Frontend-разработчик'),
  entry('backend-developer', 'Backend-разработчик'),
  entry('accountant', 'Бухгалтер'),
  entry('product-manager', 'Менеджер по продукту'),
  entry('uchitel-eskiz', 'Учёный секретарь'),
];

describe('salary directory search', () => {
  it('returns everything for an empty query', () => {
    expect(filterSalaryDirectory(ROLES, '  ')).toHaveLength(5);
  });
  it('matches label words in any case and order', () => {
    expect(filterSalaryDirectory(ROLES, 'РАЗРАБОТЧИК').map((r) => r.role)).toEqual([
      'frontend-engineer',
      'backend-developer',
    ]);
    expect(filterSalaryDirectory(ROLES, 'продукту менеджер')).toHaveLength(1);
  });
  it('matches the address slug and treats е and ё alike', () => {
    expect(filterSalaryDirectory(ROLES, 'accountant')).toHaveLength(1);
    expect(filterSalaryDirectory(ROLES, 'ученый')).toHaveLength(1);
  });
  it('returns nothing when a word has no match', () => {
    expect(filterSalaryDirectory(ROLES, 'разработчик бухгалтер')).toEqual([]);
  });
  it('normalizes untrusted input', () => {
    expect(normalizeSalarySearchQuery(['a'])).toBe('');
    expect(normalizeSalarySearchQuery('  a\u0000\n b  ')).toBe('a b');
    expect(normalizeSalarySearchQuery('x'.repeat(500))).toHaveLength(80);
  });
});
