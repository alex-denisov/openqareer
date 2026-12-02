import { ArrowSquareOut } from '@phosphor-icons/react';
import type { CardLink, CompanyCardData } from './companiesApi';
import { CompanyEditPanel } from './CompanyEditPanel';
import { AddLinkForm, LinkActions } from './CompanyLinkActions';
import {
  LINK_STATE_ICON,
  LINK_TYPE_LABEL,
  SUSPICIOUS_LABEL,
  stateTone,
  whenAheadLabel,
  whenLabel,
} from './companiesModel';

/** B817: a company's fields and its links with states; stage 2 adds the editing controls. */
/** Addresses come from discovery data: only http(s) may become a link. */
function safeHref(url: string | null): string | undefined {
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

export function StateBadge({ link }: { link: Pick<CardLink, 'state'> }) {
  const Icon = LINK_STATE_ICON[link.state.code];
  return (
    <span className={`admin-companies-state is-${stateTone(link.state.code)}`}>
      <Icon size={14} aria-hidden="true" />
      {link.state.label}
    </span>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="admin-companies-fact">
      <dt>{label}</dt>
      <dd className={value ? undefined : 'is-empty'}>{value || 'не заполнено'}</dd>
    </div>
  );
}

function LinkMore({ link }: { link: CardLink }) {
  if (!link.state.detail && link.samples.length === 0) return null;
  return (
    <details className="admin-companies-more">
      <summary>Подробнее</summary>
      {link.state.detail ? <code>{link.state.detail}</code> : null}
      {link.sourceId ? (
        <p className="admin-note">
          Источник: <code>{link.sourceId}</code>
        </p>
      ) : null}
      {link.samples.length > 0 ? (
        <ul className="admin-companies-samples" aria-label="Примеры вакансий">
          {link.samples.map((s) => (
            <li key={s.id}>
              <a href={safeHref(s.url)} target="_blank" rel="noreferrer noopener">
                {s.title || s.url}
                <ArrowSquareOut size={12} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

function LinkRow({
  link,
  now,
  companyKey,
  onChanged,
}: {
  link: CardLink;
  now: number;
  companyKey: string;
  onChanged: () => void;
}) {
  const where = [link.platform, link.boardId].filter(Boolean).join(' · ');
  return (
    <li className="admin-companies-link">
      <div className="admin-companies-link__head">
        <strong>{LINK_TYPE_LABEL[link.type]}</strong>
        <StateBadge link={link} />
        <span className="admin-companies-link__count">{link.vacancies} вакансий</span>
      </div>
      {link.url ? (
        <a
          className="admin-companies-link__url"
          href={safeHref(link.url)}
          target="_blank"
          rel="noreferrer noopener"
        >
          {link.url}
        </a>
      ) : (
        <span className="admin-companies-link__url is-empty">адреса нет</span>
      )}
      {where ? <p className="admin-note">Распознано: {where}</p> : null}
      {link.state.reason ? (
        <p className="admin-companies-link__reason">{link.state.reason}</p>
      ) : null}
      <p className="admin-note">
        Проверка: {whenLabel(link.lastCheckedAt, now)} · успех: {whenLabel(link.lastSuccessAt, now)}{' '}
        · следующая: {whenAheadLabel(link.nextCheckAt, now)} · добавлена:{' '}
        {link.addedBy === 'admin' ? 'вы' : 'нашли сами'}
      </p>
      <LinkMore link={link} />
      <LinkActions companyKey={companyKey} link={link} onChanged={onChanged} />
    </li>
  );
}

function Facts({ company: c }: { company: CompanyCardData['company'] }) {
  return (
    <dl className="admin-companies-facts">
      <Field label="Название" value={c.name} />
      <Field label="Сайт" value={c.websiteUrl} />
      <Field label="Страница вакансий" value={c.careersUrl} />
      <Field label="LinkedIn ID" value={c.linkedinOrgId} />
      <Field label="Отрасль" value={c.industry} />
      <Field label="Группа отраслей" value={c.domainGroup} />
      <Field label="Страны" value={c.geo} />
      <Field label="Состояние" value={statusText(c.status)} />
    </dl>
  );
}

function statusText(status: string): string {
  if (status === 'active') return 'активна';
  return status === 'hidden' ? 'скрыта' : status;
}

export function CompanyCardPanel({
  data,
  now,
  onChanged,
}: {
  data: CompanyCardData;
  now: number;
  onChanged: () => void;
}) {
  const c = data.company;
  return (
    <div className="admin-companies-card">
      <Facts company={c} />
      {c.suspicious.length > 0 ? (
        <p className="admin-companies-flag" role="note">
          Название стоит проверить: {c.suspicious.map((r) => SUSPICIOUS_LABEL[r] ?? r).join(', ')}.
        </p>
      ) : null}
      <h3>Ссылки</h3>
      {data.links.length === 0 ? (
        <p className="admin-note">Ссылок нет: платформа эту компанию не читает.</p>
      ) : (
        <ul className="admin-companies-links">
          {data.links.map((link) => (
            <LinkRow
              key={link.placementId}
              link={link}
              now={now}
              companyKey={c.companyKey}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
      <AddLinkForm companyKey={c.companyKey} onChanged={onChanged} />
      <CompanyEditPanel
        key={`${c.companyKey}:${data.curation.edits.length}`}
        data={data}
        onChanged={onChanged}
      />
    </div>
  );
}
