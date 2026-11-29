import { expect, test, type Page } from '@playwright/test';
import type { VacancyFitView } from '../../shared/vacancyFit';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';
import { matchedVacancyPage } from '../fixtures/readabilityWorkspace';

// B801: состояния без данных у живого кандидата — пустой профиль (v06n, v04h) и роль не выбрана (v06o).

const NO_PROFILE_FIT = {
  state: 'ready',
  requirements: [],
  result: {
    candidateId: 'c',
    vacancyId: 'cluster-0',
    algorithmVersion: 'evidence-coverage-9',
    status: 'unknown',
    calculatedAt: '2026-11-11T09:00:00Z',
    dataState: 'confirmed',
    coveragePercent: null,
    coverage: { matched: 0, total: 0, unknown: 0 },
    reason: 'no_eligible_facts',
    gates: {},
    assessments: [],
  },
} as unknown as VacancyFitView;

/** Подборка, где у каждой вакансии процента нет из-за пустого профиля. */
async function serveNoProfilePool(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/candidate\/(?:b640\/)?matched-vacancies(?:\?|$)/u, (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    const pool = matchedVacancyPage(offset, 12, 50);
    return route.fulfill({
      json: {
        ...pool,
        data: pool.data.map((item) => ({
          ...item,
          explanation: { ...item.explanation, fitView: NO_PROFILE_FIT },
        })),
        meta: {
          ...pool.meta,
          campaign: {
            roles: { value: ['Руководитель продукта'], origin: 'explicit' },
            regions: { value: [], origin: 'default' },
          },
        },
      },
    });
  });
}

async function openList(page: Page): Promise<void> {
  await page.goto('/app/vacancies', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-b640-node="s07"]')).toBeVisible({ timeout: 15_000 });
}

test.describe('B801: пустой профиль и роль не выбрана', () => {
  test('v06n: профиль пуст — полоса «Опыта в профиле нет» ведёт в «Откуда взять опыт»', async ({
    page,
  }) => {
    await mockSignedInCabinet(page, { cabinetB640: true, vacancyTotal: 12 });
    await serveNoProfilePool(page);
    await openList(page);
    const strip = page.getByRole('region', { name: 'Профиль пуст' });
    await expect(strip).toContainText('Опыта в профиле нет');
    await strip.getByRole('link', { name: 'Добавить опыт' }).click();
    await expect(page).toHaveURL(/\/app\/profile\/sources$/u);
  });

  test('v06o: роль не выбрана — полоса «Роль поиска не выбрана» ведёт к выбору роли', async ({
    page,
  }) => {
    await mockSignedInCabinet(page, {
      cabinetB640: true,
      vacancyTotal: 12,
      vacancyCampaignRoles: [],
    });
    await openList(page);
    const strip = page.getByRole('region', { name: 'Роль не выбрана' });
    await expect(strip).toContainText('Роль поиска не выбрана');
    await strip.getByRole('link', { name: 'Выбрать роль' }).click();
    await expect(page).toHaveURL(/\/app\/career\/roles$/u);
  });

  test('v04h: карточка при пустом профиле — «Нет профиля» вместо процента', async ({ page }) => {
    await mockSignedInCabinet(page, { cabinetB640: true, firstVacancyFitView: NO_PROFILE_FIT });
    await page.route('**/api/v1/vacancies/*/contacts', (route) =>
      route.fulfill({ json: { data: { contacts: [], job: null } } }),
    );
    await page.goto('/app/vacancies/cluster-0', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-b640-node="v04"]')).toBeVisible({ timeout: 15_000 });
    const note = page.locator('.v4-none').first();
    await expect(note).toContainText('Нет профиля');
    await expect(note).toContainText('Загрузите резюме — посчитаем совпадение.');
  });
});
