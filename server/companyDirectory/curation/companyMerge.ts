import type { DatabaseSync } from 'node:sqlite';
import { candidateCompanyKey } from '../../domain/candidateCompanies';
import { nameKey } from '../freehire/freehireImport';
import type { CurationHooks } from './companyCuration';
import {
  CurationError,
  currentValue,
  log,
  setField,
  undoFieldEditInTransaction,
  type Actor,
} from './companyFields';
import { transaction } from './linkEdits';

/**
 * B817 stage 3: two directory records of one company become one. The source's
 * links, other names and linked vacancies move to the target; the source stays as
 * a hidden record, so «отменить» puts every piece back. What a candidate keeps by
 * the company name («Хочу», next step, stop-list, dismissed proposals) moves with
 * the same mechanism as a rename.
 */
export const MERGE_LINKED_VACANCIES_MAX = 5000;

interface MergeSnapshot {
  readonly source: string;
  readonly sourceName: string;
  readonly targetName: string;
  readonly placementIds: readonly string[];
  readonly linkAdminIds: readonly string[];
  readonly vacancyIds: readonly string[];
  readonly aliasKeys: readonly string[];
  readonly aliasAdded: boolean;
  readonly statusEditId: number;
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(name),
  );
}

function idsOf(db: DatabaseSync, table: string, column: string, idColumn: string, key: string) {
  if (!tableExists(db, table)) return [];
  return (
    db
      .prepare(`SELECT ${idColumn} AS v FROM ${table} WHERE ${column} = ? LIMIT 5001`)
      .all(key) as unknown as { v: string }[]
  ).map((r) => r.v);
}

function reassign(
  db: DatabaseSync,
  table: string,
  idColumn: string,
  ids: readonly string[],
  from: string,
  to: string,
): void {
  if (ids.length === 0 || !tableExists(db, table)) return;
  const update = db.prepare(
    `UPDATE ${table} SET company_key = ? WHERE ${idColumn} = ? AND company_key = ?`,
  );
  for (const id of ids) update.run(to, id, from);
}

interface Moved {
  readonly placementIds: readonly string[];
  readonly linkAdminIds: readonly string[];
  readonly vacancyIds: readonly string[];
  readonly aliasKeys: readonly string[];
}

function collectMoved(db: DatabaseSync, source: string): Moved {
  const vacancyIds = idsOf(db, 'vacancy_company', 'company_key', 'vacancy_id', source);
  if (vacancyIds.length > MERGE_LINKED_VACANCIES_MAX)
    throw new CurationError(
      'bad_request',
      'У записи слишком много связанных вакансий для объединения в один шаг.',
    );
  return {
    placementIds: idsOf(db, 'company_placement', 'company_key', 'placement_id', source),
    linkAdminIds: idsOf(db, 'company_link_admin', 'company_key', 'placement_id', source),
    vacancyIds,
    aliasKeys: idsOf(db, 'company_alias', 'company_key', 'alias_key', source),
  };
}

function moveAll(db: DatabaseSync, moved: Moved, from: string, to: string): void {
  reassign(db, 'company_placement', 'placement_id', moved.placementIds, from, to);
  reassign(db, 'company_link_admin', 'placement_id', moved.linkAdminIds, from, to);
  reassign(db, 'vacancy_company', 'vacancy_id', moved.vacancyIds, from, to);
}

function assertMergeable(db: DatabaseSync, source: string, target: string): void {
  if (currentValue(db, source, 'status') === 'hidden')
    throw new CurationError('conflict', 'Эта запись уже скрыта или объединена.');
  const up = db
    .prepare('SELECT parent_key AS v FROM company_parent WHERE company_key = ?')
    .get(target) as { v: string } | undefined;
  if (up?.v === source)
    throw new CurationError('conflict', 'Компания входит в группу объединяемой записи.');
}

/** The source's old name stays a name of the target; returns whether the row was added (not there before). */
function keepSourceName(
  db: DatabaseSync,
  moved: Moved,
  ctx: { source: string; target: string; sourceName: string; now: number },
): boolean {
  db.prepare('UPDATE company_alias SET company_key = ? WHERE company_key = ?').run(
    ctx.target,
    ctx.source,
  );
  const aliasKey = nameKey(ctx.sourceName);
  const taken = db.prepare('SELECT 1 AS hit FROM company_alias WHERE alias_key = ?').get(aliasKey);
  if (taken || aliasKey.length < 2 || moved.aliasKeys.includes(aliasKey)) return false;
  db.prepare(
    'INSERT INTO company_alias (alias_key, company_key, alias, origin, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(aliasKey, ctx.target, ctx.sourceName, 'rename', ctx.now);
  return true;
}

/** A link the admin threw out of the source stays thrown out on the target. */
function copyRejections(db: DatabaseSync, source: string, target: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO company_link_rejection (company_key, url_key, provider, slug, placement_id, actor, created_at)
     SELECT ?, url_key, provider, slug, placement_id, actor, created_at FROM company_link_rejection WHERE company_key = ?`,
  ).run(target, source);
}

/** Merges `source` into `target`. Both must exist; refuses chains and oversized links. */
export function mergeCompanies(
  db: DatabaseSync,
  hooks: CurationHooks,
  source: string,
  target: string,
  actor: Actor,
  now: number,
): { editId: number } {
  if (source === target)
    throw new CurationError('bad_request', 'Нельзя объединить компанию с самой собой.');
  return transaction(db, () => {
    const sourceName = currentValue(db, source, 'company_name') ?? '';
    const targetName = currentValue(db, target, 'company_name') ?? '';
    assertMergeable(db, source, target);
    const moved = collectMoved(db, source);
    moveAll(db, moved, source, target);
    const aliasAdded = keepSourceName(db, moved, { source, target, sourceName, now });
    copyRejections(db, source, target);
    const status = setField(db, source, 'status', 'hidden', actor, now);
    const snapshot: MergeSnapshot = {
      ...moved,
      source,
      sourceName,
      targetName,
      aliasAdded,
      statusEditId: status?.editId ?? 0,
    };
    const editId = log(db, {
      key: target,
      kind: 'merge',
      field: 'merge',
      before: JSON.stringify(snapshot),
      after: source,
      hadOverride: false,
      actor,
      now,
    });
    if (candidateCompanyKey(sourceName) !== candidateCompanyKey(targetName))
      hooks.renamed?.(target, {
        field: 'company_name',
        before: sourceName,
        after: targetName,
        editId,
      });
    hooks.visibilityChanged?.(source, null);
    return { editId };
  });
}

function readMergeEdit(db: DatabaseSync, target: string, editId: number): MergeSnapshot {
  const row = db
    .prepare(
      'SELECT before_value, reverted_at, kind FROM company_edit_log WHERE edit_id = ? AND company_key = ?',
    )
    .get(editId, target) as
    { before_value: string; reverted_at: number | null; kind: string } | undefined;
  if (!row || row.kind !== 'merge') throw new CurationError('not_found', 'Правка не найдена.');
  if (row.reverted_at !== null) throw new CurationError('conflict', 'Правка уже отменена.');
  return JSON.parse(row.before_value) as MergeSnapshot;
}

function moveAliasesBack(db: DatabaseSync, snap: MergeSnapshot, target: string): void {
  const back = db.prepare(
    'UPDATE company_alias SET company_key = ? WHERE alias_key = ? AND company_key = ?',
  );
  for (const key of snap.aliasKeys) back.run(snap.source, key, target);
  if (snap.aliasAdded)
    db.prepare('DELETE FROM company_alias WHERE alias_key = ? AND company_key = ?').run(
      nameKey(snap.sourceName),
      target,
    );
}

export function revertMerge(
  db: DatabaseSync,
  hooks: CurationHooks,
  target: string,
  editId: number,
  actor: Actor,
  now: number,
): void {
  const snap = readMergeEdit(db, target, editId);
  transaction(db, () => {
    moveAll(db, snap, target, snap.source);
    moveAliasesBack(db, snap, target);
    if (snap.statusEditId > 0) undoFieldEditInTransaction(db, snap.statusEditId, now);
    const undoId = log(db, {
      key: target,
      kind: 'revert',
      field: 'merge',
      before: snap.source,
      after: null,
      hadOverride: false,
      actor,
      now,
    });
    db.prepare('UPDATE company_edit_log SET reverted_at = ? WHERE edit_id IN (?, ?)').run(
      now,
      editId,
      undoId,
    );
    if (candidateCompanyKey(snap.sourceName) !== candidateCompanyKey(snap.targetName))
      hooks.renameReverted?.(snap.source, {
        editId,
        kind: 'field',
        field: 'company_name',
        before: snap.sourceName,
        after: snap.targetName,
      });
    hooks.visibilityChanged?.(snap.source, null);
    hooks.visibilityChanged?.(target, null);
  });
}
