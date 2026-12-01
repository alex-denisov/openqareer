import { MagnifyingGlass } from '@phosphor-icons/react';
import {
  COMPANY_SORT_KEYS,
  EMPTY_FIELD_KEYS,
  EMPTY_FILTERS,
  LINK_STATE_CODES,
  LINK_TYPES,
  type CompanyListFilters,
  type CompanySortKey,
  type LinkStateCode,
  type LinkType,
} from './companiesApi';
import { EMPTY_FIELD_LABEL, LINK_STATE_LABEL, LINK_TYPE_LABEL, SORT_LABEL } from './companiesModel';

/** B817 stage 1: the filter panel. Every control maps 1:1 to a query parameter (see `filtersToParams`). */
interface Props {
  readonly filters: CompanyListFilters;
  readonly onChange: (next: CompanyListFilters) => void;
}

const ATS_PLATFORMS = [
  'greenhouse',
  'lever',
  'ashby',
  'workday',
  'smartrecruiters',
  'recruitee',
  'bamboohr',
  'teamtailor',
];

type Setter = (patch: Partial<CompanyListFilters>) => void;
type Option = readonly [value: string, label: string];

function SelectField(props: {
  label: string;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="admin-companies-field">
      <span>{props.label}</span>
      <select
        className="admin-input"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      >
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

const LINK_TYPE_OPTIONS: readonly Option[] = [
  ['', 'Любой'],
  ...LINK_TYPES.map((t): Option => [t, LINK_TYPE_LABEL[t]]),
];
const LINK_MODE_OPTIONS: readonly Option[] = [
  ['any', 'Не важно'],
  ['has', 'Есть'],
  ['none', 'Нет'],
  ['state', 'В состоянии'],
];
const LINK_STATE_OPTIONS: readonly Option[] = [
  ['', 'Выберите'],
  ...LINK_STATE_CODES.map((c): Option => [c, LINK_STATE_LABEL[c]]),
];
const EMPTY_FIELD_OPTIONS: readonly Option[] = [
  ['', 'Любое'],
  ...EMPTY_FIELD_KEYS.map((k): Option => [k, EMPTY_FIELD_LABEL[k] ?? k]),
];
const SORT_OPTIONS: readonly Option[] = COMPANY_SORT_KEYS.map((k): Option => [k, SORT_LABEL[k]]);

function LinkFilters({ filters, set }: { filters: CompanyListFilters; set: Setter }) {
  return (
    <>
      <SelectField
        label="Тип ссылки"
        value={filters.linkType}
        options={LINK_TYPE_OPTIONS}
        onChange={(v) => set({ linkType: v as LinkType | '' })}
      />
      <SelectField
        label="Ссылка"
        value={filters.linkMode}
        options={LINK_MODE_OPTIONS}
        onChange={(v) => set({ linkMode: v as CompanyListFilters['linkMode'] })}
      />
      {filters.linkMode === 'state' ? (
        <SelectField
          label="Состояние"
          value={filters.linkState}
          options={LINK_STATE_OPTIONS}
          onChange={(v) => set({ linkState: v as LinkStateCode | '' })}
        />
      ) : null}
    </>
  );
}

function Check(props: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label>
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />{' '}
      {props.label}
    </label>
  );
}

function FlagFilters({ filters, set }: { filters: CompanyListFilters; set: Setter }) {
  return (
    <fieldset className="admin-companies-checks">
      <legend>Признаки</legend>
      <Check
        label="Подозрительное название"
        checked={filters.suspiciousName}
        onChange={(v) => set({ suspiciousName: v })}
      />
      <Check
        label="Возможный дубль"
        checked={filters.possibleDuplicate}
        onChange={(v) => set({ possibleDuplicate: v })}
      />
      <Check
        label="Есть спрос кандидатов"
        checked={filters.hasDemand}
        onChange={(v) => set({ hasDemand: v })}
      />
    </fieldset>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="admin-companies-field is-wide">
      <span>Поиск</span>
      <span className="admin-companies-search">
        <MagnifyingGlass size={16} aria-hidden="true" />
        <input
          className="admin-input"
          type="search"
          value={value}
          placeholder="Название, другое название или адрес"
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
    </label>
  );
}

function AtsField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="admin-companies-field">
      <span>Платформа ATS</span>
      <input
        className="admin-input"
        list="admin-companies-ats"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id="admin-companies-ats">
        {ATS_PLATFORMS.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </label>
  );
}

export function CompaniesFilters({ filters, onChange }: Props) {
  const set: Setter = (patch) => onChange({ ...filters, ...patch });
  const dirty = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  return (
    <form
      className="admin-companies-filters"
      role="search"
      aria-label="Фильтры компаний"
      onSubmit={(e) => e.preventDefault()}
    >
      <SearchField value={filters.q} onChange={(q) => set({ q })} />
      <LinkFilters filters={filters} set={set} />
      <AtsField value={filters.ats} onChange={(ats) => set({ ats })} />
      <SelectField
        label="Пустое поле"
        value={filters.emptyField}
        options={EMPTY_FIELD_OPTIONS}
        onChange={(emptyField) => set({ emptyField })}
      />
      <SelectField
        label="Порядок"
        value={filters.sort}
        options={SORT_OPTIONS}
        onChange={(v) => set({ sort: v as CompanySortKey })}
      />
      <FlagFilters filters={filters} set={set} />
      {dirty ? (
        <button
          type="button"
          className="admin-btn is-secondary"
          onClick={() => onChange(EMPTY_FILTERS)}
        >
          Сбросить фильтры
        </button>
      ) : null}
    </form>
  );
}
