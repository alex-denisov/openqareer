import { apiFetch, readData } from '../../coach/apiClient';
import { isHintSection, type SectionHintsState } from '../../../../shared/sectionHints';

const HINTS_API = '/api/v1/candidate/section-hints';

/** Что сервер знает о подсказках; ответ без разделов (чужой формы) — ошибка, а не «ничего не показано». */
export async function getSectionHints(signal?: AbortSignal): Promise<SectionHintsState> {
  const data = await readData<Partial<SectionHintsState>>(await apiFetch(HINTS_API, { signal }));
  if (!Array.isArray(data.shown)) throw new Error('section-hints: unexpected response');
  return {
    shown: data.shown.filter(isHintSection),
    hasResponses: data.hasResponses === true,
    interviewScheduled: data.interviewScheduled === true,
  };
}

/** Отметить раздел показанным: веб и .app читают одну отметку. */
export async function markSectionHintShown(section: string): Promise<void> {
  await apiFetch(`${HINTS_API}/${section}`, { method: 'POST' });
}
