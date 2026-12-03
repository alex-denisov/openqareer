import { useState } from 'react';

const ROLE_SKIP_KEY = 'oq.today.roleSkipped';

function readRoleSkipped(): boolean {
  try {
    return window.sessionStorage.getItem(ROLE_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

/** «Пропустить» на выборе роли (макет w2): карточка скрыта до конца сессии вкладки. */
export function useRoleSkip(): readonly [boolean, () => void] {
  const [skipped, setSkipped] = useState(readRoleSkipped);
  const skip = () => {
    try {
      window.sessionStorage.setItem(ROLE_SKIP_KEY, '1');
    } catch {
      // Без хранилища пропуск живёт до перезагрузки.
    }
    setSkipped(true);
  };
  return [skipped, skip];
}
