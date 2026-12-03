import { mkdirSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockSignedInCabinet } from '../fixtures/mockSignedInCabinet';

/** B819: поле ввода консультанта — микрофон внутри, рост от 1 до 7 строк, дальше прокрутка (макет g30i–l). */
const SHOTS = process.env.B640_SHOTS;
const TARGET = 44;
const LINE = 24;
const EDGES = 20;

async function openConsultant(page: Page) {
  await mockSignedInCabinet(page, { cabinetB640: true, interviewRecording: true });
  // Диктовка живёт в .app: подменяем его мост, как настоящий отвечает на `recording_permissions`.
  await page.addInitScript(() => {
    localStorage.setItem('openqareer_session_token', 'desktop-e2e-session');
    (window as unknown as { isTauri: boolean }).isTauri = true;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: Record<string, unknown>) => {
        if (command === 'recording_permissions') {
          return { supported: true, microphone: 'granted', screen: 'granted' };
        }
        if (command !== 'desktop_native_fetch') return {};
        // Запросы к API идут через мост .app в обычный fetch, его ловит mockSignedInCabinet.
        const request = args.request as {
          url: string;
          method: string;
          headers?: Record<string, string>;
          body?: string;
        };
        const response = await fetch(request.url, {
          method: request.method,
          headers: request.headers,
          ...(request.body ? { body: request.body } : {}),
        });
        return {
          status: response.status,
          ok: response.ok,
          headers: Object.fromEntries(response.headers.entries()),
          body: await response.text(),
        };
      },
    };
  });
  await page.route('**/api/v1/candidate/me/messages**', (route) =>
    route.fulfill({ json: { data: [], meta: { nextOffset: null } } }),
  );
  await page.goto('/app/consultant', { waitUntil: 'domcontentloaded' });
  const form = page.locator('.b640 aside.panel-col form.compose');
  await expect(form).toBeVisible({ timeout: 15_000 });
  return form;
}

function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `Строка ${index + 1}`).join('\n');
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('нет рамки');
  return rect;
}

async function shot(page: Page, name: string, form: Locator) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const width = page.viewportSize()?.width ?? 0;
  await form
    .locator('xpath=ancestor::aside[1]')
    .screenshot({ path: `${SHOTS}/${name}-${width}.png` });
}

test.describe('B819: поле ввода консультанта', () => {
  test('микрофон внутри поля справа внизу, «Отправить» снаружи', async ({ page }) => {
    const form = await openConsultant(page);
    const field = form.locator('.cmp-field');
    const mic = field.getByRole('button', { name: 'Надиктовать' });
    const send = form.getByRole('button', { name: 'Отправить' });
    await expect(mic).toBeVisible();
    await expect(form.locator('.cmp-caret, .cmp-menu, .cmp-mode')).toHaveCount(0);
    const [f, m, s] = [await box(field), await box(mic), await box(send)];
    expect(m.width).toBeGreaterThanOrEqual(TARGET);
    expect(m.height).toBeGreaterThanOrEqual(TARGET);
    expect(s.width).toBeGreaterThanOrEqual(TARGET);
    expect(m.x).toBeGreaterThanOrEqual(f.x);
    expect(m.x + m.width).toBeLessThanOrEqual(f.x + f.width + 0.5);
    expect(Math.abs(m.y + m.height - (f.y + f.height))).toBeLessThanOrEqual(1);
    expect(s.x).toBeGreaterThanOrEqual(f.x + f.width - 0.5);
    await shot(page, 'g30i-pole-1', form);
  });

  for (const [count, height, scrolls, code] of [
    [1, TARGET, false, 'g30i'],
    [3, 3 * LINE + EDGES, false, 'g30j'],
    [7, 7 * LINE + EDGES, false, 'g30k'],
    [10, 7 * LINE + EDGES, true, 'g30l'],
  ] as const) {
    test(`${count} строк: поле ${height} px${scrolls ? ', дальше прокрутка' : ''}`, async ({
      page,
    }) => {
      const form = await openConsultant(page);
      const field = form.locator('.cmp-field');
      const area = form.getByLabel('Ваш вопрос ИИ-консультанту');
      const before = await box(field);
      await area.fill(lines(count));
      const after = await box(field);
      expect(Math.round(after.height)).toBe(Math.round(height));
      // Поле не укорачивается и не сдвигается вбок; растёт вверх от нижнего края.
      expect(after.width).toBe(before.width);
      expect(after.x).toBe(before.x);
      expect(Math.abs(after.y + after.height - (before.y + before.height))).toBeLessThanOrEqual(1);
      const overflow = await area.evaluate((el) => ({
        scrolls: el.scrollHeight > el.clientHeight + 1,
        atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      }));
      expect(overflow.scrolls).toBe(scrolls);
      if (scrolls) expect(overflow.atEnd).toBe(true);
      const mic = await box(field.getByRole('button', { name: 'Надиктовать' }));
      expect(Math.abs(mic.y + mic.height - (after.y + after.height))).toBeLessThanOrEqual(1);
      await shot(page, `${code}-pole-${count}`, form);
    });
  }

  test('К7: панель 400, шапка и поле по координатам макета v2 (1440)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-1440', 'координаты 1440');
    const form = await openConsultant(page);
    const panel = form.locator('xpath=ancestor::aside[1]');
    const pick = async (selector: string) => box(panel.locator(selector).first());
    const p = await box(panel);
    expect([p.x, p.width]).toEqual([1040, 400]);
    const head = await pick('.panel-head');
    expect(Math.round(head.height)).toBe(61);
    const back = await pick('.ph-back');
    expect([back.x, back.y, back.height]).toEqual([1057, 8, 44]);
    const fresh = await pick('.ph-new');
    // Ширина подписи зависит от шрифта ОС: держим правый край (1376 = «Свернуть» 1384 − зазор 8) и высоту.
    expect(Math.abs(fresh.x + fresh.width - 1376)).toBeLessThanOrEqual(0.5);
    expect(fresh.height).toBe(44);
    expect(Math.abs(fresh.width - 167.5)).toBeLessThanOrEqual(12);
    const close = await pick('.head-acts .icon-btn');
    expect([close.x, close.width]).toEqual([1384, 44]);
    const field = await box(form.locator('.cmp-field'));
    expect([field.x, field.width]).toEqual([1053, 327]);
    const mic = await box(form.getByRole('button', { name: 'Надиктовать' }));
    expect(mic.x).toBe(1336);
  });

  test('обводка поля только с клавиатуры, мышь и касание её не включают', async ({ page }) => {
    const form = await openConsultant(page);
    const field = form.locator('.cmp-field');
    const area = form.getByLabel('Ваш вопрос ИИ-консультанту');
    const ring = () => field.evaluate((el) => getComputedStyle(el).boxShadow);
    const plain = await ring();
    await area.click();
    await expect(area).toBeFocused();
    expect(await ring()).toBe(plain);
    await area.blur();
    await page.keyboard.press('Tab');
    await area.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(field).toHaveClass(/is-ring/u);
    expect(await ring()).not.toBe(plain);
  });
});
