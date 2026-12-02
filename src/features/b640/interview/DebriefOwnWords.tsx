import { useCallback, useState } from 'react';
import { patchApplicationInterview } from '../../applications/applicationsApi';
import { Button, Icon, StatusLine } from '../kit';
import { useAsync } from '../responses/data/useAsync';
import { useScreenChrome } from '../shell/ShellContext';
import { findResponse } from './data/prepApi';
import { DebriefWays } from './DebriefWays';

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

function NotesForm(props: { readonly applicationId: string; readonly interviewId: string }) {
  const [notes, setNotes] = useState('');
  const [state, setState] = useState<SaveState>('idle');
  async function save() {
    setState('saving');
    try {
      await patchApplicationInterview(props.applicationId, props.interviewId, { debrief: notes });
      setState('saved');
    } catch {
      setState('failed');
    }
  }
  return (
    <>
      <div className="field" id="own">
        <label htmlFor="db-note">Как прошло интервью, своими словами</label>
        <textarea
          id="db-note"
          maxLength={20_000}
          value={notes}
          onChange={(event) => {
            setNotes(event.currentTarget.value);
            setState('idle');
          }}
        />
      </div>
      {state === 'saved' ? <StatusLine state="ok" text="Разбор сохранён" /> : null}
      {state === 'failed' ? (
        <StatusLine state="err" text="Разбор не сохранился. Попробуйте ещё раз." />
      ) : null}
      <div className="actions m-commit">
        <Button
          variant="primary"
          disabled={state === 'saving' || notes.trim() === ''}
          onClick={() => void save()}
        >
          <Icon name="check" />
          Сохранить разбор
        </Button>
      </div>
    </>
  );
}

/**
 * B817: разбор без записи разговоров (флаг `interviewRecording` выключен) — заметки своими
 * словами в самом интервью. Запись и загрузка файла в этом режиме не предлагаются.
 */
export function DebriefOwnWords({ responseId }: { readonly responseId: string }) {
  const load = useCallback((signal: AbortSignal) => findResponse(responseId, signal), [responseId]);
  const { state } = useAsync(load, 'Разбор не загрузился.');
  useScreenChrome({ rootData: { mtight: '1' } });
  const response = state.data;
  const interview = response?.nearestInterview ?? null;
  return (
    <div className="page" data-b640-node="i04" data-b640-section="interview">
      <section className="lead" aria-labelledby="db-title">
        <h2 className="lead-title is-long" id="db-title">
          Как прошло интервью
        </h2>
        {response && interview ? (
          <>
            <DebriefWays responseId={response.id} recording={false} />
            <NotesForm applicationId={response.id} interviewId={interview.id} />
          </>
        ) : null}
        {state.status === 'ready' && (!response || !interview) ? (
          <StatusLine state="wait" text="Интервью по этому отклику ещё не записано." />
        ) : null}
        {state.status === 'error' ? <StatusLine state="err" text={state.error} /> : null}
        {state.status === 'loading' ? (
          <p className="ls-state" role="status">
            <span>Загружаем…</span>
          </p>
        ) : null}
      </section>
    </div>
  );
}
