import { describe, expect, it } from 'vitest';
import { START_GOALS, START_GOAL_SHORT, startFlowAtEntry } from './startModel';

describe('startFlowAtEntry', () => {
  it('показывает экран, пока статус не выбран и экран не пропущен', () => {
    expect(startFlowAtEntry(false, false, true)).toBe(true);
    expect(startFlowAtEntry(true, false, true)).toBe(false);
    expect(startFlowAtEntry(false, true, true)).toBe(false);
    expect(startFlowAtEntry(false, false, false)).toBe(false);
  });

  it('у каждой цели есть короткая подпись и разные статусы', () => {
    const ids = START_GOALS.map((goal) => goal.id);
    expect(new Set(ids).size).toBe(5);
    ids.forEach((id) => expect(START_GOAL_SHORT[id]).toBeTruthy());
  });
});
