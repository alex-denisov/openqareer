import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { config as baseConfig, noSessions } from '../appTestHarness';
import type { SessionAuth } from '../auth/authService';
import type { AuthPrincipal } from '../auth/authTypes';
import { SqliteCandidateStore } from '../data/sqliteCandidateStore';

const cleanups: Array<() => Promise<void> | void> = [];
const ORIGIN = 'http://localhost:3000';
const PATH = '/api/v1/candidate/section-hints';

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'oq-hints-'));
  const config = {
    ...baseConfig,
    databasePath: join(directory, 'test.sqlite'),
    cabinetB640Usernames: ['flagged.test', 'other.test'],
  };
  const candidateStore = new SqliteCandidateStore({
    databasePath: config.databasePath,
    encryptionKey: config.dataEncryptionKey,
  });
  const principal = (username: string): AuthPrincipal => ({
    userId: `user-${username}`,
    username,
    email: null,
    displayName: null,
    role: 'candidate',
    isTest: true,
    candidate: candidateStore.createCandidate({ dataClass: 'synthetic', locale: 'ru-RU' }),
  });
  const principals = {
    flagged: principal('flagged.test'),
    other: principal('other.test'),
    plain: principal('plain.test'),
  };
  const sessions = new Map([
    ['token-flagged', principals.flagged],
    ['token-other', principals.other],
    ['token-plain', principals.plain],
  ]);
  const authService: SessionAuth = {
    ...noSessions,
    authenticate: (token: string) => sessions.get(token) ?? null,
  };
  const app = await buildApp({
    config,
    candidateStore,
    authService,
    coachProvider: {} as never,
    serveStatic: false,
  });
  cleanups.push(
    () => rmSync(directory, { recursive: true, force: true }),
    () => candidateStore.close(),
    () => app.close(),
  );
  return { app, candidateStore, flaggedId: principals.flagged.candidate!.id };
}

type Harness = Awaited<ReturnType<typeof setup>>;

function call(h: Harness, method: 'GET' | 'POST', url: string, token?: string) {
  return h.app.inject({
    method,
    url,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin: ORIGIN },
  });
}

describe('B594 section hints routes', () => {
  it('answers 404 without the B640 flag and without a session', async () => {
    const h = await setup();
    expect((await call(h, 'GET', PATH, 'token-plain')).statusCode).toBe(404);
    expect((await call(h, 'GET', PATH)).statusCode).toBe(404);
    expect((await call(h, 'POST', `${PATH}/today`, 'token-plain')).statusCode).toBe(404);
  });

  it('starts with nothing shown and no responses', async () => {
    const h = await setup();
    const response = await call(h, 'GET', PATH, 'token-flagged');
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      shown: [],
      hasResponses: false,
      interviewScheduled: false,
    });
  });

  it('remembers a shown section, once and for this candidate only', async () => {
    const h = await setup();
    expect((await call(h, 'POST', `${PATH}/profile`, 'token-flagged')).statusCode).toBe(200);
    const second = await call(h, 'POST', `${PATH}/profile`, 'token-flagged');
    expect(second.statusCode).toBe(200);
    expect(second.json().data.shown).toEqual(['profile']);
    expect((await call(h, 'GET', PATH, 'token-flagged')).json().data.shown).toEqual(['profile']);
    expect((await call(h, 'GET', PATH, 'token-other')).json().data.shown).toEqual([]);
  });

  it('rejects an unknown section', async () => {
    const h = await setup();
    expect((await call(h, 'POST', `${PATH}/billing`, 'token-flagged')).statusCode).toBe(404);
  });

  it('reports a sent response and a future interview from the tracker', async () => {
    const h = await setup();
    const application = h.candidateStore.createApplication(h.flaggedId, {
      stage: 'interview',
      manualVacancy: {
        title: 'CTO',
        company: 'Компания',
        url: 'https://example.test/v1',
        source: 'other',
      },
    });
    const past = await call(h, 'GET', PATH, 'token-flagged');
    expect(past.json().data.hasResponses).toBe(true);
    expect(past.json().data.interviewScheduled).toBe(false);
    h.candidateStore.createApplicationInterview(h.flaggedId, application.id, {
      round: 1,
      scheduledAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    });
    const future = await call(h, 'GET', PATH, 'token-flagged');
    expect(future.json().data.interviewScheduled).toBe(true);
  });
});
