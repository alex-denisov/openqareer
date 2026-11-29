import { useState, type FormEvent } from 'react';
import { apiErrorMessage } from '../../coach/apiClient';
import { getResumeStudio, saveResumeStudioDraft } from '../../resume/resumeApi';
import { forgetSharedRead } from '../../resume/sharedRead';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { Icon, Link, StatusLine, useToast } from '../kit';
import { buildNodePath, type B640Node } from '../routes';
import { useScreenChrome, useShell } from '../shell/ShellContext';
import { BlockError, BlockSkeleton } from '../today/parts';
import { useLoad } from '../today/useLoad';
import {
  applyEducation,
  educationFormOf,
  restoreEducation,
  validateEducation,
  type EducationForm,
  type EducationFormErrors,
} from './educationForm';
import { FormActions, freshDraft, PROFILE_CHANGED } from './ExperienceEditScreen';
import { TextField } from './ExperienceFields';
import { MonthField } from './MonthField';

const PROFILE_PATH = buildNodePath('s01');
type Education = ResumeDraft['education'][number];

function loadDraft(): Promise<ResumeDraft | null> {
  forgetSharedRead('resume');
  return getResumeStudio().then((view) => view.draft);
}

function useSave(entry: Education) {
  const { navigate } = useShell();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function undo() {
    try {
      await saveResumeStudioDraft(restoreEducation(await freshDraft(), entry));
      window.dispatchEvent(new Event(PROFILE_CHANGED));
      toast.show({ text: 'Правка отменена' });
    } catch {
      toast.show({ text: 'Не удалось отменить правку' });
    }
  }

  async function save(form: EducationForm) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const draft = await freshDraft();
      if (!draft.education.some((item) => item.id === entry.id))
        throw new Error('profile_entry_missing');
      await saveResumeStudioDraft(applyEducation(draft, entry.id, form));
      window.dispatchEvent(new Event(PROFILE_CHANGED));
      toast.show({ text: 'Сохранено', undo: { label: 'Отменить', onUndo: () => void undo() } });
      navigate(PROFILE_PATH);
    } catch (reason) {
      setError(apiErrorMessage(reason, 'Не удалось сохранить. Нажмите ещё раз.'));
      setBusy(false);
    }
  }
  return { busy, error, save };
}

interface PeriodProps {
  readonly form: EducationForm;
  readonly error: string | undefined;
  readonly onChange: (patch: Partial<EducationForm>) => void;
}

function StudyPeriod({ form, error, onChange }: PeriodProps) {
  const describedBy = error ? 'ed-pe' : undefined;
  return (
    <fieldset className="pf-dates">
      <legend>Период учёбы</legend>
      <div className="pf-per">
        <MonthField
          id="ed1"
          label="Начало"
          value={form.start}
          invalid={Boolean(error)}
          describedBy={describedBy}
          onChange={(start) => onChange({ start })}
        />
        <MonthField
          id="ed2"
          label="Окончание"
          value={form.studying ? '' : form.end}
          disabled={form.studying}
          invalid={Boolean(error)}
          describedBy={describedBy}
          onChange={(end) => onChange({ end })}
        />
        {error ? (
          <small className="is-err pf-per-err" id="ed-pe">
            <Icon name="warn" />
            {error}
          </small>
        ) : null}
        <div className="pf-sw">
          <label htmlFor="ednow">Ещё учусь здесь</label>
          <input
            className="sw"
            id="ednow"
            type="checkbox"
            role="switch"
            checked={form.studying}
            onChange={(event) => onChange({ studying: event.target.checked })}
          />
        </div>
      </div>
    </fieldset>
  );
}

function Editor({ entry }: { readonly entry: Education }) {
  const [form, setForm] = useState<EducationForm>(() => educationFormOf(entry));
  const [errors, setErrors] = useState<EducationFormErrors>({});
  const { busy, error, save } = useSave(entry);
  const change = (patch: Partial<EducationForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setErrors({});
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateEducation(form);
    setErrors(found);
    if (Object.keys(found).length === 0) void save(form);
  }

  return (
    <form className="pf-form" aria-label="Правка образования" noValidate onSubmit={submit}>
      <div className="pf-two">
        <TextField
          id="edu"
          label="Учебное заведение"
          value={form.institution}
          error={errors.institution}
          onChange={(institution) => change({ institution })}
        />
        <TextField
          id="edq"
          label="Направление"
          value={form.qualification}
          error={undefined}
          onChange={(qualification) => change({ qualification })}
        />
      </div>
      <StudyPeriod form={form} error={errors.period} onChange={change} />
      {error ? <StatusLine state="err" text={error} /> : null}
      <FormActions busy={busy} />
    </form>
  );
}

function Missing() {
  return (
    <>
      <p className="mod-text">Такой записи в профиле нет</p>
      <div className="actions">
        <Link className="btn" to={PROFILE_PATH}>
          <Icon name="back" />
          Открыть профиль
        </Link>
      </div>
    </>
  );
}

export interface EducationEditProps {
  readonly node: B640Node;
  readonly entryId: string;
}

/** p07c «Правка образования»: учебное заведение, направление, период, «Ещё учусь здесь». */
export function EducationEditScreen({ node, entryId }: EducationEditProps) {
  const draft = useLoad(loadDraft);
  const entry =
    draft.state === 'ready'
      ? (draft.data?.education.find((item) => item.id === entryId) ?? null)
      : null;
  useScreenChrome(entry?.institution ? { crumb: entry.institution } : {});
  return (
    <div className="page pf" data-b640-node={node.code} data-b640-section={node.section}>
      <div className="col">
        <section className="lead" aria-labelledby="pf-t">
          <h2 className="lead-title is-long" id="pf-t">
            Правка образования
          </h2>
          {draft.state === 'loading' ? <BlockSkeleton label="Загружаем запись" rows={3} /> : null}
          {draft.state === 'error' ? (
            <BlockError text="Не удалось загрузить запись." onRetry={draft.retry} />
          ) : null}
          {draft.state === 'ready' && entry ? <Editor entry={entry} key={entry.id} /> : null}
          {draft.state === 'ready' && !entry ? <Missing /> : null}
        </section>
      </div>
    </div>
  );
}
