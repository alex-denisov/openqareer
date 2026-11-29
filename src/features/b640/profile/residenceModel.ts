import type { ResumeDraft } from '../../resume/resumeTypes';

export const RESIDENCE_MAX = 120;

/** Город проживания из профиля; пометок источника в интерфейсе нет (B641), он только в данных. */
export function residenceCity(draft: ResumeDraft): string | null {
  return draft.candidate.contact?.location?.trim() || null;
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
