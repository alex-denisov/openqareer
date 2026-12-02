import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CompanyCardData } from './companiesApi';
import { ApplyProgress, EditHistory, draftOf, patchOf } from './CompanyEditPanel';
import { CheckResult } from './CompanyLinkActions';

function card(overrides: Partial<CompanyCardData['curation']> = {}): CompanyCardData {
  return {
    computedAt: 1,
    curation: {
      notes: null,
      aliases: [],
      parentKey: null,
      edits: [],
      rename: null,
      visibility: { open: 0, hiddenTotal: 0 },
      ...overrides,
    },
    company: {
      companyKey: 'orion',
      name: '12jlkfsk',
      status: 'active',
      websiteUrl: 'https://orion.example',
      careersUrl: null,
      linkedinUrl: null,
      linkedinOrgId: null,
      industry: 'IT',
      geo: null,
      domainGroup: null,
      suspicious: [],
    },
    links: [],
  };
}

describe('B817 company edit panel', () => {
  it('sends only what changed, and nothing for an untouched form', () => {
    const data = card();
    expect(patchOf(data, draftOf(data))).toEqual({});
    const edited = {
      ...draftOf(data),
      name: ' Orion Global Solutions ',
      industry: '',
      aliases: 'Орион; Orion GS',
    };
    expect(patchOf(data, edited)).toEqual({
      name: 'Orion Global Solutions',
      industry: null,
      aliases: ['Орион', 'Orion GS'],
    });
  });

  it('shows the rename and show/hide progress in words', () => {
    const running = renderToStaticMarkup(
      <ApplyProgress
        data={card({
          rename: {
            status: 'running',
            phase: 'pool',
            rowsDone: 120,
            oldName: 'a',
            newName: 'Orion',
            updatedAt: 1,
          },
          visibility: { open: 1, hiddenTotal: 0 },
        })}
      />,
    );
    expect(running).toContain('применяется к собранным вакансиям');
    expect(running).toContain('120');
    expect(running).toContain('убираются из списков или возвращаются');
    const done = renderToStaticMarkup(
      <ApplyProgress
        data={card({
          rename: {
            status: 'done',
            phase: 'done',
            rowsDone: 5,
            oldName: 'a',
            newName: 'Orion',
            updatedAt: 1,
          },
          visibility: { open: 0, hiddenTotal: 7 },
        })}
      />,
    );
    expect(done).toContain('применено');
    expect(done).toContain('Отклики и «Хочу» остаются');
  });

  it('lists edits with an undo button, except the ones already undone', () => {
    const data = card({
      edits: [
        {
          editId: 2,
          kind: 'field',
          field: 'company_name',
          before: '12jlkfsk',
          after: 'Orion',
          actor: 'admin',
          at: 1,
          reverted: false,
        },
        {
          editId: 1,
          kind: 'field',
          field: 'industry',
          before: 'IT',
          after: 'Finance',
          actor: 'admin',
          at: 1,
          reverted: true,
        },
      ],
    });
    const html = renderToStaticMarkup(
      <EditHistory data={data} busy={false} onRevert={() => undefined} />,
    );
    expect(html).toContain('Отменить правку');
    expect(html.match(/Отменить правку/g)).toHaveLength(1);
    expect(html).toContain('отменена');
  });

  it('renders a check result with the verdict, the reason and sample vacancies as links', () => {
    const html = renderToStaticMarkup(
      <CheckResult
        result={{
          verdict: 'working',
          label: 'Работает',
          reason: 'Страница прочитана: найдено вакансий — 2.',
          vacancies: 2,
          samples: [
            { title: 'QA', url: 'https://x.test/1' },
            { title: 'Bad', url: 'javascript:alert(1)' },
          ],
          platform: null,
          boardId: null,
        }}
      />,
    );
    expect(html).toContain('Работает');
    expect(html).toContain('href="https://x.test/1"');
    expect(html).not.toContain('javascript:');
  });
});
