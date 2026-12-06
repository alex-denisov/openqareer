import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';
import { expectGates } from './gates';

const SHOTS = process.env.B640_SHOTS;
const POSTS = '/app/profile/linkedin/posts';

interface Strategy {
  voiceSamples: unknown[];
  audience: string;
  topics: string[];
  frequency: string;
}

async function shot(page: Page, name: string, project: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${project}.png`, fullPage: true });
}

async function mock(page: Page) {
  await mockSignedInCabinet(page, { cabinetB640: true, billing: { initialPlan: 'max' } });
  await page.route('**/api/v1/candidate/connections', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            platform: 'linkedin',
            available: true,
            capabilities: ['profile_read'],
            importsCareerHistory: true,
            status: 'imported',
            importedAt: '2026-11-03T09:40:00.000Z',
          },
        ],
      },
    }),
  );
  const page20 = { items: [], total: 0, offset: 0, limit: 20 };
  await page.route('**/api/v1/candidate/b640/linkedin/rhythm', (route) =>
    route.fulfill({
      json: { data: { postsPerWeek: 1, days: ['fri'], time: '10:00', timezone: 'Europe/Moscow' } },
    }),
  );
  await page.route('**/api/v1/candidate/b640/linkedin/queue?*', (route) =>
    route.fulfill({ json: { data: page20 } }),
  );
  await page.route('**/api/v1/candidate/text-variants?*', (route) =>
    route.fulfill({ json: { data: { variants: [], remaining: 3 } } }),
  );
}

test.describe('B820: стратегия → тема → черновик', () => {
  test('путь: стратегия сохраняется на сервер, тема из стратегии уходит в черновик', async ({
    page,
  }, testInfo) => {
    await mock(page);
    const project = testInfo.project.name;
    let saved: Strategy | null = null;
    const drafts: unknown[] = [];
    let created: Record<string, unknown> | null = null;
    await page.route('**/api/v1/candidate/linkedin/strategy', (route) => {
      if (route.request().method() === 'PUT') {
        saved = route.request().postDataJSON() as Strategy;
        return route.fulfill({ json: { data: saved } });
      }
      return route.fulfill({
        json: {
          data: saved ?? { voiceSamples: [], audience: '', topics: [], frequency: 'biweekly' },
        },
      });
    });
    await page.route('**/api/v1/candidate/drafts/topics?*', (route) =>
      route.fulfill({
        json: {
          data: {
            items: [
              {
                id: 'a'.repeat(64),
                title: 'Бюджет 140 млн ₽ в год',
                source: 'Резюме',
                sourceRef: 'resume:1',
              },
            ],
            total: 1,
            cadence: {
              timezone: 'UTC',
              lastPublishedAt: null,
              nextAllowedAt: null,
              canPublish: true,
            },
          },
        },
      }),
    );
    await page.route('**/api/v1/candidate/drafts?*', (route) =>
      route.fulfill({ json: { data: drafts } }),
    );
    await page.route('**/api/v1/candidate/drafts', (route) => {
      created = route.request().postDataJSON() as Record<string, unknown>;
      const draft = {
        id: 'd1',
        kind: 'post',
        status: 'draft',
        topic: String(created.topic),
        text: 'Мы убрали ручную сверку, и оборот вырос.',
      };
      drafts.push(draft);
      return route.fulfill({ json: { data: draft } });
    });

    await page.goto(POSTS, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Настроить стратегию' }).click({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Стратегия' })).toBeVisible();
    await expect(page.getByLabel('Раз в 2 недели')).toBeChecked();
    await expect(page.getByLabel('Раз в неделю')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Сохранить стратегию' })).toBeDisabled();

    await page.getByLabel('Для кого пишете').fill('Руководители логистики');
    for (const topic of ['Склад', 'Транспорт', 'Команда']) {
      await page.getByLabel('Своя тема').fill(topic);
      await page.getByRole('button', { name: 'Добавить тему' }).click();
    }
    await page.getByLabel('Раз в неделю').check();
    await page.getByRole('button', { name: 'Добавить текст' }).click();
    await page.getByLabel('Название текста').fill('Оборот контейнера');
    await page.getByLabel('Текст', { exact: true }).fill('Мы сократили оборот с 38 до 34 часов.');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await shot(page, 'g31l-strategy', project);
    await page.getByRole('button', { name: 'Сохранить стратегию' }).click();
    await expect(page.getByText('Стратегия сохранена')).toBeVisible();
    expect(saved).toMatchObject({
      audience: 'Руководители логистики',
      topics: ['Склад', 'Транспорт', 'Команда'],
      frequency: 'weekly',
      voiceSamples: [{ title: 'Оборот контейнера', kind: 'post' }],
    });
    await expectGates(page);

    await page.getByRole('button', { name: 'К постам' }).click();
    await page.getByRole('button', { name: 'Новый пост' }).click();
    await expect(page.getByRole('heading', { name: 'О чём пост' })).toBeVisible();
    await expect(page.getByText('Из вашего профиля')).toBeVisible();
    await expect(page.getByText('Из ваших тем')).toBeVisible();
    await page.getByLabel('Склад', { exact: true }).check();
    await shot(page, 'g31m-topic', project);
    await page.getByRole('button', { name: 'Подготовить черновик' }).click();

    await expect(page.getByLabel('Черновик от ИИ')).toHaveValue(/ручную сверку/u, {
      timeout: 15_000,
    });
    expect(created).toMatchObject({ kind: 'post', topic: 'Склад', inputType: 'topic' });
    await expect(page.getByRole('button', { name: 'Переписать с ИИ · 3' })).toBeVisible();
    await shot(page, 'g31e-draft', project);
    await page.getByRole('button', { name: 'Переписать с ИИ · 3' }).click();
    await expect(page.getByRole('dialog', { name: 'Что поменять' })).toBeVisible();
    await shot(page, 'g31n-rewrite', project);
  });
});
