import { describe, expect, it } from 'vitest';
import { withVacancyResidence } from './letterApprovalResume';
import type { ResumeDocument } from '../domain/resumeStudioTypes';

const doc = (location: string | null) =>
  ({
    contact: { fullName: 'A', email: null, phone: null, location, links: [] },
  }) as unknown as ResumeDocument;

describe('B641: город в резюме под вакансию', () => {
  it('тот же город — остаётся, другой или удалёнка — убирается', () => {
    const same = withVacancyResidence(
      { document: doc('Москва') },
      { canonicalLocation: 'Москва', isRemote: false },
    );
    expect(same.document.contact.location).toBe('Москва');
    const other = withVacancyResidence(
      { document: doc('Москва') },
      { canonicalLocation: 'Dubai', isRemote: false },
    );
    expect(other.document.contact.location).toBeNull();
    const remote = withVacancyResidence(
      { document: doc('Москва') },
      { canonicalLocation: 'Москва', isRemote: true },
    );
    expect(remote.document.contact.location).toBeNull();
  });
});
