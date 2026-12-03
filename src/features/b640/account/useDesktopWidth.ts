import { useSyncExternalStore } from 'react';

const QUERY = '(min-width: 768px)';

function subscribe(notify: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const list = window.matchMedia(QUERY);
  list.addEventListener('change', notify);
  return () => list.removeEventListener('change', notify);
}

const read = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;

/** Ширина от 768 px: тот же порог, что у CSS-правок раздела. Без matchMedia (тесты) — узкая. */
export function useDesktopWidth(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
