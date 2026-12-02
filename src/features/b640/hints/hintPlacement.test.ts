import { describe, expect, it } from 'vitest';
import { isFullyVisible, placeHint, type Box } from './hintPlacement';

const VIEW = { width: 1440, height: 900, top: 56, bottom: 0 };
const WINDOW = { width: 320, height: 150 };
const rect = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  width,
  height,
});

function inside(placed: ReturnType<typeof placeHint>, view = VIEW) {
  expect(placed.left).toBeGreaterThanOrEqual(0);
  expect(placed.left + WINDOW.width).toBeLessThanOrEqual(view.width);
  expect(placed.top).toBeGreaterThanOrEqual(view.top);
  expect(placed.top + WINDOW.height).toBeLessThanOrEqual(view.height - view.bottom);
}

describe('placeHint', () => {
  it('ставит окно под целью, если там хватает места', () => {
    const placed = placeHint(rect(200, 200, 300, 80), WINDOW, VIEW);
    expect(placed.side).toBe('below');
    expect(placed.top).toBeGreaterThan(280);
    inside(placed);
  });

  it('ставит над целью, если снизу не хватает', () => {
    const placed = placeHint(rect(200, 780, 300, 60), WINDOW, VIEW);
    expect(placed.side).toBe('above');
    expect(placed.top + WINDOW.height).toBeLessThanOrEqual(780);
    inside(placed);
  });

  it('на 390 держит окно над нижним меню', () => {
    const mobile = { width: 390, height: 844, top: 56, bottom: 64 };
    const placed = placeHint(rect(16, 700, 358, 80), { width: 358, height: 160 }, mobile);
    expect(placed.top + 160).toBeLessThanOrEqual(844 - 64);
    expect(placed.left).toBeGreaterThanOrEqual(0);
  });

  it('цель высотой в экран — окно внутри цели, без стрелки, но в видимой области', () => {
    const placed = placeHint(rect(0, 56, 1440, 840), WINDOW, VIEW);
    expect(placed.side).toBe('in');
    inside(placed);
  });

  it('не выходит за правый край и ведёт стрелку на середину цели', () => {
    const placed = placeHint(rect(1300, 200, 100, 40), WINDOW, VIEW);
    inside(placed);
    expect(placed.arrowX).toBeGreaterThan(0);
    expect(placed.arrowX).toBeLessThanOrEqual(WINDOW.width);
  });

  it('цель под нижним меню — окно всё равно в видимой области', () => {
    const mobile = { width: 390, height: 844, top: 56, bottom: 64 };
    const placed = placeHint(rect(16, 800, 358, 40), { width: 358, height: 160 }, mobile);
    expect(placed.top).toBeGreaterThanOrEqual(56);
    expect(placed.top + 160).toBeLessThanOrEqual(780);
  });
});

describe('isFullyVisible', () => {
  it('цель целиком между шапкой и нижним меню видна', () => {
    expect(isFullyVisible(rect(10, 100, 200, 100), VIEW)).toBe(true);
  });
  it('цель ниже первого экрана не видна', () => {
    expect(isFullyVisible(rect(10, 1000, 200, 100), VIEW)).toBe(false);
  });
  it('цель под нижним меню не видна', () => {
    const mobile = { width: 390, height: 844, top: 56, bottom: 64 };
    expect(isFullyVisible(rect(10, 760, 200, 60), mobile)).toBe(false);
  });
  it('цель выше экрана, но торчащая из окна, считается видимой, если окно может быть внутри', () => {
    expect(isFullyVisible(rect(0, -400, 1440, 2000), VIEW)).toBe(true);
  });
});
