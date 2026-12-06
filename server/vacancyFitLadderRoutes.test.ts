import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VacancyCluster } from './domain/unifiedVacancy';
import { VacancyMechanicsRuntime } from './domain/vacancyMechanicsRuntime';
import { createApp, login } from './testHelpers/vacancyPitchHarness';

const origin = 'http://localhost:3000';
const clusters: VacancyCluster[] = Array.from({ length: 22 }, (_, index) => ({
  id: `cluster-ladder-${index}`,
  canonicalTitle: 'Senior Platform Engineer',
  canonicalCompany: 'Synthetic company',
  canonicalLocation: 'Remote',
  isRemote: true,
  descriptionSummary: 'Requirements\n- TypeScript required',
  skills: [],
  primaryUrl: `https://example.test/jobs/ladder-${index}`,
  sources: [],
  firstObservedAt: '2026-10-18T00:00:00Z',
  lastSeenAt: '2026-10-18T00:00:00Z',
  status: 'active',
  vacanciesCount: 1,
}));
const url = (index: number) => `/api/v1/candidate/vacancies/cluster-ladder-${index}/fit`;

async function freeApp() {
  const harness = await createApp(clusters, { billingEnforcement: true });
  const database = new DatabaseSync(harness.databasePath);
  database.exec('UPDATE users SET is_test = 0');
  const { cookie } = await login(harness.app);
  const spent = () =>
    (
      database
        .prepare("SELECT COUNT(*) AS n FROM billing_ladder_events WHERE kind = 'manual_fit'")
        .get() as { n: number }
    ).n;
  return { ...harness, cookie, spent, close: () => database.close() };
}

afterEach(() => vi.restoreAllMocks());

describe('POST /candidate/vacancies/:id/fit: Free и ручные проценты (лестница 03.12)', () => {
  it('20 карточек проходят, 21-я отказана с датой обновления, повторное открытие посчитанной не тратит попытку', async () => {
    const { app, cookie, spent, close } = await freeApp();
    for (let index = 0; index < 20; index += 1) {
      const response = await app.inject({
        method: 'POST',
        url: url(index),
        headers: { cookie, origin },
      });
      expect(response.statusCode).toBe(202);
    }
    expect(spent()).toBe(20);
    const again = await app.inject({ method: 'POST', url: url(3), headers: { cookie, origin } });
    expect(again.statusCode).toBe(202);
    expect(spent()).toBe(20);
    const refused = await app.inject({ method: 'POST', url: url(20), headers: { cookie, origin } });
    expect(refused.statusCode).toBe(402);
    expect(refused.json().error).toMatchObject({
      code: 'fit_limit_reached',
      details: { limit: 20, used: 20 },
    });
    expect(refused.json().error.details.resetsAt).toMatch(/^\d{4}-\d{2}-01T00:00:00\.000Z$/u);
    expect(refused.json().error.message).not.toMatch(/токен|модел/iu);
    close();
  });

  it('постановка со статусом failed возвращает единицу, исключение тоже', async () => {
    const { app, cookie, spent, close } = await freeApp();
    const enqueue = vi
      .spyOn(VacancyMechanicsRuntime.prototype, 'enqueue')
      .mockReturnValueOnce({ status: 'failed' } as never);
    const failed = await app.inject({ method: 'POST', url: url(0), headers: { cookie, origin } });
    expect(failed.statusCode).toBe(202);
    expect(spent()).toBe(0);
    enqueue.mockImplementationOnce(() => {
      throw new Error('queue down');
    });
    const thrown = await app.inject({ method: 'POST', url: url(1), headers: { cookie, origin } });
    expect(thrown.statusCode).toBe(500);
    expect(spent()).toBe(0);
    close();
  });

  it('GET ничего не списывает', async () => {
    const { app, cookie, spent, close } = await freeApp();
    expect((await app.inject({ method: 'GET', url: url(0), headers: { cookie } })).statusCode).toBe(
      200,
    );
    expect(spent()).toBe(0);
    close();
  });
});
