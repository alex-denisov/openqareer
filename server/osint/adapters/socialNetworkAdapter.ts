import {
  FootprintSourceError,
  type FootprintAdapter,
  type FootprintFinding,
} from './footprintAdapter';
import { FootprintRequestGate, sharedFootprintRequestGate } from './requestScheduler';
import {
  discardResponseBody,
  readLimitedText,
  type UsernamePresenceInput,
} from './usernamePresenceAdapter';

/**
 * B668: Instagram, TikTok и Reddit по нику кандидата — открытая страница без входа и без
 * учёток, один запрос на сеть через общий бережный темп. Ответ без явного признака
 * «есть» или «нет» — проверка не удалась, а не «не найдено».
 */
export type SocialNetwork = 'instagram' | 'tiktok' | 'reddit';

type Verdict = 'present' | 'absent' | 'unknown';

interface NetworkCheck {
  readonly label: string;
  readonly requestUrl: (nick: string) => string;
  readonly profileUrl: (nick: string) => string;
  readonly accept: string;
  readonly verdict: (status: number, body: string, nick: string) => Verdict;
}

const REQUEST_TIMEOUT_MS = 15_000;
const NICK = /^[A-Za-z0-9._-]{1,30}$/u;
const USER_AGENT = 'Mozilla/5.0 (compatible; openqareer-footprint/1.0)';

const CHECKS: Readonly<Record<SocialNetwork, NetworkCheck>> = {
  instagram: {
    label: 'Instagram',
    requestUrl: (nick) => `https://www.instagram.com/${nick}/embed/`,
    profileUrl: (nick) => `https://www.instagram.com/${nick}/`,
    accept: 'text/html',
    verdict: (status, body) => {
      // Без входа закрытый профиль и несуществующий выглядят одинаково: «нет» не утверждаем.
      return status === 200 && body.includes('EmbedFrameWithProfile') ? 'present' : 'unknown';
    },
  },
  tiktok: {
    label: 'TikTok',
    requestUrl: (nick) => `https://www.tiktok.com/@${nick}`,
    profileUrl: (nick) => `https://www.tiktok.com/@${nick}`,
    accept: 'text/html',
    verdict: (status, body, nick) => {
      if (status !== 200) return 'unknown';
      if (body.includes('"statusCode":10221')) return 'absent';
      const sameNick = body.toLowerCase().includes(`"uniqueid":"${nick.toLowerCase()}"`);
      return body.includes('"statusCode":0') && sameNick ? 'present' : 'unknown';
    },
  },
  reddit: {
    label: 'Reddit',
    requestUrl: (nick) => `https://www.reddit.com/user/${nick}/about.json`,
    profileUrl: (nick) => `https://www.reddit.com/user/${nick}/`,
    accept: 'application/json',
    verdict: (status, body) => {
      if (status === 404) return 'absent';
      return status === 200 && /"kind":\s*"t2"/u.test(body) ? 'present' : 'unknown';
    },
  },
};

export interface SocialNetworkOptions {
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  readonly requestGate?: FootprintRequestGate;
}

function failed(network: SocialNetwork): FootprintSourceError {
  return new FootprintSourceError(network, 'source_error', 'Открытая страница не ответила однозначно.');
}

async function request(
  network: SocialNetwork,
  url: URL,
  signal: AbortSignal,
  fetcher: typeof fetch,
  gate: FootprintRequestGate,
): Promise<Response> {
  return gate.run(url.hostname, signal, async () => {
    try {
      return await fetcher(url.href, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: CHECKS[network].accept, 'user-agent': USER_AGENT },
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch {
      if (signal.aborted) throw signal.reason;
      throw failed(network);
    }
  });
}

function finding(network: SocialNetwork, nick: string, now: () => Date): FootprintFinding {
  const check = CHECKS[network];
  return {
    adapter: network,
    kind: 'profile',
    url: check.profileUrl(nick),
    title: check.label,
    detail: 'Страница с вашим ником существует.',
    match: 'unknown',
    observedAt: now().toISOString(),
    receipt: { method: 'GET', source: check.label, query: `username=${nick}` },
  };
}

async function runCheck(
  network: SocialNetwork,
  nick: string,
  signal: AbortSignal,
  options: SocialNetworkOptions,
): Promise<readonly FootprintFinding[]> {
  if (signal.aborted) throw signal.reason;
  if (!NICK.test(nick)) throw failed(network);
  const check = CHECKS[network];
  const response = await request(
    network,
    new URL(check.requestUrl(nick)),
    signal,
    options.fetch ?? globalThis.fetch,
    options.requestGate ?? sharedFootprintRequestGate,
  );
  const body = response.status === 200 ? await readLimitedText(response, network) : '';
  if (response.status !== 200) await discardResponseBody(response);
  const verdict = check.verdict(response.status, body, nick);
  if (verdict === 'unknown') throw failed(network);
  return verdict === 'present' ? [finding(network, nick, options.now ?? (() => new Date()))] : [];
}

export function createSocialNetworkAdapter(
  network: SocialNetwork,
  options: SocialNetworkOptions,
): FootprintAdapter<UsernamePresenceInput> {
  return {
    id: network,
    passive: true,
    run: (input, signal) => runCheck(network, input.username, signal, options),
  };
}
