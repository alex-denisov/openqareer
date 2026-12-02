import type { DatabaseSync } from 'node:sqlite';
import { companyAliasKey, setRenamedCompanyAliases } from '../../domain/companyAliases';

/** Reads rename aliases (old name → current name) into the clustering resolver; safe on a database without the tables. */
export function refreshRenamedAliases(db: DatabaseSync): number {
  try {
    const rows = db
      .prepare(
        `SELECT a.alias, d.company_name FROM company_alias a JOIN company_directory d ON d.company_key = a.company_key
         WHERE a.origin = 'rename' LIMIT 20000`,
      )
      .all() as unknown as { alias: string; company_name: string }[];
    const map = new Map<string, string>();
    for (const row of rows) {
      const key = companyAliasKey(row.alias);
      if (key && key !== companyAliasKey(row.company_name)) map.set(key, row.company_name);
    }
    setRenamedCompanyAliases(map);
    return map.size;
  } catch {
    return 0;
  }
}
