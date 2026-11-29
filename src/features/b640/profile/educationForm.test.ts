import { describe, expect, it } from 'vitest';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { applyEducation, educationFormOf, validateEducation } from './educationForm';

const entry = {
  id: 'ed1',
  evidenceMemoryId: 'm1',
  institution: 'МГТУ им. Баумана',
  qualification: 'Информатика',
  startDate: '2009-09',
  endDate: '2014-06',
};
const draft = {
  education: [entry, { id: 'ed2', evidenceMemoryId: 'm2' }],
} as unknown as ResumeDraft;

describe('educationForm (p07c)', () => {
  it('форма из записи', () => {
    expect(educationFormOf(entry)).toEqual({
      institution: 'МГТУ им. Баумана',
      qualification: 'Информатика',
      start: '2009-09',
      end: '2014-06',
      studying: false,
    });
    expect(educationFormOf({ id: 'x', evidenceMemoryId: 'm', startDate: '2024-09' }).studying).toBe(
      true,
    );
  });
  it('проверка: вуз обязателен, окончание не раньше начала', () => {
    const form = educationFormOf(entry);
    expect(validateEducation({ ...form, institution: ' ' })).toEqual({
      institution: 'Укажите учебное заведение',
    });
    expect(validateEducation({ ...form, end: '2008-01' })).toEqual({
      period: 'Окончание раньше начала',
    });
    expect(validateEducation({ ...form, end: '2008-01', studying: true })).toEqual({});
  });
  it('запись правки не трогает другие записи и не меняет исходный черновик', () => {
    const next = applyEducation(draft, 'ed1', {
      institution: 'МГУ',
      qualification: '',
      start: '2010-09',
      end: '',
      studying: true,
    });
    expect(next.education[0]).toEqual({
      id: 'ed1',
      evidenceMemoryId: 'm1',
      institution: 'МГУ',
      startDate: '2010-09',
    });
    expect(next.education[1]).toBe(draft.education[1]);
    expect(draft.education[0].institution).toBe('МГТУ им. Баумана');
  });
});
