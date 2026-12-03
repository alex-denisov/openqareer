import { useCallback, useEffect, useState } from 'react';
import type { CareerDiaryHorizon } from '../../../../shared/careerDiary';
import type {
  CareerDiaryGoalCard,
  CareerDiaryGoalCards,
} from '../../../../shared/careerDiaryCards';
import { Icon } from '../kit/Icon';
import { InfoTip } from '../kit/InfoTip';
import { StatusLine } from '../kit/ResultLine';
import { buildNodePath, type B640Node } from '../routes';
import { Link } from '../shell/Link';
import { useScreenChrome } from '../shell/ShellContext';
import { listGoalCards } from './diaryApi';
import { getGoalExamples, getRoleTitleRu, type GoalExample } from './goalHintsApi';
import { useRoleTitle } from './roleTitle';
import { GoalItem } from './GoalItem';
import { GoalsMeeting } from './GoalsMeeting';
import { HORIZONS, archiveNote, goalsLead, quarterLabel } from './goalsModel';
import { today } from './model';
import { RetryButton } from './parts';
import './diary.css';
import './goalsList.css';

type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'error' }
  | { readonly state: 'ready'; readonly data: CareerDiaryGoalCards };

function useGoalCards(): readonly [Loaded, () => void] {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    listGoalCards().then(
      (data) => active && setLoaded({ state: 'ready', data }),
      () => active && setLoaded({ state: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  return [loaded, useCallback(() => setAttempt((value) => value + 1), [])];
}

const SOURCE_TEXT =
  'Значения вносите вы: в итоге недели или в карточке цели; рядом — дата замера. ' +
  '«Отстаёт» — если по последнему замеру цель не успевает к сроку при равномерном темпе.';

function AddButtons() {
  return (
    <>
      <Link className="btn" to={buildNodePath('d02b')}>
        <Icon name="plus" />
        Добавить цель
      </Link>
      <Link className="btn" to={buildNodePath('d02k')}>
        <Icon name="upload" />
        Загрузить KPI
      </Link>
    </>
  );
}

function AddActions({ className }: { readonly className?: string }) {
  return (
    <div className={className ? `actions ${className}` : 'actions'}>
      <AddButtons />
    </div>
  );
}

/** Примеры без привязки к профессии: пока нет роли или примеров под неё. */
const GOAL_EXAMPLES: readonly GoalExample[] = [
  { title: 'Выполнить план квартала', measure: '% от плана' },
  { title: 'Закрыть вакансии в команду', measure: 'закрыто по плану найма' },
  { title: 'Сократить срок ключевого процесса', measure: 'дней от начала до результата' },
];

/** Примеры d02c: ещё готовятся, готовы под роль или их нет (нет роли, модель не ответила). */
type RoleExamples =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly items: readonly GoalExample[] }
  | { readonly state: 'none' };

/**
 * B744: примеры под роль кандидата (d02c). B768: пока роль или примеры не пришли —
 * «loading», общие примеры только при отказе модели или без роли.
 */
function useRoleExamples(role: string | null | undefined): RoleExamples {
  const [answer, setAnswer] = useState<{ role: string; items: readonly GoalExample[] | null }>();
  useEffect(() => {
    if (!role) return undefined;
    let active = true;
    getGoalExamples(role).then(
      (items) => active && setAnswer({ role, items }),
      () => active && setAnswer({ role, items: null }),
    );
    return () => {
      active = false;
    };
  }, [role]);
  if (role === undefined) return { state: 'loading' };
  if (role === null) return { state: 'none' };
  if (answer?.role !== role) return { state: 'loading' };
  return answer.items ? { state: 'ready', items: answer.items } : { state: 'none' };
}

/** Название роли в тексте экрана по-русски; модели уходит роль как есть. */
function useRoleLabel(role: string | null | undefined): string | null | undefined {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    if (!role) return undefined;
    let active = true;
    getRoleTitleRu(role).then(
      (titleRu) => active && setLabel(titleRu),
      () => active && setLabel(null),
    );
    return () => {
      active = false;
    };
  }, [role]);
  return role ? (label ?? role) : role;
}

/** Пусто (d02c): вопрос о целях в роли кандидата и пример. */
function NoGoals() {
  const role = useRoleTitle();
  const forRole = useRoleExamples(role);
  const label = useRoleLabel(role);
  return (
    <section className="lead" aria-labelledby="gc-t">
      <div className="lead-head">
        <h2 className="lead-title gc-title" id="gc-t">
          {label
            ? `Какие цели в роли «${label}» в первом квартале?`
            : 'Какие у вас цели на этот квартал?'}
        </h2>
        <InfoTip
          label="Пояснение"
          text="Цели обычно ставит руководитель. Спросите на первой встрече, как будет измеряться успех к 90-му дню."
        />
      </div>
      <div className="actions">
        <Link className="btn is-primary" to={buildNodePath('d02b')}>
          <Icon name="plus" />
          Добавить цель
        </Link>
        <Link className="btn" to={buildNodePath('d02k')}>
          <Icon name="upload" />
          Загрузить KPI
        </Link>
      </div>
      <GoalExamples examples={forRole} label={label} />
    </section>
  );
}

function GoalExamples({
  examples,
  label,
}: {
  readonly examples: RoleExamples;
  readonly label: string | null | undefined;
}) {
  const forRole = examples.state !== 'none' && label;
  const rows = examples.state === 'ready' ? examples.items : GOAL_EXAMPLES;
  return (
    <div className="ghost" aria-label={forRole ? 'Пример целей для роли' : 'Пример целей'}>
      <p className="ghost-cap">{forRole ? `Пример для роли «${label}»` : 'Пример'}</p>
      {examples.state === 'loading' ? (
        <StatusLine state="wait" text="Загружаем примеры" />
      ) : (
        rows.map((example) => (
          <p className="gc-ex" key={example.title}>
            <strong>{example.title}</strong>
            <span className="row-sub"> · {example.measure}</span>
          </p>
        ))
      )}
    </div>
  );
}

function Archive({ cards }: { readonly cards: readonly CareerDiaryGoalCard[] }) {
  if (cards.length === 0) return null;
  return (
    <section className="mod" aria-labelledby="kp-arch">
      <div className="eyebrow">
        <Icon name="minus" />
        {`Архив · ${cards.length}`}
      </div>
      {cards.map((card, index) => (
        <h3 className="mod-title" id={index === 0 ? 'kp-arch' : undefined} key={card.id}>
          <Link to={buildNodePath('d02a', { goalId: card.id })}>{card.title}</Link>
          {card.details.archive ? (
            <InfoTip label="Почему в архиве" text={archiveNote(card.details.archive, today())} />
          ) : null}
        </h3>
      ))}
    </section>
  );
}

interface HorizonSegProps {
  readonly value: CareerDiaryHorizon;
  readonly onChange: (value: CareerDiaryHorizon) => void;
}

function HorizonSeg({ value, onChange }: HorizonSegProps) {
  return (
    <div className="seg dn-seg" role="group" aria-label="Горизонт целей">
      {HORIZONS.map((option) => (
        <button
          key={option.value}
          className="seg-i"
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function GoalsLead({ data }: { readonly data: CareerDiaryGoalCards }) {
  const now = today();
  const [horizon, setHorizon] = useState<CareerDiaryHorizon>('quarter');
  const lead = goalsLead(data.items);
  // Макет d02: на «Квартале» после квартальных целей идут и годовые — с целью этого квартала.
  const shown =
    horizon === 'quarter'
      ? [
          ...data.items.filter((card) => card.horizon === 'quarter'),
          ...data.items.filter((card) => card.horizon === 'year'),
        ]
      : data.items.filter((card) => card.horizon === horizon);
  return (
    <section className="lead gl-lead" aria-labelledby="kp-title">
      <div className="gl-top">
        <div className="lead-head">
          <h2 className="lead-title is-long" id="kp-title">
            {lead.title}
          </h2>
          <InfoTip label="Откуда цифры" text={SOURCE_TEXT} />
        </div>
        <p className="lead-sub">{quarterLabel(now)}</p>
        <div className={lead.focus ? 'actions' : 'actions only-desk'}>
          {lead.focus ? (
            <Link className="btn is-primary" to={buildNodePath('d02a', { goalId: lead.focus.id })}>
              <Icon name="target" />
              Разобрать
            </Link>
          ) : null}
          <span className="gl-add-d only-desk">
            <AddButtons />
          </span>
        </div>
      </div>
      <div className="gl-body">
        <HorizonSeg value={horizon} onChange={setHorizon} />
        {shown.length > 0 ? (
          <ul className="dn-goals">
            {shown.map((card) => (
              <GoalItem key={card.id} card={card} now={now} quarterView={horizon === 'quarter'} />
            ))}
          </ul>
        ) : (
          <p className="vl-empty">На этот срок целей нет.</p>
        )}
        <AddActions className="gl-add-m" />
      </div>
    </section>
  );
}

/** Экран d02 «Цели и показатели»: цели по горизонтам, показатели, архив; пусто — d02c. */
export function GoalsScreen({ node }: { readonly node: B640Node }) {
  const [loaded, retry] = useGoalCards();
  // Как у макетов d02 и d02c (`data-mtight`).
  useScreenChrome({ rootData: { mtight: '1' } });
  const empty =
    loaded.state === 'ready' && loaded.data.items.length === 0 && loaded.data.archived.length === 0;
  return (
    <div
      className={empty ? 'page' : 'page two gl-page'}
      data-b640-node={node.code}
      data-b640-section={node.section}
    >
      <div className="col">
        {loaded.state === 'loading' ? <StatusLine state="wait" text="Загружаем цели" /> : null}
        {loaded.state === 'error' ? (
          <StatusLine
            state="err"
            text="Цели не загрузились"
            action={<RetryButton onClick={retry} />}
          />
        ) : null}
        {empty ? <NoGoals /> : null}
        {loaded.state === 'ready' && !empty ? (
          <>
            <GoalsLead data={loaded.data} />
            <Archive cards={loaded.data.archived} />
          </>
        ) : null}
      </div>
      {empty ? null : (
        <div className="col">
          <GoalsMeeting />
        </div>
      )}
    </div>
  );
}
