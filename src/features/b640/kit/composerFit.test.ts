// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { COMPOSER_MAX_ROWS, fitComposerHeight } from './composerFit';

const LINE = 24;
const EDGES = 20;

/** Поле с высотой строки 24 px и полями 10 px; jsdom не считает вёрстку, scrollHeight задан. */
function field(rows: number): HTMLTextAreaElement {
  const area = document.createElement('textarea');
  area.style.lineHeight = `${LINE}px`;
  area.style.paddingTop = '10px';
  area.style.paddingBottom = '10px';
  Object.defineProperty(area, 'scrollHeight', { value: rows * LINE + EDGES });
  return area;
}

describe('fitComposerHeight', () => {
  it('предел — 7 строк', () => {
    expect(COMPOSER_MAX_ROWS).toBe(7);
  });
  it.each([
    [1, 44, 'hidden'],
    [3, 92, 'hidden'],
    [7, 188, 'hidden'],
    [10, 188, 'auto'],
  ])('%i строк: высота %i px, прокрутка %s', (rows, height, overflow) => {
    const area = field(rows);
    fitComposerHeight(area);
    expect(area.style.height).toBe(`${height}px`);
    expect(area.style.overflowY).toBe(overflow);
  });
  it('при прокрутке конец текста остаётся виден', () => {
    const area = field(10);
    fitComposerHeight(area);
    expect(area.scrollTop).toBe(area.scrollHeight);
  });
});
