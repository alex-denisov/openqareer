import { describe, expect, it } from 'vitest';
import { withResumeRoles } from './resumePositionRoles';

const experience = [
  { title: 'HR Director', chronologyMemoryId: 'imp1-exp-1' },
  { title: 'Career Consultant', chronologyMemoryId: 'imp1-exp-2' },
  { title: 'hr director', chronologyMemoryId: 'imp1-exp-3' },
  { title: ' ', chronologyMemoryId: 'imp1-exp-4' },
];

describe('роли из мест работы резюме', () => {
  it('без названий от модели даёт каждую должность один раз с опорой на факт', () => {
    expect(withResumeRoles([], experience)).toEqual([
      { title: 'HR Director', reason: expect.any(String), evidenceRefs: ['memory:imp1-exp-1'] },
      {
        title: 'Career Consultant',
        reason: expect.any(String),
        evidenceRefs: ['memory:imp1-exp-2'],
      },
    ]);
  });

  it('одну роль модели дополняет, не повторяя её', () => {
    const named = [{ title: 'HR Director', reason: 'x', evidenceRefs: ['memory:a'] }];
    expect(withResumeRoles(named, experience).map((role) => role.title)).toEqual([
      'HR Director',
      'Career Consultant',
    ]);
  });

  it('две роли модели оставляет как есть', () => {
    const named = [
      { title: 'A', reason: 'x', evidenceRefs: [] },
      { title: 'B', reason: 'x', evidenceRefs: [] },
    ];
    expect(withResumeRoles(named, experience)).toBe(named);
  });

  it('место без факта в профиле ролью не становится', () => {
    expect(withResumeRoles([], [{ title: 'CTO' }])).toEqual([]);
  });
});
