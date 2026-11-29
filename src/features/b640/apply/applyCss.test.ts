import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'apply.css'), 'utf8');

describe('B787: колонка резюме шага отклика', () => {
  it('правило a01c «на всю ширину» не растягивает колонку «Резюме» отклика под вакансию', () => {
    const wide = css
      .split('\n')
      .filter((line) => line.includes('.hh2-top)') && line.includes('grid-column: 1 / -1'));
    expect(wide.length).toBeGreaterThan(0);
    for (const line of wide) expect(line).toContain(':not(.cv-lead)');
  });
});
