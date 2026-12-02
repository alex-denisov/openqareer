import type { DatabaseSync } from 'node:sqlite';
import { nameKey } from '../freehire/freehireImport';
import type { OverridableColumn } from './curationSchema';

/**
 * B817 stage 2: field edits of one company. The edit is written to the layer
 * (`company_field_override`), applied to the directory row and logged with the
 * value before, so "revert" restores exactly the previous state.
 */
export interface Actor {
  readonly id: string;
  readonly name: string;
}

export interface CompanyPatch {
  readonly name?: string;
  readonly aliases?: readonly string[];
  /** B817 stage 3: names of the company's own brands («Пятерочка» of X5): vacancies under them belong to the group. */
  readonly divisions?: readonly string[];
  /** The name is only a label of the group: vacancies and candidate data keep the wording they have. */
  readonly labelOnly?: boolean;
  readonly parentKey?: string | null;
  readonly websiteUrl?: string | null;
  readonly industry?: string | null;
  readonly domainGroup?: string | null;
  readonly geo?: string | null;
  readonly linkedinOrgId?: string | null;
  readonly status?: 'active' | 'hidden';
  readonly notes?: string | null;
}

const COLUMN_OF: Readonly<Record<string, OverridableColumn>> = {
  name: 'company_name',
  websiteUrl: 'website_url',
  industry: 'industry',
  domainGroup: 'domain_group',
  geo: 'geo',
  linkedinOrgId: 'linkedin_org_id',
  status: 'status',
  notes: 'notes',
};

export class CurationError extends Error {
  constructor(
    readonly code: 'not_found' | 'bad_request' | 'conflict',
    message: string,
  ) {
    super(message);
  }
}

export interface FieldChange {
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly editId: number;
}

export function currentValue(db: DatabaseSync, key: string, column: string): string | null {
  const row = db
    .prepare(`SELECT ${column} AS v FROM company_directory WHERE company_key = ?`)
    .get(key) as { v: string | null } | undefined;
  if (!row) throw new CurationError('not_found', 'Компания не найдена.');
  return row.v;
}

export function log(
  db: DatabaseSync,
  entry: {
    key: string;
    kind: string;
    field: string | null;
    before: string | null;
    after: string | null;
    hadOverride: boolean;
    actor: Actor;
    now: number;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO company_edit_log (company_key, kind, field, before_value, after_value, had_override, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entry.key,
      entry.kind,
      entry.field,
      entry.before,
      entry.after,
      entry.hadOverride ? 1 : 0,
      entry.actor.name,
      entry.now,
    );
  return Number(result.lastInsertRowid);
}

export function setField(
  db: DatabaseSync,
  key: string,
  column: OverridableColumn,
  value: string | null,
  actor: Actor,
  now: number,
  kind = 'field',
): FieldChange | null {
  const before = currentValue(db, key, column);
  const had = db
    .prepare('SELECT value FROM company_field_override WHERE company_key = ? AND field = ?')
    .get(key, column) as { value: string | null } | undefined;
  if (before === value && had !== undefined) return null;
  db.prepare(
    `INSERT INTO company_field_override (company_key, field, value, actor, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(company_key, field) DO UPDATE SET value = excluded.value, actor = excluded.actor, created_at = excluded.created_at`,
  ).run(key, column, value, actor.name, now);
  db.prepare(
    `UPDATE company_directory SET ${column} = ?, updated_at = ? WHERE company_key = ?`,
  ).run(value, new Date(now).toISOString(), key);
  const editId = log(db, {
    key,
    kind,
    field: column,
    before,
    after: value,
    hadOverride: had !== undefined,
    actor,
    now,
  });
  return { field: column, before, after: value, editId };
}

function addAlias(
  db: DatabaseSync,
  key: string,
  alias: string,
  origin: string,
  actor: Actor,
  now: number,
): FieldChange | null {
  const aliasKey = nameKey(alias);
  if (aliasKey.length < 2) throw new CurationError('bad_request', 'Название слишком короткое.');
  const taken = db
    .prepare('SELECT company_key FROM company_alias WHERE alias_key = ?')
    .get(aliasKey) as { company_key: string } | undefined;
  if (taken && taken.company_key !== key)
    throw new CurationError('conflict', 'Это название уже закреплено за другой компанией.');
  if (taken) return null;
  db.prepare(
    'INSERT INTO company_alias (alias_key, company_key, alias, origin, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(aliasKey, key, alias, origin, now);
  const editId = log(db, {
    key,
    kind: 'alias_add',
    field: 'alias',
    before: null,
    after: alias,
    hadOverride: false,
    actor,
    now,
  });
  return { field: 'alias', before: null, after: alias, editId };
}

/** A division is an alias that also marks the name as a brand of the group; the candidate keeps seeing the brand name. */
function addDivision(
  db: DatabaseSync,
  key: string,
  name: string,
  actor: Actor,
  now: number,
): FieldChange | null {
  const aliasKey = nameKey(name);
  if (aliasKey.length < 2) throw new CurationError('bad_request', 'Название слишком короткое.');
  const taken = db
    .prepare('SELECT company_key, origin FROM company_alias WHERE alias_key = ?')
    .get(aliasKey) as { company_key: string; origin: string } | undefined;
  if (taken && taken.company_key !== key)
    throw new CurationError('conflict', 'Это название уже закреплено за другой компанией.');
  if (taken?.origin === 'division') return null;
  if (taken)
    db.prepare('UPDATE company_alias SET origin = ? WHERE alias_key = ?').run('division', aliasKey);
  else
    db.prepare(
      'INSERT INTO company_alias (alias_key, company_key, alias, origin, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(aliasKey, key, name, 'division', now);
  const editId = log(db, {
    key,
    kind: 'division_add',
    field: 'division',
    before: taken?.origin ?? null,
    after: name,
    hadOverride: false,
    actor,
    now,
  });
  return { field: 'division', before: taken?.origin ?? null, after: name, editId };
}

function setParent(
  db: DatabaseSync,
  key: string,
  parentKey: string | null,
  actor: Actor,
  now: number,
): FieldChange | null {
  const before =
    (
      db.prepare('SELECT parent_key AS v FROM company_parent WHERE company_key = ?').get(key) as
        { v: string } | undefined
    )?.v ?? null;
  if (before === parentKey) return null;
  if (parentKey !== null) {
    if (parentKey === key)
      throw new CurationError('bad_request', 'Компания не может быть головной для себя.');
    currentValue(db, parentKey, 'company_name');
    const up = db
      .prepare('SELECT parent_key AS v FROM company_parent WHERE company_key = ?')
      .get(parentKey) as { v: string } | undefined;
    if (up?.v === key)
      throw new CurationError('conflict', 'Головная компания уже ссылается на эту.');
    db.prepare(
      `INSERT INTO company_parent (company_key, parent_key, actor, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(company_key) DO UPDATE SET parent_key = excluded.parent_key, actor = excluded.actor, created_at = excluded.created_at`,
    ).run(key, parentKey, actor.name, now);
  } else {
    db.prepare('DELETE FROM company_parent WHERE company_key = ?').run(key);
  }
  const editId = log(db, {
    key,
    kind: 'parent',
    field: 'parent',
    before,
    after: parentKey,
    hadOverride: false,
    actor,
    now,
  });
  return { field: 'parent', before, after: parentKey, editId };
}

const clean = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Applies a patch inside one transaction; returns what changed (empty = nothing to do). */
export function editCompanyFields(
  db: DatabaseSync,
  key: string,
  patch: CompanyPatch,
  actor: Actor,
  now: number,
  onRename?: (change: FieldChange) => void,
): FieldChange[] {
  const changes: FieldChange[] = [];
  const push = (c: FieldChange | null): void => {
    if (c) changes.push(c);
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    currentValue(db, key, 'company_name');
    for (const [prop, column] of Object.entries(COLUMN_OF)) {
      const value = (patch as Record<string, string | null | undefined>)[prop];
      if (value === undefined) continue;
      const next = clean(value);
      if (column === 'company_name' && next === null)
        throw new CurationError('bad_request', 'Название не может быть пустым.');
      if (column === 'status' && next === null)
        throw new CurationError('bad_request', 'Состояние не может быть пустым.');
      const label = column === 'company_name' && patch.labelOnly === true;
      const change = setField(db, key, column, next, actor, now, label ? 'field_label' : 'field');
      push(change);
      if (change && column === 'company_name' && change.before && !label) {
        push(addAlias(db, key, change.before, 'rename', actor, now));
        onRename?.(change);
      }
    }
    for (const alias of patch.aliases ?? [])
      push(addAlias(db, key, alias.trim(), 'admin', actor, now));
    for (const division of patch.divisions ?? [])
      push(addDivision(db, key, division.trim(), actor, now));
    if (patch.parentKey !== undefined) push(setParent(db, key, patch.parentKey, actor, now));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return changes;
}

interface LogRow {
  edit_id: number;
  company_key: string;
  kind: string;
  field: string | null;
  before_value: string | null;
  after_value: string | null;
  had_override: number;
  reverted_at: number | null;
}

/** Reverts the newest unreverted edit of a field/alias/parent; older edits wait their turn. */
export interface RevertedEdit {
  readonly editId: number;
  readonly field: string | null;
  readonly kind: string;
  readonly before: string | null;
  readonly after: string | null;
}

function assertNewest(db: DatabaseSync, row: LogRow): void {
  const newer = db
    .prepare(
      'SELECT 1 AS hit FROM company_edit_log WHERE company_key = ? AND kind = ? AND field IS ? AND edit_id > ? AND reverted_at IS NULL',
    )
    .get(row.company_key, row.kind, row.field, row.edit_id);
  if (newer) throw new CurationError('conflict', 'Сначала отмените более новую правку этого поля.');
}

export function revertFieldEdit(
  db: DatabaseSync,
  editId: number,
  actor: Actor,
  now: number,
  onReverted?: (original: RevertedEdit) => void,
): FieldChange {
  const row = db
    .prepare('SELECT * FROM company_edit_log WHERE edit_id = ?')
    .get(editId) as unknown as LogRow | undefined;
  if (!row) throw new CurationError('not_found', 'Правка не найдена.');
  if (row.reverted_at !== null) throw new CurationError('conflict', 'Правка уже отменена.');
  assertNewest(db, row);
  db.exec('BEGIN IMMEDIATE');
  try {
    undoEdit(db, row, actor, now);
    onReverted?.({
      editId,
      kind: row.kind,
      field: row.field,
      before: row.before_value,
      after: row.after_value,
    });
    db.prepare('UPDATE company_edit_log SET reverted_at = ? WHERE edit_id = ?').run(now, editId);
    const undoId = log(db, {
      key: row.company_key,
      kind: 'revert',
      field: row.field,
      before: row.after_value,
      after: row.before_value,
      hadOverride: false,
      actor,
      now,
    });
    db.prepare('UPDATE company_edit_log SET reverted_at = ? WHERE edit_id = ?').run(now, undoId);
    db.exec('COMMIT');
    return {
      field: row.field ?? row.kind,
      before: row.after_value,
      after: row.before_value,
      editId: undoId,
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Reverts one field edit inside the caller's transaction (no ordering check: the caller owns the edit). */
export function undoFieldEditInTransaction(db: DatabaseSync, editId: number, now: number): void {
  const row = db
    .prepare('SELECT * FROM company_edit_log WHERE edit_id = ?')
    .get(editId) as unknown as LogRow | undefined;
  if (!row || !row.field) throw new CurationError('not_found', 'Правка не найдена.');
  restoreField(db, row, now);
  db.prepare('UPDATE company_edit_log SET reverted_at = ? WHERE edit_id = ?').run(now, editId);
}

function undoEdit(db: DatabaseSync, row: LogRow, actor: Actor, now: number): void {
  if ((row.kind === 'field' || row.kind === 'field_label') && row.field) restoreField(db, row, now);
  else if (row.kind === 'alias_add')
    db.prepare('DELETE FROM company_alias WHERE alias_key = ? AND company_key = ?').run(
      nameKey(row.after_value ?? ''),
      row.company_key,
    );
  else if (row.kind === 'division_add') {
    const aliasKey = nameKey(row.after_value ?? '');
    if (row.before_value)
      db.prepare('UPDATE company_alias SET origin = ? WHERE alias_key = ? AND company_key = ?').run(
        row.before_value,
        aliasKey,
        row.company_key,
      );
    else
      db.prepare('DELETE FROM company_alias WHERE alias_key = ? AND company_key = ?').run(
        aliasKey,
        row.company_key,
      );
  } else if (row.kind === 'parent') restoreParent(db, row, actor, now);
  else throw new CurationError('bad_request', 'Эту правку отменить нельзя.');
}

function restoreField(db: DatabaseSync, row: LogRow, now: number): void {
  const column = row.field as string;
  if (row.had_override === 1) {
    db.prepare(
      'UPDATE company_field_override SET value = ?, created_at = ? WHERE company_key = ? AND field = ?',
    ).run(row.before_value, now, row.company_key, column);
  } else {
    db.prepare('DELETE FROM company_field_override WHERE company_key = ? AND field = ?').run(
      row.company_key,
      column,
    );
  }
  db.prepare(
    `UPDATE company_directory SET ${column} = ?, updated_at = ? WHERE company_key = ?`,
  ).run(row.before_value, new Date(now).toISOString(), row.company_key);
}

function restoreParent(db: DatabaseSync, row: LogRow, actor: Actor, now: number): void {
  if (row.before_value) {
    db.prepare(
      `INSERT INTO company_parent (company_key, parent_key, actor, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(company_key) DO UPDATE SET parent_key = excluded.parent_key`,
    ).run(row.company_key, row.before_value, actor.name, now);
  } else {
    db.prepare('DELETE FROM company_parent WHERE company_key = ?').run(row.company_key);
  }
}
