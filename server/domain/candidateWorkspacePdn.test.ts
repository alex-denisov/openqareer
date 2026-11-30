import { describe, expect, it } from 'vitest';
import { candidateWorkspaceSchema } from './candidateWorkspace';

describe('B809: рабочее пространство без ПДн', () => {
  it('паспорт и реквизиты не сохраняются в тексте резюме и ответах', () => {
    const parsed = candidateWorkspaceSchema.parse({
      resumeText: 'Опыт работы\nПаспорт: 45 12 345678',
      resumeSource: 'text',
      targetDirection: '',
      regions: [],
      currentSituation: 'СНИЛС 112-233-445 95',
      constraints: 'р/с 40817810000000000001',
      urgency: 'active',
    });
    expect(parsed).toMatchObject({
      resumeText: 'Опыт работы',
      currentSituation: '',
      constraints: '',
    });
  });
});
