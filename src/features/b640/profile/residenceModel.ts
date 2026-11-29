import type { ResidenceOrigin } from '../../../../server/domain/resumeDraft';
import type { ResumeDraft } from '../../resume/resumeTypes';

export const RESIDENCE_MAX = 120;

const SOURCE: Readonly<Record<ResidenceOrigin['kind'], string>> = {
  hh: 'hh.ru',
  linkedin: 'LinkedIn',
  candidate_entered: 'с ваших слов',
};

export interface ResidenceLine {
  readonly city: string;
  /** Откуда город; `null` — источник не записан (импорт до B641). */
  readonly source: string | null;
}

/** «Живу: Москва · hh.ru»: город проживания из профиля и его источник. */
export function residenceLine(draft: ResumeDraft): ResidenceLine | null {
  const city = draft.candidate.contact?.location?.trim();
  if (!city) return null;
  const origin = draft.candidate.locationOrigin;
  return { city, source: origin ? SOURCE[origin.kind] : null };
}

/** Город, введённый кандидатом: новый черновик, импорт его больше не перезаписывает. */
export function withResidence(draft: ResumeDraft, city: string, now: Date): ResumeDraft {
  const location = city.trim().slice(0, RESIDENCE_MAX);
  return {
    ...draft,
    candidate: {
      ...draft.candidate,
      contact: { ...draft.candidate.contact, location },
      locationOrigin: { kind: 'candidate_entered', at: now.toISOString() },
    },
  };
}
