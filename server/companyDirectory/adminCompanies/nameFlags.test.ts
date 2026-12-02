import { describe, expect, it } from 'vitest';
import { duplicateKeyOf, suspiciousNameReasons } from './nameFlags';

describe('suspiciousNameReasons', () => {
  it('flags a slug used as a name', () => {
    expect(suspiciousNameReasons('12jlkfsk', '12jlkfsk')).toContain('slug');
    expect(suspiciousNameReasons('acme-corp', 'acme-corp')).toContain('slug');
  });
  it('flags a leading mark, outer quotes and a Careers/Jobs tail', () => {
    expect(suspiciousNameReasons('.bieker AG', 'bieker-ag')).toContain('leading_mark');
    expect(suspiciousNameReasons('"Ромашка"', 'romashka')).toContain('outer_quotes');
    expect(suspiciousNameReasons('Аксиома-Софт Careers', 'aksioma-soft')).toContain('careers_tail');
    expect(suspiciousNameReasons('Acme Jobs', 'acme')).toContain('careers_tail');
  });
  it('leaves normal names alone', () => {
    expect(suspiciousNameReasons('Orion Global Solutions', 'orion-global-solutions')).toEqual([]);
    expect(suspiciousNameReasons('Яндекс', 'yandex')).toEqual([]);
  });
});

describe('duplicateKeyOf', () => {
  it('ignores case, punctuation and the legal tail', () => {
    expect(duplicateKeyOf('Acme, Inc.')).toBe(duplicateKeyOf('ACME Careers'));
    expect(duplicateKeyOf('X5 Group')).toBe(duplicateKeyOf('x5-group'));
  });
  it('is empty for an empty name', () => {
    expect(duplicateKeyOf('  ')).toBe('');
  });
});
