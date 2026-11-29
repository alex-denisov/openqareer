import { expect, test, type Page } from '@playwright/test';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';
import { matchedVacancyPage } from '../fixtures/readabilityWorkspace';

/**
 * v04f (S13, сверщик реестра на проде 1977e4d): риск страны был виден только в окне ⓘ.
 * По макету v04f-kartochka-risk он стоит на карточке строкой под «Требованиями»,
 * а шапка говорит «Удалённо · только EMEA».
 */
const TOTAL = 45;
const CARD_ID = 'cluster-0';
const RISK = 'Сначала проверьте страну: удалённо только из EMEA, Россия в тексте не названа.';

type Page50 = ReturnType<typeof matchedVacancyPage>;

function withEmeaFirst(page: Page50, offset: number): Page50 {
  if (offset !== 0) return page;
  const [first, ...rest] = page.data;
  if (!first) return page;
  const emea = {
    ...first,
    cluster: {
      ...first.cluster,
      canonicalLocation: undefined,
      isRemote: true,
      workFormat: 'remote',
      remoteScope: 'EMEA',
    },
  };
  return { ...page, data: [emea, ...rest] as Page50['data'] };
}

async function openCard(page: Page): Promise<void> {
  await mockSignedInCabinet(page, { cabinetB640: true, vacancyTotal: TOTAL });
  // Позже зарегистрированный маршрут отвечает первым: те же строки, первая — удалёнка EMEA.
  await page.route('**/api/v1/candidate/**matched-vacancies**', (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit')) || 50;
    return route.fulfill({ json: withEmeaFirst(matchedVacancyPage(offset, TOTAL, limit), offset) });
  });
  await page.route(`**/api/v1/candidate/b640/vacancies/${CARD_ID}`, (route) =>
    route.fulfill({
      json: { data: withEmeaFirst(matchedVacancyPage(0, TOTAL, 1), 0).data[0], meta: {} },
    }),
  );
  await page.goto(`/app/vacancies/${CARD_ID}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-b640-node="v04"]')).toBeVisible({ timeout: 15_000 });
}

test('v04f: риск страны стоит строкой на карточке, шапка — «только EMEA»', async ({ page }) => {
  await openCard(page);
  const line = page.locator('.v4-head2 .v4-ask .vg-ask');
  await expect(line).toHaveText(RISK);
  await expect(line).toBeVisible();
  await expect(page.locator('.v4-co-sub')).toHaveText('Удалённо · только EMEA');
  // Строка внутри колонки и не наезжает на «Откликнуться».
  const lineBox = await line.boundingBox();
  const apply = await page.getByRole('link', { name: 'Откликнуться' }).first().boundingBox();
  expect(lineBox && apply).toBeTruthy();
  if (lineBox && apply && apply.y > lineBox.y) {
    expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(apply.y);
  }
  const hasScroll = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasScroll).toBe(false);
});

test('v04f: без ограничения страны строки риска нет', async ({ page }) => {
  await mockSignedInCabinet(page, { cabinetB640: true, vacancyTotal: TOTAL });
  await page.goto(`/app/vacancies/${CARD_ID}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-b640-node="v04"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.v4-head2 .v4-ask')).toHaveCount(0);
});
