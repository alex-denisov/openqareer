import { describe, expect, it } from 'vitest';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { residenceCity, withResidence } from './residenceModel';

const draft = (candidate: ResumeDraft['candidate']) => ({ candidate }) as ResumeDraft;

describe('B641: город проживания в шапке профиля', () => {
  it('город из профиля; пустой — нет', () => {
    expect(residenceCity(draft({ contact: { location: ' Москва ' } }))).toBe('Москва');
    expect(residenceCity(draft({ contact: { location: '  ' } }))).toBeNull();
    expect(residenceCity(draft({}))).toBeNull();
  });

  it('сохранение пишет источник candidate_entered и не трогает остальной профиль', () => {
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
