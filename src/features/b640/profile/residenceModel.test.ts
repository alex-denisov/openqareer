import { describe, expect, it } from 'vitest';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { residenceLine, withResidence } from './residenceModel';

const draft = (candidate: ResumeDraft['candidate']) => ({ candidate }) as ResumeDraft;

describe('B641: город проживания в шапке профиля', () => {
  it('город и источник: hh.ru, LinkedIn, с ваших слов', () => {
    const at = '2026-11-29T10:00:00.000Z';
    expect(
      residenceLine(draft({ contact: { location: 'Москва' }, locationOrigin: { kind: 'hh', at } })),
    ).toEqual({ city: 'Москва', source: 'hh.ru' });
    expect(
      residenceLine(
        draft({ contact: { location: 'Dubai' }, locationOrigin: { kind: 'linkedin', at } }),
      )?.source,
    ).toBe('LinkedIn');
    expect(
      residenceLine(
        draft({
          contact: { location: 'Москва' },
          locationOrigin: { kind: 'candidate_entered', at },
        }),
      )?.source,
    ).toBe('с ваших слов');
    expect(residenceLine(draft({ contact: { location: 'Москва' } }))).toEqual({
      city: 'Москва',
      source: null,
    });
    expect(residenceLine(draft({ contact: {} }))).toBeNull();
  });

  it('сохранение ставит источник «с ваших слов» и не трогает остальной профиль', () => {
    const before = draft({
      fullName: 'Алексей',
      contact: { location: 'Dubai', email: 'a@b.c', links: [] },
    });
    const after = withResidence(before, '  Москва ', new Date('2026-11-29T18:00:00.000Z'));
    expect(after.candidate.contact).toEqual({ location: 'Москва', email: 'a@b.c', links: [] });
    expect(after.candidate.locationOrigin).toEqual({
      kind: 'candidate_entered',
      at: '2026-11-29T18:00:00.000Z',
    });
    expect(after.candidate.fullName).toBe('Алексей');
    expect(before.candidate.contact?.location).toBe('Dubai');
  });
});
