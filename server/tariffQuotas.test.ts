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

const resources: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const resource of resources.splice(0)) await resource.close();
});

async function createQuotaApp(
  username = 'quota.candidate',
  provider: CoachProvider = successProvider,
  extraDeps: { readonly coverLetterWriter?: CoverLetterWriter } = {},
  coachDialogTurnCeiling = 60,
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
    coachDialogTurnCeiling,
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

/** Заводит в журнале `count` посчитанных диалогов текущего месяца, по одной реплике в каждом. */
function seedDialogs(databasePath: string, count: number, at = new Date().toISOString()) {
  withDatabase(databasePath, (database) => {
    const { candidate_id: candidateId } = database
      .prepare('SELECT candidate_id FROM users')
      .get() as { candidate_id: string };
    const offset = (
      database.prepare('SELECT COUNT(*) AS n FROM consultation_usage_events').get() as { n: number }
    ).n;
    const insert = database.prepare(
      `INSERT INTO consultation_usage_events
         (candidate_id, idempotency_key, conversation_id, period_started_at, uses, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
    );
    for (let index = offset; index < offset + count; index += 1)
      insert.run(candidateId, `seed-${index}`, `seed-dialog-${index}`, calendarMonthPeriod(at).startedAt, at);
  });
}

/** Заводит `turns` ходов в одном диалоге: потолок длины и суточный предел. */
function seedTurns(databasePath: string, conversationId: string, turns: number, at = new Date().toISOString()) {
  withDatabase(databasePath, (database) => {
    const { candidate_id: candidateId } = database
      .prepare('SELECT candidate_id FROM users')
      .get() as { candidate_id: string };
    database
      .prepare(
        `INSERT INTO consultation_usage_events
           (candidate_id, idempotency_key, conversation_id, period_started_at, uses, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(candidateId, `bulk-${conversationId}`, conversationId, calendarMonthPeriod(at).startedAt, turns, at);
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
       VALUES (?, 'basic', 99000, ?, 'paid', 0, 1, ?, ?, ?)`,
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
  it('Free: после трёх диалогов новый диалог не создаётся — 402 consultation_dialogs_exhausted с тарифом Standard, модель не вызывается', async () => {
    let calls = 0;
    const counting: CoachProvider = {
      async createTurn(input, key) {
        calls += 1;
        return successProvider.createTurn(input, key);
      },
    };
    const { turn, databasePath } = await createQuotaApp('quota.candidate', counting);
    seedDialogs(databasePath, 3);
    const response = await turn();
    expect(response.statusCode).toBe(402);
    expect(response.json().error).toMatchObject({
      code: 'consultation_dialogs_exhausted',
      details: {
        dialogsUsed: 3,
        dialogsLimit: 3,
        state: 'full',
        upgradePlan: 'basic',
        resetsAt: calendarMonthPeriod(new Date().toISOString()).endsAt,
      },
    });
    expect(calls).toBe(0);
  });

  it('третий диалог открывается, продолжение посчитанного диалога квоту не тратит и проходит при исчерпанной квоте', async () => {
    const { turn, app, headers, databasePath } = await createQuotaApp();
    seedDialogs(databasePath, 2);
    expect((await turn()).statusCode).toBe(200);
    const read = async () =>
      (await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })).json().data;
    expect((await read()).consultation).toMatchObject({ dialogsUsed: 3, dialogsLimit: 3, state: 'full' });
    expect((await turn()).statusCode).toBe(200);
    expect((await read()).consultation.dialogsUsed).toBe(3);
  });

  it('переход на Standard открывает диалоги сразу: лимит 10', async () => {
    const { turn, app, headers, databasePath } = await createQuotaApp();
    seedDialogs(databasePath, 3);
    expect((await turn()).statusCode).toBe(402);
    activateBasic(databasePath);
    expect((await turn()).statusCode).toBe(200);
    const data = (await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })).json().data;
    expect(data.consultation).toMatchObject({ dialogsUsed: 4, dialogsLimit: 10, state: 'ok', upgradePlan: null });
  });

  it('Max: диалоги без лимита, dialogsLimit = null', async () => {
    const { turn, app, headers, databasePath } = await createQuotaApp();
    activateBasic(databasePath);
    withDatabase(databasePath, (database) => database.exec("UPDATE billing_subscriptions SET plan_id = 'max'"));
    seedDialogs(databasePath, 200);
    withDatabase(databasePath, (database) =>
      database.exec("UPDATE consultation_usage_events SET created_at = '2000-01-01T00:00:00.000Z'"),
    );
    expect((await turn()).statusCode).toBe(200);
    const data = (await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })).json().data;
    expect(data.consultation).toMatchObject({ dialogsLimit: null, state: 'ok', upgradePlan: null });
  });

  it('удалённый диалог остаётся посчитанным: журнал не зависит от бесед и ходов', async () => {
    const { turn, app, headers, databasePath } = await createQuotaApp();
    expect((await turn()).statusCode).toBe(200);
    withDatabase(databasePath, (database) =>
      database.exec('PRAGMA foreign_keys = OFF; DELETE FROM turns; DELETE FROM messages; DELETE FROM consultant_conversations;'),
    );
    const data = (await app.inject({ method: 'GET', url: '/api/v1/candidate/billing/quotas', headers })).json().data;
    expect(data.consultation.dialogsUsed).toBe(1);
  });

  it('потолок длины диалога: на шестом ходу при потолке 5 — 409 consultation_dialog_full', async () => {
    const { turn } = await createQuotaApp('quota.candidate', successProvider, {}, 5);
    for (let index = 0; index < 5; index += 1) expect((await turn()).statusCode).toBe(200);
    const sixth = await turn();
    expect(sixth.statusCode).toBe(409);
    expect(sixth.json().error).toMatchObject({
      code: 'consultation_dialog_full',
      details: { state: 'dialog_full', dialogsLimit: 3 },
    });
  });

  it('служебные ходы от клиента (isService) диалоговую квоту не обходят: у них свой месячный потолок', async () => {
    const { app, headers, databasePath } = await createQuotaApp('quota.candidate', successProvider, {}, 5);
    seedDialogs(databasePath, 3);
    const service = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/coach/turn',
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload: { messageId: randomUUID(), content: 'Служебный ход', isService: true },
      });
    for (let index = 0; index < 5; index += 1) expect((await service()).statusCode).toBe(200);
    expect((await service()).statusCode).toBe(429);
  });

  it('параллельные новые диалоги резервируют место: ход в работе держит одну из трёх квот', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedDialogs(databasePath, 2);
    const candidateId = withDatabase(databasePath, (database) =>
      (database.prepare('SELECT candidate_id FROM users').get() as { candidate_id: string }).candidate_id);
    const now = new Date().toISOString();
    withDatabase(databasePath, (database) => {
      database.exec('PRAGMA foreign_keys = OFF');
      database
        .prepare(
          `INSERT INTO turns (candidate_id, idempotency_key, conversation_id, user_message_id, phase, status, created_at, updated_at)
           VALUES (?, 'inflight', 'c', 'm-inflight', 'discovery', 'pending', ?, ?)`,
        )
        .run(candidateId, now, now);
    });
    const refused = await turn();
    expect(refused.statusCode).toBe(402);
    withDatabase(databasePath, (database) =>
      database.exec("UPDATE turns SET updated_at = '2000-01-01T00:00:00.000Z'"),
    );
    expect((await turn()).statusCode).toBe(200);
  });

  it('суточный потолок 100 ходов действует на любом тарифе: 429 и запись в журнал защиты', async () => {
    const { turn, databasePath } = await createQuotaApp();
    seedTurns(databasePath, 'seed-day', 100);
    const response = await turn();
    expect(response.statusCode).toBe(429);
    withDatabase(databasePath, (database) => {
      expect(database.prepare("SELECT kind FROM automation_guard_events WHERE kind = 'coach_turns_per_day'").all()).toHaveLength(1);
    });
  });

  it('предохранитель: месячных ходов не больше 2 × 3 диалога × потолок диалога', async () => {
    const { turn, databasePath } = await createQuotaApp('quota.candidate', successProvider, {}, 5);
    seedTurns(databasePath, 'seed-month', 30);
    withDatabase(databasePath, (database) =>
      database.exec("UPDATE consultation_usage_events SET created_at = '2000-01-01T00:00:00.000Z'"),
    );
    expect((await turn()).statusCode).toBe(429);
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
    seedDialogs(tester.databasePath, 3);
    expect((await tester.turn()).statusCode).toBe(200);

    const owner = await createQuotaApp('adenisov.test');
    withDatabase(owner.databasePath, (database) => database.exec('UPDATE users SET is_test = 1'));
    seedDialogs(owner.databasePath, 3);
    expect((await owner.turn()).statusCode).toBe(402);
  });

  it('демо-аккаунт приёмки макетов работает без квот, не будучи тестовым, и остаётся на своём тарифе', async () => {
    const demo = await createQuotaApp('qa-pilot-2026-09-07-b98b5f');
    seedDialogs(demo.databasePath, 3);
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
    expect(data.consultation).toMatchObject({
      dialogsUsed: 1,
      dialogsLimit: 3,
      state: 'ok',
      upgradePlan: null,
      resetsAt: calendarMonthPeriod(new Date().toISOString()).endsAt,
    });
    expect(data.quotas).toContainEqual(expect.objectContaining({ key: 'applications', limit: 2 }));
    expect(data.fitPercentLimit).toBe(0);
    expect(data.ladder.manualFit).toMatchObject({ limit: 20, used: 0, remaining: 20 });
    expect(data.ladder.manualFit.resetsAt).toBe(
      calendarMonthPeriod(new Date().toISOString()).endsAt,
    );
    expect(data.ladder.roles).toMatchObject({ selected: 0, max: 1, canChange: true });
  });

  it('называет ближайший тариф, где квоты больше', () => {
    expect(upgradePlanFor('free', 'interview_trainings')).toBe('basic');
    expect(upgradePlanFor('basic', 'linkedin_drafts')).toBe('max');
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

  it('отклонение роли консультантом — та же смена выбора: Free не обходит месячную блокировку', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedWorkspace(candidates, databasePath);
    expect((await saveCampaign(app, headers, ['Product manager'])).statusCode).toBe(200);
    expect((await saveCampaign(app, headers, ['Head of Product'])).statusCode).toBe(200);
    const reject = (proposalKey: string) =>
      app.inject({ method: 'POST', url: '/api/v1/coach/proposals/reject', headers, payload: { proposalKey } });
    const locked = await reject('career-role:role-head-of-product');
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe('role_change_locked');
    // Другие ключи отклонений ворота не касаются.
    expect((await reject('career.something')).statusCode).toBe(200);
  });

  it('отклонение первой явной роли не считается сменой, если набор был пуст', async () => {
    const { app, headers, candidates, databasePath } = await createQuotaApp();
    seedCampaign(candidates, databasePath, [], 3);
    const reject = await app.inject({
      method: 'POST',
      url: '/api/v1/coach/proposals/reject',
      headers,
      payload: { proposalKey: 'career-role:role-career-role-1' },
    });
    expect(reject.statusCode).toBe(200);
    withDatabase(databasePath, (database) => {
      expect(database.prepare('SELECT COUNT(*) AS n FROM candidate_role_changes').get()).toEqual({ n: 0 });
    });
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
