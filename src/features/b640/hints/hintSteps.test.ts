import { describe, expect, it } from 'vitest';
import { HINT_SECTIONS } from '../../../../shared/sectionHints';
import { pickHintSteps, type HintCandidateState } from './hintSteps';

const FULL: HintCandidateState = {
  hasExperience: true,
  hasRole: true,
  hasResponses: true,
  interviewScheduled: false,
};

const keys = (section: Parameters<typeof pickHintSteps>[0], state: HintCandidateState) =>
  pickHintSteps(section, state).map((step) => step.key);

describe('pickHintSteps', () => {
  it('даёт 2–3 шага на каждый раздел при любом состоянии', () => {
    const states: HintCandidateState[] = [
      FULL,
      { ...FULL, hasExperience: false },
      { ...FULL, hasRole: false },
      { ...FULL, hasResponses: false },
      { ...FULL, interviewScheduled: true },
    ];
    for (const section of HINT_SECTIONS)
      for (const state of states) {
        const count = pickHintSteps(section, state).length;
        expect(count, `${section} ${JSON.stringify(state)}`).toBeGreaterThanOrEqual(2);
        expect(count).toBeLessThanOrEqual(3);
      }
  });

  it('без опыта «Сегодня» начинается с профиля', () => {
    expect(keys('today', { ...FULL, hasExperience: false })[0]).toBe('today-experience');
  });

  it('без роли «Сегодня» ведёт к выбору роли', () => {
    expect(keys('today', { ...FULL, hasRole: false })[0]).toBe('today-role');
  });

  it('с назначенным интервью «Сегодня» ведёт к подготовке и это важнее опыта', () => {
    const state = { ...FULL, interviewScheduled: true, hasExperience: false };
    expect(keys('today', state)[0]).toBe('today-interview');
  });

  it('без откликов «Отклики» говорят, как откликнуться, и не про интервью', () => {
    const list = keys('responses', { ...FULL, hasResponses: false });
    expect(list[0]).toBe('responses-first');
    expect(list).not.toContain('responses-interview');
  });

  it('при интервью «Отклики» открывают подготовку', () => {
    expect(keys('responses', { ...FULL, interviewScheduled: true })).toContain(
      'responses-interview',
    );
  });

  it('без роли «Карьера» просит выбрать роль первой', () => {
    expect(keys('career', { ...FULL, hasRole: false })[0]).toBe('career-pick-role');
  });

  it('каждый шаг — действие и результат, у каждого есть цель', () => {
    for (const section of HINT_SECTIONS)
      for (const step of pickHintSteps(section, FULL)) {
        expect(step.title.length).toBeGreaterThan(5);
        expect(step.result.length).toBeGreaterThan(5);
        expect(step.targets.length).toBeGreaterThan(0);
      }
  });

  it('ключи шагов в наборе не повторяются', () => {
    for (const section of HINT_SECTIONS) {
      const list = keys(section, { ...FULL, hasExperience: false, hasRole: false });
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
