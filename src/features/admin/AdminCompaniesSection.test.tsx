import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AdminCompaniesSection } from './AdminCompaniesSection';
import { EMPTY_FILTERS, type CompanyListItem } from './companiesApi';
import type { AdminCompaniesModel } from './useAdminCompanies';

const NOW = Date.UTC(2026, 11, 1, 12);
const ITEM: CompanyListItem = {
  companyKey: 'aksioma-soft',
  name: 'Аксиома-Софт Careers',
  aliases: [],
  sources: {
    site: { code: 'unparsed', vacancies: 0 },
    ats: { code: 'working', vacancies: 7 },
    hh: { code: null, vacancies: 0 },
    linkedin: { code: 'waiting', vacancies: 0 },
  },
  vacancies: 0,
  demand: 2,
  linkTypes: ['site'],
  linkStates: ['site:unparsed'],
  worstState: 'unparsed',
  bestState: 'unparsed',
  emptyFields: ['industry'],
  suspicious: ['careers_tail'],
  possibleDuplicate: true,
  lastCheckedAt: NOW - 3_600_000,
  computedAt: NOW,
};

function model(patch: Partial<AdminCompaniesModel> = {}): AdminCompaniesModel {
  return {
    filters: EMPTY_FILTERS,
    list: {
      items: [ITEM],
      nextCursor: 'c',
      total: 84_000,
      computedAt: NOW - 600_000,
      counts: { companies: 84_000, computedAt: NOW, reviewed: 21_000, problem: 3_400, pending: 0 },
      status: 'ready',
    },
    card: { status: 'closed' },
    now: NOW,
    onFilters: vi.fn(),
    onMore: vi.fn(),
    onRetry: vi.fn(),
    onOpen: vi.fn(),
    onChanged: vi.fn(),
    ...patch,
  };
}

describe('AdminCompaniesSection', () => {
  it('shows state as text with the type, flags and empty fields', () => {
    const html = renderToStaticMarkup(<AdminCompaniesSection model={model()} />);
    expect(html).toContain('Сайт: </span>Не разобрана');
    expect(html).toContain('Работает, 7 вакансий');
    expect(html).toContain('Нет ссылки');
    expect(html).toContain('Ждёт обхода');
    expect(html).toContain('в конце Careers/Jobs');
    expect(html).toContain('возможный дубль');
    expect(html).toContain('Нет: отрасль');
    expect(html).toContain('Показано 1 из 84000');
    expect(html).not.toContain('corporate_source_quality_failed');
  });

  it('shows the three views with counters and the clean-up block', () => {
    const html = renderToStaticMarkup(<AdminCompaniesSection model={model()} />);
    expect(html).toContain('Все компании');
    expect(html).toContain('>84000<');
    expect(html).toContain('Разобранные');
    expect(html).toContain('>21000<');
    expect(html).toContain('С проблемой');
    expect(html).toContain('>3400<');
    expect(html).toContain('Автоочистка названий и дубли');
  });

  it('says when source statuses are still being recomputed', () => {
    const counts = { companies: 10, computedAt: NOW, reviewed: 0, problem: 0, pending: 9 };
    const html = renderToStaticMarkup(
      <AdminCompaniesSection model={model({ list: { ...model().list, counts } })} />,
    );
    expect(html).toContain('осталось 9');
  });

  it('keeps raw codes inside "Подробнее" of an open card', () => {
    const card = {
      status: 'ready' as const,
      companyKey: 'aksioma-soft',
      card: {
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
            type: 'site' as const,
            placementId: 'site:aksioma.ru',
            sourceId: 'src-company-site-aksioma-soft',
            url: 'https://aksioma.ru/careers',
            platform: null,
            boardId: null,
            state: {
              code: 'unparsed' as const,
              label: 'Не разобрана',
              reason: 'Страница открылась, но вакансии не извлеклись.',
              detail: 'corporate_source_quality_failed: kept 0',
            },
            vacancies: 0,
            lastCheckedAt: null,
            lastSuccessAt: null,
            nextCheckAt: null,
            addedBy: 'auto',
            polled: true,
            comment: null,
            samples: [],
          },
        ],
      },
    };
    const html = renderToStaticMarkup(<AdminCompaniesSection model={model({ card })} />);
    expect(html).toContain('Не разобрана');
    expect(html).toMatch(/<summary>Подробнее<\/summary><code>corporate_source_quality_failed/);
    expect(html).toContain('не заполнено');
  });

  it('empty and error states', () => {
    const empty = renderToStaticMarkup(
      <AdminCompaniesSection
        model={model({
          list: {
            items: [],
            nextCursor: null,
            total: 0,
            computedAt: null,
            counts: null,
            status: 'ready',
          },
        })}
      />,
    );
    expect(empty).toContain('Под эти фильтры компаний нет');
    const all = renderToStaticMarkup(
      <AdminCompaniesSection
        model={model({
          list: {
            items: [ITEM],
            nextCursor: null,
            total: 1,
            computedAt: null,
            counts: null,
            status: 'ready',
          },
        })}
      />,
    );
    expect(all).toContain('Показаны все: 1 компания');
    const failed = renderToStaticMarkup(
      <AdminCompaniesSection
        model={model({
          list: {
            items: [ITEM],
            nextCursor: null,
            total: 1,
            computedAt: null,
            counts: null,
            status: 'error',
          },
        })}
      />,
    );
    expect(failed).toContain('Список не пришёл');
  });
});
