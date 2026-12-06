/**
 * HTML публичного каталога вакансий (B209, срез 2).
 *
 * ПОЧЕМУ ОТДЕЛЬНЫЙ ДОКУМЕНТ, А НЕ ЭКРАН ПРИЛОЖЕНИЯ. Пул меняется каждый час —
 * предрендерить тысячи страниц на сборке нельзя. А если на такую страницу
 * смонтируется бандл, React заменит серверную разметку тем, что роутер отдаёт
 * на незнакомый путь: краулер увидел бы вакансию, человек — главную. Поэтому
 * каталог — документ: своя разметка, общая таблица стилей, никакого бандла.
 *
 * ПОЧЕМУ ЭКРАНИРОВАНИЕ ЗДЕСЬ ГЛАВНОЕ. Названия, работодатели и описания
 * приходят с чужих площадок и никем не проверены. Незакрытая кавычка в
 * названии вакансии — чужой скрипт на нашем домене, поэтому весь внешний текст
 * идёт только через `escapeHtml`, а микроразметка — ещё и через экранирование
 * закрывающего тега.
 */
import { vacancySourceDisplayName } from '../../shared/vacancySourceLabel';
import { SITE_ORIGIN } from '../../shared/aeoSurface';
import { CATALOG_ROOT } from '../../shared/vacancyCatalogRoutes';
import { employerLabel } from '../../shared/employerLabel';
import { publicEmployerName } from '../../shared/privateEmployer';
import type {
  CatalogEntry,
  CatalogPage,
  StructuredGraph,
  VacancyDetail,
} from './vacancyCatalogPage';
import type { CatalogFilterGroup } from './vacancyCatalogFilters';
import { escapeHtml } from './catalogHtml';
import { ruSummaryBlock } from './catalogRuSummaryHtml';
import { ogImageUrl } from '../../shared/seoHead';
import { CATALOG_STYLE } from './catalogStyle';
import { catalogChromeFooter, catalogChromeHeader } from './catalogChrome';
import { meaningfulText, plainSummary, renderDescriptionHtml } from './catalogMarkdown';
import { renderListingMain, type ListingExtras } from './catalogListingHtml';
import { formatRuDate } from './catalogCopy';
import { jobPostingMetadata } from './jobPostingMicrodata';

/**
 * ПОЧЕМУ ФАЙЛ, А НЕ ИНЛАЙН. Боевая политика безопасности — `style-src 'self'`
 * (`deploy/Caddyfile.openqareer`): инлайновый `<style>` браузер просто не
 * применит, и каталог приехал бы к читателю без вёрстки. Имя файла несёт хеш
 * содержимого, поэтому его можно отдавать неизменяемым и не бояться, что
 * следующий релиз оставит читателю старый стиль.
 *
 * Собственный стиль документа. Таблица приложения выходит пятнадцатью частями —
 * тянуть её на страницу-документ значит платить пятнадцатью запросами за
 * вёрстку, которой здесь нет. Значения токенов взяты из `src/App.css`, чтобы
 * каталог читался как тот же продукт.
 */

export { escapeHtml };

/**
 * JSON внутри `<script>` закрывается не кавычкой, а строкой `</script>` в
 * данных, поэтому экранируется именно она.
 */
function jsonLdScript(graph: StructuredGraph): string {
  const json = JSON.stringify(graph).replace(/</gu, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}

/** Устойчивое имя файла стиля: меняется вместе с содержимым. */
function styleFingerprint(): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < CATALOG_STYLE.length; index += 1) {
    hash ^= CATALOG_STYLE.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export const CATALOG_STYLESHEET_PATH = `/assets/catalog-${styleFingerprint()}.css`;

export { CATALOG_STYLE };

/** og/twitter title without the site suffix: og:site_name already names it. */
function shareTitle(title: string): string {
  return title.replace(/\s+[·|]\s+openqareer$/u, '');
}

function canonicalLink(path: string): string {
  return `<link rel="canonical" href="${SITE_ORIGIN}${escapeHtml(path)}">`;
}

/** B615: without our Russian summary the employer's own text is the page's content. */
function contentLanguageOf(detail: VacancyDetail): string | undefined {
  return !detail.ruSummary && detail.language && detail.language !== 'ru'
    ? detail.language
    : undefined;
}

function head(options: {
  title: string;
  description: string;
  canonicalPath: string;
  jsonLd: StructuredGraph;
  noindex?: boolean;
  /** B615: a cursor page is noindex; a canonical to page 1 beside it mixes signals. */
  omitCanonical?: boolean;
  /** B615: og:locale follows the vacancy text when no Russian summary leads the page. */
  ogLocale?: string;
  previousPath?: string;
  nextPath?: string;
  ogType?: 'website' | 'article';
}): string {
  return [
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta name="theme-color" content="#f9fafc">',
    `<title>${escapeHtml(options.title)}</title>`,
    `<meta name="description" content="${escapeHtml(options.description)}">`,
    options.omitCanonical ? '' : canonicalLink(options.canonicalPath),
    options.noindex ? '<meta name="robots" content="noindex, follow">' : '',
    options.previousPath
      ? `<link rel="prev" href="${SITE_ORIGIN}${escapeHtml(options.previousPath)}">`
      : '',
    options.nextPath
      ? `<link rel="next" href="${SITE_ORIGIN}${escapeHtml(options.nextPath)}">`
      : '',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    // B574: before the header paints; marks a signed-in visitor on <html>.
    '<script src="/assets/oq-auth-2.js"></script>',
    `<meta property="og:type" content="${options.ogType ?? 'website'}">`,
    `<meta property="og:image" content="${ogImageUrl('vacancies')}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:locale" content="${options.ogLocale ?? 'ru_RU'}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtml(shareTitle(options.title))}">`,
    `<meta name="twitter:description" content="${escapeHtml(options.description)}">`,
    `<meta name="twitter:image" content="${ogImageUrl('vacancies')}">`,
    '<meta property="og:site_name" content="openqareer">',
    `<meta property="og:title" content="${escapeHtml(shareTitle(options.title))}">`,
    `<meta property="og:description" content="${escapeHtml(options.description)}">`,
    `<meta property="og:url" content="${SITE_ORIGIN}${escapeHtml(options.canonicalPath)}">`,
    `<link rel="stylesheet" href="${CATALOG_STYLESHEET_PATH}">`,
    jsonLdScript(options.jsonLd),
    '<script src="/assets/oq-analytics-3.js" defer></script>',
    '<script src="/assets/oq-chrome-2.js" defer></script>',
    '<script src="/assets/oq-vacancy-search-1.js" defer></script>',
  ]
    .filter(Boolean)
    .join('');
}

function shell(headHtml: string, bodyHtml: string): string {
  return `<!doctype html><html lang="ru"><head>${headHtml}</head><body><div class="ps"><a class="ps-skip" href="#main">К содержимому</a>${bodyHtml}</div></body></html>`;
}

function siteHeader(): string {
  return catalogChromeHeader();
}

function siteFooter(): string {
  return catalogChromeFooter();
}

const CTA_BOX =
  '<div class="cat-box"><h2>В кабинете вакансий больше</h2>' +
  '<p>Здесь открыта часть пула. После регистрации — все вакансии openqareer, включая те, ' +
  'которых нет в открытом каталоге, с процентом совпадения с вашим резюме. openqareer ' +
  'проверит резюме на ATS и подготовит отклик, который вы одобрите.</p>' +
  '<a class="ps-btn is-primary" href="/signup">Загрузить резюме бесплатно</a></div>';

const formatDate = formatRuDate;

function descriptionBlock(
  markdown: string,
  summary: string,
  structured = false,
  language?: string,
): string {
  const html = renderDescriptionHtml(markdown) || renderDescriptionHtml(summary);
  // The page chrome is Russian (`<html lang="ru">`); the employer's text keeps its own language.
  const property =
    (structured ? ' itemprop="description"' : '') + (language ? ` lang="${language}"` : '');
  // Microdata text values must keep word boundaries between paragraphs/list items.
  const content = structured ? html.replace(/<\/(p|h2|li)>/gu, '</$1>\n') : html;
  return html
    ? `<div class="cat-body"${property}>${content}</div>`
    : '<div class="cat-body"><p>Источник не передал полный текст. Условия и требования — на сайте работодателя, кнопка «Открыть у работодателя».</p></div>';
}

function crumbs(trail: readonly { readonly label: string; readonly path: string }[]): string {
  if (trail.length === 0) return '';
  const links = [{ label: 'openqareer', path: '/' }, ...trail]
    .map((item) => `<a href="${escapeHtml(item.path)}">${escapeHtml(item.label)}</a>`)
    .join(' / ');
  return `<nav class="ps-crumbs" aria-label="Навигационная цепочка">${links}</nav>`;
}

function placeLabel(entry: CatalogEntry): string {
  if (entry.isRemote && !entry.location) return 'Удалённо';
  if (entry.isRemote && entry.location) return `Удалённо · ${entry.location}`;
  return entry.location ?? 'Место не указано';
}

function metaLine(entry: CatalogEntry): string {
  return (
    '<p class="cat-meta">' +
    (entry.salaryLabel ? `<span class="cat-salary">${escapeHtml(entry.salaryLabel)}</span>` : '') +
    `<span>${escapeHtml(employerLabel(publicEmployerName(entry.company)))}</span>` +
    `<span>${escapeHtml(placeLabel(entry))}</span>` +
    '</p>'
  );
}

function summaryLine(entry: CatalogEntry): string {
  const text = meaningfulText(entry.summary, entry.title);
  return text ? `<p class="cat-summary">${escapeHtml(plainSummary(text, 220))}</p>` : '';
}

function entryCard(entry: CatalogEntry): string {
  return (
    '<li class="cat-card">' +
    `<h2><a href="${escapeHtml(entry.path)}">${escapeHtml(entry.title)}</a></h2>` +
    metaLine(entry) +
    summaryLine(entry) +
    '</li>'
  );
}

/**
 * Ответ на адрес вакансии, которой в пуле больше нет.
 *
 * Читатель пришёл по ссылке и должен узнать, что произошло, а не гадать, почему
 * вместо вакансии список. Поисковику этот адрес индексировать нечего — отсюда
 * `noindex` поверх кода `410`.
 */
const GONE_COPY = {
  vacancy: {
    heading: 'Этой вакансии больше нет',
    lead:
      'Площадка сняла вакансию, а карточку без подтверждения источником мы не показываем. ' +
      'Откройте актуальные вакансии из каталога ниже или загрузите резюме: подберём похожие.',
    title: 'Вакансия снята · openqareer',
    description:
      'Эту вакансию сняли с площадки, и в каталоге её больше нет. ' +
      'Откройте актуальные вакансии и откликайтесь на сайте работодателя.',
  },
  listing: {
    heading: 'В этом разделе сейчас нет вакансий',
    lead:
      'Вакансии по этому городу или роли закрылись или ещё не появились. ' +
      'Откройте вакансии из каталога ниже или загрузите резюме: подберём похожие.',
    title: 'Раздел каталога пуст · openqareer',
    description:
      'Вакансий по этому городу или роли сейчас нет. ' +
      'Откройте актуальные вакансии каталога и откликайтесь на сайте работодателя.',
  },
} as const;

export function renderGoneDocument(
  page: CatalogPage,
  kind: keyof typeof GONE_COPY = 'vacancy',
): string {
  const copy = GONE_COPY[kind];
  const body =
    siteHeader() +
    '<main id="main" class="ps-wrap ps-page">' +
    crumbs([]) +
    `<div class="cat-head"><h1>${copy.heading}</h1><p class="cat-lead">${copy.lead}</p></div>` +
    '<div class="cat-layout"><div>' +
    (page.entries.length > 0
      ? `<ul class="cat-list">${page.entries.map(entryCard).join('')}</ul>`
      : '') +
    '</div><aside class="cat-side">' +
    CTA_BOX +
    '</aside></div></main>' +
    siteFooter();

  return shell(
    head({
      title: copy.title,
      description: copy.description,
      canonicalPath: CATALOG_ROOT,
      jsonLd: page.jsonLd,
      noindex: true,
    }),
    body,
  );
}

/**
 * Одна страница-список на все случаи: корень каталога и списки по месту и роли
 * отличаются только заголовком и адресом, а вёрстка, разметка и постраничная
 * навигация у них общие (B209, срез 2b). Вёрстка — макет 08 (B569).
 */
export function renderCatalogDocument(
  page: CatalogPage,
  filters: readonly CatalogFilterGroup[] = [],
  extras: ListingExtras = {},
): string {
  const empty = page.total === 0;
  const body =
    siteHeader() +
    '<main id="main" class="lv-main">' +
    (empty
      ? '<div class="ps-wrap ps-page">' +
        `<div class="cat-head"><h1>${escapeHtml(page.heading)}</h1>` +
        '<p class="cat-empty">Каталог пока пуст: ни одной вакансии с публичным адресом ' +
        'в пуле сейчас нет. Это состояние данных, а не ошибка страницы.</p></div></div>'
      : renderListingMain(page, filters, extras)) +
    '</main>' +
    siteFooter();

  return shell(
    head({
      title: page.documentTitle,
      description: page.description,
      canonicalPath: page.canonicalPath,
      jsonLd: page.jsonLd,
      // 11.11 (решение владельца): на живой странице нет noindex. Что не нужно
      // в поиске, просто не попадает в sitemap; курсор и чип ведут canonical на список.
      ...(page.previousPath ? { previousPath: page.previousPath } : {}),
      ...(page.nextPath ? { nextPath: page.nextPath } : {}),
    }),
    body,
  );
}

function aboutBox(entry: CatalogEntry, employer: string): string {
  return (
    '<div class="cat-box"><h2>О вакансии</h2><dl class="cat-facts">' +
    (entry.salaryLabel ? `<dt>Зарплата</dt><dd>${escapeHtml(entry.salaryLabel)}</dd>` : '') +
    `<dt>Работодатель</dt><dd>${escapeHtml(employer)}</dd>` +
    `<dt>Где</dt><dd>${escapeHtml(placeLabel(entry))}</dd>` +
    `<dt>Опубликована</dt><dd>${escapeHtml(formatDate(entry.publishedAt))}</dd>` +
    `<dt>Проверена</dt><dd>${escapeHtml(formatDate(entry.lastSeenAt))}</dd>` +
    (entry.sourceName
      ? `<dt>Источник</dt><dd>${escapeHtml(vacancySourceDisplayName(entry.sourceName))}</dd>`
      : '') +
    (entry.sourceCount > 1
      ? `<dt>Площадок с этой вакансией</dt><dd>${entry.sourceCount}</dd>`
      : '') +
    '</dl>' +
    `<a class="ps-btn is-primary" rel="nofollow noopener" target="_blank" href="${escapeHtml(entry.sourceUrl)}">Открыть у работодателя</a>` +
    '</div>'
  );
}

function vacancyText(detail: VacancyDetail, structured: boolean): string {
  const summary = detail.ruSummary
    ? ruSummaryBlock(detail.ruSummary, {
        ...(detail.entry.salaryLabel ? { salaryLabel: detail.entry.salaryLabel } : {}),
        ...(detail.entry.sourceName ? { sourceName: detail.entry.sourceName } : {}),
      })
    : '';
  return (
    summary +
    descriptionBlock(
      meaningfulText(detail.description, detail.entry.title),
      meaningfulText(detail.entry.summary, detail.entry.title),
      structured,
      detail.language,
    )
  );
}

const VACANCY_PREP_LINKS =
  '<p class="cat-note">openqareer не кадровое агентство: вакансия из открытого источника, ' +
  'отклик у работодателя. <a href="/tools/resume">Проверить резюме на ATS</a>, ' +
  '<a href="/tools/interview-questions">вопросы интервью</a>, ' +
  '<a href="/salaries">зарплаты</a>.</p>';

export function renderVacancyDocument(detail: VacancyDetail): string {
  const { entry } = detail;
  const posting = detail.indexable
    ? detail.jsonLd['@graph'].find((node) => node['@type'] === 'JobPosting')
    : undefined;
  const jsonLd: StructuredGraph = {
    ...detail.jsonLd,
    '@graph': detail.jsonLd['@graph'].filter((node) => node['@type'] !== 'JobPosting'),
  };
  const employer = employerLabel(publicEmployerName(entry.company));
  const title = `${entry.title} — ${employer} · openqareer`;
  // 03.11: our Russian summary is the snippet; the employer's text only when there is none.
  const description = detail.ruSummary
    ? plainSummary(detail.ruSummary.text, 160)
    : plainSummary(
        // The body goes through plainSummary on its own first: the generated
        // template preamble («Статус: Опубликовано…») is only dropped at its start.
        `${entry.title}, ${employer}, ${placeLabel(entry)}${entry.salaryLabel ? `, ${entry.salaryLabel}` : ''}. ${plainSummary(meaningfulText(detail.description, entry.title) || meaningfulText(entry.summary, entry.title), 400)}`,
        160,
      );

  const contentLanguage = contentLanguageOf(detail);
  const body =
    siteHeader() +
    '<main id="main" class="ps-wrap ps-page">' +
    crumbs([{ label: 'Вакансии', path: CATALOG_ROOT }]) +
    `<div class="cat-detail"><article${contentLanguage ? ` lang="${contentLanguage}"` : ''}${posting ? ' itemscope itemtype="https://schema.org/JobPosting"' : ''}>` +
    (posting ? jobPostingMetadata(posting) : '') +
    `<h1${posting ? ' itemprop="title"' : ''}>${escapeHtml(entry.title)}</h1>` +
    metaLine(entry) +
    (entry.skills.length > 0
      ? `<ul class="cat-skills">${entry.skills.map((skill) => `<li>${escapeHtml(skill)}</li>`).join('')}</ul>`
      : '') +
    vacancyText(detail, Boolean(posting)) +
    VACANCY_PREP_LINKS +
    // B574: the cabinet offer leads the column; «О вакансии» keeps one button.
    '</article><aside class="cat-side">' +
    CTA_BOX +
    aboutBox(entry, employer) +
    '</aside></div></main>' +
    siteFooter();

  return shell(
    head({
      title,
      description,
      canonicalPath: entry.path,
      jsonLd,
      ogType: 'article',
      ...(contentLanguage === 'en' ? { ogLocale: 'en_US' } : {}),
      // 11.11: outside the indexable set the card only loses JobPosting and its sitemap line.
    }),
    body,
  );
}

/** 11.11: a closed vacancy search engines already know (`seo/catalogArchive`). */
export interface ArchivedVacancyView {
  readonly entry: CatalogEntry;
  /** The last day a source still showed the vacancy. */
  readonly closedAt: string;
  /** Open vacancies of the same role and place, newest first. */
  readonly similar: readonly CatalogEntry[];
  /** False when the role had none and `similar` holds the place's vacancies. */
  readonly similarSameRole: boolean;
  /** The list of the same role and place, when it is published. */
  readonly listingPath?: string;
}

function archivedAboutBox(view: ArchivedVacancyView, employer: string): string {
  const { entry } = view;
  return (
    '<div class="cat-box"><h2>О вакансии</h2><dl class="cat-facts">' +
    (entry.salaryLabel ? `<dt>Зарплата</dt><dd>${escapeHtml(entry.salaryLabel)}</dd>` : '') +
    `<dt>Работодатель</dt><dd>${escapeHtml(employer)}</dd>` +
    `<dt>Где</dt><dd>${escapeHtml(placeLabel(entry))}</dd>` +
    `<dt>Опубликована</dt><dd>${escapeHtml(formatDate(entry.publishedAt))}</dd>` +
    `<dt>В архиве с</dt><dd>${escapeHtml(formatDate(view.closedAt))}</dd>` +
    '</dl>' +
    '<button type="button" class="ps-btn is-primary" disabled>Отклик закрыт</button>' +
    '</div>'
  );
}

function similarBlock(view: ArchivedVacancyView): string {
  const more = view.listingPath
    ? `<p class="cat-note"><a href="${escapeHtml(view.listingPath)}">Все открытые вакансии этой роли и города</a></p>`
    : '';
  return (
    `<section class="cat-similar" aria-labelledby="cat-similar-h"><h2 id="cat-similar-h">${view.similarSameRole || view.similar.length === 0 ? 'Похожие открытые вакансии' : 'Открытые вакансии в этом городе'}</h2>` +
    (view.similar.length > 0
      ? `<ul class="cat-list">${view.similar.map(entryCard).join('')}</ul>`
      : '<p class="cat-empty">Похожих открытых вакансий сейчас нет. Откройте <a href="/vacancies">весь каталог</a>.</p>') +
    more +
    '</section>'
  );
}

/**
 * The hh.ru model: the address keeps a page, the text hides under a cut, the
 * apply button is off. Self-canonical, no JobPosting, no noindex; the sitemap
 * never lists it, because only active cards enter the job files.
 */
export function renderArchivedVacancyDocument(view: ArchivedVacancyView): string {
  const { entry } = view;
  const employer = employerLabel(publicEmployerName(entry.company));
  const text = meaningfulText(entry.summary, entry.title);
  const body =
    siteHeader() +
    '<main id="main" class="ps-wrap ps-page">' +
    crumbs([{ label: 'Вакансии', path: CATALOG_ROOT }]) +
    '<div class="cat-detail"><article>' +
    '<p class="cat-archived">В архиве</p>' +
    `<h1>${escapeHtml(entry.title)}</h1>` +
    metaLine(entry) +
    `<p class="cat-archive-lead">Работодатель закрыл вакансию ${escapeHtml(formatDate(view.closedAt))}, ` +
    'откликнуться на неё уже нельзя.' +
    (view.similar.length === 0
      ? ''
      : view.similarSameRole
        ? ' Ниже открытые вакансии той же роли в том же городе.'
        : ' Ниже открытые вакансии в том же городе.') +
    '</p>' +
    (text
      ? '<details class="cat-cut"><summary>Описание вакансии</summary>' +
        descriptionBlock('', text) +
        '</details>'
      : '') +
    similarBlock(view) +
    '</article><aside class="cat-side">' +
    archivedAboutBox(view, employer) +
    CTA_BOX +
    '</aside></div></main>' +
    siteFooter();

  return shell(
    head({
      title: `${entry.title} — ${employer}, вакансия в архиве · openqareer`,
      description: plainSummary(
        `Вакансия в архиве: ${entry.title}, ${employer}, ${placeLabel(entry)}. ` +
          'Откликнуться уже нельзя, рядом открытые вакансии той же роли.',
        160,
      ),
      canonicalPath: entry.path,
      jsonLd: { '@context': 'https://schema.org', '@graph': [] },
      ogType: 'article',
    }),
    body,
  );
}
