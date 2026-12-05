import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  ATS_PROVIDERS,
  atsBoardContract,
  atsBoardSourceId,
  type AtsProvider,
} from '../server/vacancies/atsBoardAdapters';

const text = z.string().refine((value) => value.trim() === value && value.length > 0);
const httpsUrl = text.refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}, 'must be an HTTPS URL');
const timestamp = text.refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}, 'must be a canonical ISO UTC timestamp');

const PlacementSnapshotSchema = z
  .object({
    placementId: text,
    companyKey: text.nullable(),
    type: text,
    provider: text.nullable(),
    slug: text.nullable(),
    url: z.string().nullable(),
    priority: z.number().safe().int(),
    sourceId: z.string().nullable(),
    discoveredBy: text,
    updatedAt: z.number().safe().int(),
  })
  .strict();

const RecordSchema = z
  .object({
    companyKey: text,
    companyName: text,
    expectedCompany: z
      .object({
        companyName: text,
        status: z.enum(['active', 'dormant']),
        websiteUrl: z.string().nullable(),
        careersUrl: z.string().nullable().optional(),
        atsProvider: z.string().nullable(),
        atsSlug: z.string().nullable(),
        updatedAt: text,
      })
      .strict(),
    ats: z
      .object({
        provider: text,
        slug: text,
        sourceId: text,
        boardUrl: httpsUrl,
      })
      .strict(),
    expectedPlacement: PlacementSnapshotSchema.nullable(),
    officialLink: z
      .object({
        companyWebsiteUrl: httpsUrl,
        companyNameOnPage: text,
        careersPageUrl: httpsUrl,
        careersPortalUrl: httpsUrl.nullable(),
        linkedBoardUrl: httpsUrl,
        pageTitle: text,
        observedDate: text.refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)),
      })
      .strict(),
    liveProbe: z
      .object({
        endpoint: httpsUrl,
        route: z.literal('eu-prod'),
        responseStatus: z.number().safe().int().min(200).max(299),
        jobsCount: z.number().safe().int().min(1),
        observedAt: timestamp,
        robotsUrl: httpsUrl,
        robotsStatus: z
          .number()
          .safe()
          .int()
          .refine((value) => (value >= 200 && value < 300) || value === 401 || value === 404),
        robotsAllowed: z.literal(true),
        robotsObservedAt: timestamp,
      })
      .strict(),
    sourceRepo: z
      .object({
        url: httpsUrl,
        commit: text,
        license: text,
        files: z.array(text).min(1),
      })
      .strict()
      .optional(),
  })
  .strict();

const ManifestSchema = z
  .object({ version: z.literal(1), records: z.array(RecordSchema).min(1) })
  .strict();

type RecordInput = z.infer<typeof RecordSchema>;
type PlacementSnapshot = z.infer<typeof PlacementSnapshotSchema>;
type DirectoryRow = {
  companyName: string;
  status: string;
  websiteUrl: string | null;
  careersUrl: string | null;
  atsProvider: string | null;
  atsSlug: string | null;
  updatedAt: string;
  evidence: string | null;
};
type PlacementRow = PlacementSnapshot & { evidence: string | null };

const READ_COMPANY = `
  SELECT company_name AS companyName, status, website_url AS websiteUrl,
         careers_url AS careersUrl, ats_provider AS atsProvider,
         ats_slug AS atsSlug, updated_at AS updatedAt, evidence
    FROM company_directory WHERE company_key = ?`;
const READ_PLACEMENTS = `
  SELECT placement_id AS placementId, company_key AS companyKey, type, provider, slug,
         url, priority, source_id AS sourceId, discovered_by AS discoveredBy,
         updated_at AS updatedAt, evidence
    FROM company_placement
   WHERE provider = ? AND lower(slug) = lower(?)
   ORDER BY placement_id`;
const READ_SOURCE_ID = `
  SELECT placement_id AS placementId, company_key AS companyKey
    FROM company_placement WHERE source_id = ?`;

function safeBoardSlug(provider: AtsProvider, slug: string): boolean {
  if (!/^[A-Za-z0-9._~%-]{1,200}$/.test(slug) || /%(?![0-9a-f]{2})/i.test(slug)) return false;
  const decoded = decodeURIComponent(slug);
  const compound = provider === 'avature' || provider === 'mokahr';
  return (
    !/^[.]+$/.test(slug) &&
    (compound ? decoded.split('/').length === 2 : !decoded.includes('/')) &&
    (!slug.includes('%') || provider === 'ashby' || compound) &&
    (provider !== 'ashby' || !/%(?!20)/i.test(slug))
  );
}

function validateBoardContract(item: RecordInput): void {
  const provider = item.ats.provider as AtsProvider;
  if (!ATS_PROVIDERS.some((entry) => entry.provider === provider))
    throw new Error(`${item.companyKey}: provider ${provider} has no registered ATS adapter`);
  if (!safeBoardSlug(provider, item.ats.slug))
    throw new Error(`${item.companyKey}: invalid ATS board slug`);
  const contract = atsBoardContract(provider);
  const sourceId = atsBoardSourceId(provider, item.ats.slug);
  if (contract.crawlPermission !== 'allowed')
    throw new Error(
      `${item.companyKey}: provider ${provider} is not allowed by its adapter contract`,
    );
  if (item.ats.sourceId !== sourceId)
    throw new Error(`${item.companyKey}: sourceId must exactly equal ${sourceId}`);
  if (item.ats.boardUrl !== contract.boardUrl(item.ats.slug))
    throw new Error(`${item.companyKey}: boardUrl does not match the provider's canonical URL`);
  if (item.liveProbe.endpoint !== contract.endpoint(item.ats.slug))
    throw new Error(`${item.companyKey}: liveProbe endpoint does not match the adapter`);
  if (item.liveProbe.robotsUrl !== `${new URL(item.liveProbe.endpoint).origin}/robots.txt`)
    throw new Error(`${item.companyKey}: robotsUrl must match the endpoint host`);
  if (item.liveProbe.robotsStatus === 401 && provider !== 'ashby')
    throw new Error(`${item.companyKey}: robots 401 is only accepted for Ashby`);
}

function normalizeCompanyName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sameHostOrSubdomain(left: string, right: string): boolean {
  const leftHost = new URL(left).hostname.toLowerCase().replace(/^www\./, '');
  const rightHost = new URL(right).hostname.toLowerCase().replace(/^www\./, '');
  return (
    leftHost === rightHost ||
    leftHost.endsWith(`.${rightHost}`) ||
    rightHost.endsWith(`.${leftHost}`)
  );
}

function validateOfficialLink(item: RecordInput): void {
  const linked = new URL(item.officialLink.linkedBoardUrl);
  const canonical = new URL(item.ats.boardUrl);
  const linkedPath = decodeURIComponent(linked.pathname).toLowerCase();
  const canonicalPath = decodeURIComponent(canonical.pathname).replace(/\/$/, '').toLowerCase();
  if (
    linked.hostname.toLowerCase() !== canonical.hostname.toLowerCase() ||
    !linkedPath.includes(canonicalPath)
  )
    throw new Error(`${item.companyKey}: official career page does not identify this ATS board`);
  if (item.companyName !== item.expectedCompany.companyName)
    throw new Error(`${item.companyKey}: name differs from the expected directory row`);
  if (
    !normalizeCompanyName(item.officialLink.companyNameOnPage).includes(
      normalizeCompanyName(item.companyName),
    )
  )
    throw new Error(`${item.companyKey}: official page does not identify this employer by name`);
  if (
    item.officialLink.careersPortalUrl !== null &&
    (item.officialLink.careersPortalUrl !== item.officialLink.careersPageUrl ||
      !/(careers?|vacancies|job openings?)/i.test(item.officialLink.pageTitle))
  )
    throw new Error(`${item.companyKey}: careersPortalUrl must be the verified careers index page`);
  if (!sameHostOrSubdomain(item.officialLink.careersPageUrl, item.officialLink.companyWebsiteUrl))
    throw new Error(
      `${item.companyKey}: careers page is outside the official company website host`,
    );
  if (
    item.expectedCompany.websiteUrl &&
    !sameHostOrSubdomain(item.expectedCompany.websiteUrl, item.officialLink.companyWebsiteUrl)
  )
    throw new Error(`${item.companyKey}: company website differs from official source evidence`);
}

function validateFreshObservations(item: RecordInput, now: string): void {
  const nowMs = Date.parse(now);
  for (const observation of [
    { label: 'live ATS probe', value: item.liveProbe.observedAt, maxAgeMs: 86_400_000 },
    { label: 'robots probe', value: item.liveProbe.robotsObservedAt, maxAgeMs: 7 * 86_400_000 },
  ]) {
    const observedAt = Date.parse(observation.value);
    if (observedAt > nowMs || nowMs - observedAt > observation.maxAgeMs)
      throw new Error(`${item.companyKey}: ${observation.label} evidence is stale or future-dated`);
  }
  const officialObservedAt = Date.parse(`${item.officialLink.observedDate}T00:00:00.000Z`);
  if (
    !Number.isFinite(officialObservedAt) ||
    officialObservedAt > nowMs ||
    nowMs - officialObservedAt > 30 * 86_400_000
  )
    throw new Error(`${item.companyKey}: official careers page evidence is stale or future-dated`);
}

function parseManifest(input: unknown, now: string): readonly RecordInput[] {
  const records = ManifestSchema.parse(input).records;
  const seenSources = new Set<string>();
  const companySnapshots = new Map<string, string>();
  for (const item of records) {
    validateBoardContract(item);
    validateOfficialLink(item);
    validateFreshObservations(item, now);
    if (seenSources.has(item.ats.sourceId))
      throw new Error(`duplicate sourceId in manifest: ${item.ats.sourceId}`);
    seenSources.add(item.ats.sourceId);
    const snapshot = JSON.stringify(item.expectedCompany);
    const previous = companySnapshots.get(item.companyKey);
    if (previous && previous !== snapshot)
      throw new Error(`${item.companyKey}: records must share one initial company snapshot`);
    companySnapshots.set(item.companyKey, snapshot);
  }
  return records;
}

function jsonObject(raw: string | null, label: string): Record<string, unknown> {
  let value: unknown = {};
  try {
    if (raw) value = JSON.parse(raw);
  } catch {
    throw new Error(`${label}: invalid evidence JSON`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${label}: evidence must be a JSON object`);
  return value as Record<string, unknown>;
}

function verifiedImport(item: RecordInput): Record<string, unknown> {
  return {
    method: 'source_specific_verified_ats_import',
    verifiedAt: item.liveProbe.observedAt,
    sourceId: item.ats.sourceId,
    provider: item.ats.provider,
    slug: item.ats.slug,
    boardUrl: item.ats.boardUrl,
    companyName: item.companyName,
    officialLink: item.officialLink,
    liveProbe: item.liveProbe,
    ...(item.sourceRepo ? { sourceRepo: item.sourceRepo } : {}),
  };
}

function mergeSourceEvidence(
  raw: string | null,
  item: RecordInput,
  currentWebsiteUrl: string | null,
  currentCareersUrl: string | null,
): string {
  const evidence = jsonObject(raw, item.ats.sourceId);
  const sources = Array.isArray(evidence.verifiedAtsSources)
    ? [...evidence.verifiedAtsSources]
    : [];
  const next = verifiedImport(item);
  const index = sources.findIndex(
    (source) =>
      typeof source === 'object' &&
      source !== null &&
      (source as Record<string, unknown>).sourceId === item.ats.sourceId,
  );
  if (index >= 0) sources[index] = next;
  else sources.push(next);
  const updated = { ...evidence, verifiedAtsSources: sources };
  if (!currentWebsiteUrl?.trim()) {
    updated.websiteUrl = {
      value: item.officialLink.companyWebsiteUrl,
      how: 'Official careers page host was verified against the ATS board link',
      sourceUrl: item.officialLink.careersPageUrl,
      verifiedAt: item.liveProbe.observedAt,
    };
  }
  if (!currentCareersUrl?.trim() && item.officialLink.careersPortalUrl) {
    updated.careersUrl = {
      value: item.officialLink.careersPortalUrl,
      how: 'Official careers index page linked to the verified ATS board',
      sourceUrl: item.officialLink.careersPortalUrl,
      verifiedAt: item.liveProbe.observedAt,
    };
  }
  return JSON.stringify(updated);
}

function comparePlacement(
  actual: PlacementRow,
  expected: PlacementSnapshot,
  sourceId: string,
): void {
  for (const key of Object.keys(expected) as Array<keyof PlacementSnapshot>) {
    if (actual[key] !== expected[key])
      throw new Error(`${sourceId}: placement ${key} compare-and-set failed`);
  }
}

function assertSchema(db: DatabaseSync): void {
  const required = ['company_directory', 'company_placement', 'vacancy_source_state'];
  const present = new Set(
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((row) => row.name),
  );
  for (const table of required) if (!present.has(table)) throw new Error(`missing table ${table}`);
}

function applyOne(db: DatabaseSync, item: RecordInput, now: string, apply: boolean) {
  const company = db.prepare(READ_COMPANY).get(item.companyKey) as DirectoryRow | undefined;
  if (!company) throw new Error(`${item.companyKey}: company directory row not found`);
  for (const key of [
    'companyName',
    'status',
    'websiteUrl',
    'atsProvider',
    'atsSlug',
    'updatedAt',
  ] as const) {
    if (company[key] !== item.expectedCompany[key])
      throw new Error(`${item.companyKey}: company ${key} compare-and-set failed`);
  }
  if (
    item.expectedCompany.careersUrl !== undefined &&
    company.careersUrl !== item.expectedCompany.careersUrl
  )
    throw new Error(`${item.companyKey}: company careersUrl compare-and-set failed`);
  if (company.status !== 'active' && company.status !== 'dormant')
    throw new Error(`${item.companyKey}: unsupported company status ${company.status}`);

  const placements = db
    .prepare(READ_PLACEMENTS)
    .all(item.ats.provider, item.ats.slug) as unknown as PlacementRow[];
  if (placements.length > 1)
    throw new Error(`${item.ats.sourceId}: duplicate company board placements`);
  const placement = placements[0] ?? null;
  if (placement) {
    if (!item.expectedPlacement)
      throw new Error(`${item.ats.sourceId}: expectedPlacement snapshot is required`);
    comparePlacement(placement, item.expectedPlacement, item.ats.sourceId);
    if (
      (placement.companyKey !== item.companyKey && placement.companyKey !== null) ||
      placement.provider !== item.ats.provider
    )
      throw new Error(`${item.ats.sourceId}: placement identity mismatch`);
    if (placement.sourceId && placement.sourceId !== item.ats.sourceId)
      throw new Error(`${item.ats.sourceId}: refusing to replace another source ID`);
    if (placement.type !== 'ats' && placement.type !== 'ats_candidate')
      throw new Error(`${item.ats.sourceId}: unsupported placement type ${placement.type}`);
  } else if (item.expectedPlacement !== null) {
    throw new Error(`${item.ats.sourceId}: expected placement row is absent`);
  }

  const otherSource = db.prepare(READ_SOURCE_ID).get(item.ats.sourceId) as
    { placementId: string; companyKey: string | null } | undefined;
  if (otherSource && otherSource.placementId !== placement?.placementId)
    throw new Error(`${item.ats.sourceId}: source ID already belongs to another placement`);

  const hasPrimaryAtsPair = Boolean(company.atsProvider?.trim() && company.atsSlug?.trim());
  const hasAnyPrimaryAtsValue = Boolean(company.atsProvider?.trim() || company.atsSlug?.trim());
  const primaryProvider = hasPrimaryAtsPair
    ? company.atsProvider
    : hasAnyPrimaryAtsValue
      ? company.atsProvider
      : item.ats.provider;
  const primarySlug = hasPrimaryAtsPair
    ? company.atsSlug
    : hasAnyPrimaryAtsValue
      ? company.atsSlug
      : item.ats.slug;
  const directoryEvidence = mergeSourceEvidence(
    company.evidence,
    item,
    company.websiteUrl,
    company.careersUrl,
  );
  const nextWebsiteUrl = company.websiteUrl?.trim()
    ? company.websiteUrl
    : item.officialLink.companyWebsiteUrl;
  const nextCareersUrl = company.careersUrl?.trim()
    ? company.careersUrl
    : item.officialLink.careersPortalUrl;
  const nextCompanyStatus = 'active';
  if (!apply) {
    return {
      companyKey: item.companyKey,
      sourceId: item.ats.sourceId,
      provider: item.ats.provider,
      slug: item.ats.slug,
      status: 'would-apply',
      beforeCompanyStatus: company.status,
      afterCompanyStatus: nextCompanyStatus,
      beforeWebsiteUrl: company.websiteUrl,
      afterWebsiteUrl: nextWebsiteUrl,
      beforeCareersUrl: company.careersUrl,
      afterCareersUrl: nextCareersUrl,
      beforeAtsProvider: company.atsProvider,
      afterAtsProvider: primaryProvider,
      beforeAtsSlug: company.atsSlug,
      afterAtsSlug: primarySlug,
      placementAction: placement ? 'promote-or-confirm' : 'insert',
      placementId:
        placement?.placementId ?? `ats:${item.ats.provider}:${item.ats.slug.toLowerCase()}`,
      boardUrl: item.ats.boardUrl,
      liveJobs: item.liveProbe.jobsCount,
      syncRequestedAt: now,
      evidenceBytes: Buffer.byteLength(directoryEvidence),
    };
  }
  const changed = db
    .prepare(
      `UPDATE company_directory
          SET status = ?, website_url = ?, careers_url = ?, ats_provider = ?, ats_slug = ?, evidence = ?, updated_at = ?
        WHERE company_key = ? AND company_name = ? AND status = ?
          AND website_url IS ? AND careers_url IS ? AND ats_provider IS ? AND ats_slug IS ? AND updated_at = ?`,
    )
    .run(
      nextCompanyStatus,
      nextWebsiteUrl,
      nextCareersUrl,
      primaryProvider,
      primarySlug,
      directoryEvidence,
      now,
      item.companyKey,
      company.companyName,
      company.status,
      company.websiteUrl,
      company.careersUrl,
      company.atsProvider,
      company.atsSlug,
      company.updatedAt,
    );
  if (Number(changed.changes) !== 1)
    throw new Error(`${item.companyKey}: company CAS changed no row`);

  const evidence = JSON.stringify({
    ...jsonObject(placement?.evidence ?? null, item.ats.sourceId),
    verifiedImport: verifiedImport(item),
  });
  const updatedAt = Date.parse(now);
  if (!Number.isSafeInteger(updatedAt)) throw new Error('now is outside the safe integer range');
  if (placement) {
    const updated = db
      .prepare(
        `UPDATE company_placement
            SET company_key = ?, type = 'ats', slug = ?, url = ?, source_id = ?, evidence = ?, discovered_by = ?, priority = ?, updated_at = ?
          WHERE placement_id = ? AND company_key IS ? AND type = ? AND provider = ?
            AND lower(slug) = lower(?) AND source_id IS ? AND updated_at = ?
            AND url IS ? AND priority = ? AND discovered_by = ?`,
      )
      .run(
        item.companyKey,
        item.ats.slug,
        item.ats.boardUrl,
        item.ats.sourceId,
        evidence,
        placement.type === 'ats_candidate' ? 'verified_repository_source' : placement.discoveredBy,
        placement.type === 'ats_candidate' ? 2 : placement.priority,
        updatedAt,
        placement.placementId,
        placement.companyKey,
        placement.type,
        item.ats.provider,
        item.ats.slug,
        placement.sourceId,
        placement.updatedAt,
        placement.url,
        placement.priority,
        placement.discoveredBy,
      );
    if (Number(updated.changes) !== 1)
      throw new Error(`${item.ats.sourceId}: placement CAS changed no row`);
  } else {
    const placementId = `ats:${item.ats.provider}:${item.ats.slug.toLowerCase()}`;
    db.prepare(
      `INSERT INTO company_placement
         (placement_id, company_key, type, provider, slug, url, priority, source_id, discovered_by, evidence, updated_at)
       VALUES (?, ?, 'ats', ?, ?, ?, 2, ?, 'verified_repository_source', ?, ?)`,
    ).run(
      placementId,
      item.companyKey,
      item.ats.provider,
      item.ats.slug,
      item.ats.boardUrl,
      item.ats.sourceId,
      evidence,
      updatedAt,
    );
  }

  db.prepare(
    `INSERT INTO vacancy_source_state
       (source_id, items_found_total, items_active_total, sync_requested_at)
     VALUES (?, 0, 0, ?)
     ON CONFLICT(source_id) DO UPDATE SET
       sync_requested_at = CASE WHEN vacancy_source_state.sync_requested_at IS NULL
         OR vacancy_source_state.sync_requested_at < excluded.sync_requested_at
         THEN excluded.sync_requested_at ELSE vacancy_source_state.sync_requested_at END`,
  ).run(item.ats.sourceId, now);

  const after = db.prepare(READ_COMPANY).get(item.companyKey) as DirectoryRow | undefined;
  const afterPlacement = db.prepare(READ_PLACEMENTS).get(item.ats.provider, item.ats.slug) as
    PlacementRow | undefined;
  const requested = db
    .prepare(
      'SELECT sync_requested_at AS requestedAt FROM vacancy_source_state WHERE source_id = ?',
    )
    .get(item.ats.sourceId) as { requestedAt: string | null } | undefined;
  if (
    !after ||
    after.status !== 'active' ||
    after.websiteUrl !== nextWebsiteUrl ||
    after.careersUrl !== nextCareersUrl ||
    after.atsProvider !== primaryProvider ||
    after.atsSlug !== primarySlug ||
    !afterPlacement ||
    afterPlacement.sourceId !== item.ats.sourceId ||
    afterPlacement.type !== 'ats' ||
    afterPlacement.provider !== item.ats.provider ||
    afterPlacement.slug?.toLowerCase() !== item.ats.slug.toLowerCase() ||
    afterPlacement.url !== item.ats.boardUrl
  )
    throw new Error(`${item.ats.sourceId}: activation after-check failed`);
  const evidenceAfter = jsonObject(afterPlacement.evidence, item.ats.sourceId).verifiedImport;
  if (
    typeof evidenceAfter !== 'object' ||
    evidenceAfter === null ||
    (evidenceAfter as Record<string, unknown>).sourceId !== item.ats.sourceId
  )
    throw new Error(`${item.ats.sourceId}: verification evidence after-check failed`);
  if (!requested || requested.requestedAt !== now)
    throw new Error(`${item.ats.sourceId}: sync request after-check failed`);

  return {
    companyKey: item.companyKey,
    sourceId: item.ats.sourceId,
    provider: item.ats.provider,
    slug: item.ats.slug,
    companyStatus: nextCompanyStatus,
    afterWebsiteUrl: after.websiteUrl,
    afterCareersUrl: after.careersUrl,
    afterAtsProvider: after.atsProvider,
    afterAtsSlug: after.atsSlug,
    placementId: afterPlacement.placementId,
    placementAction: placement ? 'promoted-or-confirmed' : 'inserted',
    syncRequestedAt: now,
  };
}

export function importVerifiedAtsSources(
  db: DatabaseSync,
  input: unknown,
  apply = false,
  now = new Date().toISOString(),
) {
  if (!timestamp.safeParse(now).success)
    throw new Error('now must be a canonical ISO UTC timestamp');
  const records = parseManifest(input, now);
  assertSchema(db);
  db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
  let open = true;
  try {
    const companyStates = new Map<string, RecordInput['expectedCompany']>();
    const result = [];
    for (const item of records) {
      const currentCompany = companyStates.get(item.companyKey);
      const effectiveItem = currentCompany ? { ...item, expectedCompany: currentCompany } : item;
      const applied = applyOne(db, effectiveItem, now, apply) as {
        afterWebsiteUrl: string | null;
        afterCareersUrl: string | null;
        afterAtsProvider: string | null;
        afterAtsSlug: string | null;
      };
      result.push(applied);
      if (apply) {
        companyStates.set(item.companyKey, {
          companyName: item.expectedCompany.companyName,
          status: 'active',
          websiteUrl: applied.afterWebsiteUrl,
          careersUrl: applied.afterCareersUrl,
          atsProvider: applied.afterAtsProvider,
          atsSlug: applied.afterAtsSlug,
          updatedAt: now,
        });
      }
    }
    db.exec(apply ? 'COMMIT' : 'ROLLBACK');
    open = false;
    return result;
  } catch (error) {
    if (open) db.exec('ROLLBACK');
    throw error;
  }
}

function usage(): void {
  process.stdout.write(
    'Usage: npx tsx scripts/import-verified-ats-sources.ts --db <sqlite-file> --input <manifest.json|-> [--apply]\n' +
      'Dry-run is the default. Each source needs exact company-board evidence, a successful live probe, and an allowed robots observation.\n' +
      'There is no seven-field profile gate; a missing official website URL may be filled from the verified careers-page host.\n',
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) return usage();
  let dbPath: string | undefined;
  let inputPath: string | undefined;
  let apply = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--apply') apply = true;
    else if (args[i] === '--dry-run') {
      if (apply) throw new Error('--apply and --dry-run cannot be combined');
    } else if (args[i] === '--db' || args[i] === '--input') {
      const value = args[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${args[i]} requires a path`);
      if (args[i] === '--db') dbPath = resolve(value);
      else inputPath = value === '-' ? '-' : resolve(value);
      i += 1;
    } else throw new Error(`unknown argument: ${args[i]}`);
  }
  if (!dbPath || !inputPath) throw new Error('both --db and --input are required');
  if (!existsSync(dbPath) || !statSync(dbPath).isFile()) throw new Error('database file not found');
  if (inputPath !== '-' && (!existsSync(inputPath) || !statSync(inputPath).isFile()))
    throw new Error('manifest file not found');
  const db = new DatabaseSync(dbPath, { readOnly: !apply, timeout: 5000 });
  try {
    const manifestJson =
      inputPath === '-' ? readFileSync(0, 'utf8') : readFileSync(inputPath, 'utf8');
    const result = importVerifiedAtsSources(db, JSON.parse(manifestJson), apply);
    process.stdout.write(
      JSON.stringify({ dryRun: !apply, count: result.length, result }, null, 2) + '\n',
    );
  } finally {
    db.close();
  }
}

if (/import-verified-ats-sources\.(?:ts|mjs)$/u.test(process.argv[1] ?? '')) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'unknown error'}\n`);
    process.exitCode = 1;
  });
}
