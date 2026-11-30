import { describe, expect, it } from 'vitest';
import { hasRoleFork } from './roleFork';
import { experienceRoles, searchRoles, termsRows } from './profileAsideModel';

describe('B811: роли после импорта', () => {
  it('развилка — когда должностей две и больше', () => {
    expect(hasRoleFork([{ title: 'HR Director' }, { title: 'Career Consultant' }])).toBe(true);
    expect(hasRoleFork([{ title: 'HR Director' }, { title: 'hr director' }])).toBe(false);
    expect(hasRoleFork([{ title: 'HR' }, { title: 'Должность не указана' }])).toBe(false);
  });

  it('«Роль» показывает все роли поиска', () => {
    const roles = searchRoles({ value: ['A', 'B'], origin: 'explicit' }, { A: 'А' });
    const conditions = {
      salaryFrom: { amountRubles: null },
      geography: { selected: [] },
      format: { remote: false, hybrid: false, office: false },
    } as never;
    expect(termsRows(roles, conditions)[0]).toEqual({ label: 'Роль', value: 'А, B' });
  });

  it('должности вне поиска перечислены один раз', () => {
    expect(
      experienceRoles([{ title: 'A' }, { title: 'B' }, { title: 'b' }, { title: ' ' }], ['a']),
    ).toEqual(['B']);
  });
});
