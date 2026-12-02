import { InfoTip, Link } from '../kit';
import { buildNodePath, type B640Node } from '../routes';
import { useScreenChrome, useShell } from '../shell/ShellContext';
import { BlockError, BlockSkeleton } from '../today/parts';
import { useLoad } from '../today/useLoad';
import { pageAttrs } from './careerPaths';
import { loadGrowth, type GrowthData } from './growthApi';
import { GrowthGoalPick } from './GrowthGoalPick';
import { goalChosenTip, goalCopy, stepTag, wageTip } from './growthModel';
import { formatFork } from './professionPathModel';

type Ready = Extract<GrowthData, { state: 'ready' }>;

const diaryPath = buildNodePath('d00');
const entryPath = (weekStart: string) =>
  `${buildNodePath('d00d')}?week=${encodeURIComponent(weekStart)}`;

function DiarySide() {
  return (
    <section className="card cr-card" aria-labelledby="diary-title">
      <div className="cr-sec-h">
        <h2 id="diary-title">Дневник за год</h2>
      </div>
      <div className="cr-form-act">
        <Link className="btn is-quiet" to={diaryPath}>
          Открыть дневник
        </Link>
      </div>
    </section>
  );
}

function GoalLead(props: {
  readonly company: string;
  readonly title: string;
  readonly onSaved: () => void;
}) {
  return (
    <section className="card cr-card cr-next" aria-labelledby="goal-title">
      <p className="cr-kicker">Цель</p>
      <h2 className="cr-h-xl" id="goal-title">
        Что для вас дальше в компании «{props.company}»?
      </h2>
      <p className="cr-sum">{props.title}</p>
      <GrowthGoalPick current={null} onSaved={props.onSaved} />
    </section>
  );
}

function Steps({ data }: { readonly data: Ready }) {
  const done = data.steps.filter((step) => step.state === 'done').length;
  return (
    <section className="card cr-card" aria-labelledby="steps-title">
      <div className="cr-sec-h">
        <h2 id="steps-title">Шаги к цели</h2>
        {data.steps.length > 0 ? (
          <span className="cr-sec-r num">
            {done} из {data.steps.length}
          </span>
        ) : null}
      </div>
      {data.steps.length === 0 ? (
        <p className="cr-sum">Шагов к цели пока нет: их берём из плана 90 дней и целей дневника.</p>
      ) : (
        <ol className="steps cr-steps">
          {data.steps.map((step) => {
            const tag = stepTag(step.state);
            return (
              <li className={tag.cls} key={`${step.title}-${step.source}`}>
                <div className="cr-grow">
                  <b className="step-title">{step.title}</b>
                  <span className="cr-s step-sub">{step.sub}</span>
                </div>
                <span className={`tag cr-pill ${tag.tag}`}>{tag.text}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** S12: цель, деньги роли и одна кнопка подготовки разговора (макет g10r). */
function GrowLead({ data }: { readonly data: Ready }) {
  const { openConsultant } = useShell();
  const copy = goalCopy(data.goal.kind, data.company);
  return (
    <section className="card cr-card cr-next" aria-labelledby="grow-title">
      <p className="cr-kicker">Цель</p>
      <div className="cr-sec-h">
        <h2 className="cr-h-xl" id="grow-title">
          {copy.title}
        </h2>
        <InfoTip label="Как посчитано" text={goalChosenTip(data.goal.chosenAt)} />
      </div>
      <WageLine data={data} />
      {copy.action ? (
        <div className="cr-form-act">
          <button className="btn is-primary is-lg" type="button" onClick={() => openConsultant()}>
            {copy.action}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function WageLine({ data }: { readonly data: Ready }) {
  if (!data.wage) return null;
  if (data.wage.state === 'thin')
    return (
      <p className="cr-sum">
        {data.title}: мало данных, вакансий с зарплатой{' '}
        <span className="num">{data.wage.sampleSize}</span>
      </p>
    );
  return (
    <p className="cr-sum">
      {data.title}: <b className="num">{formatFork(data.wage.min, data.wage.max)}</b>
      <InfoTip label="Как посчитано" text={wageTip(data.wage.sampleSize)} />
    </p>
  );
}

function Arguments({ data }: { readonly data: Ready }) {
  const copy = goalCopy(data.goal.kind, data.company);
  return (
    <section className="card cr-card" aria-labelledby="arg-title">
      <div className="cr-sec-h">
        <h2 id="arg-title">{copy.side}</h2>
      </div>
      {data.arguments.length === 0 ? (
        <p className="cr-sum">В дневнике пока нет записанных результатов.</p>
      ) : (
        <ul className="cr-lines">
          {data.arguments.map((item) => (
            <li className="cr-row-line" key={item.id}>
              <div className="cr-grow">
                <b>{item.text}</b>
                <span className="cr-s">{item.source}</span>
              </div>
              <Link className="btn is-quiet" to={entryPath(item.weekStart)}>
                Открыть запись
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="cr-form-act">
        <Link className="btn is-quiet" to={diaryPath}>
          Открыть дневник
        </Link>
      </div>
    </section>
  );
}

function NoWorkplace() {
  return (
    <section className="card cr-card cr-next" aria-labelledby="goal-title">
      <h2 className="cr-h-xl" id="goal-title">
        Где вы работаете сейчас?
      </h2>
      <p className="cr-sum">Цель роста ставится для нынешнего места работы из дневника.</p>
      <div className="cr-form-act">
        <Link className="btn is-primary is-lg" to={diaryPath}>
          Открыть дневник
        </Link>
      </div>
    </section>
  );
}

function GrowthBody({ data, reload }: { readonly data: GrowthData; readonly reload: () => void }) {
  if (data.state === 'no_workplace') return <NoWorkplace />;
  if (data.state === 'no_goal')
    return (
      <>
        <GoalLead company={data.company} title={data.title} onSaved={reload} />
        <DiarySide />
      </>
    );
  return (
    <>
      <GrowLead data={data} />
      <div className="cr-two cr-top">
        <Steps data={data} />
        <Arguments data={data} />
      </div>
    </>
  );
}

const stateOf = (data: GrowthData): string => (data.state === 'ready' ? 's12' : 's12a');

/** S12 «Карьера» при «Работаю»: цель роста в нынешней компании (s12a — цель не задана). */
export function GrowthScreen({ node }: { readonly node: B640Node }) {
  const load = useLoad(loadGrowth);
  // Плотные отступы 390 — только у s12; в макете s12a их нет.
  const ready = load.state === 'ready' && load.data.state === 'ready';
  useScreenChrome(ready ? { rootData: { mtight: '1' } } : {});
  if (load.state === 'loading')
    return (
      <div className="page cr-page" {...pageAttrs(node)}>
        <BlockSkeleton label="Собираем шаги к цели" rows={4} />
      </div>
    );
  if (load.state === 'error')
    return (
      <div className="page cr-page" {...pageAttrs(node)}>
        <BlockError text="Не удалось загрузить цель роста." onRetry={load.retry} />
      </div>
    );
  return (
    <div className="page cr-page" {...pageAttrs(node, stateOf(load.data))}>
      <GrowthBody data={load.data} reload={load.retry} />
    </div>
  );
}
