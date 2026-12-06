import { useRef, useState, type ChangeEvent } from 'react';
import type { CandidateStatusId } from '../../../../shared/candidateStatus';
import { resumeFileRefusal, RESUME_FILE_ACCEPT } from '../../workspace/readResumeFile';
import { changeStatus } from '../profile/statusChoice';
import { startResumeImport, useResumeImport } from '../profile/resumeImportStore';
import { Button, Icon, Link, StatusLine, type IconName } from '../kit';
import { buildNodePath } from '../routes';
import { CONSULTANT_PATH } from '../shell/navigation';
import { DEFAULT_GOAL, START_GOALS, START_GOAL_SHORT } from './startModel';
import './start.css';

interface StartScreenProps {
  /** Цель уже выбрана и сохранена (или выбор пропущен): шаг «Ваш опыт». */
  readonly onGoalSaved: () => void;
  readonly onFinish: () => void;
}

function OpenNow() {
  return (
    <section className="st-card st-open" aria-labelledby="st-open-t">
      <h2 id="st-open-t">Можно уже сейчас</h2>
      <div className="st-open-list">
        <Link className="btn is-quiet" to={buildNodePath('s07')}>
          <Icon name="brief2" />
          Открыть вакансии
        </Link>
        <Link className="btn is-quiet" to={CONSULTANT_PATH}>
          <Icon name="chat" />
          Спросить ИИ-консультанта
        </Link>
      </div>
    </section>
  );
}

function GoalStep({
  goal,
  onPick,
  onSave,
  onSkip,
  error,
  busy,
}: {
  readonly goal: CandidateStatusId;
  readonly onPick: (goal: CandidateStatusId) => void;
  readonly onSave: () => void;
  readonly onSkip: () => void;
  readonly error: string | null;
  readonly busy: boolean;
}) {
  return (
    <section className="st-card st-next" aria-labelledby="st-next-t">
      <h2 id="st-next-t">Что вы сейчас ищете?</h2>
      <p>Начнём с того, что вам нужно сейчас. Поменять можно в любой момент.</p>
      <fieldset className="st-choice">
        <legend className="vh">Что вы ищете</legend>
        {START_GOALS.map((option) => (
          <label className="st-opt" key={option.id}>
            <input
              type="radio"
              name="start-goal"
              checked={goal === option.id}
              onChange={() => onPick(option.id)}
            />
            <span className="st-opt-t">{option.label}</span>
            <span className="st-mark">{goal === option.id ? <Icon name="check" /> : null}</span>
          </label>
        ))}
      </fieldset>
      {error ? <StatusLine state="err" text={error} /> : null}
      <div className="st-act">
        <Button variant="primary" busy={busy} onClick={onSave}>
          Выбрать цель
        </Button>
        <Button variant="quiet" onClick={onSkip}>
          Пропустить
        </Button>
      </div>
    </section>
  );
}

function Alt({ icon, to, children }: { icon: IconName; to: string; children: string }) {
  return (
    <Link className="st-alt" to={to}>
      <Icon name={icon} />
      <span>{children}</span>
    </Link>
  );
}

function ResumeDrop({
  fileError,
  onFile,
}: {
  readonly fileError: string | null;
  readonly onFile: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="st-drop">
      <input
        ref={input}
        className="vh"
        type="file"
        accept={RESUME_FILE_ACCEPT}
        aria-label="Файл резюме"
        tabIndex={-1}
        onChange={onFile}
      />
      <Button variant="primary" icon="file" onClick={() => input.current?.click()}>
        Загрузить резюме
      </Button>
      <p>PDF или DOCX, до 10 МБ</p>
      {fileError ? <StatusLine state="err" text={fileError} /> : null}
    </div>
  );
}

function GoalSelect({
  goal,
  onGoal,
}: {
  readonly goal: CandidateStatusId;
  readonly onGoal: (goal: CandidateStatusId) => void;
}) {
  return (
    <label className="st-goal">
      Цель
      <select
        aria-label="Цель поиска"
        value={goal}
        onChange={(event) => onGoal(event.target.value as CandidateStatusId)}
      >
        {START_GOALS.map((option) => (
          <option key={option.id} value={option.id}>
            {START_GOAL_SHORT[option.id]}
          </option>
        ))}
      </select>
    </label>
  );
}

function ExperienceStep({
  goal,
  onGoal,
  onFinish,
  fileError,
  onFile,
}: {
  readonly goal: CandidateStatusId;
  readonly onGoal: (goal: CandidateStatusId) => void;
  readonly onFinish: () => void;
  readonly fileError: string | null;
  readonly onFile: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <section className="st-card st-next" aria-labelledby="st-next-t">
      <h2 id="st-next-t">Расскажите о своём опыте</h2>
      <p>По нему покажем, кем вы можете работать и сколько за это платят.</p>
      <ResumeDrop fileError={fileError} onFile={onFile} />
      <div className="st-alts">
        <Alt icon="brief2" to={buildNodePath('a11')}>
          Импортировать из hh.ru
        </Alt>
        <Alt icon="linkedin" to={buildNodePath('a03')}>
          Импортировать из LinkedIn
        </Alt>
        <Alt icon="mic" to={CONSULTANT_PATH}>
          Расскажу сам
        </Alt>
      </div>
      <div className="st-act st-foot">
        <GoalSelect goal={goal} onGoal={onGoal} />
        <Button variant="quiet" onClick={onFinish}>
          Пропустить
        </Button>
      </div>
    </section>
  );
}

function ReadingStep({ onFinish }: { readonly onFinish: () => void }) {
  return (
    <section className="st-card st-next" aria-labelledby="st-next-t" aria-live="polite">
      <h2 id="st-next-t">Читаем ваше резюме</h2>
      <p>Можно уйти в любой раздел. Итог появится здесь и в уведомлениях.</p>
      <ol className="st-steps">
        <li className="is-run">
          <span className="st-dot" />
          <span className="st-step-t">Места работы, навыки и образование</span>
          <span className="st-step-s">идёт</span>
        </li>
        <li className="is-wait">
          <span className="st-dot" />
          <span className="st-step-t">Кем вы можете работать</span>
          <span className="st-step-s">дальше</span>
        </li>
      </ol>
      <div className="st-act">
        <Button variant="quiet" onClick={onFinish}>
          Пропустить
        </Button>
      </div>
    </section>
  );
}

function DoneStep({ onFinish }: { readonly onFinish: () => void }) {
  return (
    <section className="st-card st-next st-done" aria-labelledby="st-next-t" aria-live="polite">
      <h2 id="st-next-t">Ваш опыт из резюме</h2>
      <p>По нему найдём роли, где вы подходите лучше всего, с зарплатой и вакансиями.</p>
      <div className="st-act">
        <Link className="btn is-primary" to={buildNodePath('s10')} onClick={onFinish}>
          Показать роли
        </Link>
        <Link className="btn is-quiet" to={buildNodePath('p04')} onClick={onFinish}>
          Проверить опыт
        </Link>
      </div>
    </section>
  );
}

function ImportError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="st-card st-next">
      <StatusLine
        state="err"
        text={message}
        action={
          <Button size="sm" icon="repeat" onClick={onRetry}>
            Повторить
          </Button>
        }
      />
    </section>
  );
}

function useStartState(onGoalSaved: () => void) {
  const [step, setStep] = useState<'goal' | 'experience'>('goal');
  const [goal, setGoal] = useState<CandidateStatusId>(DEFAULT_GOAL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const saveGoal = async () => {
    setBusy(true);
    setError(null);
    try {
      await changeStatus({ status: goal, targetProfession: '' }, {});
      onGoalSaved();
      setStep('experience');
    } catch {
      setError('Не удалось сохранить цель. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const refusal = resumeFileRefusal(file);
    setFileError(refusal);
    if (!refusal) void startResumeImport(file);
  };
  return { step, setStep, goal, setGoal, busy, error, fileError, setFileError, saveGoal, onFile };
}

/** Макет today-start.html (o01 → o02 → o03 → g03): первый день, когда дел ещё нет. */
export function StartScreen({ onGoalSaved, onFinish }: StartScreenProps) {
  const state = useStartState(onGoalSaved);
  const resume = useResumeImport();
  let body;
  if (resume.step === 'reading') body = <ReadingStep onFinish={onFinish} />;
  else if (resume.step === 'done') body = <DoneStep onFinish={onFinish} />;
  else if (resume.step === 'error') {
    body = <ImportError message={resume.message} onRetry={() => state.setFileError(null)} />;
  } else if (state.step === 'goal') {
    body = (
      <GoalStep
        goal={state.goal}
        onPick={state.setGoal}
        onSave={() => void state.saveGoal()}
        onSkip={() => state.setStep('experience')}
        error={state.error}
        busy={state.busy}
      />
    );
  } else {
    body = (
      <ExperienceStep
        goal={state.goal}
        onGoal={state.setGoal}
        onFinish={onFinish}
        fileError={state.fileError}
        onFile={state.onFile}
      />
    );
  }
  return (
    <div className="col" data-b640-start="">
      {body}
      <OpenNow />
    </div>
  );
}
