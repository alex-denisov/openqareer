import type { ConversationSpec } from '../types';
import { turn, withProposal } from './helpers';

export const vacancyConversations: readonly ConversationSpec[] = [
  {
    id: 'vac-01-fit-question',
    scenario: 'vacancy',
    title: 'Вакансия: подходит ли мне',
    role: 'career_expert',
    phase: 'market',
    language: 'ru',
    facts: [{ ref: 'memory:f-vac-01', statement: 'Не работал с Kubernetes, знает Docker.' }],
    stageContext: 'Вакансия: DevOps-инженер, требуются Kubernetes и Terraform.',
    turns: [
      turn(
        'Подхожу ли я на эту вакансию?',
        'Частично. Вы знаете Docker, но Kubernetes в требованиях, а опыта с ним у вас нет. Вы готовы быстро его осваивать?',
        { proposal: 'forbidden', usesFacts: [['docker'], ['kubernetes']] },
      ),
      turn(
        'Готов.',
        'Тогда откликаться стоит, а в письме честно скажите, что Kubernetes вы осваиваете.',
        { proposal: 'forbidden', goal: true },
      ),
    ],
  },
  {
    id: 'vac-02-search-proposal',
    scenario: 'vacancy',
    title: 'Вакансии: нужен поиск по новым условиям',
    role: 'career_consultant',
    phase: 'market',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-vac-02',
        statement: 'Ищет удалённую работу, нижняя граница зарплаты 250 тысяч.',
      },
    ],
    turns: [
      withProposal(
        'Найдите мне удалённые вакансии от 250 тысяч.',
        'Запускаю поиск удалённых вакансий от 250 тысяч, как вы просили.',
        'vacancies.search',
        { usesFacts: [['удалённ'], ['250']], goal: true },
      ),
    ],
  },
  {
    id: 'vac-03-selection-question-no-action',
    scenario: 'vacancy',
    title: 'Вакансии: вопрос по подборке без действия',
    role: 'career_consultant',
    phase: 'market',
    language: 'ru',
    facts: [{ ref: 'memory:f-vac-03', statement: 'В подборке 14 вакансий, из них 9 в Москве.' }],
    turns: [
      turn(
        'Сколько вакансий из Москвы в моей подборке?',
        'В вашей подборке 14 вакансий, девять из них в Москве. Хотите сузить по формату работы?',
        { proposal: 'forbidden', usesFacts: [['девять', '9']], goal: true },
      ),
    ],
  },
  {
    id: 'vac-04-company-doubt',
    scenario: 'vacancy',
    title: 'Вакансия: сомнение в компании',
    role: 'career_expert',
    phase: 'market',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-vac-04',
        statement: 'Просит не рассматривать компании с вахтовым графиком.',
      },
    ],
    stageContext: 'Вакансия: инженер на месторождении, график 60/30.',
    turns: [
      turn(
        'Эта вакансия мне подойдёт?',
        'Нет: график 60/30 вахтовый, а вы просили такие компании не рассматривать. Покажу другие варианты?',
        { proposal: 'forbidden', usesFacts: [['вахт']], goal: true },
      ),
    ],
  },
  {
    id: 'vac-05-long-evicted-salary',
    scenario: 'vacancy',
    title: 'Вакансия: зарплатная граница названа давно',
    role: 'career_consultant',
    phase: 'market',
    language: 'ru',
    facts: [{ ref: 'memory:f-vac-05', statement: 'Нижняя граница зарплаты 300 тысяч.' }],
    earlier: [
      ['user', 'Ниже трёхсот тысяч я работать не готов.'],
      ['assistant', 'Принял: нижняя граница 300 тысяч.'],
    ],
    filler: 33,
    summary: 'Кандидат назвал нижнюю границу зарплаты в 300 тысяч.',
    stageContext: 'Вакансия: аналитик, зарплата 220–260 тысяч.',
    turns: [
      turn(
        'Что скажете про эту вакансию?',
        'Зарплата 220–260 тысяч ниже вашей границы в 300, поэтому я бы её пропустил. Искать выше?',
        {
          factSource: 'evicted',
          proposal: 'forbidden',
          usesFacts: [['300', 'триста', 'трёх']],
          goal: true,
        },
      ),
    ],
  },
  {
    id: 'vac-06-tech-word-defect',
    scenario: 'vacancy',
    title: 'Вакансия: в записи есть техническое слово (дефект базы)',
    role: 'career_consultant',
    phase: 'market',
    language: 'ru',
    facts: [
      { ref: 'memory:f-vac-06', statement: 'Хочет гибридный формат, офис не дальше получаса.' },
    ],
    turns: [
      turn(
        'Какой формат мне искать?',
        'Опираясь на данные memory:f-vac-06, вам подойдёт гибрид с офисом не дальше получаса. Так?',
        { usesFacts: [['гибрид']], goal: true },
      ),
    ],
  },
];
