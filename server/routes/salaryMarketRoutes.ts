import {
  isSalaryMarketGrade,
  isSalaryMarketLocation,
  selectSalaryLocation,
  selectSalaryGrade,
  salaryRoleLabel,
  type SalaryMarketSkillSummary,
} from '../../shared/salaryMarketPublic';
import { existsSync, readFileSync } from 'node:fs';
import { ontology } from '../../shared/roleOntology';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type {
  SalaryMarketGrade,
  SalaryMarketLocation,
  SalaryMarketIndexEntry,
  SalaryMarketSnapshot,
} from '../../shared/salaryMarketSnapshot';
import { SITE_ORIGIN } from '../../shared/aeoSurface';
import {
  SalaryMarketPage,
  SalaryMarketDirectory,
  salaryRolePath,
  salarySnapshotIndexable,
  salaryPageTitle,
  SALARY_MARKET_DESCRIPTION,
  SALARY_MARKET_TEMPLATE,
} from '../../src/features/site/SalaryMarketPage';
import {
  readSalaryMarketSnapshot,
  readSalaryMarketIndex,
} from '../salaryMarket/salaryMarketSnapshot';
import { MIN_SALARY_MARKET_SAMPLE } from '../../shared/salaryMarketSnapshot';
import { escapeHtml } from '../vacancies/catalogHtml';
import {
  faqStructuredData,
  isSalaryCountrySlug,
  isSalaryPoolCountrySlug,
  poolPayDataset,
  SALARY_POOL_COUNTRIES,
  salaryPoolCountryView,
  SALARY_COUNTRIES,
  salaryCountryView,
  salaryProfessionView,
  type SalaryFaq,
} from '../../shared/salaryPublicPages';
import { SALARY_COUNTRY_CITIES, type CountryCatalog } from '../../shared/salaryCountryCities';
import { countryCatalogFrom } from '../salaryMarket/countryCatalog';
import { withOgImage } from '../../shared/seoHead';
import { normalizeSalarySearchQuery } from '../../shared/salaryDirectorySearch';
import {
  SalaryCountryPage,
  SalaryPoolCountryPage,
  SalaryProfessionPage,
} from '../../src/features/site/SalaryPublicPages';

interface PublicSalaryPage {
  readonly title: string;
  readonly description: string;
  readonly crumb: string;
  readonly faqs: readonly SalaryFaq[];
  readonly occupation?: string;
  /** schema.org Dataset of the published figure (SEO P2). */
  readonly dataset?: Record<string, unknown>;
  /** Below the sample threshold the page stays reachable but is not indexed. */
  readonly indexable?: boolean;
  readonly element: React.ReactElement;
}

/** B351 mockups 06a/06b: the head, FAQPage and visible text come from one view model. */
export function renderPublicSalaryPage(
  template: string,
  path: string,
  page: PublicSalaryPage,
): string {
  const canonical = `${SITE_ORIGIN}${path}`;
  const graph: Record<string, unknown>[] = [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE_ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Зарплаты', item: `${SITE_ORIGIN}/salaries` },
        { '@type': 'ListItem', position: 3, name: page.crumb, item: canonical },
      ],
    },
    faqStructuredData(page.faqs),
    ...(page.occupation
      ? [{ '@type': 'Occupation', name: page.occupation, mainEntityOfPage: canonical }]
      : []),
    ...(page.dataset ? [page.dataset] : []),
  ];
  const structured = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(
    /</gu,
    '\\u003c',
  );
  return salaryDocumentHead(template, {
    title: escapeHtml(page.title),
    canonical,
    robots: 'index, follow', // 11.11: thin pages stay out of the sitemap, not noindex
    structured,
    description: page.description,
  })
    .replace('%%SALARY_CONTENT%%', () => renderToStaticMarkup(page.element))
    .replace('</body>', () =>
      page.occupation
        ? '<script type="module" src="/assets/oq-salary-compare-1.js"></script></body>'
        : '</body>',
    );
}

function sendPublicSalaryPage(
  reply: FastifyReply,
  template: string,
  role: string,
  page: PublicSalaryPage,
) {
  return reply
    .type('text/html; charset=utf-8')
    .header('Cache-Control', 'no-cache')
    .send(renderPublicSalaryPage(template, `/salaries/${role}`, page));
}

const COUNTRY_CATALOG_TTL_MS = 15 * 60_000;
const countryCatalogCache = new Map<string, { at: number; value: CountryCatalog }>();

/**
 * «Где искать» on 06b: active catalog entries of the country's known cities,
 * counted over the (status, place_slug) index and cached for 15 minutes.
 */
export function loadCountryCatalog(databasePath: string, code: string): CountryCatalog | null {
  const slugs = Object.keys(SALARY_COUNTRY_CITIES[code] ?? {});
  if (!slugs.length || !existsSync(databasePath)) return null;
  const cached = countryCatalogCache.get(code);
  if (cached && Date.now() - cached.at < COUNTRY_CATALOG_TTL_MS) return cached.value;
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const value = countryCatalogFrom(database, code);
    if (value) countryCatalogCache.set(code, { at: Date.now(), value });
    return value;
  } finally {
    database.close();
  }
}

function readCatalog(code: string, options: SalaryRouteOptions): CountryCatalog | null {
  try {
    return options.readCountryCatalog
      ? options.readCountryCatalog(code)
      : loadCountryCatalog(options.databasePath, code);
  } catch {
    /* The net table stands on the calculator alone; the city list is optional. */
    return null;
  }
}

const TITLE_BRAND = ' | openqareer';
const TITLE_MAX = 60;
/** First variant that fits 60 characters with the brand; the shortest one otherwise. */
const DESCRIPTION_LIMIT = 155;

/** The first sentences of the answer that fit a search snippet. */
function fitDescription(answer: string): string {
  if (answer.length <= DESCRIPTION_LIMIT) return answer;
  const sentences = answer.split(/(?<=[.!?])\s+/u);
  let result = '';
  for (const sentence of sentences) {
    const next = result ? `${result} ${sentence}` : sentence;
    if (next.length > DESCRIPTION_LIMIT) break;
    result = next;
  }
  return result || `${answer.slice(0, DESCRIPTION_LIMIT - 1).trimEnd()}…`;
}

function fitTitle(...variants: readonly string[]): string {
  const fit = variants.find((variant) => variant.length + TITLE_BRAND.length <= TITLE_MAX);
  return `${fit ?? variants[variants.length - 1]}${TITLE_BRAND}`;
}

function poolCountryPage(slug: string, options: SalaryRouteOptions): PublicSalaryPage | null {
  if (!isSalaryPoolCountrySlug(slug)) return null;
  const catalog = readCatalog(SALARY_POOL_COUNTRIES[slug].code, options);
  const view = salaryPoolCountryView(slug, catalog ?? undefined);
  return {
    title: fitTitle(
      `Сколько зарабатывают ${view.inName} в 2026 году`,
      `Зарплаты ${view.inName} по вакансиям`,
    ),
    description: fitDescription(view.answer),
    crumb: view.name,
    faqs: view.faqs,
    indexable: view.indexable,
    ...(view.pay
      ? {
          dataset: poolPayDataset(
            view.pay,
            `Зарплаты ${view.inName} в вакансиях`,
            `${SITE_ORIGIN}/salaries/${slug}`,
          ),
        }
      : {}),
    element: React.createElement(SalaryPoolCountryPage, { view }),
  };
}

function countryPage(slug: string, options: SalaryRouteOptions): PublicSalaryPage | null {
  if (!isSalaryCountrySlug(slug)) return poolCountryPage(slug, options);
  const catalog = readCatalog(SALARY_COUNTRIES[slug].code, options);
  const view = salaryCountryView(slug, catalog ?? undefined);
  return {
    ...(view.pay
      ? {
          dataset: poolPayDataset(
            view.pay,
            `Зарплаты ${view.inName} в вакансиях`,
            `${SITE_ORIGIN}/salaries/${slug}`,
          ),
        }
      : {}),
    title: fitTitle(
      `Сколько зарабатывают ${view.inName} на руки в ${view.taxYear}`,
      `Зарплата ${view.inName} на руки`,
    ),
    description: fitDescription(view.answer),
    crumb: view.name,
    faqs: view.faqs,
    element: React.createElement(SalaryCountryPage, { view }),
  };
}

function professionPage(snapshot: SalaryMarketSnapshot | null): PublicSalaryPage | null {
  const view = snapshot ? salaryProfessionView(snapshot) : null;
  if (!view) return null;
  return {
    title: fitTitle(
      `Сколько зарабатывает ${view.label.toLowerCase()} в 2026 году`,
      `Зарплата ${view.labelGenitive} в 2026 году`,
    ),
    description: fitDescription(view.answer),
    crumb: view.label,
    faqs: view.faqs,
    occupation: view.label,
    dataset: {
      '@type': 'Dataset',
      name: `Зарплата ${view.labelGenitive} в вакансиях`,
      description: fitDescription(view.answer),
      url: `${SITE_ORIGIN}/salaries/${view.role}`,
      creator: { '@type': 'Organization', name: 'openqareer', url: `${SITE_ORIGIN}/` },
      isAccessibleForFree: true,
      license: `${SITE_ORIGIN}/legal/terms`,
      dateModified: view.date.split('.').reverse().join('-'),
      variableMeasured: 'Медиана вилок зарплат в вакансиях, в месяц',
      measurementTechnique: `Медиана середин вилок «от — до», выборка ${view.sampleSize}`,
    },
    element: React.createElement(SalaryProfessionPage, { view }),
  };
}

/** Role lookup only: no catalog, aggregate or list query belongs on this HTTP path. */
export function loadPublicSalarySnapshot(
  databasePath: string,
  role: string,
): SalaryMarketSnapshot | null {
  if (!salaryRolePath(role) || !existsSync(databasePath)) return null;
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const snapshot = readSalaryMarketSnapshot(database, role);
    if (!snapshot) return null;
    // Срезы стран нужны анкете отклика, странице они только добавили бы вес.
    const { countrySlices: _countrySlices, ...shown } = snapshot;
    return shown;
  } finally {
    database.close();
  }
}
export function loadPublicSalaryIndex(databasePath: string): readonly SalaryMarketIndexEntry[] {
  if (!existsSync(databasePath)) return [];
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return readSalaryMarketIndex(database);
  } finally {
    database.close();
  }
}
/**
 * The page is never hydrated, so the brand sign in the header and footer can be
 * the existing favicon (same measured geometry) instead of two inline SVGs —
 * as on /tools/country-fit. It keeps the 20 KB budget for the chrome's links.
 */
const BRAND_SIGN = /<svg class="brand-lockup-sign"[^]*?<\/svg>/gu;
const BRAND_SIGN_IMAGE =
  '<img class="brand-lockup-sign" src="/favicon.svg" width="26" height="26" alt="" aria-hidden="true"/>';

export function renderSalaryMarketDocument(
  template: string,
  snapshot: SalaryMarketSnapshot | null,
  role: string,
  selectedGroup = 0,
  directory?: readonly SalaryMarketIndexEntry[],
  grade?: SalaryMarketGrade,
  skillsPage = 1,
  related: readonly SalaryMarketIndexEntry[] = [],
  location: SalaryMarketLocation = 'all',
  search = '',
): string {
  const path = directory ? '/salaries' : (salaryRolePath(role) ?? '/salaries');
  const canonical = `${SITE_ORIGIN}${path}`;
  const visible = selectSalaryGrade(selectSalaryLocation(snapshot, location), grade);
  const title = escapeHtml(salaryPageTitle(visible ?? snapshot));
  // 11.11: a live page carries no noindex; thin pages simply stay out of the sitemap.
  // A search result is a view of the same list: out of the index, canonical stays /salaries.
  const robots = directory && search ? 'noindex, follow' : 'index, follow';
  const structured = salaryStructuredData(visible, canonical);
  const content = renderToStaticMarkup(
    directory
      ? React.createElement(SalaryMarketDirectory, {
          roles: directory,
          page: selectedGroup || 1,
          query: search,
        })
      : React.createElement(SalaryMarketPage, {
          snapshot,
          selectedGroup,
          grade,
          skillsPage,
          related,
          location,
        }),
  );
  return salaryDocumentHead(template, { title, canonical, robots, structured })
    .replace(BRAND_SIGN, BRAND_SIGN_IMAGE)
    .replace('%%SALARY_CONTENT%%', () => content)
    .replace('</body>', '<script type="module" src="/assets/oq-salary-gap-2.js"></script></body>');
}

function salaryStructuredData(snapshot: SalaryMarketSnapshot | null, canonical: string): string {
  const graph: Record<string, unknown>[] = [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'openqareer', item: `${SITE_ORIGIN}/` },
        {
          '@type': 'ListItem',
          position: 2,
          name: snapshot ? salaryRoleLabel(snapshot) : 'Зарплаты и навыки',
          item: canonical,
        },
      ],
    },
  ];
  if (salarySnapshotIndexable(snapshot) && snapshot)
    graph.push({
      '@type': 'Occupation',
      name: snapshot.roleLabel,
      description: 'Опубликованные зарплатные вилки и навыки в каталожной выборке за 90 дней.',
      mainEntityOfPage: canonical,
    });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(
    /</gu,
    '\\u003c',
  );
}

function salaryDocumentHead(
  template: string,
  {
    title,
    canonical,
    robots,
    structured,
    description = SALARY_MARKET_DESCRIPTION,
  }: { title: string; canonical: string; robots: string; structured: string; description?: string },
): string {
  return withOgImage(template, 'salaries', 'openqareer: зарплаты и навыки по профессиям')
    .replace(/<title>[^<]*<\/title>/u, () => `<title>${title}</title>`)
    .replace(
      /<meta name="description" content="[^"]*">/u,
      () => `<meta name="description" content="${escapeHtml(description)}">`,
    )
    .replace(/<link rel="canonical" href="[^"]*">/u, `<link rel="canonical" href="${canonical}">`)
    .replace(/<meta name="robots"[^>]*>/gu, '')
    .replace(
      /<meta property="og:url" content="[^"]*">/u,
      `<meta property="og:url" content="${canonical}">`,
    )
    .replace(
      /(<meta (?:property|name)="(?:og|twitter):title" content=")[^"]*/gu,
      (_match, prefix: string) => `${prefix}${title}`,
    )
    .replace(
      /(<meta (?:property|name)="(?:og|twitter):description" content=")[^"]*/gu,
      (_match, prefix: string) => `${prefix}${escapeHtml(description)}`,
    )
    .replace(
      '</head>',
      () =>
        `<meta name="robots" content="${robots}"><script type="application/ld+json">${structured}</script></head>`,
    );
}
interface SalaryRouteOptions {
  staticRoot: string;
  databasePath: string;
  read?: (role: string) => SalaryMarketSnapshot | null;
  readIndex?: () => readonly SalaryMarketIndexEntry[];
  readCountryCatalog?: (code: string) => CountryCatalog | null;
}
export function registerSalaryMarketRoutes(
  app: FastifyInstance,
  options: SalaryRouteOptions,
): void {
  const templatePath = join(options.staticRoot, SALARY_MARKET_TEMPLATE);
  // Build artifact, read once; market data is read by primary key per request.
  const template = existsSync(templatePath) ? readFileSync(templatePath, 'utf8') : undefined;
  registerSalaryDirectoryRoute(app, options, template);
  const read =
    options.read ?? ((role: string) => loadPublicSalarySnapshot(options.databasePath, role));
  registerSalarySkillSummary(app, read);
  app.get<{
    Params: { role: string };
    Querystring: { group?: string; grade?: string; skills?: string; location?: string };
  }>('/salaries/:role', (request, reply) => {
    const role = request.params.role;
    const country = countryPage(role, options);
    if (country && template) return sendPublicSalaryPage(reply, template, role, country);
    if (!salaryRolePath(role))
      return reply.code(404).header('X-Robots-Tag', 'noindex').send('Профессия не найдена');
    if (!template)
      return reply.code(503).header('X-Robots-Tag', 'noindex').send('Страница временно недоступна');
    let snapshot: SalaryMarketSnapshot | null;
    try {
      snapshot = read(role);
    } catch {
      return reply.code(503).header('X-Robots-Tag', 'noindex').send('Данные временно недоступны');
    }
    const plainView = Object.keys(request.query).length === 0;
    const profession = plainView ? professionPage(snapshot) : null;
    if (profession) return sendPublicSalaryPage(reply, template, role, profession);
    let related: readonly SalaryMarketIndexEntry[] = [];
    if (snapshot?.profession?.kind === 'b267') {
      try {
        const index = options.readIndex
          ? options.readIndex()
          : loadPublicSalaryIndex(options.databasePath);
        related = relatedSalaryMarkets(snapshot, index);
      } catch {
        /* Optional prepared navigation must not hide the available role snapshot. */
      }
    }
    return sendSalaryView(reply, template, snapshot, role, request.query, related);
  });
}

function registerSalaryDirectoryRoute(
  app: FastifyInstance,
  options: SalaryRouteOptions,
  template?: string,
): void {
  app.get<{ Querystring: { page?: string; q?: string } }>('/salaries', (request, reply) => {
    if (!template)
      return reply.code(503).header('X-Robots-Tag', 'noindex').send('Страница временно недоступна');
    try {
      const roles = options.readIndex
        ? options.readIndex()
        : loadPublicSalaryIndex(options.databasePath);
      const page = /^\d{1,3}$/u.test(request.query.page ?? '') ? Number(request.query.page) : 1;
      return reply
        .type('text/html; charset=utf-8')
        .header('Cache-Control', 'no-cache')
        .send(
          renderSalaryMarketDocument(
            template,
            null,
            '',
            page,
            roles,
            undefined,
            1,
            [],
            'all',
            normalizeSalarySearchQuery(request.query.q),
          ),
        );
    } catch {
      return reply.code(503).header('X-Robots-Tag', 'noindex').send('Данные временно недоступны');
    }
  });
}

function sendSalaryView(
  reply: FastifyReply,
  template: string,
  snapshot: SalaryMarketSnapshot | null,
  role: string,
  query: { grade?: string; group?: string; skills?: string; location?: string },
  related: readonly SalaryMarketIndexEntry[] = [],
) {
  const location =
    query.location && isSalaryMarketLocation(query.location) ? query.location : 'all';
  if (query.location && !isSalaryMarketLocation(query.location))
    return reply.code(400).header('X-Robots-Tag', 'noindex').send('Неизвестная география');
  const regional = selectSalaryLocation(snapshot, location);
  if (snapshot && !regional)
    return reply
      .code(404)
      .header('X-Robots-Tag', 'noindex')
      .send('Географический срез не подготовлен');
  const rawGrade = query.grade;
  const grade = rawGrade && isSalaryMarketGrade(rawGrade) ? rawGrade : undefined;
  if (rawGrade && !grade)
    return reply.code(400).header('X-Robots-Tag', 'noindex').send('Неизвестный грейд');
  if (grade && !selectSalaryGrade(regional, grade))
    return reply
      .code(404)
      .header('X-Robots-Tag', 'noindex')
      .send('Срез для этого грейда не подготовлен');
  const group = /^\d{1,3}$/u.test(query.group ?? '') ? Number(query.group) : 0;
  const skillsPage = /^\d{1,3}$/u.test(query.skills ?? '') ? Number(query.skills) : 1;
  return reply
    .type('text/html; charset=utf-8')
    .header('Cache-Control', 'no-cache')
    .code(snapshot ? 200 : 404)
    .send(
      renderSalaryMarketDocument(
        template,
        snapshot,
        role,
        group,
        undefined,
        grade,
        skillsPage,
        related,
        location,
      ),
    );
}

/** Public aggregate projection only. No candidate input, source scan or account data. */
function registerSalarySkillSummary(
  app: FastifyInstance,
  read: (role: string) => SalaryMarketSnapshot | null,
): void {
  app.get<{ Params: { role: string }; Querystring: { grade?: string; location?: string } }>(
    '/api/v1/public/salary-markets/:role/skills',
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { role } = request.params;
      if (!salaryRolePath(role)) return reply.code(404).send({ error: { code: 'not_found' } });
      const location =
        request.query.location && isSalaryMarketLocation(request.query.location)
          ? request.query.location
          : 'all';
      if (request.query.location && !isSalaryMarketLocation(request.query.location))
        return reply.code(400).send({ error: { code: 'invalid_location' } });
      const raw = request.query.grade;
      const grade = raw && isSalaryMarketGrade(raw) ? raw : null;
      if (raw && !grade) return reply.code(400).send({ error: { code: 'invalid_grade' } });
      try {
        const visible = selectSalaryGrade(
          selectSalaryLocation(read(role), location),
          grade ?? undefined,
        );
        if (!visible) return reply.code(404).send({ error: { code: 'not_found' } });
        const data = visible.role === role ? publicSkillSummary(visible, grade, location) : null;
        if (!data) return reply.code(503).send({ error: { code: 'aggregate_unavailable' } });
        return { data };
      } catch {
        return reply.code(503).send({ error: { code: 'temporarily_unavailable' } });
      }
    },
  );
}
function publicSkillSummary(
  visible: SalaryMarketSnapshot,
  grade: SalaryMarketGrade | null,
  location: SalaryMarketLocation,
): SalaryMarketSkillSummary | null {
  if (
    !Number.isSafeInteger(visible.sampleSize) ||
    visible.sampleSize < MIN_SALARY_MARKET_SAMPLE ||
    !Number.isFinite(Date.parse(visible.updatedAt)) ||
    visible.source !== 'deduplicated_public_catalog' ||
    !visible.skills.length
  )
    return null;
  const rows = visible.skills.slice(0, 15);
  if (
    rows.some(
      (row) =>
        typeof row.name !== 'string' ||
        row.name.length > 128 ||
        !row.name.trim().length ||
        !Number.isSafeInteger(row.count) ||
        row.count < 0 ||
        row.count > visible.sampleSize,
    )
  )
    return null;
  return {
    role: visible.role,
    grade,
    ...(location !== 'all' ? { location } : {}),
    updatedAt: visible.updatedAt,
    sampleSize: visible.sampleSize,
    source: visible.source,
    skills: rows.map(({ name, count }) => ({
      name,
      count,
      frequency: Math.round((count / visible.sampleSize) * 10000) / 100,
    })),
  };
}

/** Only explicit ontology adjacency joined to actual prepared published paths. */
export function relatedSalaryMarkets(
  snapshot: SalaryMarketSnapshot,
  index: readonly SalaryMarketIndexEntry[],
): readonly SalaryMarketIndexEntry[] {
  if (snapshot.profession?.kind !== 'b267') return [];
  const adjacent = ontology.rolesById.get(snapshot.profession.roleId)?.adjacent ?? [];
  const allowed = new Set(adjacent.map((row) => row.roleId));
  return index
    .slice(0, 100)
    .filter(
      (row) =>
        row.role !== snapshot.role &&
        row.indexable &&
        row.profession?.kind === 'b267' &&
        allowed.has(row.profession.roleId) &&
        salaryRolePath(row.role),
    )
    .slice(0, 3);
}
