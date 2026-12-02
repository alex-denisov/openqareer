import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';
import { openCareer } from './careerFixture';
import { mockResponses } from './responsesFixture';

const SHOTS = process.env.B640_SHOTS;
const HINTS = '**/api/v1/candidate/section-hints**';

interface HintsServer {
  readonly shown: Set<string>;
  readonly marks: string[];
}

/** Сервер флага в памяти: тот же набор «показано» живёт между перезагрузками страницы. */
/** Вход и «Сегодня» для статуса «Ищу работу» с тремя модулями. */
async function mockSignedIn(page: Page): Promise<void> {
  await mockSignedInCabinet(page, { cabinetB640: true });
  await page.route('**/api/v1/candidate/status/today', (route) =>
    route.fulfill({
      json: {
        data: {
          today: {
            status: 'job_search',
            title: 'Ищу работу',
            chosen: true,
            since: '2026-10-02T09:00:00.000Z',
            modules: [
              { key: 'next_action', title: 'Следующее действие' },
              { key: 'applications_summary', title: 'Ваши отклики' },
              { key: 'profile_question', title: 'Один вопрос о профиле' },
            ],
            revert: null,
          },
        },
      },
    }),
  );
}

async function mockHints(page: Page, shown: readonly string[] = []): Promise<HintsServer> {
  await mockSignedIn(page);
  return mockHintsRoutes(page, shown);
}

/** Только маршруты флага: вход раздела уже замокан своей фикстурой. */
async function mockHintsRoutes(page: Page, shown: readonly string[] = []): Promise<HintsServer> {
  const server: HintsServer = { shown: new Set(shown), marks: [] };
  await page.route(HINTS, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const section = new URL(request.url()).pathname.split('/').pop()!;
      server.marks.push(section);
      server.shown.add(section);
      await route.fulfill({ json: { data: { shown: [...server.shown] } } });
      return;
    }
    await route.fulfill({
      json: {
        data: { shown: [...server.shown], hasResponses: true, interviewScheduled: false },
      },
    });
  });
  return server;
}

/** Вход мокается первым: маршрут подсказок, объявленный позже, перекрывает общий. */
async function openSection(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('cabinet-b640')).toBeVisible({ timeout: 15_000 });
}

const hint = (page: Page) => page.getByRole('dialog').filter({ hasText: /Шаг \d из \d/u });

/** Окно целиком между шапкой и нижним меню (на 390). */
async function expectInsideFirstScreen(page: Page): Promise<void> {
  await expect(page.locator('[data-rw-hint]')).toBeVisible();
  await page.waitForTimeout(100);
  const frame = await page.evaluate(() => {
    const window_ = document.querySelector('[data-rw-hint]')!.getBoundingClientRect();
    const top = document.querySelector('.b640 .topbar')?.getBoundingClientRect().bottom ?? 0;
    const nav = document.querySelector<HTMLElement>('.b640 .bottomnav');
    const navTop =
      nav && getComputedStyle(nav).display !== 'none'
        ? nav.getBoundingClientRect().top
        : innerHeight;
    return {
      left: window_.left,
      right: window_.right,
      top: window_.top,
      bottom: window_.bottom,
      areaTop: top,
      areaBottom: navTop,
      width: document.documentElement.clientWidth,
    };
  });
  expect(frame.left).toBeGreaterThanOrEqual(0);
  expect(frame.right).toBeLessThanOrEqual(frame.width);
  expect(frame.top).toBeGreaterThanOrEqual(frame.areaTop - 1);
  expect(frame.bottom).toBeLessThanOrEqual(frame.areaBottom + 1);
}

test.describe('B594: подсказки разделов', () => {
  test('первый заход показывает подсказку, второй нет', async ({ page }) => {
    const server = await mockHints(page);
    await openSection(page, '/app');
    await expect(hint(page)).toBeVisible({ timeout: 15_000 });
    await expect(hint(page).getByText(/Шаг 1 из [23]/u)).toBeVisible();
    await expectInsideFirstScreen(page);
    expect(server.marks).toEqual(['today']);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/g32-today-${page.viewportSize()!.width}.png` });
    }

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('cabinet-b640')).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(hint(page)).toHaveCount(0);
    expect(server.marks).toEqual(['today']);
  });

  test('«Далее» ведёт по шагам, окно всегда в первом экране, «Готово» закрывает', async ({
    page,
  }) => {
    await mockHints(page);
    await openSection(page, '/app');
    const window_ = hint(page);
    await expect(window_).toBeVisible({ timeout: 15_000 });
    const total = Number((await window_.locator('.rw-hn').innerText()).match(/из (\d)/u)![1]);
    expect(total).toBeGreaterThanOrEqual(2);
    for (let step = 1; step < total; step += 1) {
      await expect(window_.locator('.rw-hn')).toHaveText(`Шаг ${step} из ${total}`);
      await expectInsideFirstScreen(page);
      await window_.getByRole('button', { name: 'Далее' }).click();
    }
    await expect(window_.locator('.rw-hn')).toHaveText(`Шаг ${total} из ${total}`);
    await expectInsideFirstScreen(page);
    await window_.getByRole('button', { name: 'Готово' }).click();
    await expect(window_).toHaveCount(0);
  });

  test('«Скрыть» и Escape закрывают, фокус в окне, окно не двигает вёрстку', async ({ page }) => {
    await mockHints(page);
    await openSection(page, '/app');
    const window_ = hint(page);
    await expect(window_).toBeVisible({ timeout: 15_000 });
    await expect(window_.getByRole('button', { name: 'Далее' })).toBeFocused();
    const before = await page.locator('#career-main').evaluate((main) => main.scrollHeight);
    expect(before).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(window_).toHaveCount(0);
    const after = await page.locator('#career-main').evaluate((main) => main.scrollHeight);
    expect(after).toBe(before);
  });

  test('«Скрыть» закрывает окно на первом шаге', async ({ page }) => {
    await mockHints(page);
    await openSection(page, '/app');
    await expect(hint(page)).toBeVisible({ timeout: 15_000 });
    await hint(page).getByRole('button', { name: 'Скрыть' }).click();
    await expect(hint(page)).toHaveCount(0);
  });

  test('«Профиль»: цель ниже первого экрана — окно всё равно в видимой области', async ({
    page,
  }) => {
    await mockHints(page);
    await openSection(page, '/app/profile');
    const window_ = hint(page);
    await expect(window_).toBeVisible({ timeout: 15_000 });
    for (;;) {
      await expectInsideFirstScreen(page);
      const next = window_.getByRole('button', { name: 'Далее' });
      if ((await next.count()) === 0) break;
      await next.click();
    }
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/g32b-profile-${page.viewportSize()!.width}.png` });
    }
  });

  test('сервер не ответил — подсказки нет и экран не страдает', async ({ page }) => {
    await mockSignedInCabinet(page, { cabinetB640: true });
    await page.route(HINTS, (route) => route.fulfill({ status: 500, json: {} }));
    await openSection(page, '/app');
    await page.waitForTimeout(1500);
    await expect(hint(page)).toHaveCount(0);
    await expect(page.locator('[data-b640-node="s03"]')).toBeVisible();
  });

  test('вложенный экран раздела не тратит подсказку', async ({ page }) => {
    const server = await mockHints(page);
    await openSection(page, '/app/profile/status');
    await page.waitForTimeout(1500);
    await expect(hint(page)).toHaveCount(0);
    expect(server.marks).toEqual([]);
  });
});

const SECTIONS: ReadonlyArray<{
  readonly name: string;
  readonly path: string;
  readonly section: string;
  readonly prepare: (page: Page) => Promise<void>;
}> = [
  {
    name: 'Карьера',
    path: '/app/career',
    section: 'career',
    prepare: async (page) => void (await openCareer(page, '/app/career')),
  },
  {
    name: 'Вакансии',
    path: '/app/vacancies',
    section: 'vacancies',
    prepare: (page) => mockSignedInCabinet(page, { cabinetB640: true, vacancyTotal: 45 }),
  },
  {
    name: 'Отклики',
    path: '/app/responses',
    section: 'responses',
    prepare: async (page) => void (await mockResponses(page)),
  },
];

test.describe('B594: остальные разделы', () => {
  for (const { name, path, section, prepare } of SECTIONS) {
    test(`«${name}»: 2–3 шага, каждое окно в первом экране`, async ({ page }) => {
      await prepare(page);
      if (page.url() === 'about:blank') await page.goto(path, { waitUntil: 'domcontentloaded' });
      const server = await mockHintsRoutes(page);
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      const window_ = hint(page);
      await expect(window_).toBeVisible({ timeout: 15_000 });
      const total = Number((await window_.locator('.rw-hn').innerText()).match(/из (\d)/u)![1]);
      expect(total).toBeGreaterThanOrEqual(2);
      expect(total).toBeLessThanOrEqual(3);
      for (let step = 1; step <= total; step += 1) {
        await expect(window_.locator('.rw-hn')).toHaveText(`Шаг ${step} из ${total}`);
        await expectInsideFirstScreen(page);
        if (SHOTS) {
          mkdirSync(SHOTS, { recursive: true });
          await page.screenshot({
            path: `${SHOTS}/g32-${section}-${step}-${page.viewportSize()!.width}.png`,
          });
        }
        await window_.getByRole('button', { name: step === total ? 'Готово' : 'Далее' }).click();
      }
      await expect(window_).toHaveCount(0);
      expect(server.marks).toEqual([section]);
    });
  }
});

test.describe('B594: плавная прокрутка к цели', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('«Профиль»: окно встаёт после прокрутки, цель и окно видны вместе', async ({ page }) => {
    await mockHints(page);
    await openSection(page, '/app/profile');
    await expect(hint(page)).toBeVisible({ timeout: 15_000 });
    for (;;) {
      await expectInsideFirstScreen(page);
      const together = await page.evaluate(() => {
        const target = document.querySelector('.rw-target')!.getBoundingClientRect();
        return target.bottom > 0 && target.top < innerHeight;
      });
      expect(together).toBe(true);
      const next = hint(page).getByRole('button', { name: 'Далее' });
      if ((await next.count()) === 0) break;
      await next.click();
    }
  });
});
