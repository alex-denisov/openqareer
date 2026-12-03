import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, filtersToParams } from './companiesApi';
import { linkStateText, sourceCellText, stateTone, whenLabel } from './companiesModel';

describe('filtersToParams', () => {
  it('sends only what is set', () => {
    expect(filtersToParams(EMPTY_FILTERS).toString()).toBe('limit=50&sort=vacancies');
  });
  it('sends the view, source statuses and a source sort', () => {
    const params = filtersToParams({
      ...EMPTY_FILTERS,
      view: 'problem',
      sources: { site: 'none', ats: 'unreachable', hh: '', linkedin: 'problem' },
      sort: 'ats_desc',
    });
    expect(params.get('view')).toBe('problem');
    expect(params.get('source')).toBe('site:none,ats:unreachable,linkedin:problem');
    expect(params.get('sort')).toBe('ats_desc');
  });
  it('presence and flags', () => {
    const params = filtersToParams({
      ...EMPTY_FILTERS,
      q: ' Икс ',
      suspiciousName: true,
      hasDemand: true,
      ats: 'Lever',
    });
    expect(params.get('q')).toBe('Икс');
    expect(params.get('suspiciousName')).toBe('1');
    expect(params.get('hasDemand')).toBe('1');
    expect(params.get('ats')).toBe('lever');
  });
});

describe('sourceCellText', () => {
  it('words every status, with the vacancy count only for a working source', () => {
    expect(sourceCellText({ code: null, vacancies: 0 })).toBe('Нет ссылки');
    expect(sourceCellText({ code: 'working', vacancies: 12 })).toBe('Работает, 12 вакансий');
    expect(sourceCellText({ code: 'working', vacancies: 1 })).toBe('Работает, 1 вакансия');
    expect(sourceCellText({ code: 'working', vacancies: null })).toBe('Работает');
    expect(sourceCellText({ code: 'waiting', vacancies: 0 })).toBe('Ждёт обхода');
    expect(sourceCellText({ code: 'unreachable', vacancies: 0 })).toBe('Недоступна');
    expect(sourceCellText({ code: 'paused', vacancies: 0 })).toBe('На паузе');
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
