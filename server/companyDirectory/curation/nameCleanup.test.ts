import { describe, expect, it } from 'vitest';
import { looksLikeSlug, nameFromVotes, safeClean } from './nameCleanup';

describe('safeClean', () => {
  it.each([
    ['«Аксиома-Софт» Careers', 'Аксиома-Софт'],
    ['Аксиома-Софт Careers', 'Аксиома-Софт'],
    ['.bieker AG', 'bieker AG'],
    ['"Acme Corp"', 'Acme Corp'],
    ['Acme​ Corp', 'Acme Corp'],
    ['Acme  Jobs', 'Acme'],
    ['Acme | Careers', 'Acme'],
    ['«Ромашка»', 'Ромашка'],
  ])('%s → %s', (before, after) => {
    expect(safeClean(before)?.after).toBe(after);
  });

  it.each(['Acme', '1C', '+Pay', '&Co', '«A» и «Б»', 'Careers', 'Jobs', '.a', '(Acme)'])(
    'leaves %s alone',
    (name) => {
      expect(safeClean(name)).toBeNull();
    },
  );

  it('is idempotent', () => {
    const once = safeClean('«.Name Careers»')?.after ?? '';
    expect(once).toBe('Name');
    expect(safeClean(once)).toBeNull();
  });

  it('names the rules that fired', () => {
    expect(safeClean('«Acme» Careers')?.rules).toEqual(['careers_tail', 'outer_quotes']);
  });
});

describe('nameFromVotes', () => {
  it('agrees on one spelling across vacancies', () => {
    expect(nameFromVotes([{ name: 'Orion Global Solutions', count: 5 }], '12jlkfsk')).toEqual({
      kind: 'agree',
      name: 'Orion Global Solutions',
      samples: 5,
    });
  });
  it('treats case and punctuation as the same name', () => {
    const out = nameFromVotes(
      [
        { name: 'Orion Global', count: 1 },
        { name: 'ORION global.', count: 1 },
      ],
      'x1',
    );
    expect(out.kind).toBe('agree');
  });
  it('one vacancy is only a proposal', () => {
    expect(nameFromVotes([{ name: 'Orion', count: 1 }], 'x1').kind).toBe('single');
  });
  it('disagreement lists the alternatives', () => {
    const out = nameFromVotes(
      [
        { name: 'Orion', count: 3 },
        { name: 'Vega', count: 1 },
      ],
      'x1',
    );
    expect(out).toEqual({ kind: 'conflict', name: 'Orion', alternatives: ['Vega'] });
  });
  it('ignores the slug itself', () => {
    expect(nameFromVotes([{ name: 'x1', count: 9 }], 'x1').kind).toBe('none');
  });
});

describe('looksLikeSlug', () => {
  it('needs the name to equal the key and contain a digit or hyphen', () => {
    expect(looksLikeSlug('12jlkfsk', '12jlkfsk')).toBe(true);
    expect(looksLikeSlug('acme', 'acme')).toBe(false);
    expect(looksLikeSlug('Orion Global', 'orion-global')).toBe(false);
  });
});
