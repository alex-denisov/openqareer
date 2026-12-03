import { useState } from 'react';
import {
  LINK_TYPES,
  addCompanyLink,
  checkLinkNow,
  deleteCompanyLink,
  patchCompanyLink,
  type CardLink,
  type LinkCheckResult,
  type LinkType,
} from './companiesApi';
import { LINK_TYPE_LABEL } from './companiesModel';
import { Btn, ErrorLine } from './cardControls';
import { useCardAction } from './useCardAction';
import { LinkReviewPanel } from './LinkReviewPanel';

/** B817 stage 2: add a link, check an address, switch off, change the address, remove. */
function safeHref(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined;
}

export function CheckResult({ result }: { result: LinkCheckResult }) {
  return (
    <div className="admin-companies-check" role="status">
      <strong>{result.label}</strong>
      <p>{result.reason}</p>
      {result.samples.length > 0 ? (
        <ul className="admin-companies-samples" aria-label="Найденные вакансии">
          {result.samples.map((s) => (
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

function useCheck() {
  const [result, setResult] = useState<LinkCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const check = async (url: string, type?: LinkType) => {
    setChecking(true);
    setProblem(null);
    setResult(null);
    try {
      setResult(await checkLinkNow(url, type));
    } catch (failure) {
      setProblem(
        failure instanceof Error && failure.message ? failure.message : 'Проверка не удалась.',
      );
    } finally {
      setChecking(false);
    }
  };
  return { result, checking, problem, check };
}

function Checked(props: {
  checking: boolean;
  problem: string | null;
  result: LinkCheckResult | null;
}) {
  return (
    <>
      {props.checking ? (
        <p className="admin-note" aria-busy="true">
          Читаю адрес…
        </p>
      ) : null}
      {props.problem ? (
        <p role="alert" className="admin-companies-flag">
          {props.problem}
        </p>
      ) : null}
      {props.result ? <CheckResult result={props.result} /> : null}
    </>
  );
}

function AddLinkFields(props: {
  type: LinkType;
  url: string;
  comment: string;
  onType: (t: LinkType) => void;
  onUrl: (v: string) => void;
  onComment: (v: string) => void;
}) {
  const { type, url, comment, onType, onUrl, onComment } = props;
  return (
    <div className="admin-companies-filters">
      <label className="admin-companies-field">
        <span>Тип</span>
        <select
          className="admin-input"
          value={type}
          onChange={(e) => onType(e.target.value as LinkType)}
        >
          {LINK_TYPES.map((t) => (
            <option key={t} value={t}>
              {LINK_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="admin-companies-field">
        <span>Адрес</span>
        <input
          className="admin-input"
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          inputMode="url"
        />
      </label>
      <label className="admin-companies-field">
        <span>Комментарий</span>
        <input
          className="admin-input"
          value={comment}
          onChange={(e) => onComment(e.target.value)}
        />
      </label>
    </div>
  );
}

export function AddLinkForm({
  companyKey,
  onChanged,
}: {
  companyKey: string;
  onChanged: () => void;
}) {
  const [type, setType] = useState<LinkType>('site');
  const [url, setUrl] = useState('');
  const [comment, setComment] = useState('');
  const { busy, error, run } = useCardAction(onChanged);
  const { result, checking, problem, check } = useCheck();
  const ready = url.trim() !== '';
  const add = async () => {
    const body = { type, url, ...(comment.trim() ? { comment: comment.trim() } : {}) };
    if (await run(() => addCompanyLink(companyKey, body))) {
      setUrl('');
      setComment('');
    }
  };
  return (
    <section className="admin-companies-add" aria-label="Добавить ссылку">
      <h3>Добавить ссылку</h3>
      <AddLinkFields
        type={type}
        url={url}
        comment={comment}
        onType={setType}
        onUrl={setUrl}
        onComment={setComment}
      />
      <ErrorLine text={error} />
      <div className="admin-companies-actions">
        <Btn
          label="Проверить сейчас"
          disabled={!ready || checking}
          onClick={() => check(url, type)}
        />
        <Btn primary label="Добавить" disabled={!ready || busy} onClick={add} />
      </div>
      <p className="admin-note">Новая ссылка будет прочитана на ближайшем проходе.</p>
      <Checked checking={checking} problem={problem} result={result} />
    </section>
  );
}

function DeleteControl(props: {
  confirming: boolean;
  busy: boolean;
  onAsk: (v: boolean) => void;
  onDelete: () => void;
}) {
  const { confirming, busy, onAsk, onDelete } = props;
  if (!confirming) return <Btn label="Удалить" disabled={busy} onClick={() => onAsk(true)} />;
  return (
    <>
      <span className="admin-note">Вакансии этой ссылки уйдут из списков.</span>
      <Btn primary label="Да, удалить" disabled={busy} onClick={onDelete} />
      <Btn label="Нет" onClick={() => onAsk(false)} />
    </>
  );
}

function AddressEditor(props: {
  url: string;
  busy: boolean;
  onUrl: (v: string) => void;
  onSave: () => void;
}) {
  return (
    <div className="admin-companies-search">
      <input
        className="admin-input"
        aria-label="Новый адрес"
        value={props.url}
        onChange={(e) => props.onUrl(e.target.value)}
        inputMode="url"
      />
      <Btn
        primary
        label="Сохранить адрес"
        disabled={props.busy || props.url.trim() === ''}
        onClick={props.onSave}
      />
    </div>
  );
}

interface LinkButtonsProps {
  companyKey: string;
  link: CardLink;
  busy: boolean;
  checking: boolean;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  check: (url: string, type?: LinkType) => void;
  setEditing: (update: (v: boolean) => boolean) => void;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
}

function LinkButtons(p: LinkButtonsProps) {
  const { companyKey, link, busy, run } = p;
  const id = link.placementId;
  return (
    <div className="admin-companies-actions">
      {link.url ? (
        <Btn
          label="Проверить сейчас"
          disabled={p.checking}
          onClick={() => p.check(link.url as string, link.type)}
        />
      ) : null}
      {id.startsWith('reference:') ? null : (
        <>
          <Btn
            label={link.polled ? 'Выключить' : 'Включить'}
            disabled={busy}
            onClick={() => run(() => patchCompanyLink(companyKey, id, { polled: !link.polled }))}
          />
          <Btn label="Изменить адрес" disabled={busy} onClick={() => p.setEditing((v) => !v)} />
          <DeleteControl
            confirming={p.confirming}
            busy={busy}
            onAsk={p.setConfirming}
            onDelete={() => run(() => deleteCompanyLink(companyKey, id))}
          />
        </>
      )}
    </div>
  );
}

export function LinkActions({
  companyKey,
  link,
  onChanged,
}: {
  companyKey: string;
  link: CardLink;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(link.url ?? '');
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useCardAction(onChanged);
  const { result, checking, problem, check } = useCheck();
  const id = link.placementId;
  const saveAddress = async () => {
    if (await run(() => patchCompanyLink(companyKey, id, { url, type: link.type })))
      setEditing(false);
  };
  return (
    <div className="admin-companies-link__actions">
      <LinkButtons
        {...{ companyKey, link, busy, checking, run, check, setEditing, confirming, setConfirming }}
      />
      {editing ? <AddressEditor url={url} busy={busy} onUrl={setUrl} onSave={saveAddress} /> : null}
      {link.comment ? <p className="admin-note">Комментарий: {link.comment}</p> : null}
      <ErrorLine text={error} />
      <Checked checking={checking} problem={problem} result={result} />
      <LinkReviewPanel companyKey={companyKey} link={link} />
    </div>
  );
}
