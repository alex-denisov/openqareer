import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { mockSignedInCabinet } from './fixtures/mockSignedInCabinet';
import {
  checkGeneratedTextFacts,
  generatedTextFactNotices,
} from '../server/domain/generatedTextFactGate';

type ConnectionMode = 'rich' | 'none' | 'error' | 'slow';
type PitchMode = 'chain-failed' | 'rich' | 'few' | 'english' | 'error' | 'slow';

interface PitchRequestBody {
  readonly tone?: string;
  readonly language?: string;
  readonly recipient?: { readonly name?: string };
}

interface ManualConnectionContact {
  readonly id: string;
  readonly fullName: string;
  readonly companyName: string;
  readonly roleTitle: string;
  readonly relationship: string;
  readonly strength: 'strong' | 'weak' | 'unknown';
  readonly workplaces: readonly [];
  readonly knowsRecruiterIds: readonly [];
  readonly source: 'manual';
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface LetterRouteState {
  connectionMode: ConnectionMode;
  pitchMode: PitchMode;
  pendingConnection: Route | null;
  pendingPitch: Route | null;
  pitchBodies: PitchRequestBody[];
  approvedBody: Record<string, unknown> | null;
  approvedResult: {
    readonly applicationId: string;
    readonly documentId: string;
    readonly approvedAt: string;
    readonly vacancyId: string;
  } | null;
  sendAttempts: string[];
  manualContacts: ManualConnectionContact[];
  /** Есть ли у кандидата резюме, которое приложится при одобрении (B601). */
  resumeAvailable: boolean;
  /** Под вакансию (Standard и выше) или общее резюме (Free). */
  resumeKind: 'targeted' | 'master';
  /** Сбой снимка при одобрении: `always` — и повтор не удаётся, `once` — повтор удаётся. */
  snapshotFailure: 'none' | 'once' | 'always';
  generalResume: { documentId: string; fileName: string } | null;
  prepareCalls: number;
}

const EVIDENCE_DIR = join(process.cwd(), 'test-results', 'evidence', 'AUD-9');
const FACT_ID = 'fact-platform-delivery';
const WORKPLACE_ID = 'work-platform';
const TARGETED_VERSION_ID = '6f0c1a52-0d4e-5b1a-9c3e-2a7b8d9e0f11';

function createRouteState(
  connectionMode: ConnectionMode = 'rich',
  pitchMode: PitchMode = 'rich',
): LetterRouteState {
  return {
    connectionMode,
    pitchMode,
    pendingConnection: null,
    pendingPitch: null,
    pitchBodies: [],
    approvedBody: null,
    approvedResult: null,
    sendAttempts: [],
    manualContacts: [],
    resumeAvailable: true,
    resumeKind: 'targeted',
    snapshotFailure: 'none',
    generalResume: null,
    prepareCalls: 0,
  };
}

function connectionPath(
  id: string,
  circle: 1 | 2 | 3,
  recipient: { id: string; fullName: string; roleTitle: string | null; companyName: string | null },
  path: readonly {
    id: string;
    fullName: string;
    roleTitle: string | null;
    companyName: string | null;
  }[],
  nextStep: 'write_known_contact' | 'ask_for_introduction' | 'cold_application',
) {
  return {
    id,
    circle,
    recipient,
    path,
    evidence: circle === 3 ? [] : ['Связь подтверждена в профиле кандидата'],
    strength: circle === 1 ? 'direct' : circle === 2 ? 'strong' : 'unknown',
    source: circle === 3 ? 'cold' : 'manual',
    nextStep,
  };
}

function connectionResponse(
  vacancyId: string,
  mode: ConnectionMode,
  manualContacts: readonly ManualConnectionContact[] = [],
) {
  const colleague = {
    id: 'person-colleague',
    fullName: 'Мария Крылова',
    roleTitle: 'Директор по продукту',
    companyName: 'Genetec',
  };
  const recruiter = {
    id: 'person-recruiting-team',
    fullName: 'Команда найма',
    roleTitle: 'Подбор руководителей',
    companyName: 'Genetec',
  };
  const candidate = {
    id: 'candidate-b449',
    fullName: 'Кандидат',
    roleTitle: null,
    companyName: null,
  };
  const noDirectContacts = mode === 'none';
  const manualPaths = manualContacts.map((contact) => {
    const person = {
      id: contact.id,
      fullName: contact.fullName,
      roleTitle: contact.roleTitle || null,
      companyName: contact.companyName,
    };
    return {
      ...connectionPath(
        `manual-${contact.id}`,
        1,
        person,
        [candidate, person],
        'write_known_contact',
      ),
      strength: contact.strength,
      evidence: [contact.relationship],
    };
  });
  const directPaths = noDirectContacts
    ? manualPaths
    : [
        connectionPath('direct-maria', 1, colleague, [], 'write_known_contact'),
        connectionPath(
          'direct-anatoly',
          1,
          { ...colleague, id: 'person-anatoly', fullName: 'Анатолий Волков' },
          [],
          'write_known_contact',
        ),
        ...manualPaths,
      ];
  const directState = directPaths.length > 0 ? 'available' : 'none';
  return {
    data: {
      vacancyId,
      companyKey: 'genetec',
      companyName: 'Genetec',
      vacancyTitle: 'Business Information Architect',
      circles: [
        {
          circle: 1,
          state: directState,
          message:
            directPaths.length > 0
              ? (directPaths[0]?.evidence[0] ?? 'Есть знакомые в компании.')
              : 'В импортированном списке знакомых не найдено.',
          paths: directPaths,
        },
        {
          circle: 2,
          state: noDirectContacts ? directState : 'available',
          message: noDirectContacts
            ? 'В импортированном списке знакомых не найдено.'
            : 'Можно попросить представить через знакомого.',
          paths: noDirectContacts
            ? []
            : [
                connectionPath(
                  'intro-maria',
                  2,
                  recruiter,
                  [candidate, colleague, recruiter],
                  'ask_for_introduction',
                ),
                connectionPath(
                  'intro-anatoly',
                  2,
                  recruiter,
                  [
                    candidate,
                    { ...colleague, id: 'person-anatoly', fullName: 'Анатолий Волков' },
                    recruiter,
                  ],
                  'ask_for_introduction',
                ),
              ],
        },
        {
          circle: 3,
          state: 'available',
          message: 'Подготовьте холодный отклик по вакансии.',
          paths: [connectionPath('cold-team', 3, recruiter, [], 'cold_application')],
        },
      ],
      linkedinImport:
        mode === 'none'
          ? { state: 'imported', importedAt: '2026-10-14T10:00:00.000Z', importedCount: 0 }
          : { state: 'unknown', importedAt: null, importedCount: null },
    },
  };
}

function pitchResponse(vacancyId: string, mode: PitchMode, request: PitchRequestBody) {
  const fewFacts = mode === 'few';
  const language = mode === 'english' || request.language === 'en' ? 'en' : 'ru';
  return {
    data: {
      vacancyId,
      emailPitch: {
        subject: 'О роли в Genetec',
        body: 'Пишу по поводу роли Business Information Architect.',
      },
      linkedInNote: 'Короткое сообщение по вакансии.',
      atsCoverLetter: 'Письмо на основе подтверждённого опыта кандидата.',
      contactMessage:
        (request.recipient?.name ?? 'Контакт') + ', здравствуйте. Пишу по поводу роли в Genetec.',
      usedEvidenceIds: fewFacts ? [] : [FACT_ID],
      candidateWorkplaces: [
        {
          id: WORKPLACE_ID,
          employer: 'Платформенные решения',
          title: 'Руководитель разработки',
          startDate: '2021',
          endDate: null,
          current: true,
          evidenceIds: [FACT_ID],
        },
      ],
      language,
      notices: fewFacts ? ['В профиле мало подтверждённых фактов.'] : [],
      unconfirmedRequirements: language === 'en' ? ['Director of technology', 'IT director'] : [],
      generatedAt: '2026-10-10T12:00:00.000Z',
    },
  };
}

async function installConnectionRoute(page: Page, state: LetterRouteState): Promise<void> {
  await page.route('**/api/v1/candidate/vacancies/*/connection-circles', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    if (state.connectionMode === 'slow') {
      state.pendingConnection = route;
      return;
    }
    if (state.connectionMode === 'error') {
      return route.fulfill({
        status: 503,
        json: { error: { code: 'connection_unavailable', message: 'Не удалось загрузить пути.' } },
      });
    }
    const vacancyId = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2) ?? '',
    );
    const response = connectionResponse(vacancyId, state.connectionMode, state.manualContacts);
    const resume = { available: state.resumeAvailable, kind: state.resumeKind };
    return route.fulfill({ json: { ...response, data: { ...response.data, resume } } });
  });
}

async function installConnectionContactRoutes(page: Page, state: LetterRouteState): Promise<void> {
  await page.route('**/api/v1/candidate/connection-contacts**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (path === '/api/v1/candidate/connection-contacts' && method === 'GET') {
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      const items = state.manualContacts.slice(offset, offset + limit);
      return route.fulfill({
        json: {
          data: {
            items,
            total: state.manualContacts.length,
            offset,
            limit,
            nextOffset: null,
            linkedinImport: { state: 'unknown', importedAt: null, importedCount: null },
          },
        },
      });
    }
    const contactMatch = path.match(/^\/api\/v1\/candidate\/connection-contacts\/([^/]+)$/u);
    if (!contactMatch) return route.continue();
    const id = decodeURIComponent(contactMatch[1]!);
    if (method === 'DELETE') {
      state.manualContacts = state.manualContacts.filter((contact) => contact.id !== id);
      return route.fulfill({ status: 204 });
    }
    if (method !== 'PUT') return route.continue();
    const previous = state.manualContacts.find((contact) => contact.id === id);
    const now = '2026-10-14T10:00:00.000Z';
    const contact = {
      ...(route.request().postDataJSON() as Omit<
        ManualConnectionContact,
        'id' | 'source' | 'createdAt' | 'updatedAt'
      >),
      id,
      source: 'manual' as const,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    state.manualContacts = previous
      ? state.manualContacts.map((item) => (item.id === id ? contact : item))
      : [...state.manualContacts, contact];
    return route.fulfill({ status: previous ? 200 : 201, json: { data: contact } });
  });
}

async function installPitchRoute(page: Page, state: LetterRouteState): Promise<void> {
  await page.route('**/api/v1/candidate/vacancies/*/pitch', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const request = route.request().postDataJSON() as PitchRequestBody;
    state.pitchBodies.push(request);
    if (state.pitchMode === 'slow') {
      state.pendingPitch = route;
      return;
    }
    if (state.pitchMode === 'chain-failed') {
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'letter_generation_failed',
            message: 'Не удалось подготовить письмо. Попробуйте ещё раз.',
            retryable: true,
          },
        },
      });
    }
    if (state.pitchMode === 'error') {
      return route.fulfill({
        status: 502,
        json: { error: { code: 'pitch_unavailable', message: 'Не удалось подготовить письмо.' } },
      });
    }
    const vacancyId = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2) ?? '',
    );
    const { data } = pitchResponse(vacancyId, state.pitchMode, request);
    const resume = { resumeAvailable: state.resumeAvailable, resumeKind: state.resumeKind };
    return route.fulfill({ json: { data: { ...data, ...resume } } });
  });
}

async function installApprovalRoute(page: Page, state: LetterRouteState): Promise<void> {
  await page.route('**/api/v1/candidate/vacancies/*/letter-approvals', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    state.approvedBody = route.request().postDataJSON() as Record<string, unknown>;
    const generalResumeId = state.approvedBody.generalResumeId;
    if (state.snapshotFailure !== 'none' && state.resumeAvailable && !generalResumeId) {
      return route.fulfill({ status: 503, json: snapshotFailedBody(state) });
    }
    const vacancyId = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2) ?? '',
    );
    state.approvedResult = {
      applicationId: 'application-b449-approved',
      documentId: 'document-b449-letter',
      approvedAt: '2026-10-10T12:00:00.000Z',
      vacancyId,
    };
    return route.fulfill({
      status: 200,
      json: {
        data: {
          applicationId: state.approvedResult.applicationId,
          documentId: state.approvedResult.documentId,
          approvedAt: state.approvedResult.approvedAt,
          status: 'approved',
          sent: false,
          resume: approvedResume(state, generalResumeId),
        },
      },
    });
  });
}

function snapshotFailedBody(state: LetterRouteState) {
  return {
    error: {
      code: 'resume_snapshot_failed',
      message: 'Не удалось подготовить резюме. Подготовьте его, чтобы одобрить письмо.',
      retryable: true,
      details: { generalResume: state.generalResume },
    },
  };
}

function approvedResume(state: LetterRouteState, generalResumeId: unknown) {
  if (!state.resumeAvailable) return null;
  const snapshotAt = '2026-10-02T12:00:00.000Z';
  if (typeof generalResumeId === 'string') {
    return { kind: 'general', versionId: null, documentId: generalResumeId, snapshotAt };
  }
  return state.resumeKind === 'master'
    ? { kind: 'master', versionId: null, documentId: 'document-b449-resume', snapshotAt }
    : {
        kind: 'targeted',
        versionId: TARGETED_VERSION_ID,
        documentId: 'document-b449-resume',
        snapshotAt,
      };
}

/** «Подготовить резюме»: `once` — повтор удаётся, `always` — снова сбой с общим резюме в ответе. */
async function installPrepareResumeRoute(page: Page, state: LetterRouteState): Promise<void> {
  await page.route('**/api/v1/candidate/vacancies/*/letter-resume', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    state.prepareCalls += 1;
    if (state.snapshotFailure === 'always') {
      return route.fulfill({ status: 503, json: snapshotFailedBody(state) });
    }
    state.snapshotFailure = 'none';
    // B631: the targeted version comes back so the letter can open it over itself.
    const versionId = state.resumeKind === 'targeted' ? TARGETED_VERSION_ID : null;
    return route.fulfill({
      json: {
        data: { ready: true, resumeAvailable: true, resumeKind: state.resumeKind, versionId },
      },
    });
  });
}

async function installLetterMocks(page: Page, state: LetterRouteState): Promise<void> {
  await mockSignedInCabinet(page, {
    applicationHandler: async (route, path) => {
      if (path !== '/api/v1/candidate/applications' || route.request().method() !== 'GET') {
        return false;
      }
      const approved = state.approvedResult;
      if (!approved) return false;
      return route
        .fulfill({
          json: {
            data: [
              {
                id: approved.applicationId,
                candidateId: 'candidate-fixture',
                clusterId: approved.vacancyId,
                stage: 'saved',
                materials: { coverLetter: true, resume: false },
                nearestInterview: null,
                archivePreviousStage: null,
                version: 1,
                vacancy: {
                  title: 'Business Information Architect',
                  company: 'Genetec',
                  url: 'https://example.test/vacancies/business-information-architect',
                  source: 'fixture',
                },
                createdAt: approved.approvedAt,
                updatedAt: approved.approvedAt,
              },
            ],
          },
        })
        .then(() => true);
    },
  });
  await installConnectionRoute(page, state);
  await installConnectionContactRoutes(page, state);
  await installPitchRoute(page, state);
  await installApprovalRoute(page, state);
  await installPrepareResumeRoute(page, state);
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const pathname = new URL(request.url()).pathname;
    if (/\/candidate\/(?:actions|vacancies\/[^/]+\/(?:apply|send|submit))$/u.test(pathname)) {
      state.sendAttempts.push(pathname);
    }
  });
}

async function openLetter(page: Page): Promise<void> {
  await page.goto('/app', { waitUntil: 'domcontentloaded' });
  const vacanciesNavigation = page.locator('button[aria-label="Вакансии"]:visible').first();
  await expect(vacanciesNavigation).toBeVisible({ timeout: 15_000 });
  await vacanciesNavigation.click();
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'Вакансии', exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const firstItem = page.locator('.vac-list-item').first();
  await expect(firstItem).toBeVisible();
  const row = firstItem.locator('.vacancies-screen-row-trigger');
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  // B446-g4: макет 4 — вход в письмо из круга 3 «Пути к компании» (1440) и push-экрана (390),
  // а не из окна «Полное описание».
  await page
    .getByRole('button', { name: /^Путь к компании/u })
    .first()
    .click();
  // На 390 круг 3 — отдельный push-экран с кнопкой внизу; пока круги грузятся — ссылка в статусе.
  const circleThree = page.getByRole('button', { name: /^Круг 3/u });
  const prepare = page.getByRole('button', { name: 'Подготовить письмо', exact: true }).first();
  await expect(circleThree.or(prepare).first()).toBeVisible();
  if (await circleThree.isVisible()) await circleThree.click();
  await prepare.click();
  await expect(
    page.getByRole('heading', { name: 'Как откликнуться: три круга связей' }),
  ).toBeVisible();
  // G5 A4: «Подготовить письмо» круга 3 открывает письмо на круге 3; сценарии ниже начинают с круга 1.
  const tab = (circle: number) =>
    page.getByRole('tab', { name: new RegExp(`Круг ${circle}`, 'u') });
  if (await tab(3).count()) {
    await expect(tab(3)).toHaveAttribute('aria-selected', 'true');
    await tab(1).click();
  }
}

async function waitForLetter(page: Page): Promise<void> {
  await expect(page.getByRole('textbox', { name: 'Текст письма' })).toHaveValue(/\S+/u);
}

async function reviewWithConsultant(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Попросить правки' }).click();
  const panel = page.locator('.career-expert-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('header strong')).toHaveText('Консультант');
  await expect(panel.locator('header small')).toContainText('Письмо');
  const viewportWidth = page.viewportSize()?.width ?? 0;
  if (viewportWidth <= 760) {
    await expect(panel).toHaveAttribute('data-mobile-expanded', 'true');
    await panel.getByRole('button', { name: 'Развернуть или свернуть консультанта' }).click();
    await expect(panel).not.toHaveAttribute('data-mobile-expanded', 'true');
    await expect(panel).toHaveAttribute('role', 'complementary');
  } else {
    await page.getByRole('button', { name: 'Свернуть консультанта в полосу' }).click();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveClass(/consultant-strip/u);
  }
}

async function openRecipientChoice(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Изменить получателя' }).click();
}

async function showIntroductionPaths(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Показать пути' }).click();
  await expect(page.locator('.career-letter-card')).toContainText('Попросить представить');
}

function resumeRow(page: Page) {
  return page.locator('.career-letter-dest-row').filter({ hasText: 'Резюме под вакансию' });
}

async function captureState(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const mobile = testInfo.project.name === 'mobile-390';
  expect(page.viewportSize()).toEqual(
    mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const viewport = mobile ? '390x844' : '1440x900';
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(mobile ? 390 : 1440);
  await page.screenshot({
    path: join(EVIDENCE_DIR, viewport + '-' + name + '.png'),
    animations: 'disabled',
  });
  const port = process.env.E2E_PORT ?? '4173';
  const staticHtml = (await page.content())
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, '')
    .replace(/(href|src)="\/assets\//gu, `$1="http://127.0.0.1:${port}/assets/`);
  await writeFile(join(EVIDENCE_DIR, viewport + '-' + name + '.html'), staticHtml);
}

async function releaseConnections(
  state: LetterRouteState,
  mode: ConnectionMode = 'rich',
): Promise<void> {
  const route = state.pendingConnection;
  if (!route) throw new Error('Ожидаемый запрос кругов связей не перехвачен.');
  state.pendingConnection = null;
  state.connectionMode = mode;
  const vacancyId = decodeURIComponent(
    new URL(route.request().url()).pathname.split('/').at(-2) ?? '',
  );
  await route.fulfill({ json: connectionResponse(vacancyId, mode, state.manualContacts) });
}

async function releasePitch(state: LetterRouteState, mode: PitchMode = 'rich'): Promise<void> {
  const route = state.pendingPitch;
  if (!route) throw new Error('Ожидаемый запрос письма не перехвачен.');
  state.pendingPitch = null;
  state.pitchMode = mode;
  const request = route.request().postDataJSON() as PitchRequestBody;
  const vacancyId = decodeURIComponent(
    new URL(route.request().url()).pathname.split('/').at(-2) ?? '',
  );
  await route.fulfill({ json: pitchResponse(vacancyId, mode, request) });
}

test.describe('B449 — письмо под вакансию', () => {
  test('B528 shows the fact confirmation notice beside a safe letter', async ({
    page,
  }, testInfo) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    const check = checkGeneratedTextFacts('Я увеличил выручку на 90%.', []);
    const [notice] = generatedTextFactNotices('ru', [check]);
    await page.route('**/api/v1/candidate/vacancies/*/pitch', async (route) => {
      const response = pitchResponse('synthetic-b528', 'rich', {});
      response.data.notices = [notice];
      await route.fulfill({ json: response });
    });
    await openLetter(page);
    await waitForLetter(page);
    const letter = page.locator('.career-letter-screen');
    await expect(letter.getByText(notice, { exact: true })).toBeVisible();
    const noticeHtml = await page.evaluate(() => {
      const css = Array.from(document.styleSheets)
        .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
        .join('\n');
      const notices = document.querySelector('.career-letter-notes');
      if (!notices) throw new Error('B528 notice must exist before capturing its harness');
      return (
        '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>B528 notice</title><style>' +
        css +
        '</style></head><body>' +
        (notices?.outerHTML ?? '') +
        '</body></html>'
      );
    });
    await writeFile(testInfo.outputPath('b528-notice.html'), noticeHtml);
    await expect(page.getByRole('textbox', { name: 'Текст письма' })).not.toHaveValue(/90%/u);
    await letter.getByText(notice, { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath('b528-confirmation-notice.png'),
      fullPage: true,
    });
  });

  test('shows circle and letter loading states, then a fact-backed draft', async ({
    page,
  }, testInfo) => {
    const state = createRouteState('slow', 'slow');
    await installLetterMocks(page, state);
    await openLetter(page);
    await expect(page.getByText('Загружаем круги связей…')).toBeVisible();
    await captureState(page, testInfo, 'connections-loading');
    await releaseConnections(state);
    await expect(page.getByText('Письмо готовится по профилю и вакансии…')).toBeVisible();
    await captureState(page, testInfo, 'pitch-loading');
    await releasePitch(state);
    await waitForLetter(page);
    await expect(page.getByText(/длина подобрана под канал/iu)).toBeVisible();
    await captureState(page, testInfo, 'high-facts');
  });

  test('selects circle recipients and approves an unsent snapshot over all workplaces', async ({
    page,
  }, testInfo) => {
    // Одобрение в макете датировано 10.10.2026, а «Отклики» по умолчанию показывают 30 дней:
    // без фиксированных часов тест ломается с 09.11 и на main.
    await page.clock.setFixedTime(new Date('2026-10-15T09:00:00.000Z'));
    const state = createRouteState();
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    await openRecipientChoice(page);
    await expect(page.getByRole('radio')).toHaveCount(2);
    await captureState(page, testInfo, 'circle-1');
    // The picker closes on choice, so a click, not check(), selects the path.
    await page.getByRole('radio').nth(1).click();
    await expect.poll(() => state.pitchBodies.at(-1)?.recipient?.name).toBe('Анатолий Волков');
    await page.getByRole('tab', { name: /Круг 2/u }).click();
    await expect(page.locator('.career-letter-card')).toContainText('Попросить представить');
    await expect.poll(() => state.pitchBodies.at(-1)?.recipient?.name).toBe('Мария Крылова');
    await expect(page.getByRole('textbox', { name: 'Текст письма' })).toHaveValue(
      /^Мария Крылова,/u,
    );
    await openRecipientChoice(page);
    const introductionRecipients = page.locator('.career-letter-screen').getByRole('radio');
    await introductionRecipients.nth(1).click();
    await expect.poll(() => state.pitchBodies.at(-1)?.recipient?.name).toBe('Анатолий Волков');
    await expect(page.getByRole('textbox', { name: 'Текст письма' })).toHaveValue(
      /^Анатолий Волков,/u,
    );
    await captureState(page, testInfo, 'circle-2');
    await page.getByRole('tab', { name: /Круг 3/u }).click();
    await expect(page.locator('.career-letter-card')).toContainText('Холодный отклик');
    await captureState(page, testInfo, 'circle-3');
    await reviewWithConsultant(page);
    // B618: мест работы на выбор нет, запрос письма ничего не снимает с профиля.
    await expect(page.locator('.career-letter-screen').getByRole('checkbox')).toHaveCount(0);
    await expect(page.locator('.career-letter-screen')).not.toContainText('Места работы в письме');
    expect(state.pitchBodies.every((body) => !('excludedEvidenceIds' in body))).toBe(true);
    await page
      .getByRole('textbox', { name: 'Текст письма' })
      .fill('Кандидат одобрил этот снимок письма.');
    await expect(resumeRow(page)).toContainText(
      'Резюме под вакансию прикрепится при одобрении письма',
    );
    await page.getByRole('button', { name: 'Одобрить письмо' }).click();
    await expect(page.getByRole('status')).toContainText('Ничего не отправлено.');
    await expect(page.locator('.career-letter-approved')).toContainText('10.10.2026');
    await expect(resumeRow(page)).toContainText('Снимок от 02.10, мастер-резюме не менялось');
    await expect(resumeRow(page)).not.toContainText('не прикреплено');
    await captureState(page, testInfo, 'approved');
    expect(state.approvedBody).toMatchObject({
      circle: 3,
      body: 'Кандидат одобрил этот снимок письма.',
      includedWorkplaceIds: [WORKPLACE_ID],
      usedEvidenceIds: [FACT_ID],
    });
    expect(state.sendAttempts).toEqual([]);
    await page.getByRole('button', { name: 'Отклики', exact: true }).last().click();
    await expect(page.getByRole('main')).toContainText('Business Information Architect');
    await expect(page.getByRole('main')).toContainText('Genetec');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('button[aria-label="Отклики"]:visible').first().click();
    await expect(page.getByRole('main')).toContainText('Business Information Architect');
  });

  test('B601 the whole model chain refused: an error and a retry instead of a template letter', async ({
    page,
  }, testInfo) => {
    const state = createRouteState('rich', 'chain-failed');
    await installLetterMocks(page, state);
    await openLetter(page);
    const error = page.locator('.career-letter-error');
    await expect(error).toContainText('Не удалось подготовить письмо. Попробуйте ещё раз.');
    await expect(page.getByRole('main')).not.toContainText(
      /deepseek|glm|gemini|openrouter|vertex|модел/iu,
    );
    await expect(error).toBeInViewport();
    await expect(page.getByRole('textbox', { name: 'Текст письма' })).toHaveCount(0);
    const approve = page.getByRole('button', { name: 'Одобрить письмо' }).first();
    if (await approve.isVisible()) await expect(approve).toBeDisabled();
    await captureState(page, testInfo, 'letter-chain-failed');
    await page.screenshot({
      path: join(EVIDENCE_DIR, `${testInfo.project.name}-letter-chain-failed-full.png`),
      fullPage: true,
      animations: 'disabled',
    });
    const asked = state.pitchBodies.length;
    state.pitchMode = 'rich';
    await error.getByRole('button', { name: 'Повторить' }).click();
    await waitForLetter(page);
    expect(state.pitchBodies.length).toBe(asked + 1);
    await expect(page.locator('.career-letter-error')).toHaveCount(0);
  });

  test('recovers from generation errors, hides requirement notes and keeps the few-facts note', async ({
    page,
  }, testInfo) => {
    const state = createRouteState('rich', 'error');
    await installLetterMocks(page, state);
    await openLetter(page);
    await expect(page.locator('.career-letter-error')).toContainText(
      'Не удалось подготовить письмо.',
    );
    await captureState(page, testInfo, 'pitch-error');
    state.pitchMode = 'rich';
    await page.locator('.career-letter-error').getByRole('button', { name: 'Повторить' }).click();
    await waitForLetter(page);
    state.pitchMode = 'english';
    await page.getByLabel('Язык').selectOption('en');
    await waitForLetter(page);
    // B623: непроверенные требования вакансии под письмом не показываются — действия у них нет.
    await expect(page.locator('.career-letter-requirements')).toHaveCount(0);
    await expect(page.locator('.career-letter-notes')).toHaveCount(0);
    await captureState(page, testInfo, 'english-partial');

    const preservedText = 'Кандидатская правка, которую нужно сохранить при ошибке.';
    await page.getByRole('textbox', { name: 'Текст письма' }).fill(preservedText);
    state.pitchMode = 'error';
    await page.getByLabel('Тон').selectOption('technical');
    await expect(page.locator('.career-letter-error')).toContainText(
      'Не удалось подготовить письмо.',
    );
    await expect(page.getByRole('textbox', { name: 'Текст письма' })).toHaveValue(preservedText);
    await captureState(page, testInfo, 'pitch-error-with-draft');

    state.pitchMode = 'few';
    await page.locator('.career-letter-error').getByRole('button', { name: 'Повторить' }).click();
    await waitForLetter(page);
    await expect(
      page.getByText(
        'The profile has too few confirmed facts: the letter adds no achievements without a source.',
        { exact: true },
      ),
    ).toBeVisible();
    await captureState(page, testInfo, 'few-facts');
  });

  test('shows no-acquaintance state and opens the contact action', async ({ page }, testInfo) => {
    const state = createRouteState('none', 'rich');
    await installLetterMocks(page, state);
    await openLetter(page);
    await expect(page.locator('.career-letter-circle-empty')).toContainText(
      'В импортированном списке знакомых не найдено.',
    );
    await captureState(page, testInfo, 'no-acquaintances');
    await page.getByRole('button', { name: 'Добавить контакт' }).click();
    const contactDialog = page.getByRole('dialog', { name: 'Контакты' });
    await expect(contactDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(contactDialog).toBeHidden();
    await showIntroductionPaths(page);
    await captureState(page, testInfo, 'circle-2-no-direct-contact');
    await page.getByRole('button', { name: 'Назад к вакансиям' }).click();
    await expect(page.locator('.vacancies-screen')).toBeVisible();
  });

  test('creates, reloads, edits and deletes a manual contact and refreshes its direct path', async ({
    page,
  }, testInfo) => {
    const state = createRouteState('none', 'rich');
    await installLetterMocks(page, state);
    await openLetter(page);
    await expect(page.locator('.career-letter-circle-empty')).toContainText(
      'В импортированном списке знакомых не найдено.',
    );
    await page.getByRole('button', { name: 'Добавить контакт' }).click();

    let dialog = page.getByRole('dialog', { name: 'Контакты' });
    await expect(dialog).toBeVisible();
    await captureState(page, testInfo, 'contact-manager');
    await dialog.getByLabel('Имя').fill('Елена Мельникова');
    await dialog.getByLabel('Компания').fill('Genetec');
    await dialog.getByLabel('Роль').fill('Продакт-менеджер');
    await dialog.getByLabel('Как вы знакомы').fill('Работали вместе в одной команде');
    await dialog.getByRole('button', { name: 'Сохранить контакт' }).click();
    await expect(dialog.getByRole('status')).toContainText('Контакт сохранён.');
    await expect(page.getByRole('button', { name: 'Изменить', exact: true })).toHaveCount(0);
    await expect(page.locator('.career-letter-card')).toContainText('Елена Мельникова');
    await dialog.getByRole('button', { name: 'Закрыть контакты' }).click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await openLetter(page);
    await page.getByRole('button', { name: 'Управлять контактами' }).click();
    dialog = page.getByRole('dialog', { name: 'Контакты' });
    const contact = dialog.getByRole('listitem').filter({ hasText: 'Елена Мельникова' });
    await expect(contact).toBeVisible();
    await contact.getByRole('button', { name: 'Изменить контакт Елена Мельникова' }).click();
    await dialog.getByLabel('Имя').fill('Елена Сергеева');
    await dialog.getByRole('button', { name: 'Сохранить контакт' }).click();
    await expect(dialog.getByRole('status')).toContainText('Контакт сохранён.');
    const editedContact = dialog.getByRole('listitem').filter({ hasText: 'Елена Сергеева' });
    await expect(editedContact).toBeVisible();
    await editedContact.getByRole('button', { name: 'Удалить контакт Елена Сергеева' }).click();
    await editedContact.getByRole('button', { name: 'Удалить контакт', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Контакт удалён.');
    await expect(dialog.getByRole('listitem')).toHaveCount(0);
    await expect(state.manualContacts).toHaveLength(0);
  });

  test('shows connection error and retries the circle request', async ({ page }, testInfo) => {
    const state = createRouteState('error', 'rich');
    await installLetterMocks(page, state);
    await openLetter(page);
    await expect(page.locator('.career-letter-error')).toContainText('Не удалось загрузить пути.');
    await captureState(page, testInfo, 'connections-error');
    state.connectionMode = 'rich';
    await page.locator('.career-letter-error').getByRole('button', { name: 'Повторить' }).click();
    await waitForLetter(page);
    await expect(page.getByRole('tab', { name: /Круг 1/u })).toBeVisible();
  });

  test('shows vacancy details, accessible circle tabs and an honest cold outreach state', async ({
    page,
  }, testInfo) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    await page.addInitScript(() => {
      const state = window as Window & { __openedUrls?: string[] };
      state.__openedUrls = [];
      window.open = ((url: string | URL) => {
        state.__openedUrls?.push(String(url));
        return null;
      }) as typeof window.open;
    });
    await openLetter(page);
    await waitForLetter(page);

    await page.getByRole('button', { name: 'Открыть вакансию' }).click();
    const openedUrls = await page.evaluate(
      () => (window as Window & { __openedUrls?: string[] }).__openedUrls ?? [],
    );
    expect(openedUrls).toHaveLength(1);
    expect(new URL(openedUrls[0]!).protocol).toMatch(/^https?:$/u);

    const details = page.locator('.career-letter-vacancy details');
    await expect(details).toHaveCount(1);
    await details.locator('summary').click();
    await expect(details.locator('p')).not.toBeEmpty();

    const tabs = page.getByRole('tablist', { name: 'Круг связей' });
    await expect(tabs.getByRole('tab')).toHaveCount(3);
    const circleOne = tabs.getByRole('tab', { name: /Круг 1/u });
    await circleOne.focus();
    await page.keyboard.press('ArrowRight');
    const circleTwo = tabs.getByRole('tab', { name: /Круг 2/u });
    await expect(circleTwo).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.career-letter-card')).toContainText('Попросить представить');
    await expect.poll(() => state.pitchBodies.at(-1)?.recipient?.name).toBe('Мария Крылова');
    await circleTwo.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: /Круг 3/u })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const delivery = page.getByRole('group', { name: 'Куда и что отправим' });
    await expect(delivery).toContainText('Резюме под вакансию прикрепится при одобрении письма');
    await expect(delivery.getByRole('button', { name: 'Изменить' })).toHaveCount(0);
    await captureState(page, testInfo, 'cold-outreach-availability');
  });

  test('B629: «Откликнуться» opens the cold letter, the platform comes after approval', async ({
    page,
  }, testInfo) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    const marks: { clusterId: string; status: string }[] = [];
    await page.route('**/api/v1/candidate/vacancy-applications', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as { clusterId: string; status: string };
      marks.push(body);
      return route.fulfill({
        json: {
          data: {
            ...body,
            openedAt: '2026-10-10T12:00:00.000Z',
            appliedAt: '2026-10-10T12:00:00.000Z',
            confirmedBy: 'candidate',
          },
        },
      });
    });
    await page.addInitScript(() => {
      const opened = window as Window & { __openedUrls?: string[] };
      opened.__openedUrls = [];
      window.open = ((url: string | URL) => {
        opened.__openedUrls?.push(String(url));
        return null;
      }) as typeof window.open;
    });
    const openedUrls = () =>
      page.evaluate(() => (window as Window & { __openedUrls?: string[] }).__openedUrls ?? []);
    await page.goto('/app', { waitUntil: 'domcontentloaded' });
    await page.locator('button[aria-label="Вакансии"]:visible').first().click();
    const firstItem = page.locator('.vac-list-item').first();
    await expect(firstItem).toBeVisible({ timeout: 15_000 });
    const row = firstItem.locator('.vacancies-screen-row-trigger');
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
    const opened = page.locator('.vacancy-push, .vacancies-screen-detail-actions').first();
    await opened.getByRole('button', { name: 'Откликнуться' }).click();

    await expect(
      page.getByRole('heading', { name: 'Как откликнуться: три круга связей' }),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: /Круг 3/u })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await openedUrls()).toEqual([]);
    await waitForLetter(page);
    await expect(
      page.getByRole('button', { name: 'Скопировать письмо и открыть площадку' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Одобрить письмо' }).click();
    await expect(page.locator('.career-letter-approved')).toBeVisible();
    expect(marks).toEqual([]);

    await page.getByRole('button', { name: 'Скопировать письмо и открыть площадку' }).click();
    expect(await openedUrls()).toHaveLength(1);
    await expect(page.locator('.career-letter-actions')).toContainText(/скопир/iu);
    await captureState(page, testInfo, 'b629-approved-platform');
    await page.getByRole('button', { name: 'Отметить отправленным' }).click();
    await expect.poll(() => marks.at(-1)?.status).toBe('applied');
    await expect(page.locator('.career-letter-actions')).toContainText('Отклик отправлен:');
  });

  test('offers a real consultant route when the profile has too few facts', async ({ page }) => {
    const state = createRouteState('rich', 'few');
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    await expect(
      page.getByText(
        'В профиле мало подтверждённых фактов: письмо не добавляет достижения без источника.',
        { exact: true },
      ),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Собрать факты с консультантом' }).click();
    const panel = page.locator('.career-expert-panel');
    await expect(panel).toBeVisible();
    await expect(panel.locator('header small')).toContainText('Профиль');
  });

  test('B601: without work experience the row says the response goes without a resume', async ({
    page,
  }, testInfo) => {
    const state = { ...createRouteState(), resumeAvailable: false };
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    const row = resumeRow(page);
    const text = 'В профиле нет опыта работы: отклик уйдёт без резюме, письмо об этом не упоминает';
    await expect(row).toContainText(text);
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-no-experience-draft');
    await page.getByRole('button', { name: 'Одобрить письмо' }).click();
    await expect(page.getByRole('status')).toContainText('Ничего не отправлено.');
    await expect(row).toContainText(text);
    expect(state.approvedBody).toMatchObject({ resumeAvailable: false });
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-no-experience-approved');
    expect(state.sendAttempts).toEqual([]);
  });

  test('B601: Free attaches the general resume', async ({ page }, testInfo) => {
    const state: LetterRouteState = { ...createRouteState(), resumeKind: 'master' };
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    const row = page.locator('.career-letter-dest-row').filter({ hasText: 'Общее резюме' });
    await expect(row).toContainText('Общее резюме прикрепится при одобрении письма');
    await expect(row.locator('b, strong, h4').first()).toHaveText('Резюме');
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-free-draft');
    await page.getByRole('button', { name: 'Одобрить письмо' }).click();
    await expect(page.getByRole('status')).toContainText('Ничего не отправлено.');
    await expect(row).toContainText('Общее резюме, снимок от 02.10');
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-free-approved');
  });

  test('B601: a failed resume snapshot blocks approval until it is prepared', async ({
    page,
  }, testInfo) => {
    const state: LetterRouteState = { ...createRouteState(), snapshotFailure: 'once' };
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    const approve = page.getByRole('button', { name: 'Одобрить письмо' });
    await approve.click();
    const row = resumeRow(page);
    await expect(row).toContainText(
      'Не удалось подготовить резюме. Подготовьте его, чтобы одобрить письмо',
    );
    await expect(approve).toBeDisabled();
    await expect(page.locator('.career-letter-approved')).toHaveCount(0);
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-snapshot-failed');
    await row.getByRole('button', { name: 'Подготовить резюме' }).click();
    await expect(approve).toBeEnabled();
    expect(state.prepareCalls).toBe(1);
    await approve.click();
    await expect(page.getByRole('status')).toContainText('Ничего не отправлено.');
    await expect(row).toContainText('Снимок от 02.10, мастер-резюме не менялось');
  });

  test('B601: when the retry fails too, the general resume can be attached', async ({
    page,
  }, testInfo) => {
    const state: LetterRouteState = {
      ...createRouteState(),
      snapshotFailure: 'always',
      generalResume: { documentId: 'document-own-cv', fileName: 'cv.pdf' },
    };
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    await page.getByRole('button', { name: 'Одобрить письмо' }).click();
    const row = resumeRow(page);
    await row.getByRole('button', { name: 'Подготовить резюме' }).click();
    await expect(row).toContainText('Можно приложить ваше общее резюме „cv.pdf“');
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-offer-general');
    await row.getByRole('button', { name: 'Приложить общее резюме' }).click();
    await expect(page.getByRole('status')).toContainText('Ничего не отправлено.');
    expect(state.approvedBody).toMatchObject({ generalResumeId: 'document-own-cv' });
    const attached = page.locator('.career-letter-dest-row').filter({ hasText: 'Общее резюме' });
    await expect(attached).toContainText('Общее резюме, снимок от 02.10');
    expect(state.sendAttempts).toEqual([]);
  });

  test('B601: with a resume the row names the attached snapshot', async ({ page }, testInfo) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    const row = resumeRow(page);
    await expect(row).toContainText('Резюме под вакансию прикрепится при одобрении письма');
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-attach-draft');
    await page.getByRole('button', { name: 'Одобрить письмо' }).click();
    await expect(page.getByRole('status')).toContainText('Ничего не отправлено.');
    await expect(row).toContainText('Снимок от 02.10, мастер-резюме не менялось');
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await captureState(page, testInfo, 'resume-attached');
  });

  test('opens the resume over the letter by pressing the whole row at 390', async ({ page }) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    await page.setViewportSize({ width: 390, height: 844 });

    const row = page.locator('.career-letter-dest-row').filter({ hasText: 'Резюме под вакансию' });
    // В центр окна: иначе на других шрифтах строка уходит под закреплённую кнопку «Одобрить».
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const box = await row.boundingBox();
    if (!box) throw new Error('Строка резюме не на экране');
    const point = { x: box.x + 80, y: box.y + box.height / 2 };
    await expect
      .poll(() =>
        page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className ?? '', point),
      )
      .toContain('career-letter-dest-open');
    // Нажатие по тексту строки, не по кнопке: нажать и отпустить должно быть в одном слое.
    await page.mouse.click(point.x, point.y);

    // B631: the resume opens in a panel over the letter; the letter stays where it was.
    await expect(page.getByRole('dialog', { name: 'Резюме под вакансию' })).toBeVisible();
    await expect(page.locator('.career-letter-screen')).toHaveCount(1);
  });

  test('keeps the screen within 280px and primary interaction targets at 44px', async ({
    page,
  }) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    await openLetter(page);
    await waitForLetter(page);
    await page.setViewportSize({ width: 280, height: 840 });

    const circleOne = page.getByRole('tab', { name: /Круг 1/u });
    await circleOne.focus();
    await circleOne.press('ArrowRight');
    const circleTwo = page.getByRole('tab', { name: /Круг 2/u });
    await expect(circleTwo).toHaveAttribute('aria-selected', 'true');
    await expect
      .poll(() => circleTwo.evaluate((tab) => getComputedStyle(tab).outlineStyle))
      .toBe('solid');

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(280);
    const dimensions = await page
      .locator(
        '.career-letter-screen .career-letter-circle-tab, .career-letter-screen button, .career-letter-screen select, .career-letter-screen textarea, .career-letter-path-option',
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        }),
      );
    expect(dimensions.length).toBeGreaterThan(0);
    // Д10: (i) при 390 заменены подписью и не рисуются (display: none, размер 0).
    const shown = dimensions.filter(({ width, height }) => width > 0 || height > 0);
    expect(shown.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);
  });
});

/** B631: the targeted resume version the letter opens in its side panel. */
async function installResumeVersionRoute(page: Page): Promise<void> {
  const value = (text: string) => ({ value: text });
  await page.route('**/api/v1/candidate/resume/versions/*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const document = {
      contact: { fullName: 'Андрей Лебедев', links: [] },
      targetRole: 'Head of Platform',
      about: '',
      experience: [
        {
          title: value('Head of Engineering'),
          employer: value('Финтех Лаб'),
          startDate: value('2021-03'),
          current: { value: true },
          description: value('Платформа для 40 команд, выпуск раз в день.'),
          bullets: [],
        },
      ],
      skills: [],
      education: [],
      languages: [],
      courses: [],
      projects: [],
    };
    return route.fulfill({
      json: {
        data: {
          version: {
            id: TARGETED_VERSION_ID,
            title: 'Head of Platform',
            requirements: [],
            status: 'approved',
            revision: 1,
            sourceMasterRevision: 'mock-master-1',
            createdAt: '2026-11-10T00:00:00.000Z',
            updatedAt: '2026-11-10T00:00:00.000Z',
            snapshot: {
              document,
              missingRequirements: [],
              requirements: [],
              matchedRequirements: [],
            },
          },
          currentMasterRevision: 'mock-master-1',
        },
      },
    });
  });
}

test.describe('B631 — новичок откликается с письмом и резюме от раскрытой карточки', () => {
  test('без прокрутки до «Откликнуться», резюме поверх письма, отклик с письмом и резюме', async ({
    page,
  }, testInfo) => {
    const state = createRouteState();
    await installLetterMocks(page, state);
    await installResumeVersionRoute(page);
    const marks: { clusterId: string; status: string }[] = [];
    await page.route('**/api/v1/candidate/vacancy-applications', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as { clusterId: string; status: string };
      marks.push(body);
      return route.fulfill({
        json: {
          data: {
            ...body,
            openedAt: '2026-11-10T12:00:00.000Z',
            appliedAt: '2026-11-10T12:00:00.000Z',
            confirmedBy: 'candidate',
          },
        },
      });
    });
    await page.addInitScript(() => {
      window.open = (() => null) as typeof window.open;
    });
    await page.goto('/app', { waitUntil: 'domcontentloaded' });
    await page.locator('button[aria-label="Вакансии"]:visible').first().click();
    const firstItem = page.locator('.vac-list-item').first();
    await expect(firstItem).toBeVisible({ timeout: 15_000 });
    const row = firstItem.locator('.vacancies-screen-row-trigger');
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();

    // Счёт кликов от раскрытой карточки до отправленного отклика.
    let clicks = 0;
    const press = async (name: string) => {
      await page.getByRole('button', { name, exact: true }).first().click();
      clicks += 1;
    };
    const apply = page
      .locator('.vacancy-push, .vacancies-screen-detail-actions')
      .first()
      .getByRole('button', { name: 'Откликнуться' });
    // Находки 2: главная кнопка видна сразу, без прокрутки карточки.
    await expect(apply).toBeInViewport();
    await captureState(page, testInfo, 'b631-card-apply-in-view');
    await apply.click();
    clicks += 1;
    await waitForLetter(page);

    // Находка 5: резюме открывается поверх письма, письмо остаётся на месте.
    await resumeRow(page)
      .getByRole('button', { name: /Открыть/u })
      .click();
    clicks += 1;
    const panel = page.getByRole('dialog', { name: 'Резюме под вакансию' });
    await expect(panel).toContainText('АНДРЕЙ ЛЕБЕДЕВ');
    await expect(panel).toContainText('Финтех Лаб');
    await captureState(page, testInfo, 'b631-resume-over-letter');
    await press('Вернуться к письму');
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Текст письма' })).toHaveValue(/\S+/u);

    // Находка 6: после одобрения одна дорога — скопировать и открыть, затем отметить.
    await press('Одобрить письмо');
    await expect(page.locator('.career-letter-approved')).toBeVisible();
    const copy = page.getByRole('button', { name: 'Скопировать письмо и открыть площадку' });
    await expect(copy).toHaveClass(/career-btn-primary/u);
    await press('Скопировать письмо и открыть площадку');
    const mark = page.getByRole('button', { name: 'Отметить отправленным' });
    await expect(mark).toHaveClass(/career-btn-primary/u);
    await press('Отметить отправленным');
    await expect.poll(() => marks.at(-1)?.status).toBe('applied');
    await expect(page.locator('.career-letter-actions')).toContainText(
      'Отклик отправлен: письмо и резюме привязаны',
    );
    // Отметка идёт в ту же вакансию, к заявке которой одобрение привязало письмо и резюме.
    expect(marks.at(-1)?.clusterId).toBe(state.approvedResult?.vacancyId);
    expect(state.sendAttempts).toEqual([]);
    await captureState(page, testInfo, 'b631-sent-with-materials');
    // 1 «Откликнуться» + 2 резюме (по желанию) + «Одобрить» + «Скопировать» + «Отметить».
    expect(clicks).toBe(6);
    testInfo.annotations.push({ type: 'clicks', description: String(clicks) });
  });
});
