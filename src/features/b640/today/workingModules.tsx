import { useState, type FormEvent } from 'react';
import type { CareerDiaryAdaptationView } from '../../../../shared/careerDiaryCards';
import type { CareerDiaryWorkplace } from '../../../../shared/careerDiary';
import { addResultLine, getAdaptation, getOverview } from '../adaptation/adaptationApi';
import { dayLabel } from '../adaptation/adaptationModel';
import { Button, Icon, InfoTip, Link, StatusLine } from '../kit';
import { buildNodePath } from '../routes';
import { BlockError, BlockSkeleton, LeadActions, type ScreenAction } from './parts';
import { useLoad } from './useLoad';
import { meetingWhen, nextMeeting } from './workingModel';

const PLAN: ScreenAction = { label: 'Открыть план', icon: 'path', path: buildNodePath('d01') };
const PLAN_DAYS = 90;
const WORKING_CACHE = 'today:working-day';
const RESULT_TIP =
  'Результат вы называете сами: в профиль он попадает с пометкой «с ваших слов» и остаётся редактируемым.';

interface WorkingDay {
  readonly workplace: CareerDiaryWorkplace;
  readonly view: CareerDiaryAdaptationView;
}

/** Основное место работы и его план; места нет — `null`. */
async function loadWorkingDay(): Promise<WorkingDay | null> {
  const overview = await getOverview();
  const workplace = overview.primaryWorkplace;
  if (!workplace) return null;
  return { workplace, view: await getAdaptation(workplace.id) };
}

/** s03d «Работаю»: день плана из 90 и место работы. */
export function OnboardingPlanModule({ title }: { readonly title: string }) {
  const day = useLoad(loadWorkingDay, WORKING_CACHE);
  if (day.state === 'loading') return <BlockSkeleton label="Загружаем план" />;
  const data = day.state === 'ready' ? day.data : null;
  const inPlan = data && data.view.dayNumber >= 1 && data.view.dayNumber <= PLAN_DAYS;
  return (
    <section className="lead" aria-labelledby="today-plan">
      <h2 className="lead-title" id="today-plan">
        {inPlan ? (
          <>
            День <span className="num">{data.view.dayNumber}</span> из{' '}
            <span className="num">{PLAN_DAYS}</span>
          </>
        ) : (
          title
        )}
      </h2>
      {data ? (
        <p className="lead-sub">
          {data.workplace.company}, с {dayLabel(data.workplace.startDate)}
        </p>
      ) : null}
      <LeadActions primary={PLAN} />
    </section>
  );
}

/** s03d: ближайшая встреча плана; будущей нет — блока нет. */
export function NextMeetingModule({ title }: { readonly title: string }) {
  const day = useLoad(loadWorkingDay, WORKING_CACHE);
  if (day.state !== 'ready' || !day.data) return null;
  const meeting = nextMeeting(day.data.view.meetings ?? [], new Date());
  if (!meeting) return null;
  return (
    <section className="mod" aria-labelledby="today-meet">
      <h3 className="mod-title" id="today-meet">
        {title}
      </h3>
      <dl className="kv">
        <dt>Что</dt>
        <dd>{meeting.what}</dd>
        <dt>Когда</dt>
        <dd className="num">{meetingWhen(meeting.at)}</dd>
      </dl>
      <div className="actions">
        <Link className="btn" to={buildNodePath('d01c')}>
          <Icon name="clipboard" />
          Подготовить
        </Link>
      </div>
    </section>
  );
}

interface ResultState {
  readonly ok: boolean;
  readonly text: string;
}

function ResultActions({
  state,
  busy,
  disabled,
}: {
  readonly state: ResultState | null;
  readonly busy: boolean;
  readonly disabled: boolean;
}) {
  return (
    <>
      {state ? <StatusLine state={state.ok ? 'ok' : 'err'} text={state.text} /> : null}
      <div className="actions">
        <Button icon="plus" type="submit" busy={busy} disabled={disabled}>
          Записать в профиль
        </Button>
        {state?.ok ? (
          <Link className="row-act" to={buildNodePath('s01')}>
            Открыть профиль
            <Icon name="right" />
          </Link>
        ) : null}
      </div>
    </>
  );
}

function ResultForm({ workplaceId }: { readonly workplaceId: string }) {
  const [line, setLine] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<ResultState | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!line.trim()) return;
    setBusy(true);
    setState(null);
    try {
      await addResultLine(workplaceId, line.trim());
      setLine('');
      setState({ ok: true, text: 'Записано в профиль' });
    } catch (error) {
      const text =
        error instanceof Error && error.message
          ? error.message
          : 'Не записалось, попробуйте ещё раз';
      setState({ ok: false, text });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)}>
      <div className="why-field">
        <label className="vh" htmlFor="today-result">
          Результат
        </label>
        <input
          id="today-result"
          type="text"
          maxLength={240}
          placeholder="Например: запустила еженедельный релиз"
          value={line}
          onChange={(event) => setLine(event.currentTarget.value)}
        />
      </div>
      <ResultActions state={state} busy={busy} disabled={!line.trim()} />
    </form>
  );
}

/** s03d «В профиль: результат»: строка со слов кандидата под текущим местом работы. */
export function RecordResultModule({ title }: { readonly title: string }) {
  const day = useLoad(loadWorkingDay, WORKING_CACHE);
  if (day.state === 'loading') return null;
  if (day.state === 'error')
    return <BlockError text="Не удалось загрузить план." onRetry={day.retry} />;
  if (!day.data) return null;
  return (
    <section className="mod" aria-labelledby="today-result-title">
      <h3 className="mod-title" id="today-result-title">
        {title}
        <InfoTip label="Как посчитано" text={RESULT_TIP} />
      </h3>
      <ResultForm workplaceId={day.data.workplace.id} />
    </section>
  );
}
