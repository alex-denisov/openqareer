import { describe, expect, it } from 'vitest';
import type {
  CandidateFootprintAudit,
  CandidateFootprintFinding,
} from '../../shared/candidateFootprint';
import { footprintNetworkStatuses } from './footprintNetworks';

const channel = (url: string, review: CandidateFootprintFinding['review'] = 'unreviewed') =>
  ({
    id: 'c',
    adapter: 'youtube',
    sources: ['youtube'],
    kind: 'profile',
    url,
    review,
  }) as unknown as CandidateFootprintFinding;

const audit = (
  findings: readonly CandidateFootprintFinding[],
  youtube: 'checked' | 'source_error' | null = 'checked',
): CandidateFootprintAudit => ({
  id: 'a',
  candidateId: 'c',
  state: 'completed',
  selectedQueryIds: [],
  adapterStatuses: youtube
    ? [{ adapterId: 'youtube', state: youtube, sourcesChecked: 1, findingsCount: findings.length }]
    : [],
  findings,
  ownershipConfirmedAt: '2026-11-26T00:00:00.000Z',
  startedAt: '2026-11-26T00:00:00.000Z',
});

const byNetwork = (statuses: ReturnType<typeof footprintNetworkStatuses>) =>
  Object.fromEntries(statuses.map((status) => [status.network, [status.state, status.url]]));

describe('B668: состояние по четырём сетям', () => {
  it('всегда четыре строки в порядке Instagram, TikTok, YouTube, Reddit', () => {
    const statuses = footprintNetworkStatuses(null, [], []);
    expect(statuses.map((status) => status.label)).toEqual([
      'Instagram',
      'TikTok',
      'YouTube',
      'Reddit',
    ]);
    expect(statuses.every((status) => status.state === 'not_checked' && status.url === null)).toBe(
      true,
    );
  });

  it('канал по ссылке из профиля найден', () => {
    const link = 'https://www.youtube.com/@ada';
    expect(byNetwork(footprintNetworkStatuses(audit([channel(link)]), [link], [])).youtube).toEqual(
      ['found', link],
    );
  });

  it('канал проверен и не найден', () => {
    const link = 'https://www.youtube.com/@ada';
    expect(byNetwork(footprintNetworkStatuses(audit([]), [link], [])).youtube).toEqual([
      'not_found',
      link,
    ]);
  });

  it('ошибка источника или нет ссылки на канал — не проверено', () => {
    const link = 'https://www.youtube.com/@ada';
    expect(
      byNetwork(footprintNetworkStatuses(audit([], 'source_error'), [link], [])).youtube,
    ).toEqual(['not_checked', link]);
    expect(byNetwork(footprintNetworkStatuses(audit([]), [], [])).youtube).toEqual([
      'not_checked',
      null,
    ]);
  });

  it('канал, отмеченный «не я», найденным не считается', () => {
    const link = 'https://www.youtube.com/@ada';
    expect(
      byNetwork(footprintNetworkStatuses(audit([channel(link, 'not_self')]), [link], [])).youtube,
    ).toEqual(['not_found', link]);
  });

  it('брендовый канал площадки не считается ссылкой кандидата', () => {
    const link = 'https://www.youtube.com/@YouTube';
    expect(byNetwork(footprintNetworkStatuses(audit([channel(link)]), [link], [])).youtube).toEqual(
      ['not_checked', null],
    );
  });

  it('Instagram, TikTok и Reddit не проверяются: ссылка из профиля или по нику', () => {
    const result = byNetwork(
      footprintNetworkStatuses(audit([]), ['https://www.instagram.com/ada.l/'], ['ada']),
    );
    expect(result.instagram).toEqual(['not_checked', 'https://www.instagram.com/ada.l/']);
    expect(result.tiktok).toEqual(['not_checked', 'https://www.tiktok.com/@ada']);
    expect(result.reddit).toEqual(['not_checked', 'https://www.reddit.com/user/ada/']);
  });
});
