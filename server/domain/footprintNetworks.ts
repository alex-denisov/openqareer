import type { CandidateFootprintAudit } from '../../shared/candidateFootprint';
import type { FootprintNetworkStatus } from '../../shared/footprintRisk';
import { isPlatformServiceUrl, networkOf, pageKey } from '../osint/footprintOwnership';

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

function youtubeState(
  audit: CandidateFootprintAudit | null,
  link: string | undefined,
): FootprintNetworkStatus['state'] {
  if (!link || audit?.state !== 'completed') return 'not_checked';
  const key = pageKey(link);
  const found = audit.findings.some(
    (finding) =>
      (finding.sources ?? [finding.adapter]).includes('youtube') &&
      finding.review !== 'not_self' &&
      finding.url !== null &&
      pageKey(finding.url) === key,
  );
  if (found) return 'found';
  const status = audit.adapterStatuses.find((entry) => entry.adapterId === 'youtube');
  return status?.state === 'checked' ? 'not_found' : 'not_checked';
}

/**
 * B668: состояние по каждой из четырёх сетей. YouTube проверяется официальным API по ссылке
 * из профиля; Instagram, TikTok и Reddit разрешённого способа не имеют — «не проверено» и
 * ссылка, которую кандидат открывает сам.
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
    if (network === 'youtube') {
      return { network, label, state: youtubeState(audit, link), url: link ?? null };
    }
    const url = link ?? (nick ? BY_NICK[network](nick) : null);
    return { network, label, state: 'not_checked' as const, url };
  });
}
