import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectGates } from './gates';
import { application, mockResponses, responseFixtures } from './responsesFixture';

const SHOTS = process.env.B640_SHOTS;

/** Фикстура o04t: работодатель прислал в чат hh.ru анкету из 4 вопросов, 2 ответа из профиля. */
const QUESTIONS = [
  { id: 'q0', text: 'Сколько человек в вашей команде сейчас?', required: true, kind: 'text' },
  { id: 'q1', text: 'Почему рассматриваете смену работы?', required: true, kind: 'text' },
  { id: 'q2', text: 'Когда готовы выйти на работу?', required: true, kind: 'text' },
  { id: 'q3', text: 'Есть ли опыт найма руководителей команд?', required: true, kind: 'text' },
];
const RECEIVED_AT = '2026-11-12T09:30:00.000Z';

interface ChatMock {
  readonly calls: string[];
}

async function mockChatForm(page: Page): Promise<ChatMock> {
  const calls: string[] = [];
  await mockResponses(page, {
    applications: [
      ...responseFixtures(),
      application('a-tt', 'Engineering Manager', 'Т-Технологии', {
        appliedAt: '2026-11-10T10:00:00.000Z',
        vacancy: {
          title: 'Engineering Manager',
          company: 'Т-Технологии',
          url: 'https://hh.ru/vacancy/7',
          source: 'hh.ru',
        },
      }),
    ],
  });
  let answers = [
    {
      questionId: 'q0',
      text: '9 человек: с 2021 года руковожу группой разработки в «Финтех Лаб».',
    },
    { questionId: 'q1', text: 'Хочу вести платформу целиком, а не одно направление.' },
  ];
  const view = () => {
    const answered = answers.filter((item) => item.text.trim()).length;
    return {
      applicationId: 'a-tt',
      vacancyId: 'cluster-a-tt',
      vacancyTitle: 'Engineering Manager',
      vacancyCompany: 'Т-Технологии',
      state: 'ready',
      formUrl: 'https://chatik.hh.ru/chat/4512345',
      chatUrl: 'https://chatik.hh.ru/chat/4512345',
      receivedAt: RECEIVED_AT,
      appliedAt: '2026-11-10T10:00:00.000Z',
      source: 'hh.ru',
      questions: QUESTIONS,
      answers,
      suggestions: [],
      answered,
      total: QUESTIONS.length,
      missingRequired: QUESTIONS.length - answered,
      readAt: RECEIVED_AT,
      submittedAt: null,
    };
  };
  await page.route('**/api/v1/candidate/hh-chat-questionnaires', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            applicationId: 'a-tt',
            answered: 2,
            total: 4,
            receivedAt: RECEIVED_AT,
            submittedAt: null,
          },
        ],
      },
    }),
  );
  await page.route(
    '**/api/v1/candidate/applications/a-tt/hh-chat-questionnaire**',
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      calls.push(`${request.method()} ${path}`);
      if (path.endsWith('/answers') && request.method() === 'PUT') {
        const body = request.postDataJSON() as { answers: typeof answers };
        const named = new Set(body.answers.map((item) => item.questionId));
        answers = [...answers.filter((item) => !named.has(item.questionId)), ...body.answers];
      }
      await route.fulfill({ json: { data: view() } });
    },
  );
  return { calls };
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test.describe('B807: o04t — анкета из чата hh.ru', () => {
  test('1440: из «Откликов» «Заполнить» ведёт к анкете; ответы сохраняются, отправка — кнопкой кандидата', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const mock = await mockChatForm(page);
    await page.goto('/app/responses', { waitUntil: 'domcontentloaded' });
    const row = page.locator('tr', { hasText: 'Т-Технологии' }).first();
    await expect(row.getByText('нужна анкета')).toBeVisible({ timeout: 15_000 });
    await expect(row.getByText('2 вопроса без ответа')).toBeVisible();
    await expect(row.getByRole('link', { name: 'Заполнить' })).toHaveAttribute(
      'href',
      '/app/responses/a-tt/letter?step=chat',
    );
    await row.getByRole('link', { name: 'Заполнить' }).click();

    const screen = page.locator('[data-b640-node="o02"][data-apply-step="chat"]');
    await expect(screen).toBeVisible();
    await expect(page.getByRole('heading', { name: '2 ответа из 4 готовы' })).toBeVisible();
    await expect(page.locator('.qa-count')).toHaveText('2 из 4 готовы');
    await expect(
      page.getByRole('navigation', { name: 'Отклик' }).getByRole('link', { name: 'Анкета' }),
    ).toHaveAttribute('aria-current', 'page');
    const side = page.locator('.qa-dock');
    await expect(side.getByRole('button', { name: 'Ответьте на 2 вопроса' })).toBeVisible();
    await expect(side.getByRole('button', { name: 'Отправить анкету' })).toBeDisabled();
    await expectGates(page);
    await shot(page, 'o04t-1440');

    const fields = page.locator('.qa textarea');
    await expect(fields).toHaveCount(4);
    await fields.nth(2).fill('Через месяц после оффера.');
    await fields.nth(2).blur();
    await fields.nth(3).fill('Да: нанимала двух руководителей групп.');
    await fields.nth(3).blur();
    await expect(page.getByRole('heading', { name: '4 ответа из 4 готовы' })).toBeVisible();
    await expect
      .poll(() => mock.calls.filter((call) => call.endsWith('/answers')).length)
      .toBeGreaterThan(0);
    // Отправка — внешнее действие: тест доходит до кнопки и не нажимает её.
    await expect(side.getByRole('button', { name: 'Отправить анкету' })).toBeEnabled();
    expect(mock.calls.some((call) => call.endsWith('/submitted'))).toBe(false);
  });

  test('390: вопросы и действия на одном экране, без горизонтальной прокрутки', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockChatForm(page);
    await page.goto('/app/responses/a-tt/letter?step=chat', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '2 ответа из 4 готовы' })).toBeVisible({
      timeout: 15_000,
    });
    const mobileActions = page.locator('.qa-mob');
    await expect(
      mobileActions.getByRole('button', { name: 'Ответьте на 2 вопроса' }),
    ).toBeVisible();
    await expect(mobileActions.getByRole('button', { name: 'Отправить анкету' })).toBeDisabled();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await mobileActions.getByRole('button', { name: 'Ответьте на 2 вопроса' }).click();
    await expect(page.locator('.qa textarea').nth(2)).toBeFocused();
    await expectGates(page);
    await shot(page, 'o04t-390');
  });
});
