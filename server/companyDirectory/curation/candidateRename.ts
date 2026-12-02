import type { DatabaseSync } from 'node:sqlite';
import { normalizeStopName, stopAad } from '../../candidate/sqliteCandidateAutomationRepository';
import { wantAssociatedData } from '../../data/sqliteCandidateCompanyWantsRepository';
import { SealedText } from '../../data/sealedText';
import { candidateCompanyKey } from '../../domain/candidateCompanies';

/**
 * B817 stage 2: a rename must not cost a candidate anything. Everything keyed by
 * the company name moves with it, inside the same transaction as the rename:
 * «Хочу» and its sealed next step (the key is part of the cipher's binding, so it
 * is re-sealed), the auto-apply stop-list (the new name is ADDED before anything
 * else, the old entry stays, so the ban never lapses), dismissed contact
 * proposals and the network edges. Every change is journaled (ciphertext only,
 * no plain text) so the revert restores the earlier state exactly.
 */
/**
 * The journal row of a candidate disappears with the candidate (cascade), like the
 * tables it protects. The edge entry belongs to no candidate: its owner is NULL.
 */
export function renameJournalSql(db: DatabaseSync): string {
  const owner = tableExists(db, 'candidates') ? 'REFERENCES candidates(id) ON DELETE CASCADE' : '';
  return `
CREATE TABLE IF NOT EXISTS company_rename_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  edit_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  candidate_id TEXT ${owner},
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS company_rename_journal_edit ON company_rename_journal(edit_id);
`;
}

export interface MigrationCounts {
  readonly wants: number;
  readonly merged: number;
  readonly stops: number;
  readonly dismissals: number;
  readonly edges: number;
}

type Row = Record<string, string | number | null>;

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(name),
  );
}

function journal(
  db: DatabaseSync,
  editId: number,
  kind: string,
  candidateId: string | null,
  snapshot: unknown,
  now: number,
): void {
  db.prepare(
    'INSERT INTO company_rename_journal (edit_id, kind, candidate_id, snapshot, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(editId, kind, candidateId, JSON.stringify(snapshot), now);
}

function mirrorStops(
  db: DatabaseSync,
  sealed: SealedText,
  editId: number,
  oldName: string,
  newName: string,
  now: number,
): number {
  if (!tableExists(db, 'candidate_auto_apply_stops')) return 0;
  const oldNorm = normalizeStopName(oldName);
  const newNorm = normalizeStopName(newName);
  if (!oldNorm || !newNorm) return 0;
  const rows = db
    .prepare('SELECT candidate_id, company_key, origin, created_at FROM candidate_auto_apply_stops')
    .all() as unknown as Row[];
  let copied = 0;
  for (const row of rows) {
    const candidateId = String(row.candidate_id);
    if (sealed.indexToken(candidateId, oldNorm) !== row.company_key) continue;
    const newKey = sealed.indexToken(candidateId, newNorm);
    const cipher = sealed.seal(newName.trim(), stopAad(candidateId, newKey));
    const done = db
      .prepare(
        'INSERT OR IGNORE INTO candidate_auto_apply_stops (candidate_id, company_key, company_cipher, origin, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(candidateId, newKey, cipher, row.origin, row.created_at);
    if (Number(done.changes) === 1) {
      journal(db, editId, 'stop_add', candidateId, { companyKey: newKey }, now);
      copied += 1;
    }
  }
  return copied;
}

function openStep(
  sealed: SealedText,
  row: Row | undefined,
  candidateId: string,
  key: string,
): string | null {
  return row?.next_step_cipher
    ? sealed.open(String(row.next_step_cipher), wantAssociatedData(candidateId, key))
    : null;
}

function mergedStep(a: string | null, b: string | null): string | null {
  const parts = [...new Set([a, b].filter((t): t is string => Boolean(t?.trim())))];
  return parts.length === 0 ? null : parts.join('\n\n');
}

function earliest(a: unknown, b: unknown): string | null {
  const dates = [a, b].filter((d): d is string => typeof d === 'string' && d !== '');
  return dates.length === 0 ? null : dates.sort()[0];
}

function moveWants(
  db: DatabaseSync,
  sealed: SealedText,
  editId: number,
  oldKey: string,
  newKey: string,
  newName: string,
  now: number,
): { moved: number; merged: number } {
  if (!tableExists(db, 'candidate_company_wants')) return { moved: 0, merged: 0 };
  const olds = db
    .prepare('SELECT * FROM candidate_company_wants WHERE company_key = ?')
    .all(oldKey) as unknown as Row[];
  const stamp = new Date(now).toISOString();
  let merged = 0;
  for (const old of olds) {
    const cid = String(old.candidate_id);
    const target = db
      .prepare('SELECT * FROM candidate_company_wants WHERE candidate_id = ? AND company_key = ?')
      .get(cid, newKey) as Row | undefined;
    journal(db, editId, 'want_move', cid, { old, target: target ?? null }, now);
    const step = mergedStep(
      openStep(sealed, old, cid, oldKey),
      openStep(sealed, target, cid, newKey),
    );
    const cipher = step ? sealed.seal(step, wantAssociatedData(cid, newKey)) : null;
    const due = step ? earliest(old.next_step_due_at, target?.next_step_due_at) : null;
    const stage = (target?.stage as string | null | undefined) ?? (old.stage as string | null);
    db.prepare(
      'DELETE FROM candidate_company_wants WHERE candidate_id = ? AND company_key = ?',
    ).run(cid, oldKey);
    db.prepare(
      `INSERT OR REPLACE INTO candidate_company_wants
         (candidate_id, company_key, company_name, next_step_cipher, next_step_due_at, created_at, updated_at, stage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(cid, newKey, newName, cipher, due, target?.created_at ?? old.created_at, stamp, stage);
    if (target) merged += 1;
  }
  return { moved: olds.length, merged };
}

function copyDismissals(
  db: DatabaseSync,
  editId: number,
  oldKey: string,
  newKey: string,
  now: number,
): number {
  if (!tableExists(db, 'candidate_company_proposal_dismissals')) return 0;
  const rows = db
    .prepare(
      'SELECT candidate_id, dismissed_at FROM candidate_company_proposal_dismissals WHERE company_key = ?',
    )
    .all(oldKey) as unknown as Row[];
  let added = 0;
  for (const row of rows) {
    const done = db
      .prepare(
        'INSERT OR IGNORE INTO candidate_company_proposal_dismissals (candidate_id, company_key, dismissed_at) VALUES (?, ?, ?)',
      )
      .run(row.candidate_id, newKey, row.dismissed_at);
    if (Number(done.changes) === 1) {
      journal(db, editId, 'dismissal_add', String(row.candidate_id), {}, now);
      added += 1;
    }
  }
  return added;
}

function moveEdges(
  db: DatabaseSync,
  editId: number,
  oldKey: string,
  newKey: string,
  now: number,
): number {
  if (!tableExists(db, 'network_edges')) return 0;
  const rows = db
    .prepare('SELECT member_id, profile_url FROM network_edges WHERE company_key = ?')
    .all(oldKey) as unknown as Row[];
  if (rows.length === 0) return 0;
  db.prepare('UPDATE network_edges SET company_key = ? WHERE company_key = ?').run(newKey, oldKey);
  journal(db, editId, 'edge_move', null, { edges: rows, oldKey }, now);
  return rows.length;
}

/** Call inside the rename's transaction. Stops first: the new name is banned before the old one is touched. */
export function migrateCandidateRename(
  db: DatabaseSync,
  encryptionKey: Buffer,
  input: { editId: number; oldName: string; newName: string; now: number },
): MigrationCounts {
  db.exec(renameJournalSql(db));
  const sealed = new SealedText(encryptionKey);
  const oldKey = candidateCompanyKey(input.oldName);
  const newKey = candidateCompanyKey(input.newName);
  const stops = mirrorStops(db, sealed, input.editId, input.oldName, input.newName, input.now);
  if (oldKey === newKey) return { wants: 0, merged: 0, stops, dismissals: 0, edges: 0 };
  const wants = moveWants(db, sealed, input.editId, oldKey, newKey, input.newName, input.now);
  const dismissals = copyDismissals(db, input.editId, oldKey, newKey, input.now);
  const edges = moveEdges(db, input.editId, oldKey, newKey, input.now);
  return { wants: wants.moved, merged: wants.merged, stops, dismissals, edges };
}

/** Undoes `migrateCandidateRename` from its journal, newest entry first. */
export function revertCandidateRename(db: DatabaseSync, editId: number, newName: string): void {
  db.exec(renameJournalSql(db));
  const newKey = candidateCompanyKey(newName);
  const entries = db
    .prepare(
      'SELECT id, kind, candidate_id, snapshot, created_at FROM company_rename_journal WHERE edit_id = ? ORDER BY id DESC',
    )
    .all(editId) as unknown as Row[];
  for (const entry of entries) {
    const cid = String(entry.candidate_id);
    const snap = JSON.parse(String(entry.snapshot)) as {
      old?: Row;
      target?: Row | null;
      companyKey?: string;
      edges?: Row[];
      oldKey?: string;
    };
    if (entry.kind === 'want_move') restoreWant(db, cid, newKey, snap, Number(entry.created_at));
    else if (entry.kind === 'dismissal_add')
      db.prepare(
        'DELETE FROM candidate_company_proposal_dismissals WHERE candidate_id = ? AND company_key = ?',
      ).run(cid, newKey);
    // stop_add entries are kept on purpose: the ban on the new name stays, so it never lapses early.
    else if (entry.kind === 'edge_move')
      restoreEdges(db, newKey, snap.oldKey ?? '', snap.edges ?? []);
  }
  db.prepare('DELETE FROM company_rename_journal WHERE edit_id = ?').run(editId);
}

function insertRow(db: DatabaseSync, row: Row): void {
  const cols = Object.keys(row);
  db.prepare(
    `INSERT OR REPLACE INTO candidate_company_wants (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
  ).run(...cols.map((c) => row[c]));
}

function restoreWant(
  db: DatabaseSync,
  cid: string,
  newKey: string,
  snap: { old?: Row; target?: Row | null },
  movedAt: number,
): void {
  const where = 'WHERE candidate_id = ? AND company_key = ?';
  const current = db
    .prepare(`SELECT updated_at FROM candidate_company_wants ${where}`)
    .get(cid, newKey) as { updated_at: string } | undefined;
  // The candidate changed this «Хочу» after the rename: their change wins, nothing is overwritten.
  if (current && Date.parse(current.updated_at) > movedAt + 1000) return;
  // A deleted account leaves no row to restore into.
  if (
    tableExists(db, 'candidates') &&
    !db.prepare('SELECT 1 AS hit FROM candidates WHERE id = ?').get(cid)
  )
    return;
  db.prepare(`DELETE FROM candidate_company_wants ${where}`).run(cid, newKey);
  if (snap.target) insertRow(db, snap.target);
  if (snap.old) insertRow(db, snap.old);
}

function restoreEdges(db: DatabaseSync, newKey: string, oldKey: string, edges: Row[]): void {
  const back = db.prepare(
    'UPDATE network_edges SET company_key = ? WHERE member_id = ? AND profile_url = ? AND company_key = ?',
  );
  for (const edge of edges) back.run(oldKey, edge.member_id, edge.profile_url, newKey);
}

/** Journal rows older than this are dropped: a rename can be undone within the window only. */
export const RENAME_JOURNAL_KEEP_MS = 30 * 86_400_000;

export function purgeRenameJournal(db: DatabaseSync, now: number): void {
  if (!tableExists(db, 'company_rename_journal')) return;
  // Belt and braces next to the cascade: rows of deleted candidates never outlive the next tick.
  if (tableExists(db, 'candidates'))
    db.prepare(
      'DELETE FROM company_rename_journal WHERE candidate_id IS NOT NULL AND candidate_id NOT IN (SELECT id FROM candidates)',
    ).run();
  db.prepare('DELETE FROM company_rename_journal WHERE created_at < ?').run(
    now - RENAME_JOURNAL_KEEP_MS,
  );
}
