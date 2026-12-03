import { useEffect } from 'react';

interface LegacyRedirectProps {
  /** Адрес в кабинете, куда переехал старый экран. */
  readonly to: string;
}

/**
 * Старый адрес ведёт на новое место без лишней записи в истории: «Назад» не возвращает
 * на адрес, который снова перенаправит. Кабинет слушает popstate и читает адрес из строки.
 */
export function LegacyRedirect({ to }: LegacyRedirectProps) {
  useEffect(() => {
    window.history.replaceState(window.history.state, '', to);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, [to]);
  return (
    <p className="ls-state" role="status">
      Открываем…
    </p>
  );
}
