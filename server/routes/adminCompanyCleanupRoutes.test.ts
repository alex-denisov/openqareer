import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import type { ServerConfig } from '../config';
import { SqliteCandidateStore } from '../data/sqliteCandidateStore';
import { AuthService } from '../auth/authService';
import { VACANCY_POOL_INDEX_TABLE } from '../data/sqliteSchema';
import { PLACEMENT_TABLES } from '../companyDirectory/placement/placementSchema';

/** B817 stage 3: clean-up report, apply, proposals and merge through HTTP. */
const ADMIN = { username: 'admin.test', password: 'admin-password-for-tests' };
const CANDIDATE = { username: 'candidate.test', password: 'candidate-password-for-tests' };
const ORIGIN = { origin: 'http://localhost:3000' };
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
  const directory = mkdtempSync(join(tmpdir(), 'openqareer-company-edit-'));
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
    hostResolver: async (host) => !host.includes('private'),
  });
  resources.push({ app, auth, candidates, directory });
  const db = new DatabaseSync(databasePath);
  db.exec(PLACEMENT_TABLES);
  db.exec(VACANCY_POOL_INDEX_TABLE);
  db.exec(`CREATE TABLE IF NOT EXISTS vacancy_source_state (source_id TEXT PRIMARY KEY, last_sync_at TEXT, last_status TEXT,
    last_error_message TEXT, items_found_total INTEGER NOT NULL DEFAULT 0, items_active_total INTEGER NOT NULL DEFAULT 0,
    observations TEXT, sync_requested_at TEXT, sync_started_at TEXT)`);
  db.exec(`INSERT INTO company_directory (company_key, company_name, source_type, status, created_at, updated_at)
    VALUES ('orion', '12jlkfsk', 'ats_direct', 'active', 'x', 'x'), ('axioma', '«Аксиома-Софт» Careers', 'ats_direct', 'active', 'x', 'x'), ('big', 'Acme Corp', 'ats_direct', 'active', 'x', 'x'), ('small', 'Acme Corporation', 'ats_direct', 'active', 'x', 'x')`);
  db.close();
  return { app, databasePath };
}

async function signIn(app: App, account: { username: string; password: string }): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: ORIGIN,
    payload: account,
  });
  return String(response.headers['set-cookie']).split(';')[0];
}

const BASE = '/api/v1/admin/directory';

describe('admin company clean-up routes (B817 stage 3)', () => {
  it('is closed to anonymous users, candidates and cross-site writes', async () => {
    const { app } = await createApp();
    expect((await app.inject({ method: 'GET', url: `${BASE}/cleanup/report` })).statusCode).toBe(
      401,
    );
    const candidate = await signIn(app, CANDIDATE);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `${BASE}/cleanup/report`,
          headers: { cookie: candidate },
        })
      ).statusCode,
    ).toBe(403);
    const admin = await signIn(app, ADMIN);
    const crossSite = await app.inject({
      method: 'POST',
      url: `${BASE}/cleanup/apply-safe`,
      headers: { cookie: admin, origin: 'https://evil.example' },
      payload: { confirm: true },
    });
    expect(crossSite.statusCode).toBe(403);
  });

  it('the report shows before → after and writes nothing', async () => {
    const { app, databasePath } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN) };
    const report = (
      await app.inject({ method: 'GET', url: `${BASE}/cleanup/report`, headers })
    ).json().data;
    expect(report.written).toBe(false);
    expect(report.items).toContainEqual(
      expect.objectContaining({
        companyKey: 'axioma',
        before: '«Аксиома-Софт» Careers',
        after: 'Аксиома-Софт',
        kind: 'safe',
      }),
    );
    const db = new DatabaseSync(databasePath);
    expect(
      db
        .prepare("SELECT company_name AS n FROM company_directory WHERE company_key = 'axioma'")
        .get(),
    ).toEqual({ n: '«Аксиома-Софт» Careers' });
    expect(db.prepare('SELECT count(*) AS n FROM company_edit_log').get()).toEqual({ n: 0 });
    db.close();
  });

  it('refuses to apply without the explicit confirmation and validates input', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    for (const payload of [
      {},
      { confirm: false },
      { confirm: true, limit: 5000 },
      { confirm: true, extra: 1 },
    ]) {
      const r = await app.inject({
        method: 'POST',
        url: `${BASE}/cleanup/apply-safe`,
        headers,
        payload,
      });
      expect(r.statusCode, JSON.stringify(payload)).toBe(422);
    }
    const query = await app.inject({
      method: 'GET',
      url: `${BASE}/cleanup/report?kind=nonsense`,
      headers,
    });
    expect(query.statusCode).toBe(422);
  });

  it('applies the safe names after the confirmation, and the admin can undo', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const done = await app.inject({
      method: 'POST',
      url: `${BASE}/cleanup/apply-safe`,
      headers,
      payload: { confirm: true },
    });
    expect(done.json().data).toMatchObject({ failed: 0 });
    const card = (
      await app.inject({ method: 'GET', url: `${BASE}/companies/axioma`, headers })
    ).json().data;
    expect(card.company.name).toBe('Аксиома-Софт');
    const editId = card.curation.edits.find(
      (e: { field: string }) => e.field === 'company_name',
    ).editId;
    const undo = await app.inject({
      method: 'POST',
      url: `${BASE}/companies/axioma/edits/${editId}/revert`,
      headers,
    });
    expect(undo.statusCode).toBe(200);
  });

  it('merges two records and undoes the merge', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const merged = await app.inject({
      method: 'POST',
      url: `${BASE}/companies/small/merge`,
      headers,
      payload: { intoKey: 'big' },
    });
    expect(merged.statusCode).toBe(200);
    const again = await app.inject({
      method: 'POST',
      url: `${BASE}/companies/small/merge`,
      headers,
      payload: { intoKey: 'big' },
    });
    expect(again.statusCode).toBe(409);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${BASE}/companies/small/merge`,
          headers,
          payload: { intoKey: 'small' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${BASE}/companies/small/merge`,
          headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(422);
    const card = (await app.inject({ method: 'GET', url: `${BASE}/companies/big`, headers })).json()
      .data;
    expect(card.curation.aliases).toContain('Acme Corporation');
    const edit = card.curation.edits.find((e: { kind: string }) => e.kind === 'merge');
    const undo = await app.inject({
      method: 'POST',
      url: `${BASE}/companies/big/edits/${edit.editId}/revert`,
      headers,
    });
    expect(undo.statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: `${BASE}/companies/small`, headers })).json().data
        .company.status,
    ).toBe('active');
  });

  it('lists proposals and decides them in a batch', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const found = await app.inject({
      method: 'POST',
      url: `${BASE}/cleanup/proposals/refresh`,
      headers,
      payload: {},
    });
    expect(found.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: `${BASE}/cleanup/proposals`, headers });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveProperty('counts');
    for (const payload of [
      { ids: [], decision: 'accept' },
      { ids: [1], decision: 'maybe' },
      { ids: Array.from({ length: 101 }, (_, i) => i + 1), decision: 'reject' },
    ]) {
      const r = await app.inject({
        method: 'POST',
        url: `${BASE}/cleanup/proposals/decide`,
        headers,
        payload,
      });
      expect(r.statusCode, JSON.stringify(payload)).toBe(422);
    }
    const ok = await app.inject({
      method: 'POST',
      url: `${BASE}/cleanup/proposals/decide`,
      headers,
      payload: { ids: [999], decision: 'reject' },
    });
    expect(ok.json().data.results).toEqual([{ id: 999, outcome: 'missing' }]);
  });
});
