import type { DatabaseSync } from 'node:sqlite';
import { candidateCompanyKey, type CompanyGroupLookup } from '../../domain/candidateCompanies';

/**
 * B817 stage 3: which candidate-visible names are brands of a group. Two sources:
 * the group's «подразделения» (names kept as aliases of the group company, like
 * «Пятерочка» of «X5») and child companies linked to a parent. The tables are tiny
 * (curated by hand), so one read per minute is plenty.
 */
const TTL_MS = 60_000;

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type='table' AND name = ?").get(name),
  );
}

export function loadGroupLookup(db: DatabaseSync): CompanyGroupLookup {
  const lookup = new Map<string, { key: string; name: string }>();
  if (!tableExists(db, 'company_alias') || !tableExists(db, 'company_parent')) return lookup;
  const add = (brand: string, group: string): void => {
    const key = candidateCompanyKey(brand);
    const groupKey = candidateCompanyKey(group);
    if (key !== groupKey && !lookup.has(key)) lookup.set(key, { key: groupKey, name: group });
  };
  for (const row of db
    .prepare(
      `SELECT a.alias AS brand, d.company_name AS grp FROM company_alias a
       JOIN company_directory d ON d.company_key = a.company_key
       WHERE a.origin = 'division' AND d.status <> 'hidden' LIMIT 5000`,
    )
    .all() as unknown as { brand: string; grp: string }[])
    add(row.brand, row.grp);
  for (const row of db
    .prepare(
      `SELECT c.company_name AS brand, p.company_name AS grp FROM company_parent cp
       JOIN company_directory c ON c.company_key = cp.company_key
       JOIN company_directory p ON p.company_key = cp.parent_key
       WHERE c.status <> 'hidden' AND p.status <> 'hidden' LIMIT 5000`,
    )
    .all() as unknown as { brand: string; grp: string }[])
    add(row.brand, row.grp);
  return lookup;
}

export class CompanyGroupCache {
  private cached: { at: number; lookup: CompanyGroupLookup } | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {}

  lookup(): CompanyGroupLookup {
    const at = this.now();
    if (!this.cached || at - this.cached.at > TTL_MS) {
      let lookup: CompanyGroupLookup;
      try {
        lookup = loadGroupLookup(this.db);
      } catch {
        lookup = new Map();
      }
      this.cached = { at, lookup };
    }
    return this.cached.lookup;
  }
}
