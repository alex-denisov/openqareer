import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import type { ServerConfig } from './config';
import { AuthService } from './auth/authService';
import { SqliteCandidateStore } from './data/sqliteCandidateStore';
import type { CoachProvider } from './providers/coachProvider';
import type { CoverLetterWriter } from './providers/coverLetterWriter';
import { successProvider } from './appTestHarness';
import { SqliteBillingRepository } from './billing/sqliteBillingRepository';
import { calendarMonthPeriod, upgradePlanFor } from './billing/tariffQuotas';

const resources: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const resource of resources.splice(0)) await resource.close();
});

async function createQuotaApp(
  username = 'quota.candidate',
  provider: CoachProvider = successProvider,
  extraDeps: { readonly coverLetterWriter?: CoverLetterWriter } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'openqareer-quota-'));
  const databasePath = join(directory, 'quota.db');
  const candidates = new SqliteCandidateStore({ databasePath, encryptionKey: Buffer.alloc(32, 8) });
  const auth = new AuthService({ databasePath, candidateStore: candidates });
  await auth.seedAccounts(
    [{ username, password: 'candidate-password-for-tests', role: 'candidate' }],
    candidates,
  );
  const login = await auth.login(username, 'candidate-password-for-tests');
  if (!login) throw new Error('quota test candidate could not log in');
  const config: ServerConfig = {
    host: '127.0.0.1',
    port: 3210,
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
    billingEnforcement: true,
  };
  // Сеянные аккаунты — тестовые (без квот); кандидат приёмки квот — обычный.
  withDatabase(databasePath, (database) => database.exec('UPDATE users SET is_test = 0'));
  const app = await buildApp({
    config,
    coachProvider: provider,
    candidateStore: candidates,
    authService: auth,
    serveStatic: false,
    ...extraDeps,
  });
  resources.push({
    close: async () => {
      await app.close();
      auth.close();
      candidates.close();
      rmSync(directory, { recursive: true, force: true });
    },
  });
  const headers = {
    authorization: `Bearer ${login.sessionToken}`,
    origin: 'http://localhost:3000',
  };
  const turn = (key: string = randomUUID(), messageId: string = randomUUID()) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/coach/turn',
      headers: { ...headers, 'idempotency-key': key },
      payload: { messageId, content: 'Что мне делать дальше?' },
    });
  return { app, headers, databasePath, username, turn, candidates };
}

function withDatabase<T>(databasePath: string, operation: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(databasePath);
  try {
    return operation(database);
  } finally {
    database.close();
  }
}

function seedUsedTurns(
  databasePath: string,
  count: number,
  startedAt = calendarMonthPeriod(new Date().toISOString()).startedAt,
) {
  withDatabase(databasePath, (database) => {
    const { candidate_id: candidateId } = database
      .prepare('SELECT candidate_id FROM users')
      .get() as { candidate_id: string };
    const insert = database.prepare(
      `INSERT INTO billing_quota_events (candidate_id, quota_key, period_started_at, unit_key, created_at)
       VALUES (?, 'coach_turns', ?, ?, ?)`,
    );
    for (let index = 0; index < count; index += 1)
      insert.run(candidateId, startedAt, `dialog:seed-${index}`, startedAt);
  });
}

/** Закрывает открытый разговор: следующий ход откроет новый диалог. */
function closeDialog(databasePath: string) {
  withDatabase(databasePath, (database) =>
    database.exec("UPDATE consultant_conversations SET closed_at = '2026-01-01T00:00:00.000Z' WHERE closed_at IS NULL"),
  );
}

function activateBasic(databasePath: string, plan: 'basic' | 'max' = 'basic') {
  withDatabase(databasePath, (database) => {
    const { id: userId } = database.prepare('SELECT id FROM users').get() as { id: string };
    const now = new Date().toISOString();
    const ends = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000).toISOString();
    const invoice = database
      .prepare(
        `INSERT INTO billing_invoices (user_id, plan_id, amount_kopecks, idempotency_key, status,
         auto_renew_opt_in, test_mode, created_at, paid_at, updated_at)
       VALUES (?, ?, 99000, ?, 'paid', 0, 1, ?, ?, ?)`,
      )
      .run(userId, plan, randomUUID(), now, now, now);
    database
      .prepare(
        `INSERT INTO billing_subscriptions (user_id, plan_id, status, current_period_started_at,
         current_period_ends_at, next_charge_at, auto_renew, parent_invoice_id, last_invoice_id, created_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, NULL, 0, ?, ?, ?, ?)`,
      )
      .run(userId, plan, now, ends, invoice.lastInsertRowid, invoice.lastInsertRowid, now, now);
  });
}

describe('квоты тарифов (B579)', { timeout: 20_000 }, () => {
  it('Free: третий диалог с консультантом проходит, четвёртый получает 402 quota_exhausted с тарифом, где квоты больше', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 2);

    expect((await turn()).statusCode).toBe(200);
    // Второе сообщение в том же диалоге квоту не тратит.
    expect((await turn()).statusCode).toBe(200);

    closeDialog(databasePath);
    const fourth = await turn();
    expect(fourth.statusCode).toBe(402);
    const error = fourth.json().error;
    expect(error.code).toBe('quota_exhausted');
    expect(error.message).toContain('Диалоги с консультантом');
    expect(error.message).toContain('Standard');
    expect(error.details).toMatchObject({
      quota: 'coach_turns',
      limit: 3,
      plan: 'free',
      upgradePlan: 'basic',
    });
  });

  it('B837: флаг isService от клиента квоту диалогов не обходит', async () => {
    const { app, headers, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 3);
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/coach/turn',
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { messageId: randomUUID(), content: 'Что мне делать дальше?', isService: true },
    });
    expect(response.statusCode).toBe(402);
  });

  it('B837: прежние события по ключам ходов в счёт диалогов не идут', async () => {
    const { turn, databasePath } = await createQuotaApp();
    withDatabase(databasePath, (database) => {
      const { candidate_id: candidateId } = database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string };
      const startedAt = calendarMonthPeriod(new Date().toISOString()).startedAt;
      const insert = database.prepare(
        `INSERT INTO billing_quota_events (candidate_id, quota_key, period_started_at, unit_key, created_at)
         VALUES (?, 'coach_turns', ?, ?, ?)`,
      );
      for (let index = 0; index < 30; index += 1) insert.run(candidateId, startedAt, randomUUID(), startedAt);
    });
    expect((await turn()).statusCode).toBe(200);
  });

  it('повтор хода с тем же ключом не списывает квоту второй раз', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 2);
    const key = randomUUID();
    const messageId = randomUUID();
    expect((await turn(key, messageId)).statusCode).toBe(200);
    expect((await turn(key, messageId)).statusCode).toBe(200);
  });

  it('проверяет квоту до вызова модели', async () => {
    let calls = 0;
    const counting: CoachProvider = {
      async createTurn(input, key) {
        calls += 1;
        return successProvider.createTurn(input, key);
      },
    };
    const { turn, databasePath } = await createQuotaApp('quota.candidate', counting);
    seedUsedTurns(databasePath, 3);
    expect((await turn()).statusCode).toBe(402);
    expect(calls).toBe(0);
  });

  it('переход на Standard открывает квоту сразу', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 3);
    expect((await turn()).statusCode).toBe(402);

    activateBasic(databasePath);
    expect((await turn()).statusCode).toBe(200);
  });

  it('Free-ход идёт с пометкой бесплатной модели, платный — без неё', async () => {
    const tiers: Array<string | undefined> = [];
    const recording: CoachProvider = {
      async createTurn(input, key) {
        tiers.push(input.modelTier);
        return successProvider.createTurn(input, key);
      },
    };
    const { turn, databasePath } = await createQuotaApp('quota.candidate', recording);
    expect((await turn()).statusCode).toBe(200);
    activateBasic(databasePath);
    expect((await turn()).statusCode).toBe(200);
    expect(tiers[0]).toBe('free');
    expect(tiers.at(-1)).toBeUndefined();
  });

  it('тестовый аккаунт работает без квот, adenisov.test — с квотами', async () => {
    const tester = await createQuotaApp('quota.tester');
    withDatabase(tester.databasePath, (database) => database.exec('UPDATE users SET is_test = 1'));
    seedUsedTurns(tester.databasePath, 3);
    expect((await tester.turn()).statusCode).toBe(200);

    const owner = await createQuotaApp('adenisov.test');
    withDatabase(owner.databasePath, (database) => database.exec('UPDATE users SET is_test = 1'));
    seedUsedTurns(owner.databasePath, 3);
    expect((await owner.turn()).statusCode).toBe(402);
  });

  it('демо-аккаунт приёмки макетов работает без квот, не будучи тестовым, и остаётся на своём тарифе', async () => {
    const demo = await createQuotaApp('qa-pilot-2026-09-07-b98b5f');
    seedUsedTurns(demo.databasePath, 3);
    expect((await demo.turn()).statusCode).toBe(200);
    const summary = await demo.app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers: demo.headers });
    expect(summary.json().data).toMatchObject({ plan: 'free', unlimited: true });
    withDatabase(demo.databasePath, (database) => {
      expect(database.prepare('SELECT is_test FROM users').get()).toEqual({ is_test: 0 });
    });
  });

  it('демо-аккаунт приёмки макетов получает ответы модели: роли на «Карьере» называет модель', async () => {
    const demo = await createQuotaApp('qa-pilot-2026-09-07-b98b5f');
    const regular = await createQuotaApp();
    const candidateOf = (databasePath: string) =>
      withDatabase(databasePath, (database) =>
        (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id,
      );
    const now = new Date().toISOString();
    expect(new SqliteBillingRepository({ databasePath: demo.databasePath })
      .canCandidateUseLlm(candidateOf(demo.databasePath), now)).toBe(true);
    expect(new SqliteBillingRepository({ databasePath: regular.databasePath })
      .canCandidateUseLlm(candidateOf(regular.databasePath), now)).toBe(false);
  });

  it('Free не открывает тренировку интервью: 402 quota_exhausted с тарифом Standard', async () => {
    const { app, headers } = await createQuotaApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/candidate/interview-sessions',
      headers,
      payload: { roleTitle: 'Product manager', mode: 'text' },
    });
    expect(response.statusCode).toBe(402);
    expect(response.json().error).toMatchObject({
      code: 'quota_exhausted',
      details: { quota: 'interview_trainings', upgradePlan: 'basic' },
    });
  });

  it('отдаёт остаток квот за период на экран «Тарифы»', async () => {
    const { app, headers, turn } = await createQuotaApp();
    expect((await turn()).statusCode).toBe(200);
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/candidate/billing/quotas',
      headers,
    });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.plan).toBe('free');
    expect(data.quotas).toContainEqual(
      expect.objectContaining({ key: 'coach_turns', limit: 3, used: 1, remaining: 2 }),
    );
    expect(data.quotas).toContainEqual(expect.objectContaining({ key: 'applications', limit: 2 }));
    expect(data.fitPercentLimit).toBe(300);
  });

  it('называет ближайший тариф, где квоты больше', () => {
    expect(upgradePlanFor('free', 'interview_trainings')).toBe('basic');
    expect(upgradePlanFor('basic', 'linkedin_drafts')).toBe('pro');
    expect(upgradePlanFor('free', 'coach_turns')).toBe('basic');
    expect(upgradePlanFor('pro', 'coach_turns')).toBe('max');
    expect(upgradePlanFor('max', 'coach_turns')).toBeNull();
    expect(upgradePlanFor('pro', 'applications')).toBe('max');
  });

  it('B837: на Max отклики, автоотклики, тренировки и диалоги без лимита, LinkedIn с лимитом', async () => {
    const { app, headers, turn, databasePath } = await createQuotaApp();
    activateBasic(databasePath, 'max');
    seedUsedTurns(databasePath, 500);
    for (let index = 0; index < 2; index += 1) {
      closeDialog(databasePath);
      expect((await turn()).statusCode).toBe(200);
    }
    const response = await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers });
    const data = response.json().data;
    expect(data).toMatchObject({ plan: 'max', unlimited: false });
    for (const key of ['applications', 'auto_applications', 'coach_turns', 'interview_trainings']) {
      expect(data.quotas).toContainEqual(
        expect.objectContaining({ key, limit: null, remaining: null, unlimited: true, upgradePlan: null }),
      );
    }
    expect(data.quotas).toContainEqual(
      expect.objectContaining({ key: 'linkedin_drafts', limit: 210, unlimited: false }),
    );
  });

  it('B601: отказ всей цепочки письма не тратит единицу откликов, письмо тратит', async () => {
    const reply: { body?: string } = {};
    const writer: CoverLetterWriter = {
      writeCoverLetter: async () => (reply.body
        ? { body: reply.body, stage: 'first' }
        : { failure: { stage: 'first', kind: 'timeout' } }),
    };
    const { app, headers, candidates } = await createQuotaApp('quota.letter', successProvider, { coverLetterWriter: writer });
    const signedIn = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'http://localhost:3000' },
      payload: { username: 'quota.letter', password: 'candidate-password-for-tests' },
    });
    const { candidateId } = signedIn.json().data;
    candidates.importResumeEvidence(candidateId, {
      sourceLabel: 'test-import',
      entries: [{ memoryId: 'mem-quota', domain: 'outcome', statement: 'Вырастил выручку до 2 млрд рублей' }],
    } as never);
    candidates.reviewMemories(candidateId, ['mem-quota'], 'confirm');
    const pitch = () => app.inject({
      method: 'POST',
      url: '/api/v1/candidate/vacancies/v-quota/pitch',
      headers,
      payload: { vacancy: { title: 'CTO', company: 'Synthetic' } },
    });
    const used = async () => {
      const response = await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers });
      const { quotas } = response.json().data as { quotas: { key: string; used: number }[] };
      return quotas.find((quota) => quota.key === 'applications')?.used;
    };
    expect((await pitch()).statusCode).toBe(503);
    expect(await used()).toBe(0);
    reply.body = 'Письмо модели.';
    expect((await pitch()).statusCode).toBe(200);
    expect(await used()).toBe(1);
  });
});
