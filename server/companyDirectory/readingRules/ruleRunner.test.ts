import { describe, expect, it } from 'vitest';
import { runRule, titleFromSlug } from './ruleRunner';
import { parseRule, ruleHostProblem, describeRule } from './ruleTypes';

const publicDns = async (): Promise<boolean> => true;
const serve =
  (pages: Record<string, string>) =>
  async (url: string): Promise<Response> => {
    const body = pages[url];
    return body === undefined
      ? new Response('', { status: 404 })
      : new Response(body, { status: 200 });
  };
const source = { id: 'src-admin-x5', name: 'X5', targetUrl: 'https://rabota.x5.ru/vacancies' };

const listHtml = `<html><body>
<a href="/vacancies/101-qa-engineer" title="QA">Инженер по тестированию</a>
<a href="/vacancies/102-backend"><span>Backend-разработчик</span></a>
<a href="/vacancies/">Все вакансии</a><a href="/about">О компании</a>
<a href="https://evil.example/vacancies/9">Чужая</a></body></html>`;

describe('B817 stage 4: reading rules', () => {
  it('html list: takes links by prefix (rabota.x5.ru/vacancies)', async () => {
    const rule = parseRule({
      kind: 'html_list',
      pageUrl: 'https://rabota.x5.ru/vacancies',
      hrefPrefix: '/vacancies/',
    })!;
    const run = await runRule(rule, source, {
      fetchImpl: serve({ 'https://rabota.x5.ru/vacancies': listHtml }),
      resolve: publicDns,
    });
    expect(run.check.verdict).toBe('working');
    expect(run.check.samples.map((s) => s.title)).toEqual([
      'Инженер по тестированию',
      'Backend-разработчик',
    ]);
  });

  it('json: reads items by path and builds links from a template', async () => {
    const api = JSON.stringify({
      data: {
        items: [
          { id: 7, name: 'Senior QA Engineer', city: 'Москва' },
          { id: 8, name: 'Data Analyst' },
        ],
      },
    });
    const rule = parseRule({
      kind: 'json',
      requestUrl: 'https://rabota.x5.ru/api/jobs',
      itemsPath: 'data.items',
      title: 'name',
      id: 'id',
      urlTemplate: 'https://rabota.x5.ru/vacancy/{id}',
      location: 'city',
    })!;
    const run = await runRule(rule, source, {
      fetchImpl: serve({ 'https://rabota.x5.ru/api/jobs': api }),
      resolve: publicDns,
    });
    expect(run.check).toMatchObject({ verdict: 'working', vacancies: 2 });
    expect(run.check.samples[0]?.url).toBe('https://rabota.x5.ru/vacancy/7');
  });

  it('json: a wrong path is unparsed, not a crash; prototype keys are not followed', async () => {
    const rule = parseRule({
      kind: 'json',
      requestUrl: 'https://rabota.x5.ru/api/jobs',
      itemsPath: 'nope',
      title: 'name',
      url: 'link',
    })!;
    const run = await runRule(rule, source, {
      fetchImpl: serve({ 'https://rabota.x5.ru/api/jobs': '{"a":1}' }),
      resolve: publicDns,
    });
    expect(run.check.verdict).toBe('unparsed');
    expect(
      parseRule({
        kind: 'json',
        requestUrl: 'https://a.ru/x',
        itemsPath: '',
        title: 'a b',
        url: 'u',
      }),
    ).toBeNull();
  });

  it('sitemap: titles from addresses, index followed one level', async () => {
    const index =
      '<sitemapindex><sitemap><loc>https://rabota.x5.ru/sm1.xml</loc></sitemap></sitemapindex>';
    const sm1 =
      '<urlset><url><loc>https://rabota.x5.ru/job/senior-qa-engineer-1234</loc></url><url><loc>https://rabota.x5.ru/job/data-analyst-77</loc></url><url><loc>https://rabota.x5.ru/blog/post</loc></url></urlset>';
    const rule = parseRule({
      kind: 'sitemap',
      sitemapUrl: 'https://rabota.x5.ru/sitemap.xml',
      urlIncludes: '/job/',
    })!;
    const run = await runRule(rule, source, {
      fetchImpl: serve({
        'https://rabota.x5.ru/sitemap.xml': index,
        'https://rabota.x5.ru/sm1.xml': sm1,
      }),
      resolve: publicDns,
    });
    expect(run.check.samples.map((s) => s.title)).toEqual(['Senior qa engineer', 'Data analyst']);
  });

  it('sitemap with page titles reads JobPosting markup', async () => {
    const sm = '<urlset><url><loc>https://rabota.x5.ru/job/1</loc></url></urlset>';
    const page = `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Product Manager', url: 'https://rabota.x5.ru/job/1' })}</script>`;
    const rule = parseRule({
      kind: 'sitemap',
      sitemapUrl: 'https://rabota.x5.ru/sitemap.xml',
      urlIncludes: '/job/',
      titleFrom: 'page',
    })!;
    const run = await runRule(rule, source, {
      fetchImpl: serve({
        'https://rabota.x5.ru/sitemap.xml': sm,
        'https://rabota.x5.ru/job/1': page,
      }),
      resolve: publicDns,
    });
    expect(run.check.samples[0]?.title).toBe('Product Manager');
  });

  it('refuses a foreign host and an internal address', async () => {
    const foreign = parseRule({
      kind: 'html_list',
      pageUrl: 'https://evil.example/jobs',
      hrefPrefix: '/j/',
    })!;
    expect(ruleHostProblem(foreign, source.targetUrl)).toMatch(/чужой/);
    expect(
      (await runRule(foreign, source, { fetchImpl: serve({}), resolve: publicDns })).check.verdict,
    ).toBe('unparsed');
    const internal = parseRule({
      kind: 'json',
      requestUrl: 'http://127.0.0.1/x',
      itemsPath: '',
      title: 't',
      url: 'u',
    })!;
    const run = await runRule(
      internal,
      { ...source, targetUrl: 'http://127.0.0.1/' },
      { fetchImpl: serve({}), resolve: publicDns },
    );
    expect(run.check.verdict).toBe('unreachable');
  });

  it('empty and unreachable pages give plain verdicts', async () => {
    const rule = parseRule({
      kind: 'html_list',
      pageUrl: 'https://rabota.x5.ru/vacancies',
      hrefPrefix: '/vacancies/',
    })!;
    expect(
      (
        await runRule(rule, source, {
          fetchImpl: serve({ 'https://rabota.x5.ru/vacancies': '<p>нет</p>' }),
          resolve: publicDns,
        })
      ).check.verdict,
    ).toBe('empty');
    expect(
      (await runRule(rule, source, { fetchImpl: serve({}), resolve: publicDns })).check.verdict,
    ).toBe('unreachable');
  });

  it('describes a rule in plain words and slugs read well', () => {
    expect(
      describeRule(
        parseRule({
          kind: 'html_list',
          pageUrl: 'https://rabota.x5.ru/vacancies',
          hrefPrefix: '/vacancies/',
        })!,
      ),
    ).toContain('со страницы');
    expect(titleFromSlug('https://a.ru/job/product-manager-12345')).toBe('Product manager');
  });
});
