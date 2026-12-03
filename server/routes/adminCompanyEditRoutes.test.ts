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

/** B817 stage 2: gate, SSRF, edits, links and revert through HTTP. */
const ADMIN = { username: 'admin.test', password: 'admin-password-for-tests' };
const CANDIDATE = { username: 'candidate.test', password: 'candidate-password-for-tests' };
const ORIGIN = { origin: 'http://localhost:3000' };
type App = Awaited<ReturnType<typeof buildApp>>;
const resources: Array<{ app: App; auth: AuthService; candidates: SqliteCandidateStore; directory: string }> = [];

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
  await auth.seedAccounts([{ ...ADMIN, role: 'admin' as const }, { ...CANDIDATE, role: 'candidate' as const }], candidates);
  const config: ServerConfig = {
    host: '127.0.0.1', port: 3210, openAIKey: 'x', openRouterKey: 'x',
    previewToken: 'preview-token-that-is-at-least-thirty-two-characters',
    dataEncryptionKey: Buffer.alloc(32, 8), databasePath, model: 'gpt-5.6-sol', staticRoot: directory,
    release: 'test', logLevel: 'fatal', secureCookies: false, allowedOrigins: ['http://localhost:3000'], seedAccounts: [],
  };
  const app = await buildApp({
    config,
    coachProvider: { async createTurn() { throw new Error('no model'); } },
    candidateStore: candidates, authService: auth, serveStatic: false,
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
    VALUES ('orion', '12jlkfsk', 'ats_direct', 'active', 'x', 'x')`);
  db.close();
  return { app, databasePath };
}

async function signIn(app: App, account: { username: string; password: string }): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: ORIGIN, payload: account });
  return String(response.headers['set-cookie']).split(';')[0];
}

const URL_BASE = '/api/v1/admin/directory/companies/orion';

describe('admin company edit routes (B817 stage 2)', () => {
  it('is closed to anonymous users, candidates and cross-site requests', async () => {
    const { app } = await createApp();
    expect((await app.inject({ method: 'PATCH', url: URL_BASE, payload: { notes: 'x' } })).statusCode).toBe(401);
    const candidate = await signIn(app, CANDIDATE);
    expect((await app.inject({ method: 'PATCH', url: URL_BASE, headers: { cookie: candidate, ...ORIGIN }, payload: { notes: 'x' } })).statusCode).toBe(403);
    const admin = await signIn(app, ADMIN);
    const crossSite = await app.inject({ method: 'PATCH', url: URL_BASE, headers: { cookie: admin, origin: 'https://evil.example' }, payload: { notes: 'x' } });
    expect(crossSite.statusCode).toBe(403);
  });

  it('renames, records the old name as an alias, audits and reverts', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const patch = await app.inject({ method: 'PATCH', url: URL_BASE, headers, payload: { name: 'Orion Global Solutions', industry: 'IT' } });
    expect(patch.statusCode).toBe(200);
    const card = (await app.inject({ method: 'GET', url: URL_BASE, headers })).json().data;
    expect(card.company.name).toBe('Orion Global Solutions');
    expect(card.curation.aliases).toEqual(['12jlkfsk']);
    const editId = card.curation.edits.find((e: { field: string }) => e.field === 'company_name').editId;
    const undo = await app.inject({ method: 'POST', url: `${URL_BASE}/edits/${editId}/revert`, headers });
    expect(undo.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: URL_BASE, headers })).json().data.company.name).toBe('12jlkfsk');
    const audit = (await app.inject({ method: 'GET', url: '/api/v1/admin/audit', headers })).json();
    expect(JSON.stringify(audit)).toContain('company.edit');
  });

  it('validates the patch', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    for (const payload of [{}, { name: '' }, { status: 'dormant' }, { linkedinOrgId: 'abc' }, { unknown: 1 }]) {
      const r = await app.inject({ method: 'PATCH', url: URL_BASE, headers, payload });
      expect(r.statusCode, JSON.stringify(payload)).toBe(422);
    }
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/admin/directory/companies/nope', headers, payload: { notes: 'x' } })).statusCode).toBe(404);
    const bad = await app.inject({ method: 'PATCH', url: URL_BASE, headers, payload: { websiteUrl: 'http://127.0.0.1/' } });
    expect(bad.statusCode).toBe(400);
  });

  it.each(['http://127.0.0.1/jobs', 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd', 'http://[::1]/', 'https://private.example.com/jobs'])(
    'refuses the link address %s',
    async (url) => {
      const { app, databasePath } = await createApp();
      const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
      const r = await app.inject({ method: 'POST', url: `${URL_BASE}/links`, headers, payload: { type: 'site', url } });
      expect(r.statusCode).toBe(400);
      const db = new DatabaseSync(databasePath);
      expect(db.prepare('SELECT COUNT(*) AS n FROM company_placement').get()).toEqual({ n: 0 });
      db.close();
    },
  );

  it('adds, switches off, removes and restores a link', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const add = await app.inject({ method: 'POST', url: `${URL_BASE}/links`, headers, payload: { type: 'ats', url: 'https://boards.greenhouse.io/orion' } });
    expect(add.statusCode).toBe(201);
    const { placementId, editId } = add.json().data;
    expect(placementId).toBe('ats:greenhouse:orion');
    let card = (await app.inject({ method: 'GET', url: URL_BASE, headers })).json().data;
    expect(card.links[0]).toMatchObject({ addedBy: 'admin', polled: true, platform: 'greenhouse', boardId: 'orion' });
    await app.inject({ method: 'PATCH', url: `${URL_BASE}/links/${placementId}`, headers, payload: { polled: false } });
    card = (await app.inject({ method: 'GET', url: URL_BASE, headers })).json().data;
    expect(card.links[0].state.code).toBe('disabled');
    const del = await app.inject({ method: 'DELETE', url: `${URL_BASE}/links/${placementId}`, headers });
    expect(del.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: URL_BASE, headers })).json().data.links).toHaveLength(0);
    const undo = await app.inject({ method: 'POST', url: `${URL_BASE}/edits/${del.json().data.editId}/revert`, headers });
    expect(undo.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: URL_BASE, headers })).json().data.links).toHaveLength(1);
    expect(editId).toBeGreaterThan(0);
  });

  it('refuses an ATS link that is not an ATS board address', async () => {
    const { app } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const r = await app.inject({ method: 'POST', url: `${URL_BASE}/links`, headers, payload: { type: 'ats', url: 'https://orion.example.com/careers' } });
    expect(r.statusCode).toBe(400);
  });

  it('check-now refuses internal addresses, is gated and rate limited', async () => {
    const { app } = await createApp();
    const anon = await app.inject({ method: 'POST', url: '/api/v1/admin/directory/links/check', payload: { url: 'https://acme.com' } });
    expect(anon.statusCode).toBe(401);
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/', 'file:///etc/passwd', 'http://[::1]/']) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/admin/directory/links/check', headers, payload: { url } });
      expect(r.statusCode, url).toBe(400);
    }
    const statuses: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      statuses.push((await app.inject({ method: 'POST', url: '/api/v1/admin/directory/links/check', headers, payload: { url: 'https://hh.ru/employer/1', type: 'hh' } })).statusCode);
    }
    expect(statuses).toContain(429);
    expect(statuses[0]).toBe(200);
  });

  it('review: hand over with a comment, then answer «неверно» on a rule the agent saved', async () => {
    const { app, databasePath } = await createApp();
    const headers = { cookie: await signIn(app, ADMIN), ...ORIGIN };
    const added = await app.inject({ method: 'POST', url: `${URL_BASE}/links`, headers, payload: { type: 'site', url: 'https://acme.com/careers' } });
    const placementId = added.json().data.placementId as string;
    const base = `${URL_BASE}/links/${encodeURIComponent(placementId)}/review`;
    expect((await app.inject({ method: 'GET', url: base })).statusCode).toBe(401);
    const empty = (await app.inject({ method: 'GET', url: base, headers })).json().data;
    expect(empty.queue).toBeNull();
    const handed = await app.inject({ method: 'POST', url: base, headers, payload: { comment: 'вакансии внизу, под кнопкой' } });
    expect(handed.json().data.queue).toMatchObject({ state: 'queued', comment: 'вакансии внизу, под кнопкой', label: 'В очереди на разбор' });
    const early = await app.inject({ method: 'POST', url: `${base}/answer`, headers, payload: { verdict: 'right' } });
    expect(early.statusCode).toBe(409);
    const db = new DatabaseSync(databasePath);
    const sourceId = (db.prepare('SELECT source_id AS id FROM company_placement WHERE placement_id = ?').get(placementId) as { id: string }).id;
    db.prepare(`INSERT INTO link_reading_rule (source_id, company_key, rule_json, status, plain, proposed_by, created_at, updated_at)
      VALUES (?, 'orion', ?, 'active', 'правило', 'agent', 1, 1)`).run(sourceId, JSON.stringify({ kind: 'html_list', pageUrl: 'https://acme.com/careers', hrefPrefix: '/jobs/', hrefExcludes: [], titleFrom: 'text' }));
    db.prepare("UPDATE link_review_queue SET state = 'done' WHERE source_id = ?").run(sourceId);
    db.close();
    const wrong = await app.inject({ method: 'POST', url: `${base}/answer`, headers, payload: { verdict: 'wrong', comment: 'берёт лишнее' } });
    expect(wrong.json().data).toMatchObject({ queue: { state: 'queued', comment: 'берёт лишнее' }, rule: { status: 'rejected' } });
    const listed = await app.inject({ method: 'GET', url: '/api/v1/admin/directory/companies?inReview=1', headers });
    expect(listed.statusCode).toBe(200);
  });
});
