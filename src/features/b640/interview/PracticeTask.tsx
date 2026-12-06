import type { ReactNode } from 'react';
import type { InterviewAnswerMode } from '../../interview/interviewSimulatorApi';
import type { TariffQuotaStatus } from '../../tariffs/tariffQuotaApi';
import { Button, Icon, InfoTip } from '../kit';
import type { PracticeTask as Task } from './data/practiceApi';
import { shownPoints } from './model/practiceModel';

/** Пояснение нужно только там, где задача собрана по должности. */
function basisTip(task: Task): string | null {
  if (task.basis === 'vacancy') return null;
  return (task.caseKind ?? 'system') === 'system'
    ? 'По должности: в сохранённом описании вакансии нет деталей о системе.'
    : 'По должности из отклика.';
}

function HowToAnswer(props: {
  readonly mode: InterviewAnswerMode;
  readonly voice: boolean;
  readonly onMode: (mode: InterviewAnswerMode) => void;
}) {
  if (!props.voice) return null;
  const options = [
    ['voice', 'mic', 'Голосом'],
    ['text', 'edit', 'Текстом'],
  ] as const;
  return (
    <fieldset className="decide pre-act">
      <legend>Как отвечать</legend>
      <div className="seg-ctl sd-two" role="radiogroup" aria-label="Как отвечать">
        {options.map(([value, icon, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="sd-how"
              checked={props.mode === value}
              onChange={() => props.onMode(value)}
            />
            <span>
              <Icon name={icon} />
              {label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Requirements({ task }: { readonly task: Task }) {
  const tip = basisTip(task);
  return (
    <section className="sd-task" aria-labelledby="sa-task">
      <h3 className="mod-title" id="sa-task">
        Что важно в задаче
        {tip ? <InfoTip label="Пояснение" text={tip} /> : null}
      </h3>
      <ul className="sd-reqs">
        {shownPoints(task).map((point) => (
          <li key={point}>
            <span>{point}</span>
          </li>
        ))}
      </ul>
      <p className="sd-time">
        <Icon name="timer" />
        <span>
          <span className="num">{task.timeLimitMinutes}</span> минут на ответ
        </span>
      </p>
    </section>
  );
}

function quotaLine(quota: TariffQuotaStatus | null): string | null {
  if (!quota) return null;
  return quota.limit === null || quota.remaining === null
    ? 'Пробные интервью: без лимита'
    : `Пробные интервью: осталось ${quota.remaining} из ${quota.limit}`;
}

/** I3a: что важно в задаче, время и способ ответа; «Начать» заводит тренировку. */
export function PracticeTask(props: {
  readonly task: Task;
  readonly subtitle: string;
  readonly mode: InterviewAnswerMode;
  readonly voice: boolean;
  readonly quota: TariffQuotaStatus | null;
  readonly busy: boolean;
  /** Тренировка уже идёт: способ ответа выбран. */
  readonly running: boolean;
  /** Вместо «Начать»: возврат к ответу или переход на тариф. */
  readonly action: ReactNode | null;
  readonly onMode: (mode: InterviewAnswerMode) => void;
  readonly onStart: () => void;
}) {
  const { task } = props;
  const quota = quotaLine(props.quota);
  return (
    <section className="lead" aria-labelledby="sa-title">
      <h2 className="lead-title is-long" id="sa-title">
        {task.title}
      </h2>
      <p className="lead-sub">{props.subtitle}</p>
      <Requirements task={task} />
      {props.running ? null : (
        <HowToAnswer mode={props.mode} voice={props.voice} onMode={props.onMode} />
      )}
      {props.action ?? (
        <>
          <div className="actions">
            <Button variant="primary" busy={props.busy} onClick={props.onStart}>
              <Icon name="play" />
              Начать
            </Button>
            {quota ? <small className="act-q num">{quota}</small> : null}
          </div>
        </>
      )}
    </section>
  );
}
