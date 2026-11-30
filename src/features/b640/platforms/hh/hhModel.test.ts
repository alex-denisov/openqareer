import { describe, expect, it } from 'vitest';
import type { CandidateConnection } from '../../../coach/coachApi';
import { buildHhView } from './hhModel';

const off: CandidateConnection = {
  platform: 'hh',
  available: true,
  capabilities: [],
  importsCareerHistory: true,
  status: 'disconnected',
};
const on: CandidateConnection = {
  platform: 'hh',
  available: true,
  capabilities: ['resume_read'],
  importsCareerHistory: true,
  status: 'connected',
  accessMode: 'native_session_snapshot',
  connectedAt: '2026-11-01T10:00:00Z',
  lastImportedAt: '2026-11-03T10:00:00Z',
  factCount: 4,
};

describe('buildHhView', () => {
  it('без подключения hh.ru или без записи о нём — «не подключён»', () => {
    expect(buildHhView([off], null)).toEqual({ kind: 'off' });
    expect(buildHhView([], null)).toEqual({ kind: 'off' });
  });
  it('собирает цифры из подключения и учёта действий', () => {
    const view = buildHhView([on], { raisedToday: 2, lastRaisedAt: '2026-11-16T09:40:00Z' });
    expect(view.kind).toBe('on');
    const ids = view.kind === 'on' ? view.stats.map((stat) => stat.id) : [];
    expect(ids).toEqual(['last', 'today', 'loaded']);
  });
  it('без учёта действий показывает только дату данных, нулей не выдумывает', () => {
    const view = buildHhView([on], null);
    expect(view.kind === 'on' && view.stats.map((stat) => stat.id)).toEqual(['loaded']);
  });
  it('без последнего поднятия строки о нём нет', () => {
    const view = buildHhView([on], { raisedToday: 0, lastRaisedAt: null });
    expect(view.kind === 'on' && view.stats.map((stat) => stat.id)).toEqual(['today', 'loaded']);
  });
  it('после чтения резюме hh.ru дата — время чтения, а не импорт профиля', () => {
    const snapshot = (readAt: string, read = true) => ({
      resumes: [{ id: 'r1', title: 'COO' }],
      selected: read ? { id: 'r1', title: 'COO', text: 'Опыт' } : null,
      readAt,
    });
    const stat = (readAt: string, read = true) => {
      const view = buildHhView([on], null, snapshot(readAt, read));
      return view.kind === 'on' ? view.stats.find((item) => item.id === 'loaded') : undefined;
    };
    const fresh = stat('2026-11-24T17:00:49Z');
    expect(fresh?.label).toBe('Резюме прочитаны');
    expect(fresh?.value).toMatch(/^24 ноября, \d\d:\d\d$/u);
    // Импорт новее чтения — дата всё равно чтения резюме: импорт резюме hh.ru не читает.
    expect(stat('2026-11-02T10:00:00Z')?.value).toMatch(/^2 ноября/u);
    // Прочитан только список — это тоже чтение резюме hh.ru.
    expect(stat('2026-11-24T17:00:49Z', false)?.value).toMatch(/^24 ноября/u);
  });
  it('резюме ещё не читали — дата импорта профиля с hh.ru, подписанная как импорт', () => {
    const view = buildHhView([on], null);
    const loaded = view.kind === 'on' ? view.stats.find((item) => item.id === 'loaded') : undefined;
    expect(loaded).toEqual({ id: 'loaded', label: 'Профиль загружен с hh.ru', value: '3 ноября' });
  });
  it('источник аналитики называет выбранное резюме и время чтения', () => {
    const view = buildHhView([on], null, {
      resumes: [{ id: 'r1', title: 'COO' }],
      selected: { id: 'r1', title: 'COO', text: 'Опыт' },
      readAt: '2026-11-24T17:00:49Z',
    });
    expect(view.kind === 'on' && view.source).toMatch(
      /^hh\.ru, страница резюме «COO», прочитана 24 ноября, \d\d:\d\d\.$/u,
    );
    const bare = buildHhView([on], null);
    expect(bare.kind === 'on' && bare.source).toBe(
      'Подключение hh.ru и журнал действий OpenQareer.',
    );
  });
});
