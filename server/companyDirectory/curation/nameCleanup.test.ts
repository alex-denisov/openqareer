import { describe, expect, it } from 'vitest';
import {
  heldClean,
  isAllLowercase,
  isShortResult,
  looksLikeSlug,
  nameFromVotes,
  safeClean,
  titleCase,
  withoutLegalSuffix,
} from './nameCleanup';

describe('safeClean', () => {
  it.each([
    ['«Аксиома-Софт» Careers', 'Аксиома-Софт'],
    ['Аксиома-Софт Careers', 'Аксиома-Софт'],
    ['.bieker AG', 'bieker AG'],
    ['"Acme Corp"', 'Acme Corp'],
    ['Acme​ Corp', 'Acme Corp'],
    ['Acme  Careers', 'Acme'],
    ['Acme - Jobs', 'Acme'],
    ['Acme: Вакансии', 'Acme'],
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

describe('safeClean: meaning is not cut', () => {
  it.each([
    'Find My New Job',
    'The Inside Job',
    'Городские Вакансии',
    'Steve Jobs',
    'Acme Vacancies',
  ])('keeps «%s» whole and offers the cut', (name) => {
    expect(safeClean(name)).toBeNull();
    expect(heldClean(name)).toMatchObject({ reason: 'tail' });
  });
  it('offers «Find My New»', () => {
    expect(heldClean('Find My New Job')?.after).toBe('Find My New');
  });
  it('leaves a remainder shorter than two letters alone', () => {
    expect(safeClean('A | Careers')).toBeNull();
    expect(heldClean('A Jobs')).toBeNull();
  });
});

describe('safeClean: fixed point', () => {
  it('reaches the end of a repeated tail in one call', () => {
    const once = safeClean('Poka Inc. Careers Careers Careers Careers')?.after;
    expect(once).toBe('Poka Inc.');
    expect(safeClean(once ?? '')).toBeNull();
  });
  it('is idempotent on mixed wrappers', () => {
    for (const name of [
      '«.Name Careers» Careers',
      ".'Name' | Careers | Careers",
      '..«A Corp» Careers',
    ]) {
      const once = safeClean(name)?.after ?? name;
      expect(safeClean(once)).toBeNull();
    }
  });
});

describe('safeClean: quote pairs', () => {
  it('strips a whole outer pair', () => {
    expect(safeClean("'SENKO'")?.after).toBe('SENKO');
  });
  it("does not leave a hanging quote: 'SENKO' D.O.O.", () => {
    expect(safeClean("'SENKO' D.O.O.")).toBeNull();
    expect(heldClean("'SENKO' D.O.O.")).toEqual({ after: 'SENKO D.O.O.', reason: 'quotes' });
  });
  it('does the same after a double comma', () => {
    expect(safeClean(',,Ромашка" ООО')).toBeNull();
    expect(heldClean(',,Ромашка" ООО')?.after).toBe('Ромашка ООО');
  });
  it("keeps the apostrophe of McDonald's when only a dot is cut", () => {
    expect(safeClean(".McDonald's")?.after).toBe("McDonald's");
  });
});

describe('short and marker results', () => {
  it.each(['FIS', 'TD', 'aso', 'Jobs', 'Careers', 'Вакансии'])(
    '%s is not applied by itself',
    (name) => {
      expect(isShortResult(name)).toBe(true);
    },
  );
  it('lets a normal name through', () => {
    expect(isShortResult('Ozon')).toBe(false);
  });
});

describe('legal form', () => {
  it.each([
    ['bieker AG', 'bieker'],
    ['Acme Inc.', 'Acme'],
    ['Acme, LLC', 'Acme'],
    ['Ромашка ООО', 'Ромашка'],
    ['SENKO D.O.O.', 'SENKO'],
  ])('%s → %s', (name, bare) => {
    expect(withoutLegalSuffix(name)).toBe(bare);
  });
  it('has nothing to cut in a plain name', () => {
    expect(withoutLegalSuffix('Acme')).toBeNull();
    expect(safeClean('.bieker AG')?.after).toBe('bieker AG');
  });
});

describe('lowercase names', () => {
  it('spots and capitalises', () => {
    expect(isAllLowercase('orion global solutions')).toBe(true);
    expect(isAllLowercase('Orion Global')).toBe(false);
    expect(isAllLowercase('1234')).toBe(false);
    expect(titleCase('orion global-solutions')).toBe('Orion Global-Solutions');
  });
});
