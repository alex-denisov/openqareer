import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, filtersToParams } from './companiesApi';
import { linkStateText, stateTone, whenLabel } from './companiesModel';

describe('filtersToParams', () => {
  it('sends only what is set', () => {
    expect(filtersToParams(EMPTY_FILTERS).toString()).toBe('limit=50&sort=vacancies');
  });
  it('pairs a link type with its state', () => {
    const params = filtersToParams({
      ...EMPTY_FILTERS,
      linkType: 'site',
      linkMode: 'state',
      linkState: 'unparsed',
    });
    expect(params.get('linkState')).toBe('site:unparsed');
  });
  it('state without a type matches any link', () => {
    const params = filtersToParams({ ...EMPTY_FILTERS, linkMode: 'state', linkState: 'empty' });
    expect(params.get('linkState')).toBe('any:empty');
  });
  it('presence and flags', () => {
    const params = filtersToParams({
      ...EMPTY_FILTERS,
      q: ' Икс ',
      linkType: 'ats',
      linkMode: 'none',
      suspiciousName: true,
      hasDemand: true,
      ats: 'Lever',
    });
    expect(params.get('noLink')).toBe('ats');
    expect(params.get('q')).toBe('Икс');
    expect(params.get('suspiciousName')).toBe('1');
    expect(params.get('hasDemand')).toBe('1');
    expect(params.get('ats')).toBe('lever');
  });
});

describe('model', () => {
  it('words a state pair', () => {
    expect(linkStateText('site:unparsed')).toBe('Страница вакансий: Не разобрана');
  });
  it('tones', () => {
    expect(stateTone('working')).toBe('ok');
    expect(stateTone('closed')).toBe('bad');
    expect(stateTone('empty')).toBe('warn');
  });
  it('time labels', () => {
    expect(whenLabel(null, 1)).toBe('не было');
    expect(whenLabel(0, 3 * 3_600_000)).toBe('3 ч назад');
  });
});
