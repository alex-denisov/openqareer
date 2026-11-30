import { describe, expect, it } from 'vitest';
import type { HhResumeSnapshot } from '../../shared/hhCandidateSession';
import { reusableCopy, saveHhCopy } from './hhVacancyResume';

const draft = { sourceId: 'src', knownIds: ['src'], stage: 'creating' as const, copyId: 'copy-1' };
const base: HhResumeSnapshot = {
  readAt: '2026-11-30T10:00:00.000Z',
  resumes: [{ id: 'src', title: 'IT Director' }],
  selected: { id: 'src', title: 'IT Director', text: '' },
  copies: { closed: draft },
};

describe('B787: черновик-копия с закрытой вакансии', () => {
  it('предлагается новой вакансии при том же исходном резюме', () => {
    expect(reusableCopy(base, 'open', new Set())).toEqual(draft);
  });

  it('отправленная копия не предлагается', () => {
    expect(reusableCopy(base, 'open', new Set(['copy-1']))).toBeNull();
  });

  it('копия от другого исходного резюме не предлагается', () => {
    const other = { ...base, selected: { id: 'other', title: 'COO', text: '' } };
    expect(reusableCopy(other, 'open', new Set())).toBeNull();
  });

  it('у вакансии своя копия — чужую не ищем', () => {
    const own = { ...draft, copyId: 'copy-2' };
    expect(
      reusableCopy({ ...base, copies: { ...base.copies, open: own } }, 'open', new Set()),
    ).toBeNull();
  });

  it('копия без номера (не создана) не предлагается', () => {
    const { copyId: _id, ...unmade } = draft;
    expect(reusableCopy({ ...base, copies: { closed: unmade } }, 'open', new Set())).toBeNull();
  });

  it('сохранение под новой вакансией перепривязывает копию: у старой её больше нет', () => {
    const next = saveHhCopy(base, 'open', { ...draft, stage: 'hidden' });
    expect(next.copies).toEqual({ open: { ...draft, stage: 'hidden' } });
  });
});
