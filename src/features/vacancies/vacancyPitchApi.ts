import { apiFetch, readData } from '../coach/apiClient';
import { LETTER_DEADLINE_MS, withLetterDeadline } from './letterDeadline';
import type { CandidateWorkplaceForLetter } from './vacancyLetterApi';

export interface VacancyPitchPayload {
  readonly tone?: 'executive' | 'confident' | 'technical';
  /** Overrides the letter's auto-detected language. */
  readonly language?: 'en' | 'ru';
  /** Candidate-selected work evidence omitted from the generated draft. */
  readonly recipient?: {
    readonly name?: string;
    readonly role?: string;
  };
  readonly vacancy?: {
    readonly title?: string;
    readonly company?: string;
    readonly description?: string;
    readonly requiredSkills?: readonly string[];
    readonly responsibilities?: readonly string[];
    readonly location?: string;
    readonly isRemote?: boolean;
  };
}

export interface VacancyPitchResult {
  readonly vacancyId: string;
  readonly emailPitch: {
    readonly subject: string;
    readonly body: string;
  };
  readonly linkedInNote: string;
  readonly atsCoverLetter: string;
  readonly contactMessage?: string;
  readonly usedEvidenceIds: readonly string[];
  readonly usedFacts?: readonly { id: string; basis: 'confirmed' | 'imported' }[];
  readonly candidateWorkplaces?: readonly CandidateWorkplaceForLetter[];
  readonly language?: 'en' | 'ru';
  /** UI hints such as "few facts" or claims to check — never letter text; at most one. */
  readonly notices?: readonly string[];
  /** Vacancy requirements no profile fact confirms, as human labels (G3 L2). */
  readonly unconfirmedRequirements?: readonly string[];
  /** The resume name the letter is signed with, as written in the letter. */
  readonly senderName?: string;
  /** First name for a letter to a contact; absent when it is not recognised. */
  readonly senderFirstName?: string;
  /** Who wrote the letter: a model letter's fact count and promises do not apply to it. */
  readonly bodySource?: 'model' | 'template';
  /** Есть ли резюме, которое приложится при одобрении письма (B601). */
  readonly resumeAvailable?: boolean;
  /** Резюме под вакансию (Standard и выше) или общее резюме (Free). */
  readonly resumeKind?: 'targeted' | 'master';
  /** Отпечаток профиля, по которому собрано письмо. */
  readonly profileHash?: string;
  readonly generatedAt: string;
}

/**
 * Через `apiFetch`, как все запросы кабинета: голый `fetch('/api/…')` в
 * десктопном WebKit падал на относительном адресе («The string did not match
 * the expected pattern») и не нёс ни токена, ни Origin (PRB-041).
 */
/** B787: общий дедлайн запроса письма в .app (см. letterDeadline). */
export const PITCH_DEADLINE_MS = LETTER_DEADLINE_MS;

export async function requestVacancyPitch(
  vacancyId: string,
  payload?: VacancyPitchPayload,
): Promise<VacancyPitchResult> {
  return withLetterDeadline(
    'pitch',
    () =>
      apiFetch(`/api/v1/candidate/vacancies/${encodeURIComponent(vacancyId)}/pitch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
      }),
    (response) => readData<VacancyPitchResult>(response),
  );
}
