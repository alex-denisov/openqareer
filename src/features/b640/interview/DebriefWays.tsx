import { isTauriEnvironment } from '../../../services/desktop/desktopBridge';
import { DESKTOP_DOWNLOAD_PATH } from '../../site/DesktopDownload';
import { Button, Icon, Link } from '../kit';
import { buildNodePath } from '../routes';

/** B817 (g24): способы разобрать интервью — в вебе два и ссылка на приложение, в .app три. */
export function DebriefWays(props: { readonly responseId: string; readonly recording: boolean }) {
  const inApp = isTauriEnvironment();
  const upload = buildNodePath('i04c', { responseId: props.responseId });
  const record = buildNodePath('i04b', { responseId: props.responseId });
  const ownWords = (
    <Button type="button" onClick={() => document.getElementById('db-note')?.focus()}>
      <Icon name="chat" />
      Своими словами
    </Button>
  );
  return (
    <div className="debrief-ways" role="group" aria-label="Как разобрать интервью">
      {props.recording && inApp ? (
        <div className="actions">
          <Link className="btn is-primary" to={record}>
            <Icon name="mic" />
            Записать в приложении
          </Link>
        </div>
      ) : null}
      {props.recording ? (
        <div className="actions">
          <Link className="btn" to={upload}>
            <Icon name="upload" />
            Загрузить запись
          </Link>
        </div>
      ) : null}
      <div className="actions">{ownWords}</div>
      {props.recording && !inApp ? (
        <p>
          <a className="btn is-quiet" href={DESKTOP_DOWNLOAD_PATH} download>
            <Icon name="download" />
            Записать в приложении
          </a>
        </p>
      ) : null}
    </div>
  );
}
