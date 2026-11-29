import { describe, expect, it } from 'vitest';
import { importedResidence } from './residenceImport';

const AT = '2026-11-29T18:00:00.000Z';
const OLD = '2026-11-01T10:00:00.000Z';

describe('B641: импорт заполняет город проживания', () => {
  it('город из импорта получает источник площадки', () => {
    const next = importedResidence(undefined, { contact: { location: 'Москва' } }, 'hh', AT);
    expect(next.contact?.location).toBe('Москва');
    expect(next.locationOrigin).toEqual({ kind: 'hh', at: AT });
  });

  it('город, который кандидат ввёл сам, импорт не перезаписывает', () => {
    const previous = {
      contact: { location: 'Москва' },
      locationOrigin: { kind: 'candidate_entered' as const, at: OLD },
    };
    const next = importedResidence(
      previous,
      { contact: { location: 'Dubai', links: [] } },
      'linkedin',
      AT,
    );
    expect(next.contact).toEqual({ location: 'Москва', links: [] });
    expect(next.locationOrigin).toEqual(previous.locationOrigin);
  });

  it('у hh.ru приоритет: импорт LinkedIn не меняет город из hh', () => {
    const previous = {
      contact: { location: 'Москва' },
      locationOrigin: { kind: 'hh' as const, at: OLD },
    };
    const next = importedResidence(previous, { contact: { location: 'Dubai' } }, 'linkedin', AT);
    expect(next.contact?.location).toBe('Москва');
    expect(next.locationOrigin?.kind).toBe('hh');
  });

  it('hh.ru меняет город из LinkedIn', () => {
    const previous = {
      contact: { location: 'Dubai' },
      locationOrigin: { kind: 'linkedin' as const, at: OLD },
    };
    const next = importedResidence(previous, { contact: { location: 'Москва' } }, 'hh', AT);
    expect(next.contact?.location).toBe('Москва');
    expect(next.locationOrigin).toEqual({ kind: 'hh', at: AT });
  });

  it('импорт без города оставляет прежний город', () => {
    const previous = {
      contact: { location: 'Москва' },
      locationOrigin: { kind: 'linkedin' as const, at: OLD },
    };
    const next = importedResidence(previous, { contact: {} }, 'linkedin', AT);
    expect(next.contact?.location).toBe('Москва');
    expect(next.locationOrigin).toEqual(previous.locationOrigin);
  });

  it('файл резюме без площадки даёт город без источника', () => {
    const next = importedResidence(undefined, { contact: { location: 'Москва' } }, undefined, AT);
    expect(next.contact?.location).toBe('Москва');
    expect(next.locationOrigin).toBeUndefined();
  });
});
