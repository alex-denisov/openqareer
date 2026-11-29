import type {
  CandidateFootprintAudit,
  CandidateFootprintFinding,
} from '../../shared/candidateFootprint';
import type { FootprintFinding } from './adapters/footprintAdapter';

/**
 * B668: какие находки можно засчитать кандидату. Страница площадки самой площадки
 * (канал @YouTube, профиль instagram) кандидату не принадлежит; «скорее вы» у находки
 * по ссылке или нику — только когда страница совпала со ссылкой из профиля кандидата.
 */
export type FootprintNetwork = 'instagram' | 'tiktok' | 'youtube' | 'reddit';

const NETWORK_HOSTS: Readonly<Record<string, FootprintNetwork>> = {
  'youtube.com': 'youtube',
  'm.youtube.com': 'youtube',
  'instagram.com': 'instagram',
  'tiktok.com': 'tiktok',
  'reddit.com': 'reddit',
  'old.reddit.com': 'reddit',
};

/** Официальные аккаунты площадок и их владельцев — не страницы кандидатов. */
const SERVICE_HANDLES: Readonly<Record<FootprintNetwork, ReadonlySet<string>>> = {
  youtube: new Set([
    'youtube',
    'youtubecreators',
    'youtubemusic',
    'youtubeshorts',
    'youtubekids',
    'youtubetv',
    'youtubegaming',
    'teamyoutube',
    'youtubeoriginals',
    'google',
    'googledevelopers',
    'android',
    'ucbr8-60-b28hp2bmdpdntcq',
  ]),
  instagram: new Set([
    'instagram',
    'creators',
    'meta',
    'facebook',
    'threads',
    'instagramforbusiness',
  ]),
  tiktok: new Set(['tiktok', 'tiktokcreators', 'tiktokshop', 'tiktokforbusiness']),
  reddit: new Set(['reddit', 'redditads', 'redditcares']),
};

/** Ссылки и ники: им «скорее вы» ставится только по ссылке из профиля. */
const LINK_ADAPTERS = new Set(['sherlock', 'maigret', 'wayback', 'youtube', 'instagram', 'tiktok', 'reddit']);
const ARCHIVE_PREFIX = /^https?:\/\/web\.archive\.org\/web\/\d{1,14}[a-z_]*\/(.+)$/iu;

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function bareHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./u, '');
}

function segments(url: URL): readonly string[] {
  return url.pathname
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part).toLowerCase();
      } catch {
        return part.toLowerCase();
      }
    });
}

export function networkOf(raw: string): FootprintNetwork | null {
  const url = parse(raw);
  return url ? (NETWORK_HOSTS[bareHost(url)] ?? null) : null;
}

/** Имя аккаунта в адресе сети; не страница аккаунта — `null`. */
function accountName(network: FootprintNetwork, parts: readonly string[]): string | null {
  const [first, second] = parts;
  if (!first) return null;
  if (network === 'youtube' || network === 'tiktok') {
    if (first.startsWith('@')) return first.slice(1);
    if (network === 'youtube' && ['channel', 'user', 'c'].includes(first)) return second ?? null;
    return null;
  }
  if (network === 'reddit') return ['user', 'u'].includes(first) ? (second ?? null) : null;
  return first;
}

/** Главная страница сети или аккаунт самой площадки. */
export function isPlatformServiceUrl(raw: string): boolean {
  const url = parse(raw);
  const network = url ? NETWORK_HOSTS[bareHost(url)] : undefined;
  if (!url || !network) return false;
  const parts = segments(url);
  if (parts.length === 0) return true;
  const name = accountName(network, parts);
  return name !== null && SERVICE_HANDLES[network].has(name);
}

/** Страница, о которой находка: у архивной копии — исходный адрес. */
export function pageOf(url: string): string {
  return url.match(ARCHIVE_PREFIX)?.[1] ?? url;
}

/** Ключ сравнения страниц: без www/m, протокола, регистра и конечной косой черты. */
export function pageKey(raw: string): string {
  const url = parse(raw);
  if (!url) return raw.trim().toLowerCase();
  const host = bareHost(url).replace(/^m\./u, '');
  return `${host}/${segments(url).join('/')}`;
}

export function isPlatformServiceFinding(finding: Pick<FootprintFinding, 'url'>): boolean {
  return Boolean(finding.url && isPlatformServiceUrl(pageOf(finding.url)));
}

/**
 * Находки по ссылке и нику: брендовые аккаунты площадок выпадают, «скорее вы» остаётся
 * только там, где страница совпала со ссылкой из профиля. Поиск по имени свою оценку держит.
 */
export function withOwnership(
  findings: readonly FootprintFinding[],
  ownedProfileUrls: readonly string[],
): readonly FootprintFinding[] {
  const owned = new Set(ownedProfileUrls.filter((url) => !isPlatformServiceUrl(url)).map(pageKey));
  return findings
    .filter((finding) => !isPlatformServiceFinding(finding))
    .map((finding) => {
      if (!LINK_ADAPTERS.has(finding.adapter) || finding.match !== 'likely_self') return finding;
      const mine = finding.url !== null && owned.has(pageKey(pageOf(finding.url)));
      return mine ? finding : { ...finding, match: 'unknown' };
    });
}

/**
 * B668: прежние находки, найденные только по ссылке или нику, пересчитываются по тому же
 * правилу: «скорее вы» остаётся, только если страница — ссылка из профиля. Решение
 * кандидата («это я», «не я») не трогаем.
 */
export function previousWithOwnership(
  findings: readonly CandidateFootprintFinding[],
  ownedProfileUrls: readonly string[],
): readonly CandidateFootprintFinding[] {
  const owned = new Set(ownedProfileUrls.filter((url) => !isPlatformServiceUrl(url)).map(pageKey));
  return findings.map((finding) => {
    const sources = finding.sources?.length ? finding.sources : [finding.adapter];
    if (
      finding.automatedMatch !== 'likely_self' ||
      !sources.every((source) => LINK_ADAPTERS.has(source))
    ) {
      return finding;
    }
    if (finding.url !== null && owned.has(pageKey(pageOf(finding.url)))) return finding;
    return {
      ...finding,
      automatedMatch: 'unknown',
      match: finding.review === 'unreviewed' ? 'unknown' : finding.match,
    };
  });
}

/**
 * B668: находки прежних проверок по тем же правилам — страницы самих площадок
 * (снимки канала @YouTube) убираются; без изменений возвращается та же проверка.
 */
export function withoutPlatformPages(
  audit: CandidateFootprintAudit | null,
): CandidateFootprintAudit | null {
  if (!audit || !audit.findings.some(isPlatformServiceFinding)) return audit;
  return {
    ...audit,
    findings: audit.findings.filter((finding) => !isPlatformServiceFinding(finding)),
  };
}

/** Читает последнюю проверку и один раз сохраняет её очищенной; идущую проверку не трогает. */
export function cleanedLatestFootprintAudit(
  repo:
    | {
        getLatestFootprintAudit(candidateId: string): CandidateFootprintAudit | null;
        saveFootprintAudit(audit: CandidateFootprintAudit): void;
      }
    | undefined,
  candidateId: string,
): CandidateFootprintAudit | null {
  const audit = repo?.getLatestFootprintAudit(candidateId) ?? null;
  if (!audit || audit.state === 'pending') return audit;
  const cleaned = withoutPlatformPages(audit);
  if (cleaned !== audit && cleaned) repo?.saveFootprintAudit(cleaned);
  return cleaned;
}
