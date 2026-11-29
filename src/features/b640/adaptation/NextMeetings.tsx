import { useState, type FormEvent } from 'react';
import type { CareerDiaryMeeting } from '../../../../shared/careerDiaryCards';
import { Button } from '../kit/Button';
import { StatusLine } from '../kit/ResultLine';
import { meetingWhen } from '../today/workingModel';
import { Field } from './StartPlan';

const TIME = /^\d{2}:\d{2}$/u;

export interface NextMeetingsProps {
  readonly meetings: readonly CareerDiaryMeeting[];
  readonly onSave: (meetings: readonly CareerDiaryMeeting[]) => Promise<void>;
}

function newId(): string {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function MeetingList({
  meetings,
  busy,
  onRemove,
}: {
  readonly meetings: readonly CareerDiaryMeeting[];
  readonly busy: boolean;
  readonly onRemove: (id: string) => void;
}) {
  if (meetings.length === 0) return null;
  return (
    <ul className="facts">
      {meetings.map((meeting) => (
        <li className="fact" key={meeting.id}>
          <span className="k">{meetingWhen(meeting.at)}</span>
          <span className="v">{meeting.what}</span>
          <button
            className="row-act"
            type="button"
            disabled={busy}
            onClick={() => onRemove(meeting.id)}
          >
            Убрать
          </button>
        </li>
      ))}
    </ul>
  );
}

function useSave(onSave: NextMeetingsProps['onSave']) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save(next: readonly CareerDiaryMeeting[]): Promise<boolean> {
    setBusy(true);
    setFailed(false);
    try {
      await onSave(next);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, failed, save };
}

/** d01c: встречи, которые кандидат назначил; ближайшая будущая видна на «Сегодня» (s03d). */
interface MeetingDraft {
  readonly what: string;
  readonly day: string;
  readonly time: string;
}

const EMPTY_DRAFT: MeetingDraft = { what: '', day: '', time: '' };

function MeetingFields({
  draft,
  onChange,
}: {
  readonly draft: MeetingDraft;
  readonly onChange: (draft: MeetingDraft) => void;
}) {
  return (
    <>
      <Field
        id="nm-what"
        label="Что"
        value={draft.what}
        onChange={(what) => onChange({ ...draft, what })}
      />
      <Field
        id="nm-day"
        label="День"
        type="date"
        className="gb-date"
        value={draft.day}
        onChange={(day) => onChange({ ...draft, day })}
      />
      <div className="gb-f">
        <label htmlFor="nm-time">Время</label>
        <input
          id="nm-time"
          type="time"
          value={draft.time}
          onChange={(event) => onChange({ ...draft, time: event.currentTarget.value })}
        />
      </div>
    </>
  );
}

export function NextMeetings({ meetings, onSave }: NextMeetingsProps) {
  const [draft, setDraft] = useState<MeetingDraft>(EMPTY_DRAFT);
  const { what, day, time } = draft;
  const { busy, failed, save } = useSave(onSave);
  const ready = what.trim() !== '' && day !== '' && TIME.test(time);
  async function add(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const meeting = { id: newId(), what: what.trim(), at: `${day}T${time}` };
    if (await save([...meetings, meeting])) {
      setDraft(EMPTY_DRAFT);
    }
  }
  return (
    <div className="dn-fs">
      <h3>Следующие встречи</h3>
      <MeetingList
        meetings={meetings}
        busy={busy}
        onRemove={(id) => void save(meetings.filter((item) => item.id !== id))}
      />
      <form className="gb-form" aria-label="Новая встреча" onSubmit={(event) => void add(event)}>
        <MeetingFields draft={draft} onChange={setDraft} />
        {failed ? (
          <StatusLine state="err" text="Встреча не сохранилась, попробуйте ещё раз" />
        ) : null}
        <div className="actions">
          <Button icon="plus" type="submit" busy={busy} disabled={!ready}>
            Добавить встречу
          </Button>
        </div>
      </form>
    </div>
  );
}
