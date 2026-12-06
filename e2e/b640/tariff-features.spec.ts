import { expect, test, type Page } from '@playwright/test';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';

type Plan = 'free' | 'basic' | 'pro' | 'max';

async function open(page: Page, path: string, plan: Plan) {
  await mockSignedInCabinet(page, { cabinetB640: true, billing: { initialPlan: plan } });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
}

test.describe('B836: функции кабинета по тарифам', () => {
  test('проверка навыков закрыта на Free: тариф Pro и переход на тарифы', async ({ page }) => {
    await open(page, '/app/career/skills', 'free');
    const locked = page.locator('[data-feature-locked]');
    await expect(locked).toBeVisible({ timeout: 15_000 });
    await expect(locked.getByRole('heading')).toHaveText('Проверка навыков: на тарифе Pro');
    const link = locked.getByRole('link', { name: 'Перейти на Pro' });
    await expect(link).toHaveAttribute('href', '/app/tariffs');
    await link.click();
    await expect(page).toHaveURL(/\/app\/tariffs$/u);
  });

  test('адаптация закрыта на Free и открыта на Standard', async ({ page }) => {
    await open(page, '/app/diary/adaptation', 'free');
    await expect(page.locator('[data-feature-locked]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-feature-locked] h2')).toHaveText(
      'Адаптация на новом месте: на тарифе Standard',
    );
  });

  test('проверка навыков открыта на Pro', async ({ page }) => {
    await open(page, '/app/career/skills', 'pro');
    await expect(page.locator('[data-b640-node="c04"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-feature-locked]')).toHaveCount(0);
  });

  test('адаптация открыта на Standard', async ({ page }) => {
    await open(page, '/app/diary/adaptation', 'basic');
    await expect(page.locator('[data-b640-section="adaptation"]').first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('[data-feature-locked]')).toHaveCount(0);
  });
});
