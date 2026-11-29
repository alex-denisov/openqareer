import { describe, expect, it } from 'vitest';
import type { FootprintFinding } from './adapters/footprintAdapter';
import type { CandidateFootprintFinding } from '../../shared/candidateFootprint';
import {
  isPlatformServiceUrl,
  pageOf,
  previousWithOwnership,
  withOwnership,
} from './footprintOwnership';

const found = (adapter: string, url: string, kind = 'profile'): FootprintFinding => ({
  adapter,
  kind,
  url,
  title: 't',
  detail: 'd',
  match: 'likely_self',
  observedAt: '2026-11-26T00:00:00.000Z',
  receipt: { method: 'GET', source: 's', query: `url=${url}` },
});

describe('B668: служебные и брендовые аккаунты площадок', () => {
  it.each([
    'https://www.youtube.com/@YouTube',
    'https://youtube.com/@youtube/',
    'https://m.youtube.com/@Google',
    'https://www.youtube.com/channel/UCBR8-60-B28hp2BmDPdntcQ',
    'https://www.youtube.com/user/YouTube',
    'https://www.youtube.com/',
    'https://www.instagram.com/instagram/',
    'https://www.tiktok.com/@tiktok',
    'https://www.reddit.com/user/reddit/',
    'https://www.reddit.com/u/Reddit',
  ])('%s — не страница кандидата', (url) => {
    expect(isPlatformServiceUrl(url)).toBe(true);
  });

  it.each([
    'https://www.youtube.com/@ada',
    'https://www.instagram.com/msokolova/',
    'https://www.tiktok.com/@msokolova',
    'https://www.reddit.com/user/msokolova',
    'https://t.me/alexey_denisov',
    'https://github.com/youtube',
  ])('%s — может быть страницей кандидата', (url) => {
    expect(isPlatformServiceUrl(url)).toBe(false);
  });

  it('у архивной копии страница — исходный адрес', () => {
    expect(
      pageOf('https://web.archive.org/web/20221117015233/https://www.youtube.com/@YouTube'),
    ).toBe('https://www.youtube.com/@YouTube');
    expect(pageOf('https://github.com/ada')).toBe('https://github.com/ada');
  });
});

describe('B668: «скорее вы» только по ссылке из профиля', () => {
  const owned = ['https://t.me/alexey_denisov', 'https://www.youtube.com/@Ada'];

  it('архив и канал по ссылке из профиля — «скорее вы»', () => {
    const result = withOwnership(
      [
        found(
          'wayback',
          'https://web.archive.org/web/20240101000000/https://t.me/alexey_denisov',
          'archive',
        ),
        found('youtube', 'https://youtube.com/@ada/'),
      ],
      owned,
    );
    expect(result.map((finding) => finding.match)).toEqual(['likely_self', 'likely_self']);
  });

  it('страница по нику и архив догаданной ссылки — «не подтверждено»', () => {
    const result = withOwnership(
      [
        found('sherlock', 'https://www.duolingo.com/profile/alexey_denisov'),
        found('maigret', 'https://github.com/alexeydenisov'),
        found(
          'wayback',
          'https://web.archive.org/web/20240101000000/https://www.linkedin.com/in/alexey_denisov',
          'archive',
        ),
      ],
      owned,
    );
    expect(result.map((finding) => finding.match)).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('страница по нику, совпавшая со ссылкой из профиля, — «скорее вы»', () => {
    const [finding] = withOwnership([found('sherlock', 'https://t.me/alexey_denisov/')], owned);
    expect(finding.match).toBe('likely_self');
  });

  it('находки поиска по имени свою оценку сохраняют', () => {
    const [finding] = withOwnership(
      [found('exa', 'https://aeroleads.com/in/alexeydenisov', 'mention')],
      owned,
    );
    expect(finding.match).toBe('likely_self');
  });

  it('канал и архив брендового аккаунта площадки в находки не попадают', () => {
    const result = withOwnership(
      [
        found(
          'wayback',
          'https://web.archive.org/web/20221117015233/https://www.youtube.com/@YouTube',
          'archive',
        ),
        found('youtube', 'https://www.youtube.com/@YouTube'),
      ],
      [...owned, 'https://www.youtube.com/@YouTube'],
    );
    expect(result).toEqual([]);
  });
});

describe('B668: прежние находки по ссылке и нику пересчитываются', () => {
  const previous = (
    sources: string[],
    url: string,
    review: CandidateFootprintFinding['review'] = 'unreviewed',
  ) =>
    ({
      ...found(sources[0], url),
      id: url,
      sources,
      receipts: [],
      automatedMatch: 'likely_self',
      review,
      match: review === 'confirmed_self' ? 'confirmed_self' : 'likely_self',
    }) as CandidateFootprintFinding;

  it('по нику без ссылки из профиля — «не подтверждено»; решение кандидата остаётся', () => {
    const result = previousWithOwnership(
      [
        previous(['sherlock'], 'https://www.duolingo.com/profile/ada'),
        previous(['maigret'], 'https://github.com/ada', 'confirmed_self'),
        previous(['sherlock'], 'https://t.me/ada'),
        previous(['exa'], 'https://aeroleads.com/in/ada'),
        previous(['sherlock', 'exa'], 'https://habr.com/ada'),
      ],
      ['https://t.me/ada'],
    );
    expect(result.map((f) => [f.automatedMatch, f.match])).toEqual([
      ['unknown', 'unknown'],
      ['unknown', 'confirmed_self'],
      ['likely_self', 'likely_self'],
      ['likely_self', 'likely_self'],
      ['likely_self', 'likely_self'],
    ]);
  });
});
