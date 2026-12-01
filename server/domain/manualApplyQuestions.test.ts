import { describe, expect, it } from 'vitest';
import {
  experienceYearAnswers,
  experienceYearHints,
  knownAnswers,
  skillYearAnswers,
  standardQuestions,
} from './manualApplyQuestions';

const NOW = new Date('2026-11-25T00:00:00Z');

describe('типовые вопросы ручного отклика', () => {
  it('спрашивает контакты, опыт по навыкам, право на работу, визу, зарплату и срок выхода', () => {
    const texts = standardQuestions({
      vacancyId: 'v1',
      skills: ['Kafka', 'kafka '],
      location: 'Берлин, Германия',
    }).map((question) => question.text);
    expect(texts).toEqual([
      'Полное имя',
      'Электронная почта',
      'Телефон',
      'Город',
      'Сколько лет опыта: Kafka?',
      'Есть право на работу: Германия?',
      'Нужна рабочая виза: Германия?',
      'Ожидаемая зарплата',
      'Когда можете выйти на работу?',
    ]);
  });

  it('считает годы только по местам, где записан навык, и не складывает одновременные', () => {
    const places = [
      { startDate: '2020-01', endDate: '2021-12', current: false, skills: ['Kafka'] },
      { startDate: '2021-01', endDate: '2022-12', current: false, skills: ['kafka'] },
      { startDate: '2010-01', endDate: '2019-12', current: false, skills: ['Java'] },
      { startDate: '2005', endDate: '2009', current: false, skills: ['Kafka'] },
    ];
    expect(skillYearAnswers(['Kafka', 'Go'], places, NOW).map((item) => item.text)).toEqual(['3']);
  });

  it('повторно отвечать не просит: прошлый ответ кандидата главнее подсчёта', () => {
    const questions = standardQuestions({
      vacancyId: 'v1',
      skills: ['Kafka'],
      location: 'Берлин, Германия',
    });
    const years = skillYearAnswers(
      ['Kafka'],
      [{ startDate: '2024-01', current: true, skills: ['Kafka'] }],
      NOW,
    );
    const answers = knownAnswers(
      questions,
      [
        { questionId: years[0]!.questionId, text: '5' },
        { questionId: 'std-start', text: 'Через месяц' },
        { questionId: 'чужой', text: 'x' },
      ],
      years,
    );
    expect(answers.map((item) => item.text)).toEqual(['5', 'Через месяц']);
  });

  it('ответ о праве на работу в одной стране не подставляется для другой', () => {
    const german = standardQuestions({ vacancyId: 'v1', skills: [], location: 'Берлин, Германия' });
    const french = standardQuestions({ vacancyId: 'v1', skills: [], location: 'Париж, Франция' });
    const right = german.find((question) => question.text.startsWith('Есть право'))!;
    expect(knownAnswers(french, [{ questionId: right.id, text: 'Да' }], [])).toEqual([]);
  });

  describe('B641: годы опыта по навыку или области из мест работы', () => {
    // Места работы adenisov.test на проде 29.11: навыки по-английски, даты «Apr 2023».
    const places = [
      {
        title: 'VP of Technology & IT Operations',
        startDate: 'Apr 2023',
        endDate: 'Oct 2025',
        current: false,
        skills: ['P&L Management', 'Business Strategy'],
        teamSize: 250,
      },
      {
        title: 'IT Lead (Acting Head of IT)',
        startDate: 'Dec 2012',
        endDate: 'Jul 2016',
        current: false,
        skills: ['Agile Methodologies', 'Leadership'],
        texts: ['Owned budgeting for the IT department'],
      },
      {
        title: 'Premium Support Lead',
        startDate: 'Dec 2010',
        endDate: 'Dec 2012',
        current: false,
        skills: ['Linux'],
      },
    ];

    it('синоним навыка на другом языке считается тем же навыком', () => {
      const [strategy] = skillYearAnswers(['Стратегическое планирование'], places, NOW);
      expect(strategy?.text).toBe('2');
    });

    it('управление командой — по размеру команды и навыку лидерства', () => {
      const [team] = skillYearAnswers(['Управление командой'], places, NOW);
      expect(team?.text).toBe('6');
    });

    it('область из описания места работы тоже считается', () => {
      const [budget] = skillYearAnswers(['Бюджетирование'], places, NOW);
      expect(budget?.text).toBe('3');
    });

    it('навык, названный в тексте места работы, считается по датам этого места', () => {
      const named = [
        {
          startDate: '2019-01',
          endDate: '2022-12',
          current: false,
          title: 'CTO',
          texts: ['Перевёл платформу на Kubernetes и AWS, внедрил CI/CD.'],
        },
      ];
      const answers = skillYearAnswers(['Kubernetes', 'aws', 'CI/CD', 'Go'], named, NOW);
      expect(answers.map(({ text }) => text)).toEqual(['4', '4', '4']);
    });

    it('B641: годы по местам, где навык в описании, без двойного счёта пересечений', () => {
      const overlapping = [
        { startDate: '2015-01', endDate: '2018-12', current: false, texts: ['Vendor management.'] },
        { startDate: '2017-01', endDate: '2019-12', current: false, title: 'Head of IT, vendor management' },
        { startDate: '2020-01', endDate: '2021-12', current: false, texts: ['Support desk.'] },
      ];
      const questions = standardQuestions({ vacancyId: 'v1', skills: ['Управление подрядчиками'] });
      expect(experienceYearAnswers(questions, overlapping, NOW).map(({ text }) => text)).toEqual(['5']);
      expect(experienceYearHints(questions, overlapping, NOW)).toEqual([]);
    });

    it('B641: навык нигде не найден — ответа нет, подсказка с общим стажем по роли', () => {
      const career = [
        { startDate: '2010-01', endDate: '2017-12', current: false, texts: ['Support desk.'] },
        { startDate: '2016-01', endDate: '2025-12', current: false, title: 'CTO' },
      ];
      const questions = standardQuestions({ vacancyId: 'v1', skills: ['Бюджетирование'] });
      expect(experienceYearAnswers(questions, career, NOW)).toEqual([]);
      expect(experienceYearHints(questions, career, NOW)).toEqual([
        { questionId: questions[4]!.id, text: 'Общий стаж по роли: 16 лет' },
      ]);
      expect(experienceYearHints(questions, [], NOW)).toEqual([]);
    });

    it('без данных в профиле вопрос остаётся пустым', () => {
      expect(skillYearAnswers(['Управление подрядчиками', 'Kafka'], places, NOW)).toEqual([]);
    });

    it('отвечает на сохранённые вопросы анкеты, в том числе со страницы LinkedIn', () => {
      const questions = [
        ...standardQuestions({ vacancyId: 'v1', skills: ['Управление командой'] }),
        {
          id: 'li-1',
          text: 'How many years of work experience do you have with Linux?',
          required: true,
          kind: 'text' as const,
        },
        {
          id: 'li-2',
          text: 'How many years of work experience do you have with Kafka?',
          required: true,
          kind: 'text' as const,
        },
      ];
      const answers = experienceYearAnswers(questions, places, NOW);
      expect(answers.map(({ questionId, text }) => [questionId.slice(0, 9), text])).toEqual([
        ['std-years', '6'],
        ['li-1', '2'],
      ]);
      expect(answers[0]?.source).toBe('Из опыта в вашем профиле');
    });
  });
});
