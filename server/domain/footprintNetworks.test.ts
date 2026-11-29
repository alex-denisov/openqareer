import { describe, expect, it } from 'vitest';
import type { CandidateFootprintAudit, CandidateFootprintFinding } from '../../shared/candidateFootprint';
import { footprintNetworkStatuses } from './footprintNetworks';

const CHECKED_AT = '2026-11-29T12:10:40.000Z';
const channel = (url: string, review: CandidateFootprintFinding['review'] = 'unreviewed') =>
  ({ id: 'c', adapter: 'youtube', sources: ['youtube'], kind: 'profile', url, review }) as unknown as CandidateFootprintFinding;

type State = 'checked' | 'source_error' | 'not_connected';
const status = (adapterId: string, state: State) =>
  ({ adapterId, state, sourcesChecked: 1, findingsCount: 0, checkedAt: CHECKED_AT }) as CandidateFootprintAudit['adapterStatuses'][number];

const audit = (
  findings: readonly CandidateFootprintFinding[],
  youtube: State | null = 'checked',
  others: Readonly<Record<string, State>> = {},
): CandidateFootprintAudit => ({
  id: 'a',
  candidateId: 'c',
  state: 'completed',
  selectedQueryIds: [],
  adapterStatuses: [
    ...(youtube ? [status('youtube', youtube)] : []),
    ...Object.entries(others).map(([adapterId, state]) => status(adapterId, state)),
  ],
  findings,
  ownershipConfirmedAt: '2026-11-26T00:00:00.000Z',
  startedAt: '2026-11-26T00:00:00.000Z',
  completedAt: CHECKED_AT,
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

  it('Instagram, TikTok и Reddit проверены по нику: «найдено» со страницей или «не найдено», с датой', () => {
    const page = {
      ...channel('https://www.tiktok.com/@ada_l'), adapter: 'tiktok', sources: ['tiktok'],
    } as CandidateFootprintFinding;
    const checked = audit([page], 'checked', { instagram: 'checked', tiktok: 'checked', reddit: 'source_error' });
    const other = Object.fromEntries(
      footprintNetworkStatuses(checked, [], ['ada_l']).map((entry) => [entry.network, entry]),
    );
    expect(other.tiktok).toMatchObject({
      state: 'found', url: 'https://www.tiktok.com/@ada_l', checkedAt: CHECKED_AT, reason: null, unconfirmed: true,
    });
    expect(other.instagram).toMatchObject({ state: 'not_found', url: null, checkedAt: CHECKED_AT, reason: null });
    expect(other.reddit).toEqual({
      network: 'reddit', label: 'Reddit', state: 'check_yourself',
      url: 'https://www.reddit.com/search/?q=ada_l&type=people', checkedAt: null, reason: null,
    });
  });

  it('страница, отмеченная «не я», найденной не считается', () => {
    const page = {
      ...channel('https://www.instagram.com/ada_l/', 'not_self'), adapter: 'instagram', sources: ['instagram'],
    } as CandidateFootprintFinding;
    const [instagram] = footprintNetworkStatuses(audit([page], 'checked', { instagram: 'checked' }), [], ['ada_l']);
    expect(instagram).toMatchObject({ state: 'not_found', checkedAt: CHECKED_AT });
  });

  it('страница по нику, подтверждённая кандидатом, и канал по ссылке из профиля — без «не подтверждено»', () => {
    const mine = {
      ...channel('https://www.tiktok.com/@ada_l', 'confirmed_self'), adapter: 'tiktok', sources: ['tiktok'], match: 'unknown',
    } as CandidateFootprintFinding;
    const link = 'https://www.youtube.com/@ada';
    const own = { ...channel(link), match: 'likely_self' } as CandidateFootprintFinding;
    const statuses = footprintNetworkStatuses(audit([mine, own], 'checked', { tiktok: 'checked' }), [link], ['ada_l']);
    const other = Object.fromEntries(statuses.map((entry) => [entry.network, entry]));
    expect(other.tiktok).toMatchObject({ state: 'found' });
    expect(other.tiktok).not.toHaveProperty('unconfirmed');
    expect(other.youtube).not.toHaveProperty('unconfirmed');
  });
});
