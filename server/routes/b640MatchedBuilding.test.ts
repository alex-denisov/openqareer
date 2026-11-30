import { afterEach, expect, it } from 'vitest';
import { createB640Harness, poolItem } from '../testHelpers/b640VacancyHarness';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

// B702 (prod 30.11 10:21Z): with no list to stand in the reader waited 12 s and got 503.
it('B702: подборка без готового списка отвечает «собираем», а не 503 через 12 с', async () => {
  const harness = await createB640Harness({
    pool: () => [poolItem({ id: 'cluster-1', title: 'Инженер данных', company: 'Альфа' })],
  });
  closers.push(harness.close);
  harness.hangPool(true);
  const startedAt = performance.now();
  const response = await harness.get('/api/v1/candidate/b640/matched-vacancies?roles=campaign', 'flagged.test');
  const waitedMs = performance.now() - startedAt;

  expect(response.statusCode).toBe(200);
  const body = JSON.parse(response.body) as { data: unknown[]; meta: Record<string, unknown> };
  expect(body.data).toEqual([]);
  expect(body.meta).toMatchObject({ building: true, total: 0, nextOffset: null });
  expect(body.meta.retryAfterMs).toBeGreaterThan(0);
  expect(waitedMs).toBeLessThan(5_000);
}, 20_000);
