import type { DatabaseSync } from 'node:sqlite';
import type { DirectoryCompany } from './companyDirectorySources';
import { ATS_PROVIDERS } from './atsBoardAdapters';

/**
 * B646-5: boards discovered from placements are admitted in bounded daily
 * batches. Only providers with a polling adapter and an allowed robots
 * contract enter this list; Paycom is excluded by its provider contract and
 * ADP MyJobs remains unregistered until a non-empty EU posting URL is verified.
 */
export const PLACEMENT_ROLLOUT_PROVIDERS = ATS_PROVIDERS.filter(
  (provider) => provider.crawlPermission === 'allowed',
).map((provider) => provider.provider);
export const PLACEMENT_ROLLOUT_START_MS = Date.UTC(2026, 10, 11);
export const PLACEMENT_BOARDS_PER_DAY = 300;

export function admittedPlacementBoards(nowMs: number): number {
  const days = Math.floor((nowMs - PLACEMENT_ROLLOUT_START_MS) / 86_400_000);
  return days < 0 ? 0 : (days + 1) * PLACEMENT_BOARDS_PER_DAY;
}

interface PlacementRow {
  company_key: string;
  company_name: string;
  company_evidence: string | null;
  provider: string;
  slug: string;
}

/** Только чтение: допущенные на сегодня доски, порядок по ключу места — партия не плавает. */
export function readRolloutPlacementBoards(
  database: DatabaseSync,
  nowMs: number,
): readonly DirectoryCompany[] {
  const table = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'company_placement'")
    .get();
  const limit = admittedPlacementBoards(nowMs);
  if (!table || limit === 0) return [];
  const read = database.prepare(
    `SELECT p.company_key, d.company_name, d.evidence AS company_evidence, p.provider, p.slug
       FROM company_placement p JOIN company_directory d ON d.company_key = p.company_key
      WHERE d.status = 'active' AND length(trim(d.company_name)) > 0
        AND p.type = 'ats' AND p.provider = ? AND p.slug IS NOT NULL AND p.slug != ''
        AND p.source_id = 'ats-' || p.provider || '-' || p.slug
        AND CASE WHEN json_valid(p.evidence) THEN json_type(p.evidence,'$.verifiedImport') END = 'object'
        AND CASE WHEN json_valid(p.evidence) THEN json_extract(p.evidence,'$.verifiedImport.sourceId') END = p.source_id
        AND CASE WHEN json_valid(p.evidence) THEN json_extract(p.evidence,'$.verifiedImport.provider') END = p.provider
        AND CASE WHEN json_valid(p.evidence) THEN json_extract(p.evidence,'$.verifiedImport.slug') END = p.slug
      ORDER BY p.placement_id LIMIT ?`,
  );
  return PLACEMENT_ROLLOUT_PROVIDERS.flatMap((provider) =>
    (read.all(provider, limit) as unknown as PlacementRow[]).map((row) => ({
      companyKey: row.company_key,
      companyName: row.company_name,
      evidence: row.company_evidence,
      websiteUrl: null,
      careersUrl: null,
      linkedinOrgId: null,
      atsProvider: row.provider,
      atsSlug: row.slug,
    })),
  );
}
