import { isPublicHost, resolvesPublic } from '../../connectors/publicHost';
import { CAREERS_URL_BOARDS } from '../../vacancies/companyDirectorySources';
import { detectEmbeddedAts } from '../../vacancies/embeddedAtsDetector';
import type { LinkType } from '../adminCompanies/companyLinks';

/**
 * B817 stage 2: an address typed by the admin is hostile input. Only http/https,
 * public DNS names on default ports, no credentials; every redirect hop and the
 * resolved addresses are checked again before anything is fetched.
 */
export type AdminUrlResult =
  { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string };

const MAX_URL_LENGTH = 2000;

export function parseAdminUrl(raw: string): AdminUrlResult {
  const text = raw.trim();
  if (text.length === 0 || text.length > MAX_URL_LENGTH) {
    return { ok: false, reason: 'Адрес пустой или слишком длинный.' };
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, reason: 'Адрес не читается.' };
  }
  if (!/^https?:$/.test(url.protocol)) {
    return { ok: false, reason: 'Допустимы только адреса http и https.' };
  }
  if (!isPublicHost(url)) {
    return { ok: false, reason: 'Адрес ведёт во внутреннюю сеть или на нестандартный порт.' };
  }
  url.hash = '';
  return { ok: true, url };
}

/** Parse plus DNS: every resolved address must be public. */
export async function checkAdminUrl(
  raw: string,
  resolve: (host: string) => Promise<boolean> = resolvesPublic,
): Promise<AdminUrlResult> {
  const parsed = parseAdminUrl(raw);
  if (!parsed.ok) return parsed;
  if (!(await resolve(parsed.url.hostname))) {
    return { ok: false, reason: 'Адрес не открывается из публичной сети.' };
  }
  return parsed;
}

export interface DetectedLink {
  readonly type: LinkType;
  readonly platform: string | null;
  readonly boardId: string | null;
}

const LINKEDIN_COMPANY = /linkedin\.com\/company\/([\w.%-]+)/i;
const HH_HOST = /(^|\.)hh\.(ru|kz|uz|by)$|(^|\.)headhunter\./i;

/** Platform and board id from the address alone (no network). */
export function detectLink(url: URL): DetectedLink {
  const host = url.hostname.toLowerCase();
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const orgId = url.searchParams.get('f_C');
    const slug = LINKEDIN_COMPANY.exec(url.href)?.[1] ?? null;
    return {
      type: 'linkedin',
      platform: 'linkedin',
      boardId: orgId && /^\d+$/.test(orgId) ? orgId : slug,
    };
  }
  if (HH_HOST.test(host)) {
    const id = /\/employer\/(\d+)/.exec(url.pathname)?.[1] ?? null;
    return { type: 'hh', platform: 'hh', boardId: id };
  }
  for (const [pattern, provider] of CAREERS_URL_BOARDS) {
    const match = pattern.exec(url.href);
    if (match?.[1]) return { type: 'ats', platform: provider, boardId: match[1] };
  }
  const embedded = detectEmbeddedAts(url.href);
  if (embedded)
    return { type: 'ats', platform: embedded.provider, boardId: embedded.orgId ?? null };
  return { type: 'site', platform: null, boardId: null };
}

export const MAX_REDIRECTS = 4;

export type GuardedFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * GET that follows redirects by hand and re-checks each hop. Returns the final
 * response and its address, or a plain reason when a hop is not public.
 */
export async function fetchGuarded(
  start: URL,
  options: {
    readonly fetchImpl: GuardedFetch;
    readonly signal: AbortSignal;
    readonly resolve?: (host: string) => Promise<boolean>;
    readonly headers?: Record<string, string>;
  },
): Promise<
  | { readonly ok: true; readonly response: Response; readonly finalUrl: URL }
  | { readonly ok: false; readonly reason: string }
> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const checked = await checkAdminUrl(current.href, options.resolve);
    if (!checked.ok)
      return {
        ok: false,
        reason: hop === 0 ? checked.reason : 'Адрес перенаправляет во внутреннюю сеть.',
      };
    const response = await options.fetchImpl(checked.url.href, {
      method: 'GET',
      redirect: 'manual',
      signal: options.signal,
      headers: options.headers,
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => undefined);
      try {
        current = new URL(location, checked.url);
      } catch {
        return { ok: false, reason: 'Адрес перенаправляет на нечитаемый адрес.' };
      }
      continue;
    }
    return { ok: true, response, finalUrl: checked.url };
  }
  return { ok: false, reason: 'Слишком много перенаправлений.' };
}

export const MAX_PAGE_BYTES = 1_500_000;

async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_PAGE_BYTES));
}

/** A page read the safe way: public hosts only (every hop), size capped, no stealth fallback. Used by «Проверить сейчас» and by the crawler for admin addresses. */
export async function fetchPageText(
  url: URL,
  options: {
    fetchImpl?: GuardedFetch;
    resolve?: (host: string) => Promise<boolean>;
    signal: AbortSignal;
  },
): Promise<{ status: number; html: string } | { error: string }> {
  const fetched = await fetchGuarded(url, {
    fetchImpl: options.fetchImpl ?? ((target, init) => fetch(target, init)),
    signal: options.signal,
    resolve: options.resolve,
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; OpenQareerBot/1.0)',
      accept: 'text/html,application/json,*/*',
    },
  });
  if (!fetched.ok) return { error: fetched.reason };
  const ok = fetched.response.status < 400;
  const html = ok ? await readCapped(fetched.response) : '';
  if (!ok) await fetched.response.body?.cancel().catch(() => undefined);
  return { status: fetched.response.status, html };
}
