import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ATS_PROVIDERS,
  atsBoardSourceId,
  type AtsProvider,
} from '../../vacancies/atsBoardAdapters';
import type { LinkType } from '../adminCompanies/companyLinks';
import { CurationError, type Actor } from './companyFields';
import { urlKeyOf } from './curationSchema';
import type { DetectedLink } from './adminUrl';

/**
 * B817 stage 2: add, change, switch off and remove a company's link. The
 * address is already checked by the caller (`adminUrl`). Every write is
 * logged with a JSON snapshot so a revert can restore the exact rows.
 */
export const ADMIN_SOURCE_PREFIX = 'src-admin-';
const KNOWN_PROVIDERS = new Set<string>(ATS_PROVIDERS.map((p) => p.provider));

const PLACEMENT_TYPE: Readonly<Record<LinkType, string>> = {
  site: 'employer_site',
  ats: 'ats',
  linkedin: 'linkedin',
  hh: 'aggregator',
  other: 'other',
};
const PRIORITY: Readonly<Record<LinkType, number>> = {
  site: 1,
  ats: 2,
  linkedin: 3,
  hh: 4,
  other: 3,
};

export interface NewLink {
  readonly type: LinkType;
  readonly url: string;
  readonly detected: DetectedLink;
  readonly polled: boolean;
  readonly comment: string | null;
}

export interface LinkRef {
  readonly placementId: string;
  readonly sourceId: string | null;
}

interface PlacementSnapshot {
  placement: Record<string, string | number | null> | null;
  admin: Record<string, string | number | null> | null;
}

const hash = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, 12);

export function placementIdFor(key: string, link: NewLink): string {
  const { type, detected } = link;
  if (type === 'ats' && detected.platform && detected.boardId)
    return `ats:${detected.platform}:${detected.boardId.toLowerCase()}`;
  if (type === 'hh' && detected.boardId) return `hh:${detected.boardId}`;
  return `admin:${type}:${hash(`${key}|${urlKeyOf(link.url)}`)}`;
}

function sourceIdFor(key: string, link: NewLink, placementId: string): string | null {
  const { type, detected } = link;
  if (type === 'hh') return null;
  if (type === 'ats') {
    return detected.platform && detected.boardId && KNOWN_PROVIDERS.has(detected.platform)
      ? atsBoardSourceId(detected.platform as AtsProvider, detected.boardId.toLowerCase())
      : null;
  }
  if (type === 'linkedin')
    return detected.boardId && /^\d+$/.test(detected.boardId) ? `src-company-li-${key}` : null;
  return `${ADMIN_SOURCE_PREFIX}${hash(placementId)}`;
}

function snapshot(db: DatabaseSync, placementId: string): PlacementSnapshot {
  return {
    placement:
      (db
        .prepare('SELECT * FROM company_placement WHERE placement_id = ?')
        .get(placementId) as PlacementSnapshot['placement']) ?? null,
    admin:
      (db
        .prepare('SELECT * FROM company_link_admin WHERE placement_id = ?')
        .get(placementId) as PlacementSnapshot['admin']) ?? null,
  };
}

function logLink(
  db: DatabaseSync,
  key: string,
  kind: string,
  placementId: string,
  before: PlacementSnapshot | null,
  after: PlacementSnapshot | null,
  actor: Actor,
  now: number,
): number {
  const result = db
    .prepare(
      `INSERT INTO company_edit_log (company_key, kind, field, before_value, after_value, had_override, actor, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .run(
      key,
      kind,
      placementId,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      actor.name,
      now,
    );
  return Number(result.lastInsertRowid);
}

function assertCompany(db: DatabaseSync, key: string): void {
  if (!db.prepare('SELECT 1 AS hit FROM company_directory WHERE company_key = ?').get(key)) {
    throw new CurationError('not_found', 'Компания не найдена.');
  }
}

let savepoints = 0;

/** A savepoint, so link edits compose into one transaction (replace = remove + add) or stand alone. */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  const outer = db.isTransaction;
  const name = `link_edit_${(savepoints += 1)}`;
  if (!outer) db.exec('BEGIN IMMEDIATE');
  db.exec(`SAVEPOINT ${name}`);
  try {
    const result = work();
    db.exec(`RELEASE ${name}`);
    if (!outer) db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec(`ROLLBACK TO ${name}`);
    db.exec(`RELEASE ${name}`);
    if (!outer) db.exec('ROLLBACK');
    throw error;
  }
}

function dropRejection(db: DatabaseSync, key: string, link: NewLink, placementId: string): void {
  db.prepare(
    `DELETE FROM company_link_rejection WHERE company_key = ? AND (url_key = ? OR placement_id = ?
       OR (provider <> '' AND provider = ? AND slug = ?))`,
  ).run(
    key,
    urlKeyOf(link.url),
    placementId,
    link.detected.platform ?? '',
    (link.detected.boardId ?? '').toLowerCase(),
  );
}

interface LinkRowsInput {
  readonly key: string;
  readonly link: NewLink;
  readonly placementId: string;
  readonly sourceId: string | null;
  readonly actor: Actor;
  readonly now: number;
}

function writeLinkRows(db: DatabaseSync, input: LinkRowsInput): void {
  const { key, link, placementId, sourceId, actor, now } = input;
  dropRejection(db, key, link, placementId);
  db.prepare(
    `INSERT INTO company_placement (placement_id, company_key, type, provider, slug, url, priority, source_id, discovered_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?)
       ON CONFLICT(placement_id) DO UPDATE SET company_key = excluded.company_key, url = excluded.url,
         source_id = coalesce(company_placement.source_id, excluded.source_id), updated_at = excluded.updated_at`,
  ).run(
    placementId,
    key,
    PLACEMENT_TYPE[link.type],
    link.detected.platform,
    link.detected.boardId?.toLowerCase() ?? null,
    link.url,
    PRIORITY[link.type],
    sourceId,
    now,
  );
  db.prepare(
    `INSERT INTO company_link_admin (placement_id, company_key, polled, comment, added_by, actor, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'admin', ?, ?, ?)
       ON CONFLICT(placement_id) DO UPDATE SET polled = excluded.polled, comment = excluded.comment, actor = excluded.actor, updated_at = excluded.updated_at`,
  ).run(placementId, key, link.polled ? 1 : 0, link.comment, actor.name, now, now);
}

export function addLink(
  db: DatabaseSync,
  key: string,
  link: NewLink,
  actor: Actor,
  now: number,
): LinkRef & { editId: number } {
  assertCompany(db, key);
  return transaction(db, () => {
    const placementId = placementIdFor(key, link);
    const sourceId = sourceIdFor(key, link, placementId);
    const before = snapshot(db, placementId);
    const owner = before.placement?.company_key;
    if (owner && owner !== key)
      throw new CurationError('conflict', 'Эта ссылка уже принадлежит другой компании.');
    if (sourceId) {
      const taken = db
        .prepare(
          'SELECT placement_id FROM company_placement WHERE source_id = ? AND placement_id <> ?',
        )
        .get(sourceId, placementId);
      if (taken)
        throw new CurationError('conflict', 'Этот источник уже подключён к другой записи.');
    }
    writeLinkRows(db, { key, link, placementId, sourceId, actor, now });
    const editId = logLink(
      db,
      key,
      'link_add',
      placementId,
      before.placement || before.admin ? before : null,
      snapshot(db, placementId),
      actor,
      now,
    );
    return {
      placementId,
      sourceId: (snapshot(db, placementId).placement?.source_id as string | null) ?? null,
      editId,
    };
  });
}

function requireOwned(db: DatabaseSync, key: string, placementId: string): PlacementSnapshot {
  const snap = snapshot(db, placementId);
  if (!snap.placement || snap.placement.company_key !== key)
    throw new CurationError('not_found', 'Ссылка не найдена.');
  return snap;
}

/** Switch polling on/off and/or change the comment; the address is changed by replace. */
export function updateLinkFlags(
  db: DatabaseSync,
  key: string,
  placementId: string,
  change: { polled?: boolean; comment?: string | null },
  actor: Actor,
  now: number,
): { editId: number; sourceId: string | null } {
  return transaction(db, () => {
    const before = requireOwned(db, key, placementId);
    const polled = change.polled ?? (before.admin?.polled as number | undefined) !== 0;
    const comment =
      change.comment === undefined
        ? ((before.admin?.comment as string | null | undefined) ?? null)
        : change.comment;
    db.prepare(
      `INSERT INTO company_link_admin (placement_id, company_key, polled, comment, added_by, actor, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'auto', ?, ?, ?)
       ON CONFLICT(placement_id) DO UPDATE SET polled = excluded.polled, comment = excluded.comment, actor = excluded.actor, updated_at = excluded.updated_at`,
    ).run(placementId, key, polled ? 1 : 0, comment, actor.name, now, now);
    const editId = logLink(
      db,
      key,
      'link_update',
      placementId,
      before,
      snapshot(db, placementId),
      actor,
      now,
    );
    return { editId, sourceId: (before.placement?.source_id as string | null) ?? null };
  });
}

/** Removes the link and remembers it as rejected so discovery does not bring it back. */
export function removeLink(
  db: DatabaseSync,
  key: string,
  placementId: string,
  actor: Actor,
  now: number,
): { editId: number; sourceId: string | null } {
  return transaction(db, () => {
    const before = requireOwned(db, key, placementId);
    const p = before.placement as Record<string, string | null>;
    db.prepare(
      `INSERT OR IGNORE INTO company_link_rejection (company_key, url_key, provider, slug, placement_id, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      key,
      p.url ? urlKeyOf(p.url) : '',
      p.provider ?? '',
      p.slug ?? '',
      placementId,
      actor.name,
      now,
    );
    db.prepare('DELETE FROM company_placement WHERE placement_id = ?').run(placementId);
    db.prepare('DELETE FROM company_link_admin WHERE placement_id = ?').run(placementId);
    const editId = logLink(db, key, 'link_remove', placementId, before, null, actor, now);
    return { editId, sourceId: p.source_id ?? null };
  });
}

function writeRow(
  db: DatabaseSync,
  table: string,
  row: Record<string, string | number | null>,
): void {
  const cols = Object.keys(row);
  db.prepare(
    `INSERT OR REPLACE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
  ).run(...cols.map((c) => row[c]));
}

/** Restores the rows as they were before a link edit (add / update / remove). */
export function revertLinkEdit(db: DatabaseSync, editId: number, actor: Actor, now: number): void {
  const row = db.prepare('SELECT * FROM company_edit_log WHERE edit_id = ?').get(editId) as
    | {
        company_key: string;
        kind: string;
        field: string;
        before_value: string | null;
        reverted_at: number | null;
      }
    | undefined;
  if (!row || !row.kind.startsWith('link_'))
    throw new CurationError('not_found', 'Правка не найдена.');
  if (row.reverted_at !== null) throw new CurationError('conflict', 'Правка уже отменена.');
  transaction(db, () => {
    const before = row.before_value ? (JSON.parse(row.before_value) as PlacementSnapshot) : null;
    db.prepare('DELETE FROM company_placement WHERE placement_id = ?').run(row.field);
    db.prepare('DELETE FROM company_link_admin WHERE placement_id = ?').run(row.field);
    if (before?.placement) {
      db.prepare(
        'DELETE FROM company_link_rejection WHERE company_key = ? AND placement_id = ?',
      ).run(row.company_key, row.field);
      writeRow(db, 'company_placement', before.placement);
    }
    if (before?.admin) writeRow(db, 'company_link_admin', before.admin);
    db.prepare('UPDATE company_edit_log SET reverted_at = ? WHERE edit_id = ?').run(now, editId);
    const undo = logLink(db, row.company_key, 'revert', row.field, null, null, actor, now);
    db.prepare('UPDATE company_edit_log SET reverted_at = ? WHERE edit_id = ?').run(now, undo);
  });
}
