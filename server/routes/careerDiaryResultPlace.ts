import { randomUUID } from 'node:crypto';
import type { CareerDiaryWorkplace } from '../../shared/careerDiary';
import type { CandidateStore } from '../data/candidateStore';
import { EMPTY_RESUME_DRAFT, type ResumeDraft } from '../domain/resumeDraft';
import { buildResumeStudioProjection } from '../domain/resumeStudio';
import { materializeManualResumeEvidence } from './manualResumeEvidence';

export type ResultPlaceStore = Pick<
  CandidateStore,
  'getSnapshot' | 'saveResumeDraft' | 'profileChangeLog' | 'transaction'
>;

type Experience = ResumeDraft['experience'][number];

const sameName = (left: string | undefined, right: string): boolean =>
  (left ?? '').trim().toLocaleLowerCase('ru') === right.trim().toLocaleLowerCase('ru');

/** Место профиля для места из плана: связанное, иначе с тем же работодателем. */
export function matchingPlace(
  experience: readonly Experience[],
  workplace: CareerDiaryWorkplace,
): Experience | null {
  return (
    experience.find((entry) => entry.id === workplace.sourceExperienceId) ??
    experience.find((entry) => sameName(entry.employer, workplace.company)) ??
    null
  );
}

/** Новое место профиля из данных плана: компания, должность, начало. */
function placeFromPlan(workplace: CareerDiaryWorkplace): Experience {
  const id = randomUUID();
  return {
    id: `diary-${id}`,
    chronologyMemoryId: `manual-${id}`,
    employer: workplace.company,
    ...(workplace.title.trim() ? { title: workplace.title } : {}),
    ...(workplace.startDate ? { startDate: workplace.startDate.slice(0, 7) } : {}),
    ...(workplace.endDate ? { endDate: workplace.endDate.slice(0, 7) } : {}),
    current: workplace.endDate === null,
    bulletMemoryIds: [],
  };
}

/**
 * s03d: место профиля, куда встанет результат. Места из плана нет — оно создаётся
 * из плана, как при ручном добавлении в профиле; чужое текущее место не берётся.
 */
export function ensureResultPlace(
  store: ResultPlaceStore,
  candidate: string,
  workplace: CareerDiaryWorkplace,
): string {
  return store.transaction(() => {
    const snapshot = store.getSnapshot(candidate);
    const before = snapshot.resume?.draft;
    const found = matchingPlace(before?.experience ?? [], workplace);
    if (found) return found.id;
    const base = before ?? EMPTY_RESUME_DRAFT;
    const place = placeFromPlan(workplace);
    const draft = materializeManualResumeEvidence(
      store as CandidateStore,
      candidate,
      // Профиль показывает места в порядке черновика: текущая работа из плана — первой.
      { ...base, experience: [place, ...base.experience] },
      before,
      new Set(snapshot.memory.map((memory) => memory.id)),
    );
    const evidence = store.getSnapshot(candidate).memory;
    const projection = buildResumeStudioProjection({ ...draft, evidence });
    store.saveResumeDraft(candidate, draft, projection.evidenceSnapshot);
    store.profileChangeLog.recordDraftChanges(candidate, before, draft, 'candidate');
    return place.id;
  });
}
