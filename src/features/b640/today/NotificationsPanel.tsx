import { useEffect, useMemo, useRef } from 'react';
import { Button, Icon, Link, StatusLine } from '../kit';
import { buildNodePath } from '../routes';
import { NOTIFICATIONS_PANEL_ID, type NotificationsPanelProps } from '../shell/panels';
import type { B640Notification } from './b640NotificationsApi';
import { FEED_FILTERS, feedAction } from './feedModel';
import { groupNotifications, notificationWhen } from './notificationsModel';
import { Pinned } from './NotificationsScreen';
import { BlockError, BlockSkeleton } from './parts';
import { LOAD_ERROR, useFeed, type Feed } from './useFeed';

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** В панели — ближайшие события; полный список на «Все уведомления». */
const PANEL_ROWS = 10;

interface RowsProps {
  readonly title: string;
  readonly items: readonly B640Notification[];
  readonly now: Date;
  readonly onOpen: (item: B640Notification) => void;
}

function Rows({ title, items, now, onOpen }: RowsProps) {
  if (items.length === 0) return null;
  return (
    <>
      <h3 className="np-group">{title}</h3>
      <ul className="np-list">
        {items.map((item) => {
          const unread = item.readAt === null;
          return (
            <li key={item.id}>
              <Link
                className={unread ? 'np-row is-unread' : 'np-row'}
                to={feedAction(item).path}
                onClick={() => onOpen(item)}
              >
                <span className="np-t">
                  {unread ? <span className="np-dot" aria-hidden="true" /> : null}
                  {unread ? <span className="vh">Новое. </span> : null}
                  {item.title}
                </span>
                <span className="np-time">{notificationWhen(item.createdAt, now, TIME_ZONE)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Chips({ feed }: { readonly feed: Feed }) {
  return (
    <div className="chips np-chips" role="group" aria-label="Показать">
      {FEED_FILTERS.map((filter) => (
        <button
          className="chip"
          type="button"
          key={filter.value}
          aria-pressed={feed.filter === filter.value}
          onClick={() => feed.setFilter(filter.value)}
        >
          {filter.label}
        </button>
      ))}
    </div>
  );
}

function PanelBody({ feed, now }: { readonly feed: Feed; readonly now: Date }) {
  if (feed.status === 'loading') return <BlockSkeleton label="Загружаем уведомления" rows={4} />;
  if (feed.status === 'error') return <BlockError text={LOAD_ERROR} onRetry={feed.retry} />;
  const nothingNew = feed.unreadCount === 0 && feed.pinned.length === 0 && feed.filter === 'all';
  if (nothingNew) return <p className="np-empty-t">Новых уведомлений нет</p>;
  const groups = groupNotifications(feed.items.slice(0, PANEL_ROWS), now, TIME_ZONE);
  const open = (item: B640Notification) => void feed.markRead(item);
  return (
    <>
      <Pinned feed={feed} />
      <Chips feed={feed} />
      {feed.items.length === 0 ? <p className="np-empty-t">Новых уведомлений нет</p> : null}
      <Rows title="Сегодня" items={groups.today} now={now} onOpen={open} />
      <Rows title="Раньше" items={groups.earlier} now={now} onOpen={open} />
    </>
  );
}

/** n01 и n01c: панель от колокольчика на 1440 и 1176; Esc и «Все уведомления» закрывают её. */
export function NotificationsPanel({ onClose }: NotificationsPanelProps) {
  const feed = useFeed();
  const now = useMemo(() => new Date(), []);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // Закрытая панель отдаёт фокус колокольчику, который её открыл.
      document.querySelector<HTMLElement>(`[aria-controls="${NOTIFICATIONS_PANEL_ID}"]`)?.focus();
    };
  }, [onClose]);
  return (
    <div
      className="np-pop only-desk"
      id={NOTIFICATIONS_PANEL_ID}
      role="dialog"
      aria-labelledby="np-title"
      tabIndex={-1}
      ref={ref}
    >
      <div className="np-head">
        <h2 className="np-title" id="np-title">
          Уведомления
        </h2>
        {feed.unreadCount > 0 ? (
          <Button variant="quiet" size="sm" icon="check" onClick={() => void feed.markAllRead()}>
            Отметить всё прочитанным
          </Button>
        ) : null}
        <Link className="icon-btn" to={buildNodePath('n02')} aria-label="Настройки уведомлений">
          <Icon name="settings" />
        </Link>
      </div>
      <div className="np-body">
        {feed.actionError ? <StatusLine state="err" text={feed.actionError} /> : null}
        <PanelBody feed={feed} now={now} />
      </div>
      <div className="np-foot">
        <Link className="btn is-quiet" to={buildNodePath('n01b')}>
          <Icon name="list" />
          Все уведомления
        </Link>
      </div>
    </div>
  );
}

export default NotificationsPanel;
