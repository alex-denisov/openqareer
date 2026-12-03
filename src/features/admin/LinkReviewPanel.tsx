import { useState } from 'react';
import {
  answerLinkReview,
  getLinkReview,
  handOverLink,
  type CardLink,
  type ReviewView,
} from './companiesApi';
import { Btn, ErrorLine } from './cardControls';
import { useCardAction } from './useCardAction';

/** B817 stage 4: hand a hard link over for review, see the rule the platform found, answer «верно» / «неверно». */
const HARD = new Set(['unparsed', 'empty']);
const KIND_LABEL: Readonly<Record<string, string>> = {
  handover: 'Отдано на разбор',
  auto_enqueue: 'Поставлено в очередь само',
  claimed: 'Взято в работу',
  page_read: 'Страница прочитана',
  proposal: 'Предложено правило',
  check_passed: 'Проверка прошла',
  check_failed: 'Проверка не прошла',
  attempt_failed: 'Попытка не удалась',
  failed: 'Разобрать не удалось',
  rule_active: 'Правило включено',
  owner_right: 'Вы ответили: верно',
  owner_wrong: 'Вы ответили: неверно',
  rule_failing: 'Правило дало пустой проход',
  degraded: 'Правило выведено из работы',
  skipped: 'Пропущено',
  budget: 'Упёрлось в лимит',
};

function safeHref(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined;
}

function RuleBlock({ view }: { view: ReviewView }) {
  const { rule } = view;
  if (!rule) return null;
  return (
    <div className="admin-companies-check" role="status">
      <strong>Найденное правило</strong>
      <p>{rule.plain}</p>
      {rule.check ? (
        <p>
          Проверка: {rule.check.reason}
          {rule.status === 'active' ? '' : ' Правило пока не действует.'}
        </p>
      ) : null}
      {rule.check && rule.check.samples.length > 0 ? (
        <ul className="admin-companies-samples" aria-label="Найденные вакансии">
          {rule.check.samples.map((s) => (
            <li key={s.url + s.title}>
              <a href={safeHref(s.url)} target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Journal({ view }: { view: ReviewView }) {
  if (view.log.length === 0) return null;
  return (
    <details>
      <summary>Журнал попыток</summary>
      <ul className="admin-companies-samples">
        {view.log.map((entry, index) => (
          <li key={`${entry.at}-${index}`}>
            {new Date(entry.at).toLocaleString('ru-RU')} · {KIND_LABEL[entry.kind] ?? entry.kind}
            {entry.detail ? `: ${entry.detail}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

interface BodyProps {
  readonly view: ReviewView;
  readonly companyKey: string;
  readonly placementId: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly act: (work: () => Promise<ReviewView>) => void;
}

function ReviewBody({ view, companyKey, placementId, busy, error, act }: BodyProps) {
  const [comment, setComment] = useState('');
  const state = view.queue?.state;
  const canAnswer = state === 'done' && view.rule?.status === 'active';
  const answer = (verdict: 'right' | 'wrong') =>
    act(() => answerLinkReview(companyKey, placementId, verdict, comment));
  return (
    <div>
      {view.queue ? (
        <p>
          <strong>{view.queue.label}</strong>
          {view.queue.lastReason && state !== 'done' ? `: ${view.queue.lastReason}` : ''}
          {view.queue.comment ? ` Ваш комментарий: ${view.queue.comment}` : ''}
        </p>
      ) : (
        <p className="admin-note">Ссылка не в очереди на разбор.</p>
      )}
      <RuleBlock view={view} />
      <label className="admin-companies-field">
        <span>Комментарий</span>
        <input
          className="admin-input"
          value={comment}
          placeholder="Например: вакансии внизу, под кнопкой"
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <div className="admin-companies-actions">
        {canAnswer ? (
          <>
            <Btn primary label="Верно" disabled={busy} onClick={() => answer('right')} />
            <Btn label="Неверно" disabled={busy} onClick={() => answer('wrong')} />
          </>
        ) : null}
        <Btn
          label={view.queue ? 'Отдать на разбор снова' : 'Отдать на разбор'}
          disabled={busy || state === 'in_work'}
          onClick={() => act(() => handOverLink(companyKey, placementId, comment))}
        />
      </div>
      <ErrorLine text={error} />
      <Journal view={view} />
    </div>
  );
}

export function LinkReviewPanel({ companyKey, link }: { companyKey: string; link: CardLink }) {
  const [view, setView] = useState<ReviewView | null>(null);
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useCardAction(() => undefined);
  const id = link.placementId;
  const eligible =
    (link.type === 'site' || link.type === 'other') &&
    !id.startsWith('reference:') &&
    link.sourceId;
  if (!eligible) return null;
  const toggle = async () => {
    if (!open && !view) await run(async () => setView(await getLinkReview(companyKey, id)));
    setOpen((v) => !v);
  };
  const act = (work: () => Promise<ReviewView>) => void run(async () => setView(await work()));
  const label = open
    ? 'Скрыть разбор'
    : HARD.has(link.state.code)
      ? 'Разбор: ссылка не читается'
      : 'Разбор';
  return (
    <section className="admin-companies-review" aria-label="Разбор ссылки">
      <Btn label={label} disabled={busy} onClick={toggle} />
      {open && view ? (
        <ReviewBody {...{ view, companyKey, busy, error, act }} placementId={id} />
      ) : (
        <ErrorLine text={error} />
      )}
    </section>
  );
}
