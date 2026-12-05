import type { RegisteredVacancySource } from './defaultVacancySources';

/**
 * Company-owned feeds validated against directory evidence and live robots
 * rules. Instant Impact's feed was linked from its official careers page after
 * the company-board lead appeared in the MIT daily-jobs repository. Keep these
 * separate from aggregators: the feed employer is the company itself, and
 * companyKey keeps the source in employer tier.
 */
export const VERIFIED_COMPANY_RSS_SOURCES: readonly RegisteredVacancySource[] = [
  {
    id: 'src-company-rss-instant-impact',
    name: 'Instant Impact',
    type: 'rss',
    accessClass: 'open_web',
    market: 'Вакансии компании Instant Impact',
    addressStatus: 'live',
    enabled: true,
    targetUrl: 'https://careers.instant-impact.com/jobs.rss',
    companyKey: 'instant-impact',
    channelTier: 2,
    refreshIntervalMinutes: 720,
    itemsFoundTotal: 0,
    itemsActiveTotal: 0,
  },
];
