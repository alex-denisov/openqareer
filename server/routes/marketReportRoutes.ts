import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { SITE_ORIGIN } from '../../shared/aeoSurface';
import { authorReference } from '../../shared/author';
import { legalPath } from '../../shared/legalRegistry';
import {
  MARKET_REPORTS_ROOT,
  marketReportTitle,
  yearRange,
  type MarketDashboardExtras,
  type MarketLiveCounts,
  type MarketReport,
} from '../../shared/marketReport';
import { MarketReportsHub } from '../../src/features/site/MarketReportPage';
import { SALARY_MARKET_TEMPLATE } from '../../src/features/site/SalaryMarketPage';
import { getLandingStats } from '../landing/landingStatsCache';
import { getMarketDashboardExtras, getMarketReports } from '../seo/marketReportSnapshot';
import { renderGuideDocument } from './guideRoutes';

/** `/reports`: one living page for the current year, from the in-memory snapshot. */

const ORGANIZATION = { '@type': 'Organization', name: 'openqareer', url: `${SITE_ORIGIN}/` };

export function marketReportsTitle(report: MarketReport): string {
  return `Рынок труда и статистика вакансий ${report.year} | openqareer`;
}

export function marketReportsDescription(report: MarketReport): string {
  return `Рынок труда в ${report.year} году по вакансиям каталога. Сколько вакансий, доля удалённых, медианы зарплатных вилок с периодом оплаты и частые роли.`;
}

function breadcrumbs(): Record<string, unknown> {
  const items = [
    { name: 'Главная', item: `${SITE_ORIGIN}/` },
    { name: 'Отчёты о рынке', item: `${SITE_ORIGIN}${MARKET_REPORTS_ROOT}` },
  ];
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((row, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      ...row,
    })),
  };
}

export function marketReportStructuredData(report: MarketReport): Record<string, unknown>[] {
  const range = yearRange(report.year, report.generatedAt);
  return [
    {
      '@type': 'Dataset',
      name: marketReportTitle(report.year),
      description: marketReportsDescription(report),
      url: `${SITE_ORIGIN}${MARKET_REPORTS_ROOT}`,
      inLanguage: 'ru-RU',
      temporalCoverage: `${range.start}/${range.end}`,
      dateModified: report.generatedAt,
      creator: authorReference(),
      publisher: ORGANIZATION,
      isAccessibleForFree: true,
      license: `${SITE_ORIGIN}${legalPath('terms')}`,
      variableMeasured: [
        'Число активных вакансий каталога',
        'Медиана нижней и верхней границы зарплатной вилки',
        'Доля удалённых вакансий',
        'Роли с наибольшим числом вакансий',
      ],
      measurementTechnique:
        'Карточки каталога после сведения повторов; в медиану входят вилки с явным периодом оплаты; цифры из выборки меньше 5 не публикуются.',
    },
    breadcrumbs(),
  ];
}

/** The reading of the open catalog taken now, as the landing shows it. */
export function liveCounts(): MarketLiveCounts {
  const stats = getLandingStats();
  return {
    updatedAt: stats.updatedAt,
    activeCount: stats.activeCount,
    remoteCount: stats.remoteCount,
    companies: stats.reach?.companies,
    newToday: stats.reach?.newToday,
  };
}

export function renderMarketReportsHub(
  template: string,
  report: MarketReport,
  live: MarketLiveCounts | null = null,
  extras: MarketDashboardExtras | null = null,
): string {
  return renderGuideDocument(
    template,
    {
      title: marketReportsTitle(report),
      description: marketReportsDescription(report),
      path: MARKET_REPORTS_ROOT,
      structured: marketReportStructuredData(report),
    },
    renderToStaticMarkup(React.createElement(MarketReportsHub, { report, live, extras })),
  );
}

function sendHtml(reply: FastifyReply, html: string): FastifyReply {
  return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(html);
}

export function registerMarketReportRoutes(
  app: FastifyInstance,
  options: { readonly staticRoot: string },
): void {
  const templatePath = join(options.staticRoot, SALARY_MARKET_TEMPLATE);
  const template = existsSync(templatePath) ? readFileSync(templatePath, 'utf8') : undefined;
  app.get(MARKET_REPORTS_ROOT, (_request, reply) => {
    const report = getMarketReports()[0];
    // Right after a release the yearly report is built by the next maintenance run:
    // a temporary answer keeps the page in the index instead of a 404.
    if (!report)
      return reply
        .code(503)
        .header('Retry-After', '600')
        .header('X-Robots-Tag', 'noindex')
        .send('Отчёт готовится, зайдите позже');
    if (!template)
      return reply.code(503).header('X-Robots-Tag', 'noindex').send('Страница временно недоступна');
    return sendHtml(
      reply,
      renderMarketReportsHub(template, report, liveCounts(), getMarketDashboardExtras()),
    );
  });
  // The per-month pages are retired: every old address leads to the yearly report.
  app.get<{ Params: { slug: string } }>(`${MARKET_REPORTS_ROOT}/:slug`, (request, reply) =>
    /^(job-market|rynok-vakansiy)-/u.test(request.params.slug)
      ? reply.redirect(MARKET_REPORTS_ROOT, 301)
      : reply.code(404).header('X-Robots-Tag', 'noindex').send('Страницы нет'),
  );
}
