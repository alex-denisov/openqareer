import { useState, type FormEvent } from 'react';
import { saveResumeStudioDraft } from '../../resume/resumeApi';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { Button, Icon } from '../kit';
import { freshDraft, PROFILE_CHANGED } from './ExperienceEditScreen';
import { RESIDENCE_MAX, residenceLine, withResidence } from './residenceModel';

async function saveResidence(city: string): Promise<void> {
  await saveResumeStudioDraft(withResidence(await freshDraft(), city, new Date()));
  window.dispatchEvent(new Event(PROFILE_CHANGED));
}

interface EditorProps {
  readonly initial: string;
  readonly onDone: () => void;
}

function ResidenceEditor({ initial, onDone }: EditorProps) {
  const [city, setCity] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !city.trim()) return;
    setBusy(true);
    setFailed(false);
    try {
      await saveResidence(city);
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="field phead-live-form" noValidate onSubmit={(event) => void submit(event)}>
      <label htmlFor="ph-live">Город проживания</label>
      <input
        id="ph-live"
        type="text"
        autoComplete="address-level2"
        enterKeyHint="done"
        maxLength={RESIDENCE_MAX}
        value={city}
        disabled={busy}
        aria-invalid={failed || undefined}
        aria-describedby={failed ? 'ph-live-e' : undefined}
        onChange={(event) => setCity(event.target.value)}
      />
      {failed ? (
        <small className="is-err" id="ph-live-e" role="alert">
          <Icon name="warn" />
          Город не сохранился
        </small>
      ) : null}
      <div className="actions">
        <Button type="submit" variant="primary" size="sm" disabled={busy || !city.trim()}>
          Сохранить
        </Button>
      </div>
    </form>
  );
}

/** B641: «Живу: Москва · hh.ru · Изменить» в шапке профиля; правка открывает одно поле на месте. */
export function ResidenceRow({ draft }: { readonly draft: ResumeDraft }) {
  const [editing, setEditing] = useState(false);
  const line = residenceLine(draft);
  if (editing)
    return <ResidenceEditor initial={line?.city ?? ''} onDone={() => setEditing(false)} />;
  return (
    <p className="phead-live">
      <span>{line ? `Живу: ${line.city}` : 'Живу: город не указан'}</span>
      {line?.source ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="phead-src">{line.source}</span>
        </>
      ) : null}
      <span aria-hidden="true">·</span>
      <button
        type="button"
        className="phead-edit"
        aria-label="Изменить город проживания"
        onClick={() => setEditing(true)}
      >
        Изменить
      </button>
    </p>
  );
}
