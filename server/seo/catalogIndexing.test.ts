import { describe, expect, it } from 'vitest';
import {
  isIndexableListing,
  INDEXED_CARD_SUMMARY_MIN,
  CARD_SEEN_WITHIN_DAYS,
  LISTING_RETAIN_DAYS,
  DEEP_PAGE_NOINDEX_AFTER,
  isIndexableCard,
  isIndexablePage,
  validThroughOf,
} from './catalogIndexing';

const NOW = new Date('2026-10-20T12:00:00.000Z');

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 86_400_000).toISOString();
}

const valuable = {
  title: 'Frontend Developer',
  company: 'Acme',
  salaryLabel: '5 000 — 6 000 USD',
  summary: 'Build the hiring product end to end. '.repeat(4),
  publishedAt: daysAgo(2),
  lastSeenAt: daysAgo(0),
};

describe('isIndexableCard', () => {
  it('indexes a fresh card with salary, employer and an English role', () => {
    expect(isIndexableCard(valuable, NOW)).toBe(true);
  });

  it('11.11: indexes a card with a full text and no salary; drops one without employer or role', () => {
    expect(isIndexableCard({ ...valuable, salaryLabel: undefined }, NOW)).toBe(true);
    expect(
      isIndexableCard({ ...valuable, salaryLabel: undefined, summary: 'Бухгалтер' }, NOW),
    ).toBe(false);
    expect(isIndexableCard({ ...valuable, company: '  ' }, NOW)).toBe(false);
    expect(isIndexableCard({ ...valuable, title: 'Щебень' }, NOW)).toBe(false);
  });

  it('indexes a card admitted by the rollout: salary and snippet are no longer required', () => {
    const admitted = { ...valuable, salaryLabel: undefined, summary: '', rolloutAdmitted: true };
    expect(isIndexableCard(admitted, NOW)).toBe(true);
    expect(isIndexableCard({ ...admitted, company: ' ' }, NOW)).toBe(false);
    expect(isIndexableCard({ ...admitted, title: 'Щебень' }, NOW)).toBe(false);
    expect(isIndexableCard({ ...admitted, lastSeenAt: daysAgo(15) }, NOW)).toBe(false);
  });

  it('drops a card whose source passed no job text, so JobPosting would hold only the title', () => {
    expect(isIndexableCard({ ...valuable, summary: '' }, NOW)).toBe(false);
    // 03.11: our Russian summary of the loaded text counts as the description.
    expect(isIndexableCard({ ...valuable, summary: '', hasRuSummary: true }, NOW)).toBe(true);
    expect(isIndexableCard({ ...valuable, summary: 'Бухгалтер' }, NOW)).toBe(false);
    expect(
      isIndexableCard({ ...valuable, summary: 'x'.repeat(INDEXED_CARD_SUMMARY_MIN) }, NOW),
    ).toBe(true);
  });

  it('drops a card nobody has seen for more than the seen window', () => {
    expect(
      isIndexableCard({ ...valuable, lastSeenAt: daysAgo(CARD_SEEN_WITHIN_DAYS - 1) }, NOW),
    ).toBe(true);
    expect(
      isIndexableCard({ ...valuable, lastSeenAt: daysAgo(CARD_SEEN_WITHIN_DAYS + 1) }, NOW),
    ).toBe(false);
  });

  it('keeps a live card indexed past its first week (03.11: noindex on day 8)', () => {
    expect(isIndexableCard({ ...valuable, publishedAt: daysAgo(8) }, NOW)).toBe(true);
    expect(isIndexableCard({ ...valuable, publishedAt: daysAgo(60) }, NOW)).toBe(true);
  });

  it('drops a card whose source withdrawal date has passed', () => {
    expect(isIndexableCard({ ...valuable, withdrawnAt: daysAgo(1) }, NOW)).toBe(false);
    expect(isIndexableCard({ ...valuable, withdrawnAt: daysAgo(-5) }, NOW)).toBe(true);
  });

  it('a zero salary no longer blocks a card with a full text', () => {
    expect(isIndexableCard({ ...valuable, salaryLabel: '0 $' }, NOW)).toBe(true);
  });

  it('treats an unparseable or epoch-zero date as not indexable', () => {
    expect(isIndexableCard({ ...valuable, lastSeenAt: 'never' }, NOW)).toBe(false);
    expect(isIndexableCard({ ...valuable, publishedAt: '1970-01-01T00:00:00.000Z' }, NOW)).toBe(
      false,
    );
  });
});

describe('validThroughOf', () => {
  it('is the withdrawal date when the source named one', () => {
    expect(validThroughOf('2026-10-01T00:00:00.000Z', '2026-10-15T08:00:00.000Z')).toBe(
      '2026-10-15T08:00:00.000Z',
    );
  });

  it('is thirty days after posting otherwise', () => {
    expect(validThroughOf('2026-10-01T09:30:00.000Z')).toBe('2026-10-31T09:30:00.000Z');
  });

  it('counts the thirty days from the last sighting when it is later', () => {
    expect(validThroughOf('2026-09-01T00:00:00.000Z', undefined, '2026-10-20T00:00:00.000Z')).toBe(
      '2026-11-19T00:00:00.000Z',
    );
  });

  it('is absent when the posting date is unparseable', () => {
    expect(validThroughOf('soon')).toBeUndefined();
  });
});

describe('isIndexablePage', () => {
  it('indexes the first pages and leaves deep pagination to links only', () => {
    expect(isIndexablePage(1)).toBe(true);
    expect(isIndexablePage(DEEP_PAGE_NOINDEX_AFTER)).toBe(true);
    expect(isIndexablePage(DEEP_PAGE_NOINDEX_AFTER + 1)).toBe(false);
  });
});

describe('isIndexableListing', () => {
  it('indexes a place from 10 vacancies and a place+role from 5', () => {
    expect(isIndexableListing(9, false)).toBe(false);
    expect(isIndexableListing(10, false)).toBe(true);
    expect(isIndexableListing(4, true)).toBe(false);
    expect(isIndexableListing(5, true)).toBe(true);
  });

  it('keeps a once-indexed listing for the retain window while it has a vacancy', () => {
    const recent = { lastQualifiedAt: daysAgo(LISTING_RETAIN_DAYS - 1) };
    expect(isIndexableListing(1, true, recent, NOW)).toBe(true);
    expect(isIndexableListing(3, false, recent, NOW)).toBe(true);
    expect(isIndexableListing(0, true, recent, NOW)).toBe(false);
    expect(
      isIndexableListing(4, true, { lastQualifiedAt: daysAgo(LISTING_RETAIN_DAYS + 1) }, NOW),
    ).toBe(false);
    expect(isIndexableListing(4, true, {}, NOW)).toBe(false);
  });
});
