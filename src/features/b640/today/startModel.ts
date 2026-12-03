import type { CandidateStatusId } from '../../../../shared/candidateStatus';

/** Макет o01: пять целей первого входа и статус, который каждая задаёт. */
export const START_GOALS: readonly { readonly id: CandidateStatusId; readonly label: string }[] = [
  { id: 'job_search', label: 'Работу, и знаю, кем хочу работать' },
  { id: 'choosing_role', label: 'Работу, но пока не знаю, кем' },
  { id: 'changing_profession', label: 'Хочу сменить профессию' },
  { id: 'working', label: 'Уже работаю, хочу расти' },
  { id: 'looking', label: 'Работаю, присматриваюсь к предложениям' },
];

/** Короткие подписи целей для списка внизу шага «Ваш опыт» (макет o02). */
export const START_GOAL_SHORT: Readonly<Record<CandidateStatusId, string>> = {
  job_search: 'Работа, знаю кем',
  choosing_role: 'Работа, пока не знаю кем',
  changing_profession: 'Смена профессии',
  looking: 'Присматриваюсь',
  working: 'Расту на текущей работе',
};

export const DEFAULT_GOAL: CandidateStatusId = 'choosing_role';

const SKIP_KEY = 'oq.today.startSkipped';

export function readStartSkipped(): boolean {
  try {
    return window.localStorage.getItem(SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberStartSkipped(): void {
  try {
    window.localStorage.setItem(SKIP_KEY, '1');
  } catch {
    // Без хранилища экран вернётся при следующем входе.
  }
}

/**
 * Первый день: статус поиска ещё не выбирали и стартовый экран не пропускали.
 * Выбор статуса сам по себе экран не закрывает: за целью идёт шаг «Ваш опыт».
 */
export function startFlowAtEntry(chosen: boolean, skipped: boolean, wide: boolean): boolean {
  return wide && !chosen && !skipped;
}

/** Стартовый экран нарисован только от 768 px; телефон (390) остаётся за B821. */
export function isWideViewport(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches;
}
