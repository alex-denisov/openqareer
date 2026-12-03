import { expect, test, type Page } from '@playwright/test';

/**
 * B643-11 — «Покрытие компаний». Итоги и страницы компаний подменяются в
 * браузере, как в admin-console.spec.ts; проверяются оба вьюпорта без
 * горизонтальной прокрутки, переключение способа и «Показать ещё».
 */

const ADMINISTRATOR = {
  username: 'admin.test',
  email: 'admin@example.com',
  displayName: 'Администратор',
  role: 'admin' as const,
  isTest: false,
  candidateId: null,
};

const NOW = Date.now();
const MIN = 60_000;

const TOTALS = {
  totalCompanies: 261_964,
  computedAt: NOW - 7 * MIN,
  classes: {
    site: { companies: 20_918, vacancies: 343_073 },
    ats: { companies: 134_127, vacancies: 384_143 },
    linkedin_only: { companies: 41, vacancies: 1_142 },
    aggregator_only: { companies: 7_490, vacancies: 71_524 },
    none: { companies: 99_388, vacancies: 0 },
  },
};

const SOURCE_TYPES = ['site', 'ats', 'hh', 'linkedin'] as const;
const sourcesOf = (linkStates: string[], vacancies: number) =>
  Object.fromEntries(
    SOURCE_TYPES.map((type) => {
      const own = linkStates.find((s) => s.startsWith(`${type}:`));
      const code = own ? own.split(':')[1] : null;
      return [type, { code, vacancies: code === 'working' ? vacancies : 0 }];
    }),
  );

const item = (
  companyKey: string,
  name: string,
  vacancies: number,
  linkStates: string[],
  worstState: string | null,
  extra: Record<string, unknown> = {},
) => ({
  companyKey,
  name,
  aliases: [],
  sources: sourcesOf(linkStates, vacancies),
  vacancies,
  demand: 0,
  linkTypes: linkStates.map((s) => s.split(':')[0]),
  linkStates,
  worstState,
  bestState: worstState,
  emptyFields: [],
  suspicious: [],
  possibleDuplicate: false,
  lastCheckedAt: NOW - 28 * MIN,
  computedAt: NOW,
  ...extra,
});

const FIRST_PAGE = [
  item('sber', 'Сбер', 5_878, ['site:working'], 'working'),
  item('aksioma-soft', 'Аксиома-Софт Careers', 0, ['site:unparsed'], 'unparsed', {
    suspicious: ['careers_tail'],
    emptyFields: ['industry'],
  }),
  item('x5-group', 'X5 Group', 0, ['site:empty', 'ats:working'], 'empty'),
];
const SECOND_PAGE = [item('mts', 'МТС', 3_789, ['ats:closed'], 'closed')];
const UNPARSED_PAGE = [FIRST_PAGE[1]];

const CARD = {
  computedAt: NOW,
  curation: {
    notes: null,
    aliases: [],
    parentKey: null,
    edits: [],
    rename: null,
    visibility: { open: 0, hiddenTotal: 0 },
  },
  company: {
    companyKey: 'aksioma-soft',
    name: 'Аксиома-Софт Careers',
    status: 'active',
    websiteUrl: 'https://aksioma.ru',
    careersUrl: null,
    linkedinUrl: null,
    linkedinOrgId: null,
    industry: null,
    geo: null,
    domainGroup: null,
    suspicious: ['careers_tail'],
  },
  links: [
    {
      type: 'site',
      placementId: 'site:aksioma.ru',
      sourceId: 'src-company-site-aksioma-soft',
      url: 'https://aksioma.ru/careers',
      platform: null,
      boardId: null,
      state: {
        code: 'unparsed',
        label: 'Не разобрана',
        reason: 'Страница открылась, но вакансии из неё не извлеклись.',
        detail: 'corporate_source_quality_failed: kept 0, bad_title 1',
      },
      vacancies: 0,
      lastCheckedAt: NOW - 28 * MIN,
      lastSuccessAt: null,
      nextCheckAt: null,
      addedBy: 'auto',
      polled: true,
      comment: null,
      samples: [],
    },
  ],
};

async function stubCoverage(page: Page): Promise<string[]> {
  const companyRequests: string[] = [];
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { data: ADMINISTRATOR } }),
  );
  await page.route('**/api/v1/candidate/workspace', (route) =>
    route.fulfill({ json: { data: null } }),
  );
  await page.route('**/api/v1/admin/directory/coverage', (route) =>
    route.fulfill({ json: { data: TOTALS } }),
  );
  await page.route('**/api/v1/admin/directory/companies/*', (route) =>
    route.fulfill({ json: { data: CARD } }),
  );
  await page.route('**/api/v1/admin/directory/companies?*', (route) => {
    const url = new URL(route.request().url());
    companyRequests.push(url.search);
    const filtered = url.searchParams.get('source') === 'site:unparsed';
    const cursor = url.searchParams.get('cursor');
    const freshness = {
      companies: 84_000,
      computedAt: NOW - 10 * MIN,
      reviewed: 21_000,
      problem: 3_400,
      pending: 0,
    };
    if (filtered)
      return route.fulfill({
        json: { data: { items: UNPARSED_PAGE, nextCursor: null, total: 1, freshness } },
      });
    if (cursor === 'p2')
      return route.fulfill({
        json: { data: { items: SECOND_PAGE, nextCursor: null, total: null, freshness: null } },
      });
    return route.fulfill({
      json: { data: { items: FIRST_PAGE, nextCursor: 'p2', total: 4, freshness } },
    });
  });
  return companyRequests;
}

async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Меню «Разделы» стоит у заголовка экрана, а не посреди высокой страницы. */
async function expectMenuAtHeader(page: Page): Promise<void> {
  const nav = await page.getByRole('navigation', { name: 'Разделы администратора' }).boundingBox();
  const head = await page.getByRole('heading', { name: 'Покрытие компаний' }).boundingBox();
  expect(nav && head).toBeTruthy();
  expect(Math.abs((nav?.y ?? 0) - (head?.y ?? 0))).toBeLessThanOrEqual(120);
}

test.describe('B643-11 company coverage', () => {
  test('shows totals, pages companies, filters by link state and opens a card without sideways scrolling', async ({
    page,
  }, testInfo) => {
    const requests = await stubCoverage(page);
    await page.goto('/admin?tab=coverage', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Покрытие компаний' })).toBeVisible();
    await expect(page.getByText('объявлений в пуле', { exact: true })).toBeVisible();
    await expect(page.getByText('Показано 3 из 4')).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Компании' }).getByText('Не разобрана').first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Разобранные/ })).toContainText('21000');
    await expect(page.getByText('в конце Careers/Jobs')).toBeVisible();
    await expectNoSideScroll(page);
    if (testInfo.project.name === 'desktop-1440') await expectMenuAtHeader(page);

    await page.getByRole('button', { name: 'Показать ещё 50' }).click();
    await expect(page.getByText('МТС', { exact: true })).toBeVisible();
    await expect(page.getByText('Показаны все: 4 компании')).toBeVisible();
    expect(requests.some((search) => search.includes('cursor=p2'))).toBe(true);
    await expectNoSideScroll(page);

    await page.getByRole('button', { name: /Аксиома-Софт Careers/ }).click();
    await expect(
      page.getByText('Страница открылась, но вакансии из неё не извлеклись.'),
    ).toBeVisible();
    await expect(page.getByText('corporate_source_quality_failed')).toBeHidden();
    await page.getByText('Подробнее', { exact: true }).click();
    await expect(
      page.getByText('corporate_source_quality_failed: kept 0, bad_title 1'),
    ).toBeVisible();
    await expectNoSideScroll(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath('coverage.png'), fullPage: true });

    await page
      .locator('label', { hasText: /^Сайт: статус/ })
      .locator('select')
      .selectOption('unparsed');
    await expect(page.getByText('Показаны все: 1 компания')).toBeVisible();
    await expect(page.getByText('Сбер', { exact: true })).toHaveCount(0);
    expect(requests.some((search) => search.includes('source=site%3Aunparsed'))).toBe(true);
    await expectNoSideScroll(page);
  });

  test('the company list and the clean-up block stay visible when the totals fail; views and sorting go through the summary', async ({
    page,
  }) => {
    const requests = await stubCoverage(page);
    await page.route('**/api/v1/admin/directory/coverage', (route) =>
      route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }),
    );
    await page.goto('/admin?tab=coverage', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Автоочистка названий и дубли')).toBeVisible();
    await expect(page.getByText('Показано 3 из 4')).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Компании' }).getByText('Нет ссылки').first(),
    ).toBeVisible();

    await page.getByRole('button', { name: /^С проблемой/ }).click();
    await expect.poll(() => requests.some((q) => q.includes('view=problem'))).toBe(true);
    await expectNoSideScroll(page);
    await page.getByRole('button', { name: /^Все компании/ }).click();

    const head = page.getByRole('group', { name: 'Порядок списка' });
    if (await head.isVisible()) {
      await head.getByRole('button', { name: 'Сортировать: ATS' }).click();
      await expect.poll(() => requests.some((q) => q.includes('sort=ats'))).toBe(true);
    }
  });

  test('name clean-up: the report only reads, applying needs a tick, proposals are decided in a batch', async ({
    page,
  }) => {
    await stubCoverage(page);
    const writes: string[] = [];
    await page.route('**/api/v1/admin/directory/cleanup/report*', (route) =>
      route.fulfill({
        json: {
          data: {
            items: [
              {
                companyKey: 'axioma',
                before: '«Аксиома-Софт» Careers',
                after: 'Аксиома-Софт',
                kind: 'safe',
                rules: ['careers_tail'],
                alternatives: [],
              },
              {
                companyKey: '12jlkfsk',
                before: '12jlkfsk',
                after: 'Orion Global Solutions',
                kind: 'slug_agree',
                rules: [],
                alternatives: [],
              },
            ],
            counts: { safe: 1, slug_agree: 1, slug_single: 0, slug_conflict: 0 },
            nextKey: null,
            scanned: 2,
            written: false,
          },
        },
      }),
    );
    await page.route('**/api/v1/admin/directory/cleanup/apply-safe', (route) => {
      writes.push('apply');
      return route.fulfill({ json: { data: { applied: 2, failed: 0, nextKey: null } } });
    });
    await page.route('**/api/v1/admin/directory/cleanup/proposals/decide', (route) => {
      writes.push('decide');
      return route.fulfill({
        json: { data: { results: [{ id: 1, outcome: 'accepted' }] } },
      });
    });
    await page.route('**/api/v1/admin/directory/cleanup/proposals?*', (route) =>
      route.fulfill({
        json: {
          data: {
            items: [
              {
                id: 1,
                kind: 'group',
                companyKey: 'x5',
                targetKey: '',
                before: 'Пятерочка',
                after: 'X5',
                detail: { divisions: ['Пятерочка', 'Перекрёсток'] },
              },
            ],
            total: 1,
            counts: { rename: 0, merge: 0, group: 1 },
          },
        },
      }),
    );
    await page.goto('/admin?tab=coverage', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Автоочистка названий и дубли')).toBeVisible();
    await page.getByRole('button', { name: 'Показать, что изменится' }).click();
    await expect(page.getByText('Аксиома-Софт', { exact: true })).toBeVisible();
    await expect(page.getByText('Orion Global Solutions', { exact: true })).toBeVisible();
    expect(writes).toEqual([]);

    const applyButton = page.getByRole('button', { name: 'Применить безопасные' });
    await expect(applyButton).toBeDisabled();
    await page.getByLabel(/Я просмотрел отчёт/).check();
    await applyButton.click();
    await expect(page.getByText('Исправлено названий: 2.')).toBeVisible();
    expect(writes).toEqual(['apply']);

    await page.getByRole('button', { name: 'Показать список' }).click();
    await page.getByLabel(/станет группой «X5»/).check();
    await page.getByRole('button', { name: 'Принять выбранные' }).click();
    await expect(page.getByText('Готово: 1.')).toBeVisible();
    expect(writes).toEqual(['apply', 'decide']);
  });

  test('a 403 shows the no-access state', async ({ page }) => {
    await stubCoverage(page);
    await page.route('**/api/v1/admin/directory/coverage', (route) =>
      route.fulfill({
        status: 403,
        json: { error: { code: 'forbidden', message: 'Недостаточно прав.', retryable: false } },
      }),
    );
    await page.goto('/admin?tab=coverage', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByText('Экран доступен администраторам с правом управлять пулом вакансий.'),
    ).toBeVisible();
    await expectNoSideScroll(page);
  });
});
