import { describe, expect, it } from 'vitest';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { formOf, validateForm } from './experienceForm';
import { withoutSkill } from './skillAddModel';

const draft = {
  skills: [
    { id: 'a', name: 'SQL', evidenceMemoryId: 'm-1' },
    { id: 'b', name: 'Мусорный навык', evidenceMemoryId: 'm-2' },
    { id: 'c', name: 'Свой навык' },
  ],
} as unknown as ResumeDraft;

describe('B809: удаление навыка', () => {
  it('убирает навык и называет факт импорта', () => {
    const result = withoutSkill(draft, 'мусорный навык');
    expect(result.draft.skills?.map((skill) => skill.name)).toEqual(['SQL', 'Свой навык']);
    expect(result.memoryIds).toEqual(['m-2']);
    expect(draft.skills).toHaveLength(3);
  });

  it('навык без факта убирается без обращения к фактам', () => {
    expect(withoutSkill(draft, 'Свой навык').memoryIds).toEqual([]);
  });

  const entry = {
    id: 'e-1',
    chronologyMemoryId: 'm-e',
    current: false,
    bulletMemoryIds: [],
    skills: ['SQL', 'Мусор'],
  };

  it('из записи без компании и начала навык убирается без остальных требований', () => {
    const initial = formOf(entry);
    expect(validateForm({ ...initial, skills: ['SQL'] }, entry, initial)).toEqual({});
  });

  it('другая правка такой записи по-прежнему проверяется', () => {
    const initial = formOf(entry);
    const errors = validateForm({ ...initial, skills: ['SQL'], city: 'Нигде' }, entry, initial);
    expect(errors.employer).toBeDefined();
  });
});
