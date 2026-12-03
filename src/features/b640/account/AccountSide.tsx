import { Icon } from '../kit/Icon';
import { buildNodePath } from '../routes';
import { Link } from '../shell/Link';
import { useShell } from '../shell/ShellContext';
import { useState } from 'react';

/** Разделы аккаунта в боковой карточке (1440): порядок и подписи — по макету v2. */
const ITEMS = [
  ['n03', 'Подключения'],
  ['n02', 'Уведомления'],
  ['n04', 'Вход и безопасность'],
  ['n05', 'Согласия и данные'],
  ['t03', 'Подписка и оплата'],
  ['n06', 'Приложение'],
] as const;

/** Две первые буквы имени: «Олег Смирнов» — «ОС». */
export function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase());
  return letters.join('');
}

/** Боковая карточка «Аккаунта»: кто вошёл, разделы и выход. На 390 скрыта (там список разделов n00). */
export function AccountSide({ code }: { readonly code: string }) {
  const { session, signOut } = useShell();
  const [failed, setFailed] = useState(false);
  const name = session.displayName ?? session.username;
  const current = code === 'n00' ? 'n03' : code;
  return (
    <aside className="acc-side">
      <div className="acc-who">
        <span className="acc-av" aria-hidden="true">
          {initials(name)}
        </span>
        <div>
          <b>{name}</b>
          {session.email ? <span>{session.email}</span> : null}
        </div>
      </div>
      <nav className="acc-nav" aria-label="Разделы аккаунта">
        {ITEMS.map(([itemCode, title]) => (
          <Link
            key={itemCode}
            to={buildNodePath(itemCode)}
            aria-current={itemCode === current ? 'page' : undefined}
          >
            {title}
          </Link>
        ))}
      </nav>
      <div className="acc-out">
        <button
          className="btn is-quiet"
          type="button"
          onClick={() => void signOut().catch(() => setFailed(true))}
        >
          <Icon name="out" />
          Выйти из аккаунта
        </button>
        {failed ? (
          <p className="set-res is-err" role="alert">
            Выйти не получилось
          </p>
        ) : null}
      </div>
    </aside>
  );
}
