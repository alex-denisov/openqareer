import { expect, test, type Page } from '@playwright/test';
import { mockResponses } from './responsesFixture';

// B801: o07 «Разбор отказов» с рекомендациями — «Готово» и «Не подходит» (#1371).

const FIRST = 'Показать в резюме: Команда от 20 человек';

async function openReview(page: Page): Promise<string[]> {
  await mockResponses(page, { reviewReady: true });
  const puts: string[] = [];
  await page.route('**/api/v1/candidate/applications/rejection-review/steps', (route) => {
    const body = route.request().postDataJSON() as { key: string; mark: string | null };
    puts.push(`${body.mark ?? 'null'}`);
    return route.fulfill({ json: { data: body } });
  });
  await page.goto('/app/responses/review', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-b640-node="o07"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: FIRST })).toBeVisible();
  return puts;
}

test.describe('B801: o07 — отметки рекомендаций', () => {
  test('«Готово» у первой: она скрыта, «Отменить» возвращает', async ({ page }) => {
    const puts = await openReview(page);
    await page.getByRole('button', { name: 'Готово' }).first().click();
    await expect(page.getByText('Отмечено: готово')).toBeVisible();
    await expect(page.getByRole('heading', { name: FIRST })).toHaveCount(0);
    await page.getByRole('button', { name: 'Отменить' }).click();
    await expect(page.getByRole('heading', { name: FIRST })).toBeVisible();
    expect(puts).toEqual(['done', 'null']);
  });

  test('«Не подходит» у первой: она скрыта, отметка записана', async ({ page }) => {
    const puts = await openReview(page);
    await page.getByRole('button', { name: 'Не подходит' }).first().click();
    await expect(page.getByText('Отмечено: не подходит')).toBeVisible();
    await expect(page.getByRole('heading', { name: FIRST })).toHaveCount(0);
    expect(puts).toEqual(['unfit']);
  });
});
