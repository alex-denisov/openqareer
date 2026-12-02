import type { DatabaseSync } from 'node:sqlite';
import type { CompanyCuration } from './companyCuration';
import { CurationError, type Actor } from './companyFields';
import { scanNames } from './cleanupScan';

/**
 * B817 stage 3: what the clean-up will not do by itself — several names, a name
 * far from the old one, a possible duplicate, a group — waits here for the admin's
 * «принять / отклонить». A rejected proposal is remembered and never offered again.
 */
export const PROPOSALS_TABLE = `
CREATE TABLE IF NOT EXISTS company_cleanup_proposal (
  proposal_id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  company_key TEXT NOT NULL,
  target_key TEXT NOT NULL DEFAULT '',
  before_value TEXT,
  after_value TEXT,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  UNIQUE (kind, company_key, target_key)
) STRICT;
CREATE INDEX IF NOT EXISTS company_cleanup_proposal_status ON company_cleanup_proposal(status, kind, proposal_id);
`;

export type ProposalKind = 'rename' | 'merge' | 'group';
export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'stale';

export interface Proposal {
  readonly id: number;
  readonly kind: ProposalKind;
  readonly companyKey: string;
  readonly targetKey: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly status: ProposalStatus;
}

/** Brands the admin can confirm in one click; extended by data, not by code, later. */
export const KNOWN_GROUPS: readonly {
  readonly key: string;
  readonly name: string;
  readonly divisions: readonly string[];
}[] = [{ key: 'x5', name: 'X5', divisions: ['Пятерочка', 'Перекрёсток', 'Чижик'] }];

export const BATCH_MAX = 100;
const MERGE_SCAN = 500;
const MEMBERS_MAX = 6;

export function applyProposalsSchema(db: DatabaseSync): void {
  db.exec(PROPOSALS_TABLE);
}

function insert(
  db: DatabaseSync,
  p: {
    kind: ProposalKind;
    key: string;
    target?: string;
    before: string | null;
    after: string | null;
    detail?: unknown;
  },
  now: number,
): number {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO company_cleanup_proposal (kind, company_key, target_key, before_value, after_value, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(p.kind, p.key, p.target ?? '', p.before, p.after, JSON.stringify(p.detail ?? {}), now);
  return Number(result.changes);
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(name),
  );
}

function nameOf(db: DatabaseSync, key: string): string | null {
  return (
    (
      db
        .prepare('SELECT company_name AS v FROM company_directory WHERE company_key = ?')
        .get(key) as { v: string } | undefined
    )?.v ?? null
  );
}

function groupProposals(db: DatabaseSync, now: number): number {
  let added = 0;
  for (const group of KNOWN_GROUPS) {
    const current = nameOf(db, group.key);
    if (current === null || current === group.name) continue;
    added += insert(
      db,
      {
        kind: 'group',
        key: group.key,
        before: current,
        after: group.name,
        detail: { divisions: group.divisions },
      },
      now,
    );
  }
  return added;
}

/** Same normalised name in the summary (stage 1) = the same company written twice. */
function mergeProposals(db: DatabaseSync, now: number): number {
  if (!tableExists(db, 'company_admin_summary')) return 0;
  const groups = db
    .prepare(
      `SELECT name_key FROM company_admin_summary WHERE is_duplicate = 1 AND name_key <> ''
       GROUP BY name_key HAVING count(*) BETWEEN 2 AND ? LIMIT ?`,
    )
    .all(MEMBERS_MAX, MERGE_SCAN) as unknown as { name_key: string }[];
  const members = db.prepare(
    `SELECT company_key, name, vacancies, demand FROM company_admin_summary WHERE name_key = ?
     ORDER BY demand DESC, vacancies DESC, company_key`,
  );
  let added = 0;
  for (const { name_key } of groups) {
    const rows = members.all(name_key) as unknown as {
      company_key: string;
      name: string;
      vacancies: number;
      demand: number;
    }[];
    const [target, ...rest] = rows;
    if (!target) continue;
    for (const source of rest)
      added += insert(
        db,
        {
          kind: 'merge',
          key: source.company_key,
          target: target.company_key,
          before: source.name,
          after: target.name,
          detail: { sourceVacancies: source.vacancies, targetVacancies: target.vacancies },
        },
        now,
      );
  }
  return added;
}

export interface RefreshStep {
  readonly added: number;
  readonly nextKey: string | null;
}

/** One bounded portion. The first portion (empty cursor) also looks for duplicates and groups. */
export function refreshProposals(db: DatabaseSync, afterKey: string, now: number): RefreshStep {
  applyProposalsSchema(db);
  let added = 0;
  if (afterKey === '') added += groupProposals(db, now) + mergeProposals(db, now);
  const page = scanNames(db, {
    afterKey,
    limit: 500,
    kinds: ['slug_single', 'slug_conflict'],
  });
  for (const item of page.items)
    added += insert(
      db,
      {
        kind: 'rename',
        key: item.companyKey,
        before: item.before,
        after: item.after,
        detail: { kind: item.kind, alternatives: item.alternatives },
      },
      now,
    );
  return { added, nextKey: page.nextKey };
}

interface ProposalRow {
  proposal_id: number;
  kind: ProposalKind;
  company_key: string;
  target_key: string;
  before_value: string | null;
  after_value: string | null;
  detail: string | null;
  status: ProposalStatus;
}

function toProposal(row: ProposalRow): Proposal {
  let detail: Record<string, unknown> = {};
  try {
    detail = row.detail ? (JSON.parse(row.detail) as Record<string, unknown>) : {};
  } catch {
    detail = {};
  }
  return {
    id: row.proposal_id,
    kind: row.kind,
    companyKey: row.company_key,
    targetKey: row.target_key,
    before: row.before_value,
    after: row.after_value,
    detail,
    status: row.status,
  };
}

export interface ProposalPage {
  readonly items: readonly Proposal[];
  readonly total: number;
  readonly counts: Readonly<Record<ProposalKind, number>>;
}

export function listProposals(
  db: DatabaseSync,
  query: { kind?: ProposalKind; offset: number; limit: number },
): ProposalPage {
  applyProposalsSchema(db);
  const where = query.kind ? "status = 'pending' AND kind = ?" : "status = 'pending'";
  const params = query.kind ? [query.kind] : [];
  const rows = db
    .prepare(
      `SELECT * FROM company_cleanup_proposal WHERE ${where} ORDER BY proposal_id LIMIT ? OFFSET ?`,
    )
    .all(...params, query.limit, query.offset) as unknown as ProposalRow[];
  const total = Number(
    (
      db
        .prepare(`SELECT count(*) AS n FROM company_cleanup_proposal WHERE ${where}`)
        .get(...params) as { n: number }
    ).n,
  );
  const counts: Record<ProposalKind, number> = { rename: 0, merge: 0, group: 0 };
  for (const row of db
    .prepare(
      "SELECT kind, count(*) AS n FROM company_cleanup_proposal WHERE status = 'pending' GROUP BY kind",
    )
    .all() as unknown as { kind: ProposalKind; n: number }[])
    counts[row.kind] = Number(row.n);
  return { items: rows.map(toProposal), total, counts };
}

export interface DecisionResult {
  readonly id: number;
  readonly outcome: 'accepted' | 'rejected' | 'stale' | 'failed' | 'missing';
  readonly message?: string;
}

function acceptOne(curation: CompanyCuration, db: DatabaseSync, p: Proposal, actor: Actor): void {
  if (p.kind === 'merge') {
    curation.merge(p.companyKey, p.targetKey, actor);
    return;
  }
  const current = nameOf(db, p.companyKey);
  if (current === null || current !== p.before) throw new StaleProposal();
  if (!p.after) throw new CurationError('bad_request', 'В предложении нет нового названия.');
  if (p.kind === 'rename') {
    curation.editFields(p.companyKey, { name: p.after }, actor);
    return;
  }
  const divisions = Array.isArray(p.detail.divisions)
    ? (p.detail.divisions as unknown[]).filter((d): d is string => typeof d === 'string')
    : [];
  // The group's name is a label: collected vacancies keep the brand names candidates already see.
  curation.editFields(
    p.companyKey,
    { name: p.after, labelOnly: true, divisions: [p.before ?? '', ...divisions].filter(Boolean) },
    actor,
  );
}

class StaleProposal extends Error {}

/** A batch of decisions; each one is its own transaction, so one failure does not undo the rest. */
export function decideProposals(
  db: DatabaseSync,
  curation: CompanyCuration,
  ids: readonly number[],
  decision: 'accept' | 'reject',
  actor: Actor,
  now: number,
): DecisionResult[] {
  applyProposalsSchema(db);
  if (ids.length > BATCH_MAX)
    throw new CurationError('bad_request', 'Слишком много предложений за раз.');
  const read = db.prepare(
    "SELECT * FROM company_cleanup_proposal WHERE proposal_id = ? AND status = 'pending'",
  );
  const mark = db.prepare(
    'UPDATE company_cleanup_proposal SET status = ?, decided_at = ?, decided_by = ? WHERE proposal_id = ?',
  );
  return ids.map((id): DecisionResult => {
    const row = read.get(id) as unknown as ProposalRow | undefined;
    if (!row) return { id, outcome: 'missing' };
    if (decision === 'reject') {
      mark.run('rejected', now, actor.name, id);
      return { id, outcome: 'rejected' };
    }
    try {
      acceptOne(curation, db, toProposal(row), actor);
      mark.run('accepted', now, actor.name, id);
      return { id, outcome: 'accepted' };
    } catch (error) {
      if (error instanceof StaleProposal) {
        mark.run('stale', now, actor.name, id);
        return { id, outcome: 'stale', message: 'Название уже изменилось.' };
      }
      const message = error instanceof CurationError ? error.message : 'Не удалось применить.';
      return { id, outcome: 'failed', message };
    }
  });
}
