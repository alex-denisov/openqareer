import { useState } from 'react';
import { patchCompany, revertCompanyEdit, type CompanyCardData, type CompanyPatch } from './companiesApi';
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
  if (draft.linkedinOrgId !== was.linkedinOrgId) patch.linkedinOrgId = nullable(draft.linkedinOrgId);
  if (draft.notes !== was.notes) patch.notes = nullable(draft.notes);
  if (draft.parentKey !== was.parentKey) patch.parentKey = nullable(draft.parentKey);
  const aliases = draft.aliases.split(/[\n;]/).map((a) => a.trim()).filter(Boolean);
  if (aliases.length > 0) patch.aliases = aliases;
  return patch as CompanyPatch;
}

function TextField(props: { label: string; value: string; onChange: (v: string) => void; wide?: boolean; area?: boolean }) {
  const Tag = props.area ? 'textarea' : 'input';
  return (
    <label className={`admin-companies-field${props.wide ? ' is-wide' : ''}`}>
      <span>{props.label}</span>
      <Tag className="admin-input" value={props.value} onChange={(e) => props.onChange(e.target.value)} />
    </label>
  );
}

export function ApplyProgress({ data }: { data: CompanyCardData }) {
  const { rename, visibility } = data.curation;
  const lines: string[] = [];
  if (rename && rename.status !== 'done') {
    lines.push(`Название «${rename.newName}» применяется к собранным вакансиям: обработано записей — ${rename.rowsDone}.`);
  }
  if (rename && rename.status === 'done') lines.push(`Название «${rename.newName}» применено к собранным вакансиям.`);
  if (visibility.open > 0) lines.push('Вакансии убираются из списков или возвращаются в них: задача идёт.');
  else if (visibility.hiddenTotal > 0) lines.push(`Убрано из списков: ${visibility.hiddenTotal} вакансий. Отклики и «Хочу» остаются.`);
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

export function EditHistory({ data, onRevert, busy }: { data: CompanyCardData; onRevert: (id: number) => void; busy: boolean }) {
  const edits = data.curation.edits.filter((e) => e.kind !== 'revert');
  if (edits.length === 0) return null;
  return (
    <details className="admin-companies-more">
      <summary>Правки администратора ({edits.length})</summary>
      <ul className="admin-companies-samples">
        {edits.map((e) => (
          <li key={e.editId}>
            <strong>{FIELD_LABEL[e.field ?? ''] ?? (e.kind.startsWith('link_') ? 'Ссылка' : e.kind)}</strong>
            {e.before !== null || e.after !== null ? `: ${e.before ?? 'пусто'} → ${e.after ?? 'пусто'}` : ''}{' '}
            <span className="admin-note">{e.actor}</span>{' '}
            {e.reverted ? (
              <span className="admin-note">отменена</span>
            ) : (
              <button type="button" className="admin-btn is-secondary" disabled={busy} onClick={() => onRevert(e.editId)}>
                Отменить правку
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function CompanyEditPanel({ data, onChanged }: { data: CompanyCardData; onChanged: () => void }) {
  const key = data.company.companyKey;
  const [draft, setDraft] = useState<Draft>(() => draftOf(data));
  const { busy, error, run } = useCardAction(onChanged);
  const set = (field: keyof Draft) => (value: string) => setDraft((d) => ({ ...d, [field]: value }));
  const patch = patchOf(data, draft);
  const dirty = Object.keys(patch).length > 0;
  const hidden = data.company.status === 'hidden';
  return (
    <section className="admin-companies-edit" aria-label="Правка компании">
      <h3>Правка компании</h3>
      <div className="admin-companies-filters">
        <TextField label="Название" value={draft.name} onChange={set('name')} />
        <TextField label="Сайт" value={draft.websiteUrl} onChange={set('websiteUrl')} />
        <TextField label="Отрасль" value={draft.industry} onChange={set('industry')} />
        <TextField label="Группа отраслей" value={draft.domainGroup} onChange={set('domainGroup')} />
        <TextField label="Страны" value={draft.geo} onChange={set('geo')} />
        <TextField label="LinkedIn ID (число)" value={draft.linkedinOrgId} onChange={set('linkedinOrgId')} />
        <TextField label="Головная компания (ключ)" value={draft.parentKey} onChange={set('parentKey')} />
        <TextField label="Добавить другие названия (через «;»)" value={draft.aliases} onChange={set('aliases')} />
        <TextField label="Заметка" value={draft.notes} onChange={set('notes')} wide area />
      </div>
      {data.curation.aliases.length > 0 ? (
        <p className="admin-note">Другие названия: {data.curation.aliases.join(', ')}</p>
      ) : null}
      {error ? (
        <p role="alert" className="admin-companies-flag">
          {error}
        </p>
      ) : null}
      <div className="admin-companies-actions">
        <button type="button" className="admin-btn" disabled={!dirty || busy} onClick={() => run(() => patchCompany(key, patch))}>
          Сохранить
        </button>
        <button
          type="button"
          className="admin-btn is-secondary"
          disabled={busy}
          onClick={() => run(() => patchCompany(key, { status: hidden ? 'active' : 'hidden' }))}
        >
          {hidden ? 'Показать компанию' : 'Скрыть компанию'}
        </button>
      </div>
      {hidden ? <p className="admin-note">Компания скрыта: её вакансии не показываются кандидатам.</p> : null}
      <ApplyProgress data={data} />
      <EditHistory data={data} busy={busy} onRevert={(id) => run(() => revertCompanyEdit(key, id))} />
    </section>
  );
}
