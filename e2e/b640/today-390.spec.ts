import { expect, test, type Page } from '@playwright/test';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';
import { expectGates } from './gates';
import { expectLastActionReachable } from './lastActionReachable';

/** B838: «Сегодня» на 390 по макетам B821 (today.html, today-start.html). */
const API = '**/api/v1/candidate';
const MODULES: Record<string, readonly (readonly [string, string])[]> = {
  job_search: [
    ['next_action', 'Следующее действие'],
    ['applications_summary', 'Ваши отклики'],
    ['profile_question', 'Один вопрос о профиле'],
  ],
  choosing_role: [
    ['role_options', 'Какая роль вам ближе'],
    ['role_vacancies', 'Вакансии по этой роли'],
  ],
  changing_profession: [
    ['profession_fit', 'Требования новой профессии'],
    ['profile_question', 'Один вопрос о профиле'],
  ],
  working: [
    ['onboarding_plan', 'План на первые 90 дней'],
    ['next_meeting', 'Ближайшая встреча'],
  ],
  looking: [
    ['weekly_vacancies', 'Вакансии за неделю'],
    ['applications_summary', 'Ваши отклики'],
  ],
};

async function openToday(page: Page, status: string, chosen: boolean): Promise<void> {
  await mockSignedInCabinet(page, { cabinetB640: true });
  await page.route(`${API}/status/today`, (route) =>
    route.fulfill({
      json: {
        data: {
          today: {
            status,
            title: 'Ищу работу',
            chosen,
            since: '2026-10-02T09:00:00.000Z',
            modules: MODULES[status].map(([key, title]) => ({ key, title })),
            revert: null,
          },
        },
      },
    }),
  );
  await page.route(`${API}/status`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    return route.fulfill({
      json: {
        data: {
          current: {
            status: 'choosing_role',
            label: 'Ищу, кем работать',
            title: 'Ищу, кем работать',
            targetProfession: null,
            since: null,
            chosen: true,
          },
          statuses: [],
          history: [],
          revert: null,
        },
      },
    });
  });
  await page.route(`${API}/applications?**`, (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, offset: 0, limit: 100 } } }),
  );
  await page.goto('/app/today', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('cabinet-b640')).toBeVisible({ timeout: 15_000 });
}

interface Geometry {
  readonly card: { x: number; w: number; radius: string; padding: string; bg: string } | null;
  readonly dock: { x: number; w: number; h: number; radius: string; gapToTabs: number } | null;
}

/** Замер как в макете: карточка 16/16/белая, кнопка 366×50 на 10 px выше меню. */
async function measure(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const card = document.querySelector(
      '[data-b640-node="s03"] .lead, [data-b640-start] .st-card, [data-b640-node="s03"] .mod',
    );
    const dock = [...document.querySelectorAll('[data-b640-node="s03"] .btn.is-primary')].find(
      (el) => getComputedStyle(el).position === 'fixed',
    );
    const tabs = document.querySelector('.bottomnav')?.getBoundingClientRect();
    const cs = card ? getComputedStyle(card) : null;
    const box = card?.getBoundingClientRect();
    const dbox = dock?.getBoundingClientRect();
    return {
      card:
        cs && box
          ? {
              x: box.x,
              w: box.width,
              radius: cs.borderTopLeftRadius,
              padding: cs.padding,
              bg: cs.backgroundColor,
            }
          : null,
      dock:
        dock && dbox && tabs
          ? {
              x: dbox.x,
              w: dbox.width,
              h: dbox.height,
              radius: getComputedStyle(dock).borderTopLeftRadius,
              gapToTabs: tabs.top - dbox.bottom,
            }
          : null,
    };
  });
}

test.describe('B838: «Сегодня» на 390', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 768, 'Только 390');

  for (const [name, status, chosen] of [
    ['«Ищу работу»', 'job_search', true],
    ['«Не знаю, кем»', 'choosing_role', true],
    ['«Смена профессии»', 'changing_profession', true],
    ['«Присматриваюсь»', 'looking', true],
    ['«Работаю»', 'working', true],
  ] as const) {
    test(`${name}: карточки по макету, кнопка над меню на 10 px, ничего не закрыто`, async ({
      page,
    }) => {
      await openToday(page, status, chosen);
      await expect(
        page.locator('[data-b640-node="s03"] .lead, [data-b640-node="s03"] .mod').first(),
      ).toBeVisible();
      const g = await measure(page);
      expect(g.card?.radius).toBe('16px');
      expect(g.card?.padding).toBe('16px');
      expect(Math.round(g.card?.x ?? 0)).toBe(16);
      if (g.dock) {
        expect(Math.round(g.dock.x)).toBe(12);
        expect(Math.round(g.dock.h)).toBe(50);
        expect(g.dock.gapToTabs).toBeGreaterThanOrEqual(8);
        expect(g.dock.gapToTabs).toBeLessThanOrEqual(12);
      }
      await expectLastActionReachable(page);
      await expectGates(page);
    });
  }

  test('o01 → o02: цель, затем способы дать опыт; кнопка над меню', async ({ page }) => {
    await openToday(page, 'job_search', false);
    await expect(page.getByRole('heading', { name: 'Что вы сейчас ищете?' })).toBeVisible();
    const first = await measure(page);
    expect(first.card?.radius).toBe('16px');
    expect(first.dock?.gapToTabs).toBeGreaterThanOrEqual(8);
    expect(first.dock?.gapToTabs).toBeLessThanOrEqual(12);
    await expectLastActionReachable(page);
    await page.getByRole('button', { name: 'Выбрать цель' }).click();
    await expect(page.getByRole('heading', { name: 'Расскажите о своём опыте' })).toBeVisible();
    const second = await measure(page);
    expect(Math.round(second.dock?.h ?? 0)).toBe(50);
    expect(second.dock?.gapToTabs).toBeLessThanOrEqual(12);
    await expectLastActionReachable(page);
    await expectGates(page);
  });
});
