import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createB640Harness } from '../testHelpers/b640VacancyHarness';
import { SqliteNotificationRepository } from '../data/sqliteNotificationRepository';
import { INTERVIEW_DEBRIEF_DELAY_MS } from '../domain/interviewTiming';

const APPS = '/api/v1/candidate/applications';
const HOUR_MS = 3_600_000;
const USER = 'flagged.test';
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function setup() {
  const h = await createB640Harness({ pool: () => [] });
  closers.push(h.close);
  const send = (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    h.app.inject({
      method,
      url,
      ...(payload === undefined ? {} : { payload: payload as object }),
      headers: { authorization: `Bearer ${h.tokens[USER]}`, origin: 'http://localhost:3000' },
    });
  const application = h.candidates.createApplication(h.candidateIds[USER], {
    stage: 'interview',
    manualVacancy: {
      title: 'CTO',
      company: `Co ${randomUUID()}`,
      url: `https://example.test/${randomUUID()}`,
      source: 'other',
    },
  });
  const create = async (scheduledAt: string) =>
    (await send('POST', `${APPS}/${application.id}/interviews`, { round: 1, scheduledAt })).json()
      .data.id as string;
  const feedAt = (now: string) => {
    const repository = new SqliteNotificationRepository({ databasePath: h.databasePath });
    try {
      return repository
        .listForFeed(h.candidateIds[USER], { max: 100, now })
        .rows.filter((row) => row.kind === 'interview_debrief');
    } finally {
      repository.close();
    }
  };
  return { send, application, create, feedAt };
}
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

describe('B817: после интервью приходит «Как прошло?»', () => {
  it('появляется через N часов после начала, не раньше', async () => {
    const { create, feedAt } = await setup();
    const scheduledAt = at(2 * HOUR_MS);
    const due = Date.parse(scheduledAt) + INTERVIEW_DEBRIEF_DELAY_MS;
    const id = await create(scheduledAt);

    expect(feedAt(new Date(due - 60_000).toISOString())).toEqual([]);
    expect(feedAt(new Date(due).toISOString())).toMatchObject([{ sourceId: id }]);
  });

  it('одно уведомление на интервью, даже если дату двигали', async () => {
    const { send, application, create, feedAt } = await setup();
    const id = await create(at(24 * HOUR_MS));
    await send('PATCH', `${APPS}/${application.id}/interviews/${id}`, {
      scheduledAt: at(48 * HOUR_MS),
    });
    await send('PATCH', `${APPS}/${application.id}/interviews/${id}`, {
      scheduledAt: at(48 * HOUR_MS),
    });

    expect(feedAt(at(60 * HOUR_MS))).toHaveLength(1);
    expect(feedAt(at(30 * HOUR_MS))).toEqual([]);
  });

  it('удаление интервью и снятая дата убирают уведомление', async () => {
    const { send, application, create, feedAt } = await setup();
    const id = await create(at(24 * HOUR_MS));
    await send('PATCH', `${APPS}/${application.id}/interviews/${id}`, { scheduledAt: null });
    expect(feedAt(at(60 * HOUR_MS))).toEqual([]);
  });

  it('интервью, которое уже было (прошло больше N часов), уведомления не создаёт', async () => {
    const { create, feedAt } = await setup();
    await create(at(-48 * HOUR_MS));
    expect(feedAt(at(HOUR_MS))).toEqual([]);
  });
});
