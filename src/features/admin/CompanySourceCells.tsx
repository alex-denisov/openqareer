import { CaretDown, CaretUp } from '@phosphor-icons/react';
import { pluralRu } from '../../../shared/pluralRu';
import {
  COMPANY_VIEWS,
  SOURCE_TYPES,
  type CompanyListItem,
  type CompanySortKey,
  type CompanyView,
} from './companiesApi';
import {
  SOURCE_LABEL,
  VIEW_LABEL,
  sourceCellIcon,
  sourceCellText,
  sourceCellTone,
} from './companiesModel';
import type { CompaniesListState } from './useAdminCompanies';

/** B817 stage 3b: one status cell per source (icon + words), the sortable column head and the three views. */

export function SourceCells({ item }: { item: CompanyListItem }) {
  return (
    <>
      {SOURCE_TYPES.map((type) => {
        const cell = item.sources[type];
        const Icon = sourceCellIcon(cell);
        const text = sourceCellText(cell);
        return (
          <span
            key={type}
            className={`admin-companies-source is-${sourceCellTone(cell)}`}
            title={`${SOURCE_LABEL[type]}: ${text}`}
          >
            <Icon size={16} aria-hidden="true" />
            <span className="admin-companies-source__text">
              <span className="admin-companies-source__type">{SOURCE_LABEL[type]}: </span>
              {text}
            </span>
          </span>
        );
      })}
    </>
  );
}

function SortButton(props: {
  readonly label: string;
  readonly asc: CompanySortKey;
  readonly desc?: CompanySortKey;
  readonly current: CompanySortKey;
  readonly onSort: (key: CompanySortKey) => void;
}) {
  const active = props.current === props.asc || props.current === props.desc;
  const Caret = props.current === props.desc ? CaretUp : CaretDown;
  const next = props.desc && props.current === props.asc ? props.desc : props.asc;
  return (
    <button
      type="button"
      className="admin-companies-sort"
      aria-pressed={active}
      aria-label={`Сортировать: ${props.label}`}
      onClick={() => props.onSort(next)}
    >
      {props.label}
      {active ? <Caret size={12} aria-hidden="true" /> : null}
    </button>
  );
}

export function ColumnHead(props: {
  readonly sort: CompanySortKey;
  readonly onSort: (key: CompanySortKey) => void;
}) {
  return (
    <div className="admin-companies-head" role="group" aria-label="Порядок списка">
      <span />
      <span className="admin-note">Компания</span>
      {SOURCE_TYPES.map((type) => (
        <SortButton
          key={type}
          label={SOURCE_LABEL[type]}
          asc={type}
          desc={`${type}_desc`}
          current={props.sort}
          onSort={props.onSort}
        />
      ))}
      <SortButton label="Вакансии" asc="vacancies" current={props.sort} onSort={props.onSort} />
      <SortButton label="Проверка" asc="checked" current={props.sort} onSort={props.onSort} />
    </div>
  );
}

const COMPANY_FORMS: [string, string, string] = ['компания', 'компании', 'компаний'];

export function ViewTabs(props: {
  readonly view: CompanyView;
  readonly list: CompaniesListState;
  readonly onView: (view: CompanyView) => void;
}) {
  const counts = props.list.counts;
  const count = (view: CompanyView): number | null =>
    counts === null
      ? null
      : view === 'all'
        ? counts.companies
        : view === 'reviewed'
          ? counts.reviewed
          : counts.problem;
  return (
    <div className="admin-companies-views" role="group" aria-label="Какие компании показывать">
      {COMPANY_VIEWS.map((view) => {
        const n = count(view);
        return (
          <button
            key={view}
            type="button"
            className="admin-btn is-secondary admin-companies-view"
            aria-pressed={props.view === view}
            onClick={() => props.onView(view)}
          >
            {VIEW_LABEL[view]}
            {n === null ? null : (
              <span className="admin-companies-view__n" title={pluralRu(n, COMPANY_FORMS)}>
                {n}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
