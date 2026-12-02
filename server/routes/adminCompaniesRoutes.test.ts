import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import type { ServerConfig } from '../config';
import { SqliteCandidateStore } from '../data/sqliteCandidateStore';
import { AuthService } from '../auth/authService';
import { PLACEMENT_TABLES } from '../companyDirectory/placement/placementSchema';
import { CompanySummaryBuilder } from '../companyDirectory/adminCompanies/summaryBuilder';
import { VACANCY_POOL_INDEX_TABLE } from '../data/sqliteSchema';

/** B817 stage 1: gate, validation, paging and card of the admin company routes. */
const ADMIN = { username: 'admin.test', password: 'admin-password-for-tests' };
const CANDIDATE = { username: 'candidate.test', password: 'candidate-password-for-tests' };
type App = Awaited<ReturnType<typeof buildApp>>;
const resources: Array<{
  app: App;
  auth: AuthService;
  candidates: SqliteCandidateStore;
  directory: string;
}> = [];

afterEach(async () => {
  for (const r of resources.splice(0)) {
    await r.app.close();
    r.auth.close();
    r.candidates.close();
    rmSync(r.directory, { recursive: true, force: true });
  }
});

async function createApp(): Promise<{ app: App; databasePath: string }> {
  const directory = mkdtempSync(join(tmpdir(), 'openqareer-admin-companies-'));
  const databasePath = join(directory, 'app.db');
  const candidates = new SqliteCandidateStore({ databasePath, encryptionKey: Buffer.alloc(32, 8) });
  const auth = new AuthService({ databasePath });
  await auth.seedAccounts(
    [
      { ...ADMIN, role: 'admin' as const },
      { ...CANDIDATE, role: 'candidate' as const },
    ],
    candidates,
  );
  const config: ServerConfig = {
    host: '127.0.0.1',
    port: 3210,
    openAIKey: 'x',
    openRouterKey: 'x',
    previewToken: 'preview-token-that-is-at-least-thirty-two-characters',
    dataEncryptionKey: Buffer.alloc(32, 8),
    databasePath,
    model: 'gpt-5.6-sol',
    staticRoot: directory,
    release: 'test',
    logLevel: 'fatal',
    secureCookies: false,
    allowedOrigins: ['http://localhost:3000'],
    seedAccounts: [],
  };
  const app = await buildApp({
    config,
    coachProvider: {
      async createTurn() {
        throw new Error('no model');
      },
    },
    candidateStore: candidates,
    authService: auth,
    serveStatic: false,
  });
  resources.push({ app, auth, candidates, directory });
  return { app, databasePath };
}

async function signIn(app: App, account: { username: string; password: string }): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { origin: 'http://localhost:3000' },
    payload: account,
  });
  return String(response.headers['set-cookie']).split(';')[0];
}

function seed(databasePath: string): void {
  const db = new DatabaseSync(databasePath);
  db.exec(PLACEMENT_TABLES);
  db.exec(VACANCY_POOL_INDEX_TABLE);
  db.exec(`INSERT INTO company_directory (company_key, company_name, source_type, status, created_at, updated_at)
    VALUES ('acme', 'Acme', 'seed', 'active', 'x', 'x'), ('zed', 'Zed Careers', 'seed', 'active', 'x', 'x')`);
  db.exec(`INSERT INTO company_placement (placement_id, company_key, type, provider, slug, priority, source_id, discovered_by, updated_at)
    VALUES ('ats:g:acme', 'acme', 'ats', 'g', 'acme', 2, 'ats-g-acme', 'test', 1),
           ('site:zed.com', 'zed', 'employer_site', null, null, 1, 'src-company-site-zed', 'test', 1)`);
  db.exec(`CREATE TABLE IF NOT EXISTS vacancy_source_state (source_id TEXT PRIMARY KEY, last_sync_at TEXT, last_status TEXT,
    last_error_message TEXT, items_found_total INTEGER NOT NULL DEFAULT 0, items_active_total INTEGER NOT NULL DEFAULT 0,
    observations TEXT, sync_requested_at TEXT, sync_started_at TEXT)`);
  db.exec(`INSERT INTO vacancy_source_state (source_id, last_status, last_sync_at, items_active_total)
    VALUES ('ats-g-acme', 'healthy', '2026-12-01T10:00:00Z', 0)`);
  const builder = new CompanySummaryBuilder(db);
  while (!builder.step().done) {
    /* pass */
  }
  db.close();
}

describe('admin companies routes (B817)', () => {
  it('keeps both routes behind the admin gate', async () => {
    const { app } = await createApp();
    for (const url of [
      '/api/v1/admin/directory/companies',
      '/api/v1/admin/directory/companies/acme',
    ]) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
      const denied = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: await signIn(app, CANDIDATE) },
      });
      expect(denied.statusCode).toBe(403);
    }
  });

  it('lists with filters and pages by cursor', async () => {
    const { app, databasePath } = await createApp();
    seed(databasePath);
    const headers = { cookie: await signIn(app, ADMIN) };
    const all = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/directory/companies?limit=1',
      headers,
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().data.total).toBeGreaterThanOrEqual(2);
    expect(all.json().data.nextCursor).toBeTruthy();
    const next = await app.inject({
      method: 'GET',
      headers,
      url: `/api/v1/admin/directory/companies?limit=1&cursor=${all.json().data.nextCursor}`,
    });
    expect(next.statusCode).toBe(200);
    const filtered = await app.inject({
      method: 'GET',
      headers,
      url: '/api/v1/admin/directory/companies?hasLink=ats&linkState=ats:empty',
    });
    expect(filtered.json().data.items.map((i: { companyKey: string }) => i.companyKey)).toEqual([
      'acme',
    ]);
    const suspicious = await app.inject({
      method: 'GET',
      headers,
      url: '/api/v1/admin/directory/companies?suspiciousName=1',
    });
    expect(suspicious.json().data.items.map((i: { companyKey: string }) => i.companyKey)).toEqual([
      'zed',
    ]);
  });

  it('rejects bad input', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN) };
    for (const [query, code] of [
      ['limit=101', 422],
      ['hasLink=bogus', 422],
      ['linkState=x', 422],
      ['cursor=%25%25', 400],
    ] as const) {
      const r = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/directory/companies?${query}`,
        headers,
      });
      expect(r.statusCode, query).toBe(code);
    }
  });

  it('serves a card and 404 for an unknown company', async () => {
    const { app, databasePath } = await createApp();
    seed(databasePath);
    const headers = { cookie: await signIn(app, ADMIN) };
    const card = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/directory/companies/acme',
      headers,
    });
    expect(card.statusCode).toBe(200);
    expect(card.json().data.links[0]).toMatchObject({
      type: 'ats',
      state: { code: 'empty', label: 'Вакансий нет' },
    });
    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/directory/companies/nope',
      headers,
    });
    expect(missing.statusCode).toBe(404);
  });
});
