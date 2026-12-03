import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app';
import type { ServerConfig } from './config';
import { AuthService } from './auth/authService';
import { SqliteCandidateStore } from './data/sqliteCandidateStore';
import type { CoachProvider } from './providers/coachProvider';
import type { CoverLetterWriter } from './providers/coverLetterWriter';
import { successProvider } from './appTestHarness';
import { SqliteBillingRepository } from './billing/sqliteBillingRepository';
import { LadderRepository } from './billing/ladderRepository';
import { calendarMonthPeriod, upgradePlanFor } from './billing/tariffQuotas';
import { CONSULTATION } from './billing/consultationVolume';

const resources: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const resource of resources.splice(0)) await resource.close();
});

async function createQuotaApp(
  username = 'quota.candidate',
  provider: CoachProvider = successProvider,
  extraDeps: { readonly coverLetterWriter?: CoverLetterWriter } = {},
  consultationOnFull: 'warn' | 'block' = 'warn',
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
    consultationOnFull,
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

/** Заводит `count` ходов текущего месяца в журнале консультации, по одному среднему ходу каждый. */
function seedUsedTurns(databasePath: string, count: number, at = new Date().toISOString()) {
  withDatabase(databasePath, (database) => {
    const { candidate_id: candidateId } = database
      .prepare('SELECT candidate_id FROM users')
      .get() as { candidate_id: string };
    const offset = (
      database.prepare('SELECT COUNT(*) AS n FROM consultation_usage_events').get() as { n: number }
    ).n;
    const insert = database.prepare(
      `INSERT INTO consultation_usage_events
         (candidate_id, idempotency_key, period_started_at, weight, created_at)
       VALUES (?, ?, ?, 1, ?)`,
    );
    for (let index = offset; index < offset + count; index += 1)
      insert.run(candidateId, `seed-${index}`, calendarMonthPeriod(at).startedAt, at);
  });
}

function activateBasic(databasePath: string) {
  withDatabase(databasePath, (database) => {
    const { id: userId } = database.prepare('SELECT id FROM users').get() as { id: string };
    const now = new Date().toISOString();
    const ends = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000).toISOString();
    const invoice = database
      .prepare(
        `INSERT INTO billing_invoices (user_id, plan_id, amount_kopecks, idempotency_key, status,
         auto_renew_opt_in, test_mode, created_at, paid_at, updated_at)
       VALUES (?, 'basic', 399000, ?, 'paid', 0, 1, ?, ?, ?)`,
      )
      .run(userId, randomUUID(), now, now, now);
    database
      .prepare(
        `INSERT INTO billing_subscriptions (user_id, plan_id, status, current_period_started_at,
         current_period_ends_at, next_charge_at, auto_renew, parent_invoice_id, last_invoice_id, created_at, updated_at)
       VALUES (?, 'basic', 'active', ?, ?, NULL, 0, ?, ?, ?, ?)`,
      )
      .run(userId, now, ends, invoice.lastInsertRowid, invoice.lastInsertRowid, now, now);
  });
}

describe('квоты тарифов (B579)', { timeout: 20_000 }, () => {
  it('Free: при полном объёме (45 из 45) ответ продолжается и помечается состоянием full (warn по умолчанию)', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 45);
    const response = await turn();
    expect(response.statusCode).toBe(200);
    expect(response.json().meta.consultation).toMatchObject({ state: 'full', usedPercent: 100 });
  });

  it('режим block: при полном объёме консультант не отвечает, модель не вызывается, отдаётся дата обновления', async () => {
    let calls = 0;
    const counting: CoachProvider = {
      async createTurn(input, key) {
        calls += 1;
        return successProvider.createTurn(input, key);
      },
    };
    const { turn, databasePath } = await createQuotaApp('quota.candidate', counting, {}, 'block');
    seedUsedTurns(databasePath, 45);
    const response = await turn();
    expect(response.statusCode).toBe(402);
    expect(response.json().error).toMatchObject({
      code: 'consultation_full',
      details: {
        state: 'full',
        resetsAt: calendarMonthPeriod(new Date().toISOString()).endsAt,
        upgradePlan: 'basic',
      },
    });
    expect(calls).toBe(0);
  });

  it('переход на Standard меняет бюджет: 45 использованных — это 30 % от 150', async () => {
    const { app, headers, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 45);
    activateBasic(databasePath);
    const data = (
      await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })
    ).json().data;
    expect(data.consultation).toMatchObject({ usedPercent: 30, state: 'ok' });
  });

  it('API отдаёт шкалу: 80 % — soft, до этого ok; у Max шкалы нет', async () => {
    const { app, headers, databasePath } = await createQuotaApp();
    const read = async () =>
      (await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })).json().data;
    seedUsedTurns(databasePath, 35);
    expect((await read()).consultation).toMatchObject({ state: 'ok' });
    seedUsedTurns(databasePath, 1);
    expect((await read()).consultation).toMatchObject({ usedPercent: 80, state: 'soft' });
    activateBasic(databasePath);
    withDatabase(databasePath, (database) => database.exec("UPDATE billing_subscriptions SET plan_id = 'max'"));
    expect((await read()).consultation).toBeNull();
  });

  it('Free: предохранитель 60 ходов-эквивалентов действует и в режиме warn', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 60);
    const response = await turn();
    expect(response.statusCode).toBe(402);
    expect(response.json().error.code).toBe('consultation_full');
  });

  it('суточный потолок 100 ходов действует на Free; повтор уже учтённого ключа не получает отказ', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedUsedTurns(databasePath, 44);
    const key = randomUUID();
    const messageId = randomUUID();
    expect((await turn(key, messageId)).statusCode).toBe(200);
    seedUsedTurns(databasePath, 55);
    withDatabase(databasePath, (database) => database.exec("UPDATE consultation_usage_events SET weight = 0.01"));
    expect((await turn(key, messageId)).statusCode).toBe(200);
    const next = await turn();
    expect(next.statusCode).toBe(429);
    withDatabase(databasePath, (database) => {
      expect(database.prepare("SELECT kind FROM automation_guard_events WHERE kind = 'coach_turns_per_day'").all().length).toBeGreaterThan(0);
    });
  });

  it('обход через повтор ключа после удаления беседы закрыт: ключ без живого хода получает отказ предохранителя', async () => {
    let providerCalls = 0;
    const counting: CoachProvider = {
      async createTurn(input, turnKey) {
        providerCalls += 1;
        return successProvider.createTurn(input, turnKey);
      },
    };
    const { turn, databasePath } = await createQuotaApp('quota.candidate', counting);
    const key = randomUUID();
    const messageId = randomUUID();
    expect((await turn(key, messageId)).statusCode).toBe(200);
    withDatabase(databasePath, (database) =>
      database.exec('PRAGMA foreign_keys = OFF; DELETE FROM turns; DELETE FROM messages;'),
    );
    seedUsedTurns(databasePath, 60);
    const retry = await turn(key, messageId);
    expect(retry.statusCode).toBe(402);
    expect(retry.json().error.code).toBe('consultation_full');
    expect(providerCalls).toBe(1);
  });

  it('параллельные ходы в работе считаются по среднему весу, зависший pending через окно — нет', async () => {
    const { databasePath } = await createQuotaApp('quota.candidate', successProvider, {}, 'block');
    const repo = new SqliteBillingRepository({ databasePath });
    const candidateId = withDatabase(databasePath, (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id);
    seedUsedTurns(databasePath, 44);
    const now = new Date().toISOString();
    const insertPending = (key: string, updatedAt: string) =>
      withDatabase(databasePath, (database) => {
        database.exec('PRAGMA foreign_keys = OFF');
        database
          .prepare(
            `INSERT INTO turns (candidate_id, idempotency_key, conversation_id, user_message_id, phase, status, created_at, updated_at)
             VALUES (?, ?, 'c', ?, 'discovery', 'pending', ?, ?)`,
          )
          .run(candidateId, key, `m-${key}`, now, updatedAt);
      });
    expect(repo.consultation.gate(candidateId, 'new-turn', now, 'block').kind).toBe('ok');
    insertPending('inflight', now);
    expect(repo.consultation.gate(candidateId, 'new-turn', now, 'block').kind).toBe('full');
    withDatabase(databasePath, (database) => database.exec("UPDATE turns SET updated_at = '2000-01-01T00:00:00.000Z'"));
    expect(repo.consultation.gate(candidateId, 'new-turn', now, 'block').kind).toBe('ok');
  });

  it('удаление беседы не обнуляет объём: журнал переживает ходы', async () => {
    const { app, headers, turn, databasePath } = await createQuotaApp();
    expect((await turn()).statusCode).toBe(200);
    withDatabase(databasePath, (database) => database.exec('PRAGMA foreign_keys = OFF; DELETE FROM turns;'));
    const data = (await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })).json().data;
    expect(data.consultation.usedPercent).toBeGreaterThanOrEqual(0);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM consultation_usage_events').get()).toEqual({ n: 1 });
    });
  });

  it('Max: после 100 ходов за сутки — мягкая блокировка 429', async () => {
    const { turn, databasePath } = await createQuotaApp();
    activateBasic(databasePath);
    withDatabase(databasePath, (database) => database.exec("UPDATE billing_subscriptions SET plan_id = 'max'"));
    seedUsedTurns(databasePath, 100);
    const response = await turn();
    expect(response.statusCode).toBe(429);
    expect(response.json().error.code).toBe('too_many_requests');
  });

  it('повтор хода с тем же ключом не считается вторым ходом', async () => {
    const { turn, databasePath } = await createQuotaApp();
    const key = randomUUID();
    const messageId = randomUUID();
    expect((await turn(key, messageId)).statusCode).toBe(200);
    expect((await turn(key, messageId)).statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM consultation_usage_events').get()).toEqual({ n: 1 });
    });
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

  it('тестовый аккаунт без шкалы, adenisov.test — со шкалой (режим block)', async () => {
    const tester = await createQuotaApp('quota.tester', successProvider, {}, 'block');
    withDatabase(tester.databasePath, (database) => database.exec('UPDATE users SET is_test = 1'));
    seedUsedTurns(tester.databasePath, 45);
    expect((await tester.turn()).statusCode).toBe(200);

    const owner = await createQuotaApp('adenisov.test', successProvider, {}, 'block');
    withDatabase(owner.databasePath, (database) => database.exec('UPDATE users SET is_test = 1'));
    seedUsedTurns(owner.databasePath, 45);
    expect((await owner.turn()).statusCode).toBe(402);
  });

  it('демо-аккаунт приёмки макетов работает без квот, не будучи тестовым, и остаётся на своём тарифе', async () => {
    const demo = await createQuotaApp('qa-pilot-2026-09-07-b98b5f');
    seedUsedTurns(demo.databasePath, 45);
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
      expect.objectContaining({ key: 'coach_turns', limit: null, remaining: null }),
    );
    expect(data.quotas).toContainEqual(expect.objectContaining({ key: 'applications', limit: 2 }));
    expect(data.fitPercentLimit).toBe(0);
    expect(data.consultation).toMatchObject({ state: 'ok', resetsAt: calendarMonthPeriod(new Date().toISOString()).endsAt });
    expect(data.ladder.manualFit).toMatchObject({ limit: 20, used: 0, remaining: 20 });
    expect(data.ladder.manualFit.resetsAt).toBe(
      calendarMonthPeriod(new Date().toISOString()).endsAt,
    );
    expect(data.ladder.roles).toMatchObject({ selected: 0, max: 1, canChange: true });
  });

  it('называет ближайший тариф, где квоты больше', () => {
    expect(upgradePlanFor('free', 'interview_trainings')).toBe('basic');
    expect(upgradePlanFor('basic', 'linkedin_drafts')).toBe('pro');
    expect(upgradePlanFor('max', 'coach_turns')).toBeNull();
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

  it('лестница: Standard отдаёт «выбрано N из 3», квоту расчётов 3 000 и Max без лимитов', async () => {
    const { app, headers, databasePath } = await createQuotaApp();
    activateBasic(databasePath);
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/candidate/billing/quotas',
      headers,
    });
    const { ladder, quotas } = response.json().data;
    expect(ladder.roles).toMatchObject({ max: 3, canChange: true, changeAvailableFrom: null });
    expect(ladder.fitCalculations).toMatchObject({ limit: 3_000, used: 0 });
    expect(ladder.manualFit).toBeNull();
    expect(quotas).toContainEqual(expect.objectContaining({ key: 'applications', limit: 30 }));
  });

  it('Free: в подборе одна роль; вторая роль — 402 role_limit с тарифом Standard', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    const response = await saveCampaign(app, headers, ['Product manager', 'COO']);
    expect(response.statusCode).toBe(402);
    expect(response.json().error).toMatchObject({
      code: 'role_limit',
      details: { max: 1, upgradePlan: 'basic' },
    });
  });

  it('Free: смена роли раз в месяц — после первой смены следующая 409 role_change_locked с датой', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    expect((await saveCampaign(app, headers, ['Product manager'])).statusCode).toBe(200);
    expect((await saveCampaign(app, headers, ['Head of Product'])).statusCode).toBe(200);
    const again = await saveCampaign(app, headers, ['COO']);
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatchObject({
      code: 'role_change_locked',
      details: { changeAvailableFrom: calendarMonthPeriod(new Date().toISOString()).endsAt },
    });
    expect((await saveCampaign(app, headers, ['Head of Product'])).statusCode).toBe(200);
  });

  it('Standard: три роли проходят, четвёртая — 402 role_limit с тарифом Pro', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    activateBasic(databasePath);
    expect((await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff'])).statusCode).toBe(200);
    const fourth = await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff', 'Delivery manager']);
    expect(fourth.statusCode).toBe(402);
    expect(fourth.json().error.details).toMatchObject({ max: 3, upgradePlan: 'pro' });
  });

  it('Free: 21-я карточка отказана с датой обновления, повтор уже посчитанной не тратит попытку', async () => {
    const { databasePath } = await createQuotaApp();
    const repo = new SqliteBillingRepository({ databasePath });
    const candidateId = withDatabase(databasePath, (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id);
    const now = new Date().toISOString();
    for (let index = 0; index < 20; index += 1) {
      expect(repo.ladder.consumeManualFit(candidateId, `v${index}`, now).kind).toBe('allowed');
    }
    expect(repo.ladder.consumeManualFit(candidateId, 'v3', now).kind).toBe('allowed');
    const refused = repo.ladder.consumeManualFit(candidateId, 'v20', now);
    expect(refused).toMatchObject({ kind: 'exhausted', resetsAt: calendarMonthPeriod(now).endsAt });
    expect(repo.ladder.consumeFitCalculation(candidateId, 'p1', now).kind).toBe('allowed');
  });

  it('Max: расчёты без квоты, но защита от автоматизации мягко отказывает после 26 000 в месяц', async () => {
    const { databasePath } = await createQuotaApp();
    activateBasic(databasePath);
    withDatabase(databasePath, (database) => database.exec("UPDATE billing_subscriptions SET plan_id = 'max'"));
    const repo = new SqliteBillingRepository({ databasePath });
    const candidateId = withDatabase(databasePath, (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id);
    const now = new Date().toISOString();
    expect(repo.ladder.consumeFitCalculation(candidateId, 'p0', now).kind).toBe('allowed');
    withDatabase(databasePath, (database) => {
      const period = repo.getQuotaSummary(candidateId, now).period.startedAt;
      const insert = database.prepare(
        "INSERT INTO billing_ladder_events (candidate_id, kind, period_started_at, unit_key, created_at) VALUES (?, 'fit_calculation', ?, ?, ?)");
      database.exec('BEGIN');
      for (let index = 0; index < 25_999; index += 1) insert.run(candidateId, period, `bulk${index}`, now);
      database.exec('COMMIT');
    });
    expect(repo.ladder.consumeFitCalculation(candidateId, 'p-over', now)).toMatchObject({ kind: 'guarded', limit: 26_000 });
  });

  it('обход через «Карьеру»: Free не добавит вторую роль, Standard — четвёртую', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    const add = (title: string) =>
      app.inject({ method: 'POST', url: '/api/v1/candidate/career-roles', headers, payload: { action: 'add', title } });
    expect((await add('Product manager')).statusCode).toBe(200);
    const second = await add('Chief of staff');
    expect(second.statusCode).toBe(402);
    expect(second.json().error).toMatchObject({ code: 'role_limit', details: { max: 1 } });
  });

  it('подбор читает роли со срезом по тарифу: у Free с тремя сохранёнными ролями действует одна', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    activateBasic(databasePath);
    expect((await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => database.exec('DELETE FROM billing_subscriptions'));
    const read = await app.inject({ method: 'GET', url: '/api/v1/candidate/campaign', headers });
    expect(read.json().data.roles.value).toEqual(['Product manager']);
  });

  it('сохранение кампании не падает из-за лишних ролей, если набор не расширяется; расширение — 402', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    activateBasic(databasePath);
    expect((await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => database.exec('DELETE FROM billing_subscriptions'));
    const same = await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff']);
    expect(same.statusCode).toBe(200);
    expect((await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff', 'Delivery manager'])).statusCode).toBe(402);
  });

  it('первый выбор роли сменой не считается: после него таблица смен пуста, вторая смена проходит, третья — 409', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    expect((await saveCampaign(app, headers, ['Product manager'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM candidate_role_changes').get()).toEqual({ n: 0 });
    });
    expect((await saveCampaign(app, headers, ['Chief of staff'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM candidate_role_changes').get()).toEqual({ n: 1 });
    });
    const third = await saveCampaign(app, headers, ['Delivery manager']);
    expect(third.statusCode).toBe(409);
    expect(third.json().error.code).toBe('role_change_locked');
  });

  it('PUT workspace без сохранённой кампании идёт через ворота ролей: десять ролей у Free — 402', async () => {
    const { app, headers } = await createQuotaApp();
    const workspace = {
      resumeText: '', resumeSource: 'text', targetDirection: 'Product manager', regions: ['ru'],
      currentSituation: '', constraints: '', urgency: 'active',
      campaign: {
        roles: [
          'Product manager', 'Head of Product', 'Chief of staff', 'Delivery manager', 'Program director',
          'VP Product', 'Technical director', 'Operations director', 'Strategy lead', 'Growth lead',
        ],
        regions: ['ru'], revision: 1, updatedAt: new Date().toISOString(),
      },
    };
    const response = await app.inject({ method: 'PUT', url: '/api/v1/candidate/workspace', headers, payload: { workspace } });
    expect(response.statusCode).toBe(402);
    expect(response.json().error.code).toBe('role_limit');
  });

  it('роли «Карьеры» (careerRoles) выбором не считаются: первое сохранение не смена, вторая смена проходит', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedCampaign(candidates, databasePath, [], 5);
    expect((await saveCampaign(app, headers, ['Product manager'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM candidate_role_changes').get()).toEqual({ n: 0 });
    });
    expect((await saveCampaign(app, headers, ['Delivery manager'])).statusCode).toBe(200);
    const third = await saveCampaign(app, headers, ['Chief of staff']);
    expect(third.statusCode).toBe(409);
  });

  it('«Добавить роль» на «Карьере» при careerRoles и нуле явных ролей — 200, вторая роль у Free — 402', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedCampaign(candidates, databasePath, [], 5);
    const add = (title: string) =>
      app.inject({ method: 'POST', url: '/api/v1/candidate/career-roles', headers, payload: { action: 'add', title } });
    expect((await add('Product manager')).statusCode).toBe(200);
    expect((await add('Chief of staff')).statusCode).toBe(402);
  });

  it('Free с двумя явными и пятью careerRoles: тот же набор проходит, расширение сверх лимита — 402; регистр роли не меняет набор', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedCampaign(candidates, databasePath, ['Product manager', 'Head of Product'], 5);
    expect((await saveCampaign(app, headers, ['Product manager', 'Head of Product'])).statusCode).toBe(200);
    expect((await saveCampaign(app, headers, ['product MANAGER', 'head of product'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM candidate_role_changes').get()).toEqual({ n: 0 });
    });
    const wider = await saveCampaign(app, headers, ['Product manager', 'Head of Product', 'Chief of staff']);
    expect(wider.statusCode).toBe(402);
  });

  it('занятая база при записи смены роли: 503, кампания не меняется, блокировка Free не обходится', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    expect((await saveCampaign(app, headers, ['Product manager'])).statusCode).toBe(200);
    const spy = vi.spyOn(LadderRepository.prototype, 'noteRoleChange').mockReturnValueOnce(false);
    const busy = await saveCampaign(app, headers, ['Chief of staff']);
    expect(busy.statusCode).toBe(503);
    expect(busy.json().error).toMatchObject({ code: 'role_change_busy', retryable: true });
    spy.mockRestore();
    const read = await app.inject({ method: 'GET', url: '/api/v1/candidate/campaign', headers });
    expect(read.json().data.roles.value).toEqual(['Product manager']);
    expect((await saveCampaign(app, headers, ['Chief of staff'])).statusCode).toBe(200);
  });

  it('запасные роли (автоподбор) выбором не считаются: первое явное сохранение не смена, вторая смена проходит', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    const candidateId = withDatabase(databasePath, (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id);
    const proposal = (title: string) => ({
      id: title.toLowerCase().replace(/\s+/gu, '.'), title, titleRu: title, functions: ['product'],
      level: 'vp' as const, kind: 'primary' as const, synonyms: [], evidenceRefs: ['memory:1'], reason: 'Выбрано по фактам.',
    });
    candidates.saveCandidateWorkspace(candidateId, {
      resumeText: '', resumeSource: 'text', targetDirection: 'Product manager', regions: ['ru'],
      currentSituation: '', constraints: '', urgency: 'active',
      campaign: {
        roles: [], regions: ['ru'], revision: 1, updatedAt: new Date().toISOString(),
        auto: {
          roles: [proposal('Head of Product'), proposal('VP Product'), proposal('Chief of staff')],
          factsDigest: 'digest', generatedAt: new Date().toISOString(), model: 'test',
        },
      },
    } as never);
    expect((await saveCampaign(app, headers, ['Product manager'])).statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM candidate_role_changes').get()).toEqual({ n: 0 });
    });
    expect((await saveCampaign(app, headers, ['Delivery manager'])).statusCode).toBe(200);
  });

  it('Max: 31-й новый отклик за сутки получает 429 по настоящему маршруту письма, повтор учтённого проходит, в журнале одна запись', async () => {
    const writer: CoverLetterWriter = {
      writeCoverLetter: async () => ({ body: 'Письмо модели.', stage: 'first' }),
    };
    const { app, headers, candidates, databasePath } = await createQuotaApp(
      'quota.max', successProvider, { coverLetterWriter: writer },
    );
    activateBasic(databasePath);
    withDatabase(databasePath, (database) => database.exec("UPDATE billing_subscriptions SET plan_id = 'max'"));
    const candidateId = withDatabase(databasePath, (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id);
    candidates.importResumeEvidence(candidateId, {
      sourceLabel: 'test-import',
      entries: [{ memoryId: 'mem-max', domain: 'outcome', statement: 'Вырастил выручку до 2 млрд рублей' }],
    } as never);
    candidates.reviewMemories(candidateId, ['mem-max'], 'confirm');
    const pitch = (id: string) => app.inject({
      method: 'POST',
      url: `/api/v1/candidate/vacancies/${id}/pitch`,
      headers,
      payload: { vacancy: { title: 'CTO', company: 'Synthetic' } },
    });
    for (let index = 0; index < 30; index += 1) {
      expect((await pitch(`v-max-${index}`)).statusCode).toBe(200);
    }
    const thirtyFirst = await pitch('v-max-30');
    expect(thirtyFirst.statusCode).toBe(429);
    expect(thirtyFirst.json().error.code).toBe('too_many_requests');
    expect((await pitch('v-max-3')).statusCode).toBe(200);
    expect((await pitch('v-max-31')).statusCode).toBe(429);
    withDatabase(databasePath, (database) => {
      expect(database.prepare("SELECT kind FROM automation_guard_events WHERE kind = 'applications_per_day'").all()).toHaveLength(1);
    });
  });
});

/** Кампания с явными ролями и ролями «Карьеры», которые система пишет сама при чтении вакансий. */
function seedCampaign(
  candidates: SqliteCandidateStore,
  databasePath: string,
  explicit: string[],
  careerRoleCount: number,
) {
  const candidateId = withDatabase(
    databasePath,
    (database) => (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id,
  );
  candidates.saveCandidateWorkspace(candidateId, {
    resumeText: '', resumeSource: 'text', targetDirection: 'Product manager', regions: ['ru'],
    currentSituation: '', constraints: '', urgency: 'active',
    campaign: {
      roles: explicit, regions: ['ru'], revision: 1, updatedAt: new Date().toISOString(),
      careerRoles: Array.from({ length: careerRoleCount }, (_, index) => ({
        id: `role-career-${index}`, title: `Career role ${index}`,
      })),
    },
  } as never);
}

function seedWorkspace(candidates: SqliteCandidateStore, databasePath: string) {
  const candidateId = withDatabase(
    databasePath,
    (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string })
        .candidate_id,
  );
  candidates.saveCandidateWorkspace(candidateId, {
    resumeText: '',
    resumeSource: 'text',
    targetDirection: 'Product manager',
    regions: ['ru'],
    currentSituation: '',
    constraints: '',
    urgency: 'active',
  });
}

function saveCampaign(
  app: Awaited<ReturnType<typeof createQuotaApp>>['app'],
  headers: Record<string, string>,
  roles: string[],
) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/candidate/campaign',
    headers,
    payload: { roles, regions: ['ru'] },
  });
}
