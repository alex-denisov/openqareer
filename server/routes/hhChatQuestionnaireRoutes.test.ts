import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { config as baseConfig, noSessions } from '../appTestHarness';
import type { SessionAuth } from '../auth/authService';
import type { AuthPrincipal } from '../auth/authTypes';
import { SqliteCandidateStore } from '../data/sqliteCandidateStore';

/** Фикстура анкеты из чата hh.ru (o04t): вопросы Т-Технологии. */
const CHAT_FORM = {
  chatUrl: 'https://chatik.hh.ru/chat/4512345',
  receivedAt: '2026-11-12T09:30:00.000Z',
  questions: [
    { text: 'Сколько человек в вашей команде сейчас?' },
    { text: 'Почему рассматриваете смену работы?' },
    { text: 'Когда готовы выйти на работу?' },
    { text: 'Есть ли опыт найма руководителей команд?' },
  ],
};

type App = Awaited<ReturnType<typeof buildApp>>;
const cleanups: Array<() => Promise<void> | void> = [];
const ORIGIN = 'http://localhost:3000';
const flagged = 'token-flagged';
const plain = 'token-plain';
const other = 'token-other';
const url = (applicationId: string, tail = '') =>
  `/api/v1/candidate/applications/${applicationId}/hh-chat-questionnaire${tail}`;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'oq-hh-chat-form-'));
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
  const sessions = new Map([
    [flagged, principal('flagged.test')],
    [plain, principal('plain.test')],
    [other, principal('other.test')],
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
  const application = (token: string) =>
    candidateStore.createApplication(sessions.get(token)!.candidate!.id, {
      manualVacancy: {
        title: 'Engineering Manager',
        company: 'Т-Технологии',
        url: 'https://hh.ru/vacancy/123',
        source: 'hh.ru',
      },
      stage: 'applied',
      occurredAt: '2026-11-10T10:00:00.000Z',
    }).id;
  return { app, application, databasePath: config.databasePath };
}

function call(
  app: App,
  method: 'GET' | 'PUT' | 'POST',
  path: string,
  token?: string,
  payload?: unknown,
) {
  return app.inject({
    method,
    url: path,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin: ORIGIN },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

function countRows(databasePath: string): number {
  const database = new DatabaseSync(databasePath);
  try {
    const row = database.prepare('SELECT COUNT(*) AS n FROM application_questionnaires').get() as {
      n: number;
    };
    return Number(row.n);
  } finally {
    database.close();
  }
}

describe('B807: анкета из чата hh.ru — маршруты', () => {
  it('без флага отвечает как несуществующий адрес и ничего не пишет', async () => {
    const { app, application, databasePath } = await setup();
    const id = application(plain);
    const missing = await call(app, 'GET', '/api/v1/candidate/no-such-route', plain);
    const routes: ReadonlyArray<['GET' | 'PUT' | 'POST', string, unknown?]> = [
      ['GET', '/api/v1/candidate/hh-chat-questionnaires'],
      ['GET', url(id)],
      ['PUT', url(id), CHAT_FORM],
      ['PUT', url(id, '/answers'), { answers: [] }],
      ['POST', url(id, '/submitted')],
    ];
    for (const [method, path, payload] of routes) {
      const response = await call(app, method, path, plain, payload);
      expect(response.statusCode, `${method} ${path}`).toBe(404);
      expect(response.json().error.code).toBe(missing.json().error.code);
    }
    expect(countRows(databasePath)).toBe(0);
  });

  it('до чтения чата анкеты нет; вопросы из чата встают анкетой отклика', async () => {
    const { app, application } = await setup();
    const id = application(flagged);
    const empty = (await call(app, 'GET', url(id), flagged)).json().data;
    expect(empty).toMatchObject({ state: 'none', total: 0, chatUrl: null, receivedAt: null });

    const saved = await call(app, 'PUT', url(id), flagged, CHAT_FORM);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({
      applicationId: id,
      state: 'ready',
      total: 4,
      answered: 0,
      missingRequired: 4,
      chatUrl: CHAT_FORM.chatUrl,
      receivedAt: CHAT_FORM.receivedAt,
      vacancyTitle: 'Engineering Manager',
      vacancyCompany: 'Т-Технологии',
      source: 'hh.ru',
    });
    expect(saved.json().data.appliedAt).toBeTruthy();
    expect(saved.json().data.questions.map((q: { text: string }) => q.text)).toEqual(
      CHAT_FORM.questions.map((q) => q.text),
    );
  });

  it('сохраняет ответы, не теряет их при повторном чтении чата и отдаёт сводку для строк', async () => {
    const { app, application } = await setup();
    const id = application(flagged);
    const form = (await call(app, 'PUT', url(id), flagged, CHAT_FORM)).json().data;
    const [first, second] = form.questions;
    const answered = await call(app, 'PUT', url(id, '/answers'), flagged, {
      answers: [
        { questionId: first.id, text: '9 человек' },
        { questionId: second.id, text: 'Хочу вести платформу целиком' },
      ],
    });
    expect(answered.json().data).toMatchObject({ answered: 2, total: 4, missingRequired: 2 });

    const again = (await call(app, 'PUT', url(id), flagged, CHAT_FORM)).json().data;
    expect(again.answered).toBe(2);

    const list = await call(app, 'GET', '/api/v1/candidate/hh-chat-questionnaires', flagged);
    expect(list.json().data).toEqual([
      {
        applicationId: id,
        answered: 2,
        total: 4,
        receivedAt: CHAT_FORM.receivedAt,
        submittedAt: null,
      },
    ]);
  });

  it('отметка «отправлено» ставится только по кнопке кандидата', async () => {
    const { app, application } = await setup();
    const id = application(flagged);
    expect((await call(app, 'POST', url(id, '/submitted'), flagged)).statusCode).toBe(404);
    await call(app, 'PUT', url(id), flagged, CHAT_FORM);
    const sent = await call(app, 'POST', url(id, '/submitted'), flagged);
    expect(sent.statusCode).toBe(200);
    const list = (
      await call(app, 'GET', '/api/v1/candidate/hh-chat-questionnaires', flagged)
    ).json();
    expect(list.data[0].submittedAt).toBe(sent.json().data.submittedAt);
  });

  it('не принимает чат не с hh.ru и пустые вопросы', async () => {
    const { app, application, databasePath } = await setup();
    const id = application(flagged);
    for (const body of [
      { ...CHAT_FORM, chatUrl: 'https://evil.example/chat/1' },
      { ...CHAT_FORM, chatUrl: 'http://chatik.hh.ru/chat/1' },
      { ...CHAT_FORM, questions: [] },
      { ...CHAT_FORM, receivedAt: 'вчера' },
    ]) {
      const response = await call(app, 'PUT', url(id), flagged, body);
      expect(response.statusCode).toBe(400);
    }
    expect(countRows(databasePath)).toBe(0);
  });

  it('чужой отклик не виден и не пишется', async () => {
    const { app, application, databasePath } = await setup();
    const mine = application(flagged);
    expect((await call(app, 'GET', url(mine), other)).statusCode).toBe(404);
    expect((await call(app, 'PUT', url(mine), other, CHAT_FORM)).statusCode).toBe(404);
    expect(countRows(databasePath)).toBe(0);
    const list = await call(app, 'GET', '/api/v1/candidate/hh-chat-questionnaires', other);
    expect(list.json().data).toEqual([]);
  });
});
