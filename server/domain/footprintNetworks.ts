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

/** Страница по нику — кандидат открывает её сам; сервер туда не ходит. */
const BY_NICK: Readonly<Record<Exclude<Network, 'youtube'>, (nick: string) => string>> = {
  instagram: (nick) => `https://www.instagram.com/${nick}/`,
  tiktok: (nick) => `https://www.tiktok.com/@${nick}`,
  reddit: (nick) => `https://www.reddit.com/user/${nick}/`,
};

/** S13-platform-research, B668: у Instagram, TikTok и Reddit разрешённого способа проверки нет. */
const NOT_ALLOWED = 'Площадка не разрешает автоматический поиск';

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

/** YouTube: канал по ссылке из профиля или по нику, через официальный API. */
function youtubeStatus(
  audit: CandidateFootprintAudit | null,
  link: string | undefined,
  nick: string | undefined,
): FootprintNetworkStatus {
  const base = { network: 'youtube', label: 'YouTube' } as const;
  const status = audit?.state === 'completed'
    ? audit.adapterStatuses.find((entry) => entry.adapterId === 'youtube')
    : undefined;
  if (status?.state !== 'checked') return notChecked('youtube', 'YouTube', link ?? null, youtubeReason(audit, link, nick));
  const channel = audit!.findings.find((finding) =>
    (finding.sources?.length ? finding.sources : [finding.adapter]).includes('youtube') &&
    finding.review !== 'not_self' && finding.url !== null && !isPlatformServiceUrl(finding.url));
  const checkedAt = status.checkedAt ?? audit!.completedAt ?? null;
  return channel
    ? { ...base, state: 'found', url: channel.url, checkedAt, reason: null }
    : { ...base, state: 'not_found', url: link ?? null, checkedAt, reason: null };
}

/**
 * B668: состояние по каждой из четырёх сетей. YouTube проверяется официальным API по ссылке
 * из профиля и по нику; Instagram, TikTok и Reddit — «не проверено» с причиной и ссылкой,
 * которую кандидат открывает сам.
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
    return notChecked(network, label, link ?? (nick ? BY_NICK[network](nick) : null), NOT_ALLOWED);
  });
}
