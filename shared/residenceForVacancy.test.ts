import { describe, expect, it } from 'vitest';
import { residenceForVacancy } from './residenceForVacancy';

describe('B641: город проживания в резюме и письме под вакансию', () => {
  it('вакансия в городе кандидата — город указываем', () => {
    expect(residenceForVacancy('Москва', { location: 'Москва, Россия', isRemote: false })).toBe(
      'Москва',
    );
    expect(residenceForVacancy('Moscow, Russia', { location: 'Moscow', isRemote: false })).toBe(
      'Moscow, Russia',
    );
  });

  it('вакансия в другом городе или удалённая — города нет', () => {
    expect(
      residenceForVacancy('Москва', { location: 'Dubai, UAE', isRemote: false }),
    ).toBeUndefined();
    expect(residenceForVacancy('Москва', { location: 'Москва', isRemote: true })).toBeUndefined();
    expect(residenceForVacancy('Москва', { location: 'Remote', isRemote: false })).toBeUndefined();
    expect(residenceForVacancy('Москва', {})).toBeUndefined();
    expect(residenceForVacancy(undefined, { location: 'Москва' })).toBeUndefined();
  });
});
