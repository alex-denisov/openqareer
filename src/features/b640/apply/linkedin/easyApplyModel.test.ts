import { describe, expect, it } from 'vitest';
import type { QuestionnaireQuestion } from '../../../../../shared/applicationQuestionnaire';
import { easyApplyPayload, linkedinJobId } from './easyApplyModel';

const q = (id: string, text: string): QuestionnaireQuestion => ({
  id,
  text,
  required: true,
  kind: 'text',
});

describe('B641: ответы анкеты для формы Easy Apply', () => {
  it('номер вакансии только из ссылки LinkedIn', () => {
    expect(linkedinJobId('https://www.linkedin.com/jobs/view/4487891415')).toBe('4487891415');
    expect(linkedinJobId('https://www.linkedin.com/jobs/search/?currentJobId=77')).toBe('77');
    expect(linkedinJobId('https://example.com/jobs/view/1')).toBeNull();
    expect(linkedinJobId(null)).toBeNull();
  });

  it('типовые вопросы становятся полями по смыслу, остальные — ответами по тексту', () => {
    const questions = [
      q('std-phone', 'Телефон'),
      q('std-city', 'Город'),
      q('std-years-a', 'Сколько лет опыта: Управление командой?'),
      q('std-right-x', 'Есть право на работу: United Arab Emirates?'),
      q('std-visa-x', 'Нужна рабочая виза: United Arab Emirates?'),
      q('std-salary', 'Ожидаемая зарплата'),
      q('li-1', 'Why this role?'),
      q('std-start', 'Когда можете выйти на работу?'),
    ];
    const draft = {
      'std-phone': '+7 965',
      'std-city': 'Москва',
      'std-years-a': '14',
      'std-right-x': 'Нет',
      'std-visa-x': 'Да',
      'std-salary': '',
      'li-1': 'Fits',
    };
    expect(easyApplyPayload(questions, draft)).toEqual({
      fields: [
        { key: 'phone', value: '+7 965' },
        { key: 'city', value: 'Москва' },
        { key: 'years', skill: 'Управление командой', value: '14' },
        { key: 'right', value: 'Нет' },
        { key: 'visa', value: 'Да' },
      ],
      answers: [{ text: 'Why this role?', value: 'Fits' }],
    });
  });
});
