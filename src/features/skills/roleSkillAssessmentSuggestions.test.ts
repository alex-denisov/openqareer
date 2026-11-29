import { describe, expect, it } from 'vitest';
import {
  initialRoleSkillAssessmentState,
  roleSkillAssessmentReducer,
  type RoleSkillAssessmentUiAction,
} from './roleSkillAssessmentState';

describe('шаг фактов c04b: ничего не отмечено заранее (B801)', () => {
  it('вход в шаг фактов не отмечает неподтверждённые факты', () => {
    const current = {
      run: {
        id: 'r1',
        status: 'suggestions',
        cases: [],
        suggestions: [
          { id: 'a', statement: 'Вёл релизы' },
          { id: 'b', statement: 'Нанимал команду' },
        ],
      },
    } as unknown as Extract<RoleSkillAssessmentUiAction, { type: 'current' }>['current'];
    const next = roleSkillAssessmentReducer(initialRoleSkillAssessmentState, {
      type: 'current',
      current,
    });
    const accepted = Object.values(next.suggestionDrafts).map((draft) => draft.accepted);
    expect(accepted).toEqual([false, false]);
  });
});
