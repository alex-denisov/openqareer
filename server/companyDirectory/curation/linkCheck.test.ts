import { describe, expect, it } from 'vitest';
import { CheckRateLimiter, checkLinkNow } from './linkCheck';

const publicDns = async (): Promise<boolean> => true;
const page =
  (body: string, status = 200) =>
  async () =>
    new Response(body, { status, headers: { 'content-type': 'text/html' } });
const jobsHtml = `<script type="application/ld+json">${JSON.stringify([
  {
    '@type': 'JobPosting',
    title: 'Senior QA Engineer',
    url: 'https://acme.com/jobs/1',
    datePosted: '2026-11-30',
    hiringOrganization: { name: 'Acme' },
  },
  {
    '@type': 'JobPosting',
    title: 'Backend Developer',
    url: 'https://acme.com/jobs/2',
    datePosted: '2026-11-30',
    hiringOrganization: { name: 'Acme' },
  },
])}</script>`;

describe('B817 check now', () => {
  it('reports a working page with samples and writes nothing', async () => {
    const r = await checkLinkNow('https://acme.com/careers', 'site', {
      fetchImpl: page(jobsHtml),
      resolve: publicDns,
    });
    expect(r).toMatchObject({ verdict: 'working', label: 'Работает', vacancies: 2 });
    expect('samples' in r && r.samples.map((s) => s.title)).toEqual([
      'Senior QA Engineer',
      'Backend Developer',
    ]);
  });

  it('says empty for a page without vacancies', async () => {
    const r = await checkLinkNow('https://acme.com/careers', 'site', {
      fetchImpl: page('<html><body>Hello</body></html>'),
      resolve: publicDns,
    });
    expect(r).toMatchObject({ verdict: 'empty', vacancies: 0 });
  });

  it('maps 404 to closed, 403 and network failure to unreachable', async () => {
    expect(
      await checkLinkNow('https://acme.com/x', 'site', {
        fetchImpl: page('', 404),
        resolve: publicDns,
      }),
    ).toMatchObject({ verdict: 'closed' });
    expect(
      await checkLinkNow('https://acme.com/x', 'site', {
        fetchImpl: page('', 403),
        resolve: publicDns,
      }),
    ).toMatchObject({ verdict: 'unreachable' });
    const boom = async () => {
      throw new Error('ECONNRESET');
    };
    expect(
      await checkLinkNow('https://acme.com/x', 'site', { fetchImpl: boom, resolve: publicDns }),
    ).toMatchObject({ verdict: 'unreachable' });
  });

  it('times out on a hanging site', async () => {
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    const r = await checkLinkNow('https://acme.com/x', 'site', {
      fetchImpl: hang,
      resolve: publicDns,
      timeoutMs: 30,
    });
    expect(r).toMatchObject({
      verdict: 'unreachable',
      reason: expect.stringContaining('не ответил'),
    });
  });

  it('refuses internal addresses and redirects into them without fetching them', async () => {
    expect(
      await checkLinkNow('http://169.254.169.254/latest', 'site', { resolve: publicDns }),
    ).toHaveProperty('rejected');
    const seen: string[] = [];
    const redirect = async (url: string) => {
      seen.push(url);
      return new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1:8080/admin' },
      });
    };
    const r = await checkLinkNow('https://acme.com/x', 'site', {
      fetchImpl: redirect,
      resolve: publicDns,
    });
    expect(r).toMatchObject({ verdict: 'unreachable' });
    expect(seen).toEqual(['https://acme.com/x']);
  });

  it('treats hh.ru and LinkedIn as reference links', async () => {
    expect(
      await checkLinkNow('https://hh.ru/employer/555', 'hh', { resolve: publicDns }),
    ).toMatchObject({ verdict: 'not_polled' });
    expect(
      await checkLinkNow('https://www.linkedin.com/company/acme', 'linkedin', {
        resolve: publicDns,
      }),
    ).toMatchObject({ verdict: 'not_polled' });
  });

  it('caps the page it reads', async () => {
    const huge = 'x'.repeat(5_000_000);
    const r = await checkLinkNow('https://acme.com/x', 'site', {
      fetchImpl: page(huge),
      resolve: publicDns,
    });
    expect(r).toMatchObject({ verdict: 'empty' });
  });

  it('limits checks per admin per window', () => {
    let at = 0;
    const limiter = new CheckRateLimiter(2, 1000, () => at);
    expect([
      limiter.allow('a'),
      limiter.allow('a'),
      limiter.allow('a'),
      limiter.allow('b'),
    ]).toEqual([true, true, false, true]);
    at = 1500;
    expect(limiter.allow('a')).toBe(true);
  });
});
