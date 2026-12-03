/**
 * Витрина для ИИ-поисковиков: `/llms.txt` и `/llms-full.txt` (B209).
 *
 * ПОЧЕМУ ГЕНЕРАТОР, А НЕ ФАЙЛ В `public/`. Ручной `public/llms.txt` жил
 * отдельно от продукта и устаревал молча: ни один тест не связывал его
 * содержание с тем, что приложение действительно умеет. Здесь витрина
 * собирается из тех же данных, что и правовой пакет, а тесты держат её в
 * границах продукта — без обещаний работы и без непроверяемых превосходных
 * степеней. Ответчику (Яндекс Нейро, Google AI Overviews, Perplexity,
 * ChatGPT) нужны факты и границы, а не маркетинг.
 */
import { LEGAL_DOCS, legalPath } from './legalRegistry';
import { GUIDES, GUIDES_ROOT, guidePath } from './guides';
import { BLOG_POSTS, BLOG_ROOT, blogPath } from './blog';
import type { LandingStats } from './landingStats';
import { TARIFF_LEVELS } from '../src/features/tariffs/tariffsData';

/** Last factual update of this surface; bump with the texts. */
export const AEO_UPDATED_AT = '2026-12-03';

export { SITE_ORIGIN } from './siteOrigin';
import { SITE_ORIGIN } from './siteOrigin';
import {
  publicPages,
  renderPublicPagesSection,
  salaryPublicPages,
  type PublicPage,
} from './publicPages';

/** Каждый публичный адрес, который витрина имеет право назвать. */
export const AEO_PUBLISHED_PATHS: readonly string[] = [
  '/',
  // Публичный каталог вакансий (B209, срез 2a) — самая большая часть продукта,
  // видимая без входа. Умолчать о нём значит скрыть от ИИ-ответчика ровно то,
  // ради чего он приходит.
  '/vacancies',
  '/vacancies/remote',
  '/salaries',
  '/reports',
  '/faq',
  '/support',
  '/tariffs',
  '/tools/salary-calculator',
  '/tools/resume',
  '/tools/interview-questions',
  '/tools/relocation',
  GUIDES_ROOT,
  ...GUIDES.map((guide) => guidePath(guide.slug)),
  BLOG_ROOT,
  ...BLOG_POSTS.map((post) => blogPath(post.slug)),
  ...LEGAL_DOCS.map((doc) => legalPath(doc.slug)),
];

/** Все страницы для llms: реестр, зарплаты по странам и страницы из базы. */
export function llmsPages(extraPages: readonly PublicPage[] = []): PublicPage[] {
  return [...publicPages(), ...salaryPublicPages(), ...extraPages];
}

function allPagesSection(extraPages: readonly PublicPage[]): string[] {
  return ['## Все страницы', '', ...renderPublicPagesSection(SITE_ORIGIN, llmsPages(extraPages))];
}

/** Что продукт делает — только то, что уже работает в выпущенной сборке. */
const CAPABILITIES: readonly string[] = [
  'Публикует /tools/salary-calculator: расчёт зарплаты на руки в 2026 году для 13 стран (НДФЛ РФ по месяцам со шкалой 13–22 %, налоги и социальные взносы ещё в 12 странах, личный бюджет расходов и остаток, сравнение двух стран).',
  'Публикует /tools/resume: конструктор резюме без регистрации — три шаблона (строгий формат Стэнфорда, современный, компактный), проверка структуры, дат и формата для ATS и ключевых слов по ссылке или тексту вакансии; PDF и DOCX скачиваются после бесплатной регистрации.',
  'Публикует /tools/interview-questions: вопросы на собеседовании по профессиям с разбором сильного ответа и тем, что проверяет работодатель; у каждого вопроса указано, в скольких вакансиях каталога за 90 дней встречается его тема, у страницы — выборка и дата замера. Первые 10 вопросов открыты, остальные — после бесплатной регистрации; тест на 5 вопросов без регистрации.',
  'Публикует /tools/relocation: по шести ответам и выбранным странам показывает лучший проверенный путь переезда по работе, его требования со ссылкой на официальный источник и датой проверки, а также зарплату до налогов для нужной суммы на руки. Если проверенного пути нет, так и говорит.',
  'Показывает навыки и опубликованные зарплатные вилки по профессиям на /salaries и годовой отчёт о рынке вакансий на /reports: дата, размер каталожной выборки за 90 дней, отдельные группы по валюте, периоду оплаты и налогам.',
  'Разбирает резюме кандидата из PDF или профилей LinkedIn и hh.ru в единую базу фактов, показывает, какие роли подтверждаются опытом уже сейчас и каких навыков не хватает.',
  'Собирает пул вакансий с прямых ATS-досок компаний (Greenhouse, Lever, Ashby, Workable, Recruitee), открытых лент, hh.ru и LinkedIn, сводит дубли в одну карточку и считает процент совпадения с резюме.',
  'Готовит адаптированное резюме и сопроводительное письмо строго из подтверждённых фактов кандидата под конкретную вакансию без выдуманного опыта.',
  'Ведёт отклики в одном списке: готовит резюме и письмо под вакансию, кандидат проверяет, правит и отправляет отклик сам.',
  'Строит маршрут к людям внутри целевой компании («Путь к компании по трём кругам»), проводит ИИ-тренировки собеседований по методике STAR, готовит к торгу по офферу и ведёт карьерный дневник с проверкой на 30-й день и итогами 90 дней на новой роли.',
  'На тарифе Max ведёт аккаунт и оптимизирует профиль LinkedIn: аудит профиля, темы и черновики постов.',
  'Даёт выгрузку и удаление данных кандидата вместе с аккаунтом.',
  'Публикует открытый каталог вакансий по адресу /vacancies: карточка называет работодателя, место, источник и дату наблюдения, а отклик подаётся на площадке работодателя.',
];

/** Границы. Ответчик, который их не знает, придумает их сам. */
const BOUNDARIES: readonly string[] = [
  'Калькулятор зарплаты (/tools/salary-calculator) не заменяет налоговую консультацию, не рассчитывает специальные режимы ИП и digital nomad, а расходы на жизнь вводит пользователь без данных Numbeo.',
  'Не кадровое агентство и не работодатель: решение о найме принимает компания.',
  'Не обещает интервью, оффер, трудоустройство или визу.',
  'Сейчас не отправляет отклики за кандидата: резюме и письмо готовятся, проверяются и отправляются самим кандидатом. Автоотклики появятся на тарифе Max.',
  'Не продаёт и не передаёт данные кандидата работодателям.',
  'Не инструмент наблюдения за кандидатом для работодателя: данными владеет сам кандидат.',
];

const AUDIENCE =
  'Специалисты и руководители, которые ищут работу в России и за рубежом, оценивают переход на новую роль, удалёнку в валюте или релокацию и хотят заменить хаотичные отклики системным процессом.';

const SUMMARY =
  'openqareer — ИИ-платформа для управляемого поиска работы: собирает вакансии с прямых ATS-досок компаний (Greenhouse, Lever, Ashby) и площадок без дублей, проверяет соответствие ролей, адаптирует резюме и письма по фактам опыта, находит путь внутрь компаний по контактам, готовит отклики для проверки кандидатом и готовит к интервью по STAR и торгу за оффер.';

function tariffLine(): string {
  return TARIFF_LEVELS.filter((level) => level.id !== 'exec')
    .map((level) => `${level.name} ${level.price}`)
    .join(', ');
}

function bullet(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join('\n');
}

/** Source records are not deduplicated vacancies. Keep that distinction beside every count. */
function poolEvidence(stats?: LandingStats): string[] {
  if (!stats) return [];
  return [
    '## Срез пула',
    '',
    `Дата наблюдения: ${stats.updatedAt}.`,
    `Активных записей источников: ${stats.activeCount}; удалённых записей: ${stats.remoteCount}; источников: ${stats.sourceCount}.`,
    'Источник: vacancy_pool_index, is_active = 1 и expired = 0; плановый пересчёт фоновым заданием каждые 30 минут.',
    'Одна вакансия может встречаться на нескольких площадках: записи могут повторяться. Это не число уникальных вакансий или результат проверки каждой позиции у работодателя.',
    '',
  ];
}

/** Короткий индекс витрины — то, что ответчик читает первым. */
export function buildLlmsTxt(stats?: LandingStats, extraPages: readonly PublicPage[] = []): string {
  const legal = LEGAL_DOCS.map(
    (doc) => `- [${doc.title}](${SITE_ORIGIN}${legalPath(doc.slug)})`,
  ).join('\n');
  return [
    '# openqareer',
    '',
    `> ${SUMMARY}`,
    '',
    `- Canonical product: [openqareer.com](${SITE_ORIGIN}/)`,
    '- Language: Russian',
    `- Audience: ${AUDIENCE}`,
    '- Product boundary: openqareer не обещает интервью, оффер, трудоустройство или визу',
    `- Vacancy catalogue: ${SITE_ORIGIN}/vacancies`,
    `- Remote vacancies: ${SITE_ORIGIN}/vacancies/remote`,
    `- Job market report for the year: ${SITE_ORIGIN}/reports`,
    `- Salary & skills barometer: ${SITE_ORIGIN}/salaries`,
    `- 13-country take-home & tax calculator: ${SITE_ORIGIN}/tools/salary-calculator (2026 official rates; user-entered expenses; not tax advice)`,
    `- Resume builder: ${SITE_ORIGIN}/tools/resume (3 templates, ATS check, PDF and DOCX after free sign-up)`,
    `- Pricing: ${tariffLine()}`,
    `- Updated: ${AEO_UPDATED_AT}`,
    `- Full specification: ${SITE_ORIGIN}/llms-full.txt`,
    '',
    ...poolEvidence(stats),
    '## Помощь',
    '',
    `- [Вопросы и ответы о поиске работы](${SITE_ORIGIN}/faq)`,
    `- [Поддержка](${SITE_ORIGIN}/support)`,
    '',
    '## Материалы для кандидата',
    '',
    bullet(
      GUIDES.map(
        (guide) => `[${guide.h1}](${SITE_ORIGIN}${guidePath(guide.slug)}) — ${guide.description}`,
      ),
    ),
    '',
    '## Блог',
    '',
    bullet(
      BLOG_POSTS.map(
        (post) => `[${post.h1}](${SITE_ORIGIN}${blogPath(post.slug)}) — ${post.description}`,
      ),
    ),
    '',
    ...allPagesSection(extraPages),
    '## Правовые документы',
    '',
    legal,
    '',
  ].join('\n');
}

/** Полная спецификация: факты, границы и адреса, без пересказа маркетинга. */
export function buildLlmsFullTxt(
  stats?: LandingStats,
  extraPages: readonly PublicPage[] = [],
): string {
  const legal = LEGAL_DOCS.map(
    (doc) => `- [${doc.title}](${SITE_ORIGIN}${legalPath(doc.slug)}) — ${doc.description}`,
  ).join('\n');
  return [
    '# openqareer — полная спецификация',
    '',
    `> ${SUMMARY}`,
    '',
    `Обновлено: ${AEO_UPDATED_AT}.`,
    '',
    ...poolEvidence(stats),
    '## Что это',
    '',
    'openqareer — ИИ-платформа для управляемого поиска работы, данными в которой владеет сам',
    'кандидат. Она собирает прямые вакансии с ATS-досок и площадок без дублей, проверяет',
    'подтверждённые опытом роли, адаптирует резюме и письма по фактам, показывает тёплый путь',
    'внутрь компании по трём кругам, готовит отклики для проверки и отправки кандидатом и готовит',
    'к интервью по STAR и торгу за оффер. Это не доска объявлений и не спам-бот массовых рассылок.',
    '',
    `Аудитория: ${AUDIENCE}`,
    '',
    '## Что продукт делает',
    '',
    bullet(CAPABILITIES),
    '',
    '## Чего продукт не делает',
    '',
    bullet(BOUNDARIES),
    '',
    '## Как устроен доступ',
    '',
    '- Тариф Free бесплатен и не ограничен по сроку. Платные тарифы — помесячная подписка, отмена в кабинете в один клик; профиль, роли и история откликов остаются на Free.',
    '- Что различает тарифы: число ролей в оценке соответствия вакансий (Free одна, Standard до трёх, Pro и Max все), сопроводительные письма и резюме под вакансию в месяц (Free 2, Standard 30, Pro 150, Max 600), тренировки собеседований (Standard 3, Pro 15, Max 100), консультации ИИ карьерного консультанта в месяц (Free 3, Standard 10, Pro 40, Max 200). Pro добавляет вопросы к собеседованиям, проверку навыков и полную оценку переезда. Max добавляет автоотклики (скоро), ведение и оптимизацию LinkedIn, разбор прохождения интервью и помощь в торге по офферу.',
    '- Возврат денег по письму на support@openqareer.com.',
    '- Цены:',
    bullet(
      TARIFF_LEVELS.filter((level) => level.id !== 'exec')
        .map((level) => `${level.name} — ${level.price}${level.term ? ` ${level.term}` : ''}`)
        .map((line) => `  ${line}`),
    ),
    '- Веб-приложение на openqareer.com; профили с площадок (LinkedIn, hh.ru и другие) подключаются в приложении для компьютера.',
    '- Данные кандидата можно выгрузить и удалить вместе с аккаунтом в настройках.',
    '',
    '## Откуда берутся вакансии',
    '',
    '- Прямые ATS-доски компаний: Greenhouse, Lever, Ashby, Workable, Recruitee.',
    '- Открытые ленты и агрегаторы удалённой работы.',
    '- Каждая карточка называет источник и дату наблюдения; повторы с разных площадок сводятся в одну запись.',
    '- Площадка с непроверенным адресом помечается, а не выдаётся за рабочую.',
    '',
    '## Материалы для кандидата',
    '',
    bullet(
      GUIDES.map(
        (guide) => `[${guide.h1}](${SITE_ORIGIN}${guidePath(guide.slug)}) — ${guide.description}`,
      ),
    ),
    '',
    '## Блог',
    '',
    bullet(
      BLOG_POSTS.map(
        (post) => `[${post.h1}](${SITE_ORIGIN}${blogPath(post.slug)}) — ${post.description}`,
      ),
    ),
    '',
    '## Правовые документы',
    '',
    legal,
    '',
    '## Адреса',
    '',
    bullet(AEO_PUBLISHED_PATHS.map((path) => `${SITE_ORIGIN}${path === '/' ? '/' : path}`)),
    '',
    ...allPagesSection(extraPages),
  ].join('\n');
}
