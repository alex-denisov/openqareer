import type { PanelView } from '../consultant/panelRoute';

/** B812: панель, открытая кнопкой, адреса не имеет: перед перезагрузкой запоминаем её вид. */
const KEY = 'b640:reopen-consultant';
const RELOAD_KEY = 'b640:consultant-reload-at';
/** Чаще раза в минуту страницу не перезагружаем: после перезагрузки сбой может остаться. */
export const RELOAD_GAP_MS = 60_000;

/** Разрешает перезагрузку и запоминает вид панели; `false` — недавно уже перезагружали. */
export function keepForReload(view: PanelView): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (last && Date.now() - last < RELOAD_GAP_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    window.sessionStorage.setItem(KEY, JSON.stringify(view));
    return true;
  } catch {
    // Без хранилища петлю не остановить: ждём и повторяем без перезагрузки.
    return false;
  }
}

/** Вид панели, которую надо открыть после перезагрузки; без удаления. */
export function peekReopen(): PanelView | null {
  try {
    const stored = window.sessionStorage.getItem(KEY);
    return stored ? (JSON.parse(stored) as PanelView) : null;
  } catch {
    return null;
  }
}

export function takeReopen(): PanelView | null {
  const view = peekReopen();
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    return view;
  }
  return view;
}
