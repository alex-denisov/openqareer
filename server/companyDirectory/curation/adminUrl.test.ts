import { describe, expect, it } from 'vitest';
import { checkAdminUrl, detectLink, fetchGuarded, parseAdminUrl } from './adminUrl';

const publicDns = async (): Promise<boolean> => true;

describe('B817 admin address guard (SSRF)', () => {
  it.each([
    'http://127.0.0.1/jobs',
    'http://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'http://[::1]/',
    'http://localhost/jobs',
    'http://intranet/jobs',
    'https://user:pw@example.com/',
    'https://example.com:8443/',
    'ftp://example.com/',
    'javascript:alert(1)',
    'http://2130706433/',
    'http://metadata.google.internal/',
  ])('rejects %s', (raw) => {
    expect(parseAdminUrl(raw).ok).toBe(false);
  });

  it('accepts a public address, adds https and drops the fragment', () => {
    const parsed = parseAdminUrl('careers.example.com/jobs#top');
    expect(parsed.ok && parsed.url.href).toBe('https://careers.example.com/jobs');
  });

  it('rejects a public name that resolves to a private address', async () => {
    const result = await checkAdminUrl('https://evil.example.com/', async () => false);
    expect(result.ok).toBe(false);
  });

  it('re-checks every redirect hop', async () => {
    const hops = ['https://a.example.com/', 'http://169.254.169.254/'];
    let n = 0;
    const result = await fetchGuarded(new URL('https://a.example.com/'), {
      signal: new AbortController().signal,
      resolve: async (host) => host !== '169.254.169.254',
      fetchImpl: async () =>
        new Response(null, { status: 302, headers: { location: hops[(n += 1) % 2] } }),
    });
    expect(result.ok).toBe(false);
  });

  it('follows a safe redirect to the final response', async () => {
    let n = 0;
    const result = await fetchGuarded(new URL('https://a.example.com/'), {
      signal: new AbortController().signal,
      resolve: publicDns,
      fetchImpl: async () =>
        n++ === 0
          ? new Response(null, { status: 301, headers: { location: '/jobs' } })
          : new Response('ok', { status: 200 }),
    });
    expect(result.ok && result.finalUrl.pathname).toBe('/jobs');
  });

  it('recognises platform and board id from the address', () => {
    expect(detectLink(new URL('https://boards.greenhouse.io/acme'))).toEqual({
      type: 'ats',
      platform: 'greenhouse',
      boardId: 'acme',
    });
    expect(detectLink(new URL('https://www.linkedin.com/jobs/search/?f_C=1234'))).toMatchObject({
      type: 'linkedin',
      boardId: '1234',
    });
    expect(detectLink(new URL('https://hh.ru/employer/555'))).toMatchObject({
      type: 'hh',
      boardId: '555',
    });
    expect(detectLink(new URL('https://acme.com/careers')).type).toBe('site');
  });
});
