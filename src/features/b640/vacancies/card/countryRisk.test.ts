import { describe, expect, it } from 'vitest';
import { countryRiskText } from './countryRisk';

describe('countryRiskText (v04f)', () => {
  it('блок EMEA без названной России — проверить страну', () => {
    expect(countryRiskText('EMEA')).toBe(
      'Сначала проверьте страну: удалённо только из EMEA, Россия в тексте не названа.',
    );
  });
  it('Россия названа — риска нет', () => {
    expect(countryRiskText('EMEA,RU')).toBeUndefined();
    expect(countryRiskText('RU')).toBeUndefined();
  });
  it('любая страна или нет данных — риска нет', () => {
    expect(countryRiskText('global')).toBeUndefined();
    expect(countryRiskText(undefined)).toBeUndefined();
  });
  it('блок без России (Евросоюз) — тоже не строка риска: такая удалёнка закрыта', () => {
    expect(countryRiskText('EU')).toBeUndefined();
  });
  it('несколько блоков перечисляются', () => {
    expect(countryRiskText('EMEA,CIS')).toBe(
      'Сначала проверьте страну: удалённо только из EMEA, СНГ, Россия в тексте не названа.',
    );
  });
});
