import { ArrowsClockwise, CaretDown, CaretRight, Warning } from '@phosphor-icons/react';
import { pluralRu } from '../../../shared/pluralRu';
import type { CompanyListItem } from './companiesApi';
import { COMPANIES_PAGE_SIZE } from './companiesApi';
import { CompanyCleanupPanel } from './CompanyCleanupPanel';
import { EMPTY_FIELD_LABEL, SUSPICIOUS_LABEL, whenLabel } from './companiesModel';
import { CompaniesFilters } from './CompaniesFilters';
import { CompanyCardPanel } from './CompanyCardPanel';
import { ColumnHead, SourceCells, ViewTabs } from './CompanySourceCells';
import type { AdminCompaniesModel, CompaniesListState } from './useAdminCompanies';

/** B817 stage 1: filter panel + company list with an inline card, replacing the coverage list. */
const COMPANY_FORMS: [string, string, string] = ['компания', 'компании', 'компаний'];

function Marks({ item }: { item: CompanyListItem }) {
  const marks = [
    ...item.suspicious.map((r) => SUSPICIOUS_LABEL[r] ?? r),
    ...(item.possibleDuplicate ? ['возможный дубль'] : []),
  ];
  if (marks.length === 0) return null;
  return (
    <span className="admin-companies-marks">
      <Warning size={12} aria-hidden="true" /> {marks.join(' · ')}
    </span>
  );
}

function RowDetail({ model }: { model: AdminCompaniesModel }) {
  return (
    <div className="admin-companies-detail">
      {model.card.status === 'loading' ? (
        <p className="admin-note" aria-busy="true">
          Загружаю карточку…
        </p>
      ) : null}
      {model.card.status === 'error' ? (
        <p role="alert" className="admin-companies-flag">
          Карточка не пришла. Нажмите на строку ещё раз.
        </p>
      ) : null}
      {model.card.status === 'ready' ? (
        <CompanyCardPanel data={model.card.card} now={model.now} onChanged={model.onChanged} />
      ) : null}
    </div>
  );
}

function Row({ item, model }: { item: CompanyListItem; model: AdminCompaniesModel }) {
  const open = model.card.status !== 'closed' && model.card.companyKey === item.companyKey;
  const Caret = open ? CaretDown : CaretRight;
  return (
    <li className="admin-companies-item">
      <button
        type="button"
        className="admin-companies-row"
        aria-expanded={open}
        onClick={() => model.onOpen(item.companyKey)}
      >
        <Caret size={14} aria-hidden="true" />
        <span className="admin-companies-row__name">
          <strong>{item.name}</strong>
          <code>{item.companyKey}</code>
          <Marks item={item} />
          {item.emptyFields.length > 0 ? (
            <span className="admin-note">
              Нет: {item.emptyFields.map((f) => EMPTY_FIELD_LABEL[f] ?? f).join(', ')}
            </span>
          ) : null}
        </span>
        <SourceCells item={item} />
        <span className="admin-companies-row__count">
          {item.vacancies}
          <small>вакансий</small>
          {item.demand > 0 ? <small>«Хочу»: {item.demand}</small> : null}
        </span>
        <span className="admin-companies-row__checked">
          {whenLabel(item.lastCheckedAt, model.now)}
        </span>
      </button>
      {open ? <RowDetail model={model} /> : null}
    </li>
  );
}

function Foot({ model }: { model: AdminCompaniesModel }) {
  const { list } = model;
  if (list.status === 'error') {
    return (
      <div className="admin-coverage-alert is-warning" role="alert">
        <Warning size={16} aria-hidden="true" />
        <div>Список не пришёл. Показанные строки остаются.</div>
        <button type="button" className="admin-btn is-secondary" onClick={model.onRetry}>
          <ArrowsClockwise size={16} aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }
  if (list.nextCursor === null)
    return <span>Показаны все: {pluralRu(list.items.length, COMPANY_FORMS)}</span>;
  return (
    <>
      <span>
        Показано {list.items.length}
        {list.total !== null ? ` из ${list.total}` : ''}
      </span>
      <button
        type="button"
        className="admin-btn is-secondary"
        disabled={list.status === 'loading'}
        aria-busy={list.status === 'loading'}
        onClick={model.onMore}
      >
        Показать ещё {COMPANIES_PAGE_SIZE}
      </button>
    </>
  );
}

function PendingNote({ list }: { list: CompaniesListState }) {
  if (list.counts === null || list.counts.pending === 0) return null;
  return (
    <p className="admin-note" role="status">
      Статусы источников досчитываются в фоне, осталось {list.counts.pending}. Фильтры по источникам
      пока их не видят.
    </p>
  );
}

export function AdminCompaniesSection({ model }: { model: AdminCompaniesModel }) {
  const { list } = model;
  const firstLoad = list.status === 'loading' && list.items.length === 0;
  return (
    <section className="admin-companies" aria-labelledby="admin-companies-title">
      <div className="admin-coverage-section-title">
        <h2 id="admin-companies-title">Компании и их ссылки</h2>
        <span className="admin-note">
          Компании с источником или вакансиями
          {list.computedAt ? `. Сводка обновлена ${whenLabel(list.computedAt, model.now)}` : ''}
        </span>
      </div>
      <CompanyCleanupPanel />
      <ViewTabs
        view={model.filters.view}
        list={list}
        onView={(view) => model.onFilters({ ...model.filters, view })}
      />
      <PendingNote list={list} />
      <CompaniesFilters filters={model.filters} onChange={model.onFilters} />
      <div className="admin-coverage-panel" aria-busy={list.status === 'loading'}>
        {firstLoad ? <div className="admin-coverage-skel" /> : null}
        {list.status === 'ready' && list.items.length === 0 ? (
          <p className="admin-companies-empty">
            Под эти фильтры компаний нет. Сводка пересчитывается в фоне, свежие данные могут
            появиться позже.
          </p>
        ) : null}
        <ColumnHead
          sort={model.filters.sort}
          onSort={(sort) => model.onFilters({ ...model.filters, sort })}
        />
        <ul className="admin-companies-list" aria-label="Компании">
          {list.items.map((item) => (
            <Row key={item.companyKey} item={item} model={model} />
          ))}
        </ul>
        {firstLoad ? null : (
          <div className="admin-coverage-list-foot">
            <Foot model={model} />
          </div>
        )}
      </div>
    </section>
  );
}
