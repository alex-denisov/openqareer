import type { CandidateFootprintAudit } from '../../shared/candidateFootprint';
import type { FootprintNetworkStatus } from '../../shared/footprintRisk';
import { isPlatformServiceUrl, networkOf } from '../osint/footprintOwnership';

type Network = FootprintNetworkStatus['network'];

const NETWORKS: readonly { readonly network: Network; readonly label: string }[] = [
  { network: 'instagram', label: 'Instagram' },
  { network: 'tiktok', label: 'TikTok' },
  { network: 'youtube', label: 'YouTube' },
  { network: 'reddit', label: 'Reddit' },
];

/** Поиск площадки по нику — для кандидата, когда проверка сети не удалась. */
const SEARCH_BY_NICK: Readonly<Record<Exclude<Network, 'youtube'>, (nick: string) => string>> = {
  instagram: (nick) => `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(nick)}`,
  tiktok: (nick) => `https://www.tiktok.com/search/user?q=${encodeURIComponent(nick)}`,
  reddit: (nick) => `https://www.reddit.com/search/?q=${encodeURIComponent(nick)}&type=people`,
};

function notChecked(network: Network, label: string, url: string | null, reason: string): FootprintNetworkStatus {
  return { network, label, state: 'not_checked', url, checkedAt: null, reason };
}

function youtubeReason(audit: CandidateFootprintAudit | null, link: string | undefined, nick: string | undefined): string {
  const status = audit?.adapterStatuses.find((entry) => entry.adapterId === 'youtube');
  if (status?.state === 'source_error' || status?.state === 'not_connected') {
    return 'YouTube не ответил, проверьте снова позже';
  }
  return link || nick ? 'В последнюю проверку не входил' : 'Нет ника или ссылки на канал';
}

/** Сеть проверена в последнем запуске: «найдено» со страницей или «не найдено», с датой. */
function checkedStatus(
  audit: CandidateFootprintAudit | null,
  network: Network,
  label: string,
  link: string | undefined,
): FootprintNetworkStatus | null {
  const status = audit?.state === 'completed'
    ? audit.adapterStatuses.find((entry) => entry.adapterId === network)
    : undefined;
  if (status?.state !== 'checked') return null;
  const page = audit!.findings.find((finding) =>
    (finding.sources?.length ? finding.sources : [finding.adapter]).includes(network) &&
    finding.review !== 'not_self' && finding.url !== null && !isPlatformServiceUrl(finding.url));
  const checkedAt = status.checkedAt ?? audit!.completedAt ?? null;
  const unconfirmed = page && page.review !== 'confirmed_self' && page.match !== 'likely_self';
  return page
    ? { network, label, state: 'found', url: page.url, checkedAt, reason: null, ...(unconfirmed ? { unconfirmed: true } : {}) }
    : { network, label, state: 'not_found', url: link ?? null, checkedAt, reason: null };
}

/** YouTube: канал по ссылке из профиля или по нику, через официальный API. */
function youtubeStatus(
  audit: CandidateFootprintAudit | null,
  link: string | undefined,
  nick: string | undefined,
): FootprintNetworkStatus {
  return checkedStatus(audit, 'youtube', 'YouTube', link)
    ?? notChecked('youtube', 'YouTube', link ?? null, youtubeReason(audit, link, nick));
}

/**
 * B668: состояние по каждой из четырёх сетей. YouTube проверяется официальным API по ссылке
 * из профиля и по нику; Instagram, TikTok и Reddit — открытой страницей по нику. Если сеть
 * не проверена — «проверьте сами» со ссылкой на поиск площадки по нику.
 */
export function footprintNetworkStatuses(
  audit: CandidateFootprintAudit | null,
  ownedProfileUrls: readonly string[],
  usernames: readonly string[],
): readonly FootprintNetworkStatus[] {
  const owned = ownedProfileUrls.filter((url) => !isPlatformServiceUrl(url));
  const nick = usernames[0];
  return NETWORKS.map(({ network, label }) => {
    const link = owned.find((url) => networkOf(url) === network);
    if (network === 'youtube') return youtubeStatus(audit, link, nick);
    const checked = checkedStatus(audit, network, label, link);
    if (checked) return checked;
    // Проверка не удалась или не шла: кандидат смотрит сам; почему — не показываем (B263).
    const url = nick ? SEARCH_BY_NICK[network](nick) : link ?? null;
    return { network, label, state: 'check_yourself', url, checkedAt: null, reason: null };
  });
}
