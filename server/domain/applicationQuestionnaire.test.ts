import { describe, expect, it } from 'vitest';
import type { QuestionnaireQuestion } from '../../shared/applicationQuestionnaire';
import {
  answersToStore,
  buildQuestionnaire,
  parseGreenhouseQuestions,
  salarySuggestions,
} from './applicationQuestionnaire';

const GREENHOUSE = {
  questions: [
    { label: 'First Name', required: true, fields: [{ name: 'first_name', type: 'input_text' }] },
    { label: 'Resume/CV', required: true, fields: [{ name: 'resume', type: 'input_file' }] },
    { label: 'Cover Letter', required: false, fields: [{ name: 'cover_letter_text', type: 'textarea' }] },
    {
      label: 'How many people were on your team?',
      required: true,
      fields: [{ name: 'question_101', type: 'textarea', values: [] }],
    },
    {
      label: 'Are you open to travel?',
      required: false,
      fields: [
        {
          name: 'question_102',
          type: 'multi_value_single_select',
          values: [{ label: 'Yes', value: 1 }, { label: 'No', value: 0 }],
        },
      ],
    },
    { label: '  ', required: true, fields: [{ name: 'question_103', type: 'input_text' }] },
    { label: 'Upload portfolio', required: false, fields: [{ name: 'question_104', type: 'input_file' }] },
  ],
};

describe('B641: вопросы Greenhouse', () => {
  it('берёт только вопросы работодателя, без имени, резюме и файлов', () => {
    expect(parseGreenhouseQuestions(GREENHOUSE)).toEqual([
      { id: 'question_101', text: 'How many people were on your team?', required: true, kind: 'text' },
      {
        id: 'question_102',
        text: 'Are you open to travel?',
        required: false,
        kind: 'choice',
        options: ['Yes', 'No'],
      },
    ]);
  });

  it('B703: вопрос с несколькими ответами помечен multiple, с одним — без пометки', () => {
    const choice = (type: string) => ({
      label: 'Which stacks?',
      required: true,
      fields: [{ name: 'question_9', type, values: [{ label: 'Go', value: 1 }, { label: 'Rust', value: 2 }] }],
    });
    expect(parseGreenhouseQuestions({ questions: [choice('multi_value_multi_select')] })).toEqual([
      { id: 'question_9', text: 'Which stacks?', required: true, kind: 'choice', options: ['Go', 'Rust'], multiple: true },
    ]);
    expect(parseGreenhouseQuestions({ questions: [choice('multi_value_single_select')] })[0]).not.toHaveProperty('multiple');
  });

  it('B641: варианты выбора не обрезаются — страна в конце списка доступна', () => {
    const values = Array.from({ length: 255 }, (_, index) => ({ label: `Country ${index}`, value: index }));
    const field = { name: 'question_5', type: 'multi_value_single_select', values };
    const [question] = parseGreenhouseQuestions({ questions: [{ label: 'Country?', required: true, fields: [field] }] });
    expect(question?.options).toHaveLength(255);
    expect(question?.options?.at(-1)).toBe('Country 254');
  });

  it('вопрос с небезопасным идентификатором отбрасывается', () => {
    const field = (name: string) => ({ label: 'Q', required: false, fields: [{ name, type: 'input_text' }] });
    expect(
      parseGreenhouseQuestions({
        questions: [field('constructor x'), field('a b'), field('q"1'), field('question_7'), field('answers[0]')],
      }).map((question) => question.id),
    ).toEqual(['question_7', 'answers[0]']);
  });

  it('чужая форма ответа даёт пустой список, а не падение', () => {
    expect(parseGreenhouseQuestions(null)).toEqual([]);
    expect(parseGreenhouseQuestions({ questions: 'nope' })).toEqual([]);
    expect(parseGreenhouseQuestions({ questions: [null, { label: 1 }, { label: 'Q', fields: 'x' }] })).toEqual([]);
  });

  it('длинный текст и число вопросов ограничены', () => {
    const many = {
      questions: Array.from({ length: 60 }, (_, index) => ({
        label: `Вопрос ${index} ${'x'.repeat(600)}`,
        required: false,
        fields: [{ name: `question_${index}`, type: 'input_text' }],
      })),
    };
    const parsed = parseGreenhouseQuestions(many);
    expect(parsed).toHaveLength(40);
    expect(parsed[0].text.length).toBeLessThanOrEqual(500);
  });
});

const QUESTIONS: readonly QuestionnaireQuestion[] = [
  { id: 'q1', text: 'Сколько человек было в вашей команде?', required: true, kind: 'text' },
  { id: 'q2', text: 'Ожидаемый уровень дохода?', required: true, kind: 'text' },
  { id: 'q3', text: 'Готовы ли к командировкам?', required: false, kind: 'text' },
];

describe('B641: подсказка из профиля', () => {
  it('на вопрос о деньгах предлагает ожидания из профиля', () => {
    expect(salarySuggestions(QUESTIONS, { salaryFloor: 500000, salaryCurrency: 'RUB' })).toEqual([
      { questionId: 'q2', text: 'от 500 000 ₽', source: 'Ожидания из вашего профиля' },
    ]);
    expect(
      salarySuggestions([{ id: 's', text: 'What are your salary expectations?', required: true, kind: 'text' }], {
        salaryFloor: 7000,
        salaryCurrency: 'USD',
      })[0].text,
    ).toBe('от 7 000 $');
  });

  it('без ожиданий в профиле ничего не выдумывает', () => {
    expect(salarySuggestions(QUESTIONS, {})).toEqual([]);
    expect(salarySuggestions(QUESTIONS, null)).toEqual([]);
  });
});

describe('B641: готовность анкеты', () => {
  it('считает ответы и обязательные пропуски, чужие ответы отбрасывает', () => {
    const view = buildQuestionnaire({
      vacancyId: 'v1',
      state: 'ready',
      formUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      questions: QUESTIONS,
      answers: [
        { questionId: 'q1', text: ' 9 человек ' },
        { questionId: 'q3', text: '   ' },
        { questionId: 'gone', text: 'x' },
      ],
      profile: { salaryFloor: 500000 },
      readAt: '2026-11-17T00:00:00.000Z',
      submittedAt: null,
    });
    // Ожидания по доходу из профиля уже стоят ответом, и у них назван источник.
    expect(view).toMatchObject({ answered: 2, total: 3, missingRequired: 0 });
    expect(view.answers).toEqual([
      { questionId: 'q1', text: '9 человек' },
      { questionId: 'q2', text: 'от 500 000 ₽' },
    ]);
    expect(view.suggestions).toEqual([
      { questionId: 'q2', text: 'от 500 000 ₽', source: 'Ожидания из вашего профиля' },
    ]);
  });

  it('источник исчезает, когда кандидат написал своё', () => {
    const view = buildQuestionnaire({
      vacancyId: 'v1',
      state: 'ready',
      formUrl: null,
      questions: QUESTIONS,
      answers: [{ questionId: 'q2', text: 'от 600 000 ₽' }],
      profile: { salaryFloor: 500000 },
      readAt: null,
      submittedAt: null,
    });
    expect(view.suggestions).toEqual([]);
  });

  it('стёртый кандидатом ответ из профиля не подставляется снова', () => {
    const stored = answersToStore(QUESTIONS, [
      { questionId: 'q2', text: '  ' },
      { questionId: 'gone', text: '' },
    ]);
    expect(stored).toEqual([{ questionId: 'q2', text: '' }]);
    const view = buildQuestionnaire({
      vacancyId: 'v1', state: 'ready', formUrl: null, questions: QUESTIONS, answers: stored,
      profile: { salaryFloor: 500000 }, readAt: null, submittedAt: null,
    });
    expect(view.answers).toEqual([]);
    expect(view.suggestions).toEqual([]);
    expect(view).toMatchObject({ answered: 0, missingRequired: 2 });
  });

  it('без вопросов состояние не «готово»', () => {
    const view = buildQuestionnaire({
      vacancyId: 'v1', state: 'ready', formUrl: null, questions: [], answers: [], profile: null, readAt: null, submittedAt: null,
    });
    expect(view.state).toBe('none');
  });

  it('B641: «Город» равен городу профиля, старый сохранённый ответ не держится', () => {
    const questions: QuestionnaireQuestion[] = [
      { id: 'std-city', text: 'Город', required: true, kind: 'text' },
      { id: 'li-city', text: 'City', required: true, kind: 'text' },
    ];
    const answers = [
      { questionId: 'std-city', text: 'Dubai' },
      { questionId: 'li-city', text: 'Dubai' },
    ];
    const base = {
      vacancyId: 'v1', state: 'ready' as const, formUrl: null, questions, answers,
      profile: null, readAt: null, submittedAt: null,
    };
    const moved = buildQuestionnaire({ ...base, facts: { location: 'Москва, Россия' } });
    expect(moved.answers.map(({ text }) => text)).toEqual(['Москва', 'Москва']);
    // Без города в профиле город не выдумывается: остаётся то, что кандидат написал в анкете.
    const none = buildQuestionnaire({ ...base, facts: {} });
    expect(none.answers.map(({ text }) => text)).toEqual(['Dubai', 'Dubai']);
    expect(buildQuestionnaire({ ...base, answers: [], facts: {} }).answers).toEqual([]);
  });

  it('B641: годы опыта из мест работы профиля подставляются в сохранённую анкету', () => {
    const questions: QuestionnaireQuestion[] = [
      { id: 'std-years-a', text: 'Сколько лет опыта: Управление командой?', required: true, kind: 'text' },
      { id: 'std-years-b', text: 'Сколько лет опыта: Управление подрядчиками?', required: true, kind: 'text' },
    ];
    const view = buildQuestionnaire({
      vacancyId: 'v1', state: 'ready', formUrl: null, questions, answers: [], profile: null, readAt: null, submittedAt: null,
      experience: [{ startDate: '2020-01', endDate: '2022-12', current: false, teamSize: 12 }],
      now: new Date('2026-11-29T00:00:00Z'),
    });
    expect(view.answers).toEqual([{ questionId: 'std-years-a', text: '3' }]);
    expect(view.suggestions[0]?.source).toBe('Из опыта в вашем профиле');
    expect(view.missingRequired).toBe(1);
  });
});
