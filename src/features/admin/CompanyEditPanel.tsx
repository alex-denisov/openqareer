import { useState } from 'react';
import {
  mergeCompany,
  patchCompany,
  revertCompanyEdit,
  type CompanyCardData,
  type CompanyPatch,
} from './companiesApi';
import { Btn, ErrorLine } from './cardControls';
import { useCardAction } from './useCardAction';

/** B817 stage 2: edit the company's fields, see what applying them is doing, undo a change. */
const FIELD_LABEL: Readonly<Record<string, string>> = {
  company_name: 'Название',
  website_url: 'Сайт',
  careers_url: 'Страница вакансий',
  linkedin_url: 'LinkedIn',
  linkedin_org_id: 'LinkedIn ID',
  status: 'Состояние',
  geo: 'Страны',
  industry: 'Отрасль',
  domain_group: 'Группа отраслей',
  notes: 'Заметка',
  alias: 'Другое название',
  parent: 'Головная компания',
  division: 'Подразделение',
  merge: 'Объединение',
};

interface Draft {
  readonly name: string;
  readonly websiteUrl: string;
  readonly industry: string;
  readonly domainGroup: string;
  readonly geo: string;
  readonly linkedinOrgId: string;
  readonly notes: string;
  readonly aliases: string;
  readonly divisions: string;
  readonly parentKey: string;
}

export function draftOf(data: CompanyCardData): Draft {
  const c = data.company;
  return {
    name: c.name,
    websiteUrl: c.websiteUrl ?? '',
    industry: c.industry ?? '',
    domainGroup: c.domainGroup ?? '',
    geo: c.geo ?? '',
    linkedinOrgId: c.linkedinOrgId ?? '',
    notes: data.curation.notes ?? '',
    aliases: '',
    divisions: '',
    parentKey: data.curation.parentKey ?? '',
  };
}

const nullable = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** Only the fields that differ from the card; nothing is sent for an untouched form. */
export function patchOf(data: CompanyCardData, draft: Draft): CompanyPatch {
  const was = draftOf(data);
  const patch: Record<string, unknown> = {};
  if (draft.name.trim() !== was.name) patch.name = draft.name.trim();
  if (draft.websiteUrl !== was.websiteUrl) patch.websiteUrl = nullable(draft.websiteUrl);
  if (draft.industry !== was.industry) patch.industry = nullable(draft.industry);
  if (draft.domainGroup !== was.domainGroup) patch.domainGroup = nullable(draft.domainGroup);
  if (draft.geo !== was.geo) patch.geo = nullable(draft.geo);
  if (draft.linkedinOrgId !== was.linkedinOrgId)
    patch.linkedinOrgId = nullable(draft.linkedinOrgId);
  if (draft.notes !== was.notes) patch.notes = nullable(draft.notes);
  if (draft.parentKey !== was.parentKey) patch.parentKey = nullable(draft.parentKey);
  const aliases = draft.aliases
    .split(/[\n;]/)
    .map((a) => a.trim())
    .filter(Boolean);
  if (aliases.length > 0) patch.aliases = aliases;
  const divisions = draft.divisions
    .split(/[\n;]/)
    .map((a) => a.trim())
    .filter(Boolean);
  if (divisions.length > 0) patch.divisions = divisions;
  return patch as CompanyPatch;
}

function TextField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  wide?: boolean;
  area?: boolean;
}) {
  const Tag = props.area ? 'textarea' : 'input';
  return (
    <label className={`admin-companies-field${props.wide ? ' is-wide' : ''}`}>
      <span>{props.label}</span>
      <Tag
        className="admin-input"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

export function ApplyProgress({ data }: { data: CompanyCardData }) {
  const { rename, visibility } = data.curation;
  const lines: string[] = [];
  if (rename && rename.status !== 'done') {
    lines.push(
      `Название «${rename.newName}» применяется к собранным вакансиям: обработано записей — ${rename.rowsDone}.`,
    );
  }
  if (rename && rename.status === 'done')
    lines.push(`Название «${rename.newName}» применено к собранным вакансиям.`);
  if (visibility.open > 0)
    lines.push('Вакансии убираются из списков или возвращаются в них: задача идёт.');
  else if (visibility.hiddenTotal > 0)
    lines.push(`Убрано из списков: ${visibility.hiddenTotal} вакансий. Отклики и «Хочу» остаются.`);
  if (lines.length === 0) return null;
  return (
    <div className="admin-companies-progress" role="status">
      {lines.map((line) => (
        <p key={line} className="admin-note">
          {line}
        </p>
      ))}
    </div>
  );
}

export function EditHistory({
  data,
  onRevert,
  busy,
}: {
  data: CompanyCardData;
  onRevert: (id: number) => void;
  busy: boolean;
}) {
  const edits = data.curation.edits.filter((e) => e.kind !== 'revert');
  if (edits.length === 0) return null;
  return (
    <details className="admin-companies-more">
      <summary>Правки администратора ({edits.length})</summary>
      <ul className="admin-companies-samples">
        {edits.map((e) => (
          <li key={e.editId}>
            <strong>
              {FIELD_LABEL[e.field ?? ''] ?? (e.kind.startsWith('link_') ? 'Ссылка' : e.kind)}
            </strong>
            {e.before !== null || e.after !== null
              ? `: ${e.before ?? 'пусто'} → ${e.after ?? 'пусто'}`
              : ''}{' '}
            <span className="admin-note">{e.actor}</span>{' '}
            {e.reverted ? (
              <span className="admin-note">отменена</span>
            ) : (
              <button
                type="button"
                className="admin-btn is-secondary"
                disabled={busy}
                onClick={() => onRevert(e.editId)}
              >
                Отменить правку
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

const FIELDS: readonly { key: keyof Draft; label: string; wide?: boolean }[] = [
  { key: 'name', label: 'Название' },
  { key: 'websiteUrl', label: 'Сайт' },
  { key: 'industry', label: 'Отрасль' },
  { key: 'domainGroup', label: 'Группа отраслей' },
  { key: 'geo', label: 'Страны' },
  { key: 'linkedinOrgId', label: 'LinkedIn ID (число)' },
  { key: 'parentKey', label: 'Головная компания (ключ)' },
  { key: 'aliases', label: 'Добавить другие названия (через «;»)' },
  { key: 'divisions', label: 'Подразделения группы, как их видит кандидат (через «;»)' },
  { key: 'notes', label: 'Заметка', wide: true },
];

function EditFields(props: { draft: Draft; set: (field: keyof Draft) => (value: string) => void }) {
  return (
    <div className="admin-companies-filters">
      {FIELDS.map((f) => (
        <TextField
          key={f.key}
          label={f.label}
          value={props.draft[f.key]}
          onChange={props.set(f.key)}
          wide={f.wide}
          area={f.key === 'notes'}
        />
      ))}
    </div>
  );
}

function NamesNote({ data }: { data: CompanyCardData }) {
  const { aliases, divisions = [], children = [] } = data.curation;
  return (
    <>
      {divisions.length > 0 ? (
        <p className="admin-note">Подразделения: {divisions.join(', ')}</p>
      ) : null}
      {children.length > 0 ? (
        <p className="admin-note">Дочерние компании: {children.map((c) => c.name).join(', ')}</p>
      ) : null}
      {aliases.length > 0 ? (
        <p className="admin-note">Другие названия: {aliases.join(', ')}</p>
      ) : null}
    </>
  );
}

function MergeRow(props: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  onMerge: () => void;
}) {
  return (
    <div className="admin-companies-filters">
      <TextField
        label="Объединить эту запись с компанией (ключ)"
        value={props.value}
        onChange={props.onChange}
      />
      <Btn
        label="Объединить"
        disabled={props.disabled || props.value.trim() === ''}
        onClick={props.onMerge}
      />
    </div>
  );
}

function SaveRow(props: {
  busy: boolean;
  changed: boolean;
  hidden: boolean;
  onSave: () => void;
  onToggle: () => void;
}) {
  return (
    <div className="admin-companies-actions">
      <Btn
        primary
        label="Сохранить"
        disabled={!props.changed || props.busy}
        onClick={props.onSave}
      />
      <Btn
        label={props.hidden ? 'Показать компанию' : 'Скрыть компанию'}
        disabled={props.busy}
        onClick={props.onToggle}
      />
    </div>
  );
}

export function CompanyEditPanel({
  data,
  onChanged,
}: {
  data: CompanyCardData;
  onChanged: () => void;
}) {
  const key = data.company.companyKey;
  const [draft, setDraft] = useState<Draft>(() => draftOf(data));
  const [mergeInto, setMergeInto] = useState('');
  const { busy, error, run } = useCardAction(onChanged);
  const set = (field: keyof Draft) => (value: string) =>
    setDraft((d) => ({ ...d, [field]: value }));
  const patch = patchOf(data, draft);
  const hidden = data.company.status === 'hidden';
  const toggle = { status: hidden ? 'active' : 'hidden' } as const;
  return (
    <section className="admin-companies-edit" aria-label="Правка компании">
      <h3>Правка компании</h3>
      <EditFields draft={draft} set={set} />
      <NamesNote data={data} />
      <ErrorLine text={error} />
      <SaveRow
        busy={busy}
        changed={Object.keys(patch).length > 0}
        hidden={hidden}
        onSave={() => run(() => patchCompany(key, patch))}
        onToggle={() => run(() => patchCompany(key, toggle))}
      />
      <MergeRow
        value={mergeInto}
        onChange={setMergeInto}
        disabled={busy}
        onMerge={() => run(() => mergeCompany(key, mergeInto.trim()))}
      />
      {hidden ? (
        <p className="admin-note">Компания скрыта: её вакансии не показываются кандидатам.</p>
      ) : null}
      <ApplyProgress data={data} />
      <EditHistory
        data={data}
        busy={busy}
        onRevert={(id) => run(() => revertCompanyEdit(key, id))}
      />
    </section>
  );
}
