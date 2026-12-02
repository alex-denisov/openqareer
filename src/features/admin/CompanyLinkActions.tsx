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
import { useCardAction } from './useCardAction';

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
      setProblem(failure instanceof Error && failure.message ? failure.message : 'Проверка не удалась.');
    } finally {
      setChecking(false);
    }
  };
  return { result, checking, problem, check };
}

function Checked(props: { checking: boolean; problem: string | null; result: LinkCheckResult | null }) {
  return (
    <>
      {props.checking ? <p className="admin-note" aria-busy="true">Читаю адрес…</p> : null}
      {props.problem ? <p role="alert" className="admin-companies-flag">{props.problem}</p> : null}
      {props.result ? <CheckResult result={props.result} /> : null}
    </>
  );
}

export function AddLinkForm({ companyKey, onChanged }: { companyKey: string; onChanged: () => void }) {
  const [type, setType] = useState<LinkType>('site');
  const [url, setUrl] = useState('');
  const [comment, setComment] = useState('');
  const { busy, error, run } = useCardAction(onChanged);
  const { result, checking, problem, check } = useCheck();
  const ready = url.trim() !== '';
  return (
    <section className="admin-companies-add" aria-label="Добавить ссылку">
      <h3>Добавить ссылку</h3>
      <div className="admin-companies-filters">
        <label className="admin-companies-field">
          <span>Тип</span>
          <select className="admin-input" value={type} onChange={(e) => setType(e.target.value as LinkType)}>
            {LINK_TYPES.map((t) => (
              <option key={t} value={t}>
                {LINK_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-companies-field">
          <span>Адрес</span>
          <input className="admin-input" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" />
        </label>
        <label className="admin-companies-field">
          <span>Комментарий</span>
          <input className="admin-input" value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>
      </div>
      {error ? <p role="alert" className="admin-companies-flag">{error}</p> : null}
      <div className="admin-companies-actions">
        <button type="button" className="admin-btn is-secondary" disabled={!ready || checking} onClick={() => check(url, type)}>
          Проверить сейчас
        </button>
        <button
          type="button"
          className="admin-btn"
          disabled={!ready || busy}
          onClick={async () => {
            const ok = await run(() => addCompanyLink(companyKey, { type, url, ...(comment.trim() ? { comment: comment.trim() } : {}) }));
            if (ok) {
              setUrl('');
              setComment('');
            }
          }}
        >
          Добавить
        </button>
      </div>
      <p className="admin-note">Новая ссылка будет прочитана на ближайшем проходе.</p>
      <Checked checking={checking} problem={problem} result={result} />
    </section>
  );
}

export function LinkActions({ companyKey, link, onChanged }: { companyKey: string; link: CardLink; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(link.url ?? '');
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useCardAction(onChanged);
  const { result, checking, problem, check } = useCheck();
  const id = link.placementId;
  const reference = id.startsWith('reference:');
  return (
    <div className="admin-companies-link__actions">
      <div className="admin-companies-actions">
        {link.url ? (
          <button type="button" className="admin-btn is-secondary" disabled={checking} onClick={() => check(link.url as string, link.type)}>
            Проверить сейчас
          </button>
        ) : null}
        {reference ? null : (
          <>
            <button type="button" className="admin-btn is-secondary" disabled={busy} onClick={() => run(() => patchCompanyLink(companyKey, id, { polled: !link.polled }))}>
              {link.polled ? 'Выключить' : 'Включить'}
            </button>
            <button type="button" className="admin-btn is-secondary" disabled={busy} onClick={() => setEditing((v) => !v)}>
              Изменить адрес
            </button>
            {confirming ? (
              <>
                <span className="admin-note">Вакансии этой ссылки уйдут из списков.</span>
                <button type="button" className="admin-btn" disabled={busy} onClick={() => run(() => deleteCompanyLink(companyKey, id))}>
                  Да, удалить
                </button>
                <button type="button" className="admin-btn is-secondary" onClick={() => setConfirming(false)}>
                  Нет
                </button>
              </>
            ) : (
              <button type="button" className="admin-btn is-secondary" disabled={busy} onClick={() => setConfirming(true)}>
                Удалить
              </button>
            )}
          </>
        )}
      </div>
      {editing ? (
        <div className="admin-companies-search">
          <input className="admin-input" aria-label="Новый адрес" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" />
          <button
            type="button"
            className="admin-btn"
            disabled={busy || url.trim() === ''}
            onClick={async () => {
              if (await run(() => patchCompanyLink(companyKey, id, { url, type: link.type }))) setEditing(false);
            }}
          >
            Сохранить адрес
          </button>
        </div>
      ) : null}
      {link.comment ? <p className="admin-note">Комментарий: {link.comment}</p> : null}
      {error ? <p role="alert" className="admin-companies-flag">{error}</p> : null}
      <Checked checking={checking} problem={problem} result={result} />
    </div>
  );
}
