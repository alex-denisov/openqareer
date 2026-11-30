import { useSyncExternalStore } from 'react';
import { dropSectionCache, SECTION_CACHE_KEYS } from '../../shell/sectionCache';
import { CoachApiError } from '../../coach/apiClient';
import { getResumeRefinement, importCandidateResume } from '../../resume/resumeApi';
import { forgetSharedRead } from '../../resume/sharedRead';
import { PdfResumeImportError } from '../../workspace/pdfResume';
import { readResumeFile } from '../../workspace/readResumeFile';
import { PROFILE_CHANGED } from './profileChanged';

/**
 * B811: разбор резюме живёт дольше экрана. Кандидат уходит в другой раздел — ход и итог
 * разбора остаются здесь, и оболочка показывает их там, где он сейчас.
 */
export type ResumeImportState =
  | { readonly step: 'idle' }
  | { readonly step: 'reading' }
  | { readonly step: 'done' }
  | { readonly step: 'error'; readonly message: string };

const POLL_MS = 4_000;
/** Чуть дольше фонового потолка разбора (120 с). */
const POLLS = 32;

const IDLE: ResumeImportState = { step: 'idle' };
let state: ResumeImportState = IDLE;
let run = 0;
const listeners = new Set<() => void>();

function publish(next: ResumeImportState): void {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const readResumeImport = (): ResumeImportState => state;

export function useResumeImport(): ResumeImportState {
  return useSyncExternalStore(subscribe, readResumeImport, readResumeImport);
}

/** Итог увиден (или кандидат вышел): плашки больше нет, идущий разбор не слушаем. */
export function resetResumeImport(): void {
  run += 1;
  publish(IDLE);
}

function failureText(reason: unknown): string {
  // Эти тексты написаны для кандидата; остальные ошибки могут быть техническими.
  if (reason instanceof CoachApiError || reason instanceof PdfResumeImportError) {
    return reason.message;
  }
  // Ошибки чтения DOCX тоже написаны для кандидата.
  return reason instanceof Error && reason.message.includes('DOCX')
    ? reason.message
    : 'Не удалось прочитать резюме.';
}

/** Дочитывание идёт на сервере: ждём его, чтобы «прочитано» значило окончательный профиль. */
async function awaitRefinement(own: number): Promise<void> {
  for (let attempt = 0; attempt < POLLS && own === run; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    if (own !== run) return;
    const answer = await getResumeRefinement().catch(() => ({ status: 'pending' as const }));
    if (answer.status !== 'pending') return;
  }
}

function profileChanged(): void {
  forgetSharedRead('resume');
  dropSectionCache(...Object.values(SECTION_CACHE_KEYS));
  window.dispatchEvent(new Event(PROFILE_CHANGED));
}

export async function startResumeImport(file: File): Promise<void> {
  if (state.step === 'reading') return;
  run += 1;
  const own = run;
  publish({ step: 'reading' });
  try {
    const imported = await importCandidateResume(await readResumeFile(file));
    if (imported.refinement === 'pending') await awaitRefinement(own);
    if (own !== run) return;
    profileChanged();
    publish({ step: 'done' });
  } catch (reason) {
    if (own === run) publish({ step: 'error', message: failureText(reason) });
  }
}
