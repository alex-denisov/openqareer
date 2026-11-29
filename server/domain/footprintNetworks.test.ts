import { describe, expect, it } from 'vitest';
import type { CandidateFootprintAudit, CandidateFootprintFinding } from '../../shared/candidateFootprint';
import { footprintNetworkStatuses } from './footprintNetworks';

const CHECKED_AT = '2026-11-29T12:10:40.000Z';
const channel = (url: string, review: CandidateFootprintFinding['review'] = 'unreviewed') =>
  ({ id: 'c', adapter: 'youtube', sources: ['youtube'], kind: 'profile', url, review }) as unknown as CandidateFootprintFinding;

const audit = (
  findings: readonly CandidateFootprintFinding[],
  youtube: 'checked' | 'source_error' | 'not_connected' | null = 'checked',
): CandidateFootprintAudit => ({
  id: 'a',
  candidateId: 'c',
  state: 'completed',
  selectedQueryIds: [],
  adapterStatuses: youtube
    ? [{ adapterId: 'youtube', state: youtube, sourcesChecked: 1, findingsCount: findings.length, checkedAt: CHECKED_AT }]
    : [],
  findings,
  ownershipConfirmedAt: '2026-11-26T00:00:00.000Z',
  startedAt: '2026-11-26T00:00:00.000Z',
});

const youtubeOf = (statuses: ReturnType<typeof footprintNetworkStatuses>) =>
  statuses.find((status) => status.network === 'youtube')!;

describe('B668: состояние по четырём сетям', () => {
  it('всегда четыре строки в порядке Instagram, TikTok, YouTube, Reddit', () => {
    const statuses = footprintNetworkStatuses(null, [], []);
    expect(statuses.map((status) => status.label)).toEqual(['Instagram', 'TikTok', 'YouTube', 'Reddit']);
    expect(statuses.map((status) => status.state)).toEqual([
      'check_yourself', 'check_yourself', 'not_checked', 'check_yourself',
    ]);
  });

  it('канал по ссылке из профиля найден — с датой проверки', () => {
    const link = 'https://www.youtube.com/@ada';
    expect(youtubeOf(footprintNetworkStatuses(audit([channel(link)]), [link], []))).toMatchObject({
      state: 'found', url: link, checkedAt: CHECKED_AT, reason: null,
    });
  });

  it('канал по нику найден: ссылка на найденный канал', () => {
    const byNick = 'https://www.youtube.com/@ada_l';
    expect(youtubeOf(footprintNetworkStatuses(audit([channel(byNick)]), [], ['ada_l']))).toMatchObject({
      state: 'found', url: byNick, checkedAt: CHECKED_AT,
    });
  });

  it('проверен и не найден — с датой; отмеченный «не я» найденным не считается', () => {
    const link = 'https://www.youtube.com/@ada';
    expect(youtubeOf(footprintNetworkStatuses(audit([]), [], ['ada']))).toMatchObject({
      state: 'not_found', checkedAt: CHECKED_AT, reason: null,
    });
    expect(youtubeOf(footprintNetworkStatuses(audit([channel(link, 'not_self')]), [link], []))).toMatchObject({
      state: 'not_found',
    });
  });

  it('не проверено — всегда с причиной для кандидата', () => {
    expect(youtubeOf(footprintNetworkStatuses(audit([], 'source_error'), [], ['ada'])).reason)
      .toBe('YouTube не ответил, проверьте снова позже');
    expect(youtubeOf(footprintNetworkStatuses(audit([], null), [], [])).reason)
      .toBe('Нет ника или ссылки на канал');
    expect(youtubeOf(footprintNetworkStatuses(audit([], null), [], ['ada'])).reason)
      .toBe('В последнюю проверку не входил');
  });

  it('брендовый канал площадки не считается ссылкой кандидата', () => {
    const link = 'https://www.youtube.com/@YouTube';
    expect(youtubeOf(footprintNetworkStatuses(audit([channel(link)]), [link], []))).toMatchObject({
      state: 'not_found', url: null,
    });
  });

  it('Instagram, TikTok и Reddit: «проверьте сами» — поиск площадки по нику, без пояснения', () => {
    const statuses = footprintNetworkStatuses(audit([]), ['https://www.instagram.com/ada.l/'], ['ada_l']);
    const other = Object.fromEntries(statuses.map((status) => [status.network, status]));
    expect(other.instagram).toEqual({
      network: 'instagram', label: 'Instagram', state: 'check_yourself',
      url: 'https://www.instagram.com/explore/search/keyword/?q=ada_l', checkedAt: null, reason: null,
    });
    expect(other.tiktok?.url).toBe('https://www.tiktok.com/search/user?q=ada_l');
    expect(other.reddit?.url).toBe('https://www.reddit.com/search/?q=ada_l&type=people');
  });

  it('без ника — ссылка из профиля; ни ника, ни ссылки — без «Открыть»', () => {
    const statuses = footprintNetworkStatuses(audit([]), ['https://www.instagram.com/ada.l/'], []);
    const other = Object.fromEntries(statuses.map((status) => [status.network, status]));
    expect(other.instagram?.url).toBe('https://www.instagram.com/ada.l/');
    expect(other.tiktok).toMatchObject({ state: 'check_yourself', url: null, reason: null });
  });
});
