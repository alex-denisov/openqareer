import { describe, expect, it } from 'vitest';
import { linkState, type LinkStateInput } from './linkState';

const NOW = Date.parse('2026-12-01T12:00:00Z');

function input(patch: Partial<LinkStateInput> = {}): LinkStateInput {
  return {
    sourceId: 'ats-greenhouse-acme',
    enabled: true,
    lastStatus: 'healthy',
    lastErrorMessage: null,
    lastSyncAt: '2026-12-01T10:00:00Z',
    itemsActive: 12,
    syncRequestedAt: null,
    syncStartedAt: null,
    pausedBecause: null,
    now: NOW,
    ...patch,
  };
}

describe('linkState', () => {
  it('healthy board with vacancies works', () => {
    expect(linkState(input()).code).toBe('working');
  });

  it('x5-group: healthy but zero vacancies is "empty"', () => {
    const state = linkState(input({ sourceId: 'src-company-site-x5-group', itemsActive: 0 }));
    expect(state.code).toBe('empty');
    expect(state.label).toBe('Вакансий нет');
  });

  it('Аксиома-Софт: quality gate failure is "unparsed", raw code only in detail', () => {
    const state = linkState(
      input({
        sourceId: 'src-company-site-aksioma-soft',
        lastStatus: 'error',
        lastErrorMessage: 'corporate_source_quality_failed: kept 0, bad_title 1, foreign_link 0',
        itemsActive: 0,
      }),
    );
    expect(state.code).toBe('unparsed');
    expect(state.reason).not.toContain('corporate_source_quality_failed');
    expect(state.detail).toContain('corporate_source_quality_failed');
  });

  it('closed board after repeated 404', () => {
    const state = linkState(
      input({
        lastStatus: 'error',
        lastErrorMessage: 'board_closed: 3 consecutive 404',
        itemsActive: 0,
      }),
    );
    expect(state.code).toBe('closed');
  });

  it.each([
    'vacancy_source_unreachable: 503',
    'vacancy_source_unreachable: 429 (linkedin_paused)',
    'The operation was aborted due to timeout',
    'fetch failed',
    'database is locked',
  ])('network or transient failure "%s" is "unreachable"', (message) => {
    const state = linkState(
      input({ lastStatus: 'error', lastErrorMessage: message, itemsActive: 0 }),
    );
    expect(state.code).toBe('unreachable');
    expect(state.reason).toBeTruthy();
  });

  it('unreadable payload is "unparsed"', () => {
    const state = linkState(
      input({
        lastStatus: 'error',
        lastErrorMessage: 'vacancy_source_payload_unreadable: bad json',
      }),
    );
    expect(state.code).toBe('unparsed');
  });

  it('source_not_configured is "not_polled"', () => {
    const state = linkState(
      input({
        lastStatus: 'error',
        lastErrorMessage: 'source_not_configured: obscura binary is not installed',
      }),
    );
    expect(state.code).toBe('not_polled');
  });

  it('no source id is "not_polled"', () => {
    expect(linkState(input({ sourceId: null })).code).toBe('not_polled');
  });

  it('never read is "waiting"; fresh manual request after the last sync too', () => {
    expect(linkState(input({ lastStatus: null, lastSyncAt: null })).code).toBe('waiting');
    expect(linkState(input({ syncRequestedAt: '2026-12-01T11:00:00Z' })).code).toBe('waiting');
  });

  it('a started sync that has not finished is "checking"; a stale start is ignored', () => {
    expect(linkState(input({ syncStartedAt: '2026-12-01T11:55:00Z' })).code).toBe('checking');
    expect(linkState(input({ syncStartedAt: '2026-11-30T11:55:00Z' })).code).toBe('working');
  });

  it('paused by liveness verdict', () => {
    const state = linkState(input({ pausedBecause: 'no_fresh_vacancies' }));
    expect(state.code).toBe('paused');
    expect(linkState(input({ pausedBecause: 'links_not_opening' })).code).toBe('paused');
  });

  it('disabled by the admin wins over everything', () => {
    expect(
      linkState(input({ enabled: false, lastStatus: 'error', lastErrorMessage: 'fetch failed' }))
        .code,
    ).toBe('disabled');
  });

  it('degraded with vacancies still works; unknown error is "unreachable"', () => {
    expect(linkState(input({ lastStatus: 'degraded' })).code).toBe('working');
    expect(
      linkState(input({ lastStatus: 'error', lastErrorMessage: 'weird', itemsActive: 0 })).code,
    ).toBe('unreachable');
  });
});
