import { salaryRoleLabel } from './salaryMarketPublic';
import type { SalaryMarketIndexEntry } from './salaryMarketSnapshot';

export const SALARY_SEARCH_MAX_LENGTH = 80;

function fold(value: string): string {
  return value.toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ').trim();
}

/** Trims, caps the length and drops control characters of a raw `?q=` value. */
export function normalizeSalarySearchQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const printable = Array.from(raw, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 32 || code === 127 ? ' ' : char;
  }).join('');
  return printable.replace(/\s+/gu, ' ').trim().slice(0, SALARY_SEARCH_MAX_LENGTH);
}

/** Every word of the query must occur in the profession label or its address slug. */
export function filterSalaryDirectory(
  roles: readonly SalaryMarketIndexEntry[],
  query: string,
): readonly SalaryMarketIndexEntry[] {
  const words = fold(query).split(' ').filter(Boolean);
  if (words.length === 0) return roles;
  return roles.filter((role) => {
    const haystack = fold(`${salaryRoleLabel(role)} ${role.roleLabel} ${role.role}`);
    return words.every((word) => haystack.includes(word));
  });
}
