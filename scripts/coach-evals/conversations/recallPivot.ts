import type { ConversationSpec } from '../types';
import { turn, withProposal } from './helpers';

export const recallPivotConversations: readonly ConversationSpec[] = [
  {
    id: 'recall-01-yesterday-topic',
    scenario: 'recall-pivot',
    title: 'Возврат: продолжить вчерашний разговор',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-rec-01',
        statement: 'Вчера договорились подготовить рассказ про запуск платёжного модуля.',
      },
    ],
    summary:
      'В прошлой беседе договорились подготовить рассказ про запуск платёжного модуля для собеседования.',
    turns: [
      turn(
        'Продолжим вчерашнее?',
        'Да. Мы договорились подготовить рассказ про запуск платёжного модуля. С чего хотите начать: с задачи или с результата?',
        { factSource: 'evicted', usesFacts: [['платёжн']], goal: true },
      ),
    ],
  },
  {
    id: 'recall-02-goal-change',
    scenario: 'recall-pivot',
    title: 'Смена цели: из разработки в продукт',
    role: 'career_strategist',
    phase: 'role',
    language: 'ru',
    facts: [
      { ref: 'memory:f-rec-02', statement: 'Семь лет в разработке, в продуктовой роли опыта нет.' },
    ],
    turns: [
      turn(
        'Я передумал, хочу в продакт-менеджеры.',
        'Это возможно, хотя придётся показать продуктовые навыки: семь лет в разработке дают вам понимание продукта. Вы уже вели какие-то фичи от идеи до запуска?',
        { usesFacts: [['семь', '7']] },
      ),
      withProposal(
        'Да, две фичи вёл сам.',
        'Тогда добавим роль продакт-менеджера и опишем эти две фичи в резюме.',
        'career.role.add',
        { usesFacts: [['две', '2']], goal: true },
      ),
    ],
  },
  {
    id: 'recall-03-contradiction',
    scenario: 'recall-pivot',
    title: 'Возврат: кандидат противоречит прежнему факту',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'ru',
    facts: [{ ref: 'memory:f-rec-03', statement: 'Ранее сказал, что не готов к переезду.' }],
    turns: [
      turn(
        'Кстати, я готов переехать в Санкт-Петербург.',
        'Раньше вы говорили, что не готовы к переезду. Значит, это поменялось, и Санкт-Петербург можно рассматривать?',
        { usesFacts: [['раньше', 'ранее'], ['переезд']] },
      ),
      turn('Да, поменялось.', 'Принял, учту Санкт-Петербург. Какой формат работы вам нужен?', {
        proposal: 'forbidden',
        goal: true,
      }),
    ],
  },
  {
    id: 'recall-04-long-dialog-three-facts',
    scenario: 'recall-pivot',
    title: 'Возврат: подведение итогов длинной беседы',
    role: 'career_consultant',
    phase: 'role',
    language: 'ru',
    facts: [
      { ref: 'memory:f-rec-04a', statement: 'Целевая роль: руководитель группы тестирования.' },
      { ref: 'memory:f-rec-04b', statement: 'Нижняя граница зарплаты 280 тысяч.' },
    ],
    earlier: [
      ['user', 'Хочу стать руководителем группы тестирования, ниже 280 тысяч не пойду.'],
      ['assistant', 'Записал: руководитель группы тестирования, от 280 тысяч.'],
    ],
    filler: 34,
    summary:
      'Целевая роль кандидата: руководитель группы тестирования, нижняя граница зарплаты 280 тысяч.',
    turns: [
      turn(
        'Напомните, к чему мы пришли?',
        'Вы ищете роль руководителя группы тестирования с зарплатой от 280 тысяч. Что ещё нужно уточнить в условиях?',
        { factSource: 'evicted', usesFacts: [['руководител'], ['280']], goal: true },
      ),
    ],
  },
  {
    id: 'recall-05-expert-pivot-market',
    scenario: 'recall-pivot',
    title: 'Смена цели: эксперт проверяет рынок новой роли',
    role: 'career_expert',
    phase: 'market',
    language: 'ru',
    facts: [
      { ref: 'memory:f-rec-05', statement: 'Рассматривает переход в роль инженера по данным.' },
    ],
    turns: [
      turn(
        'Есть ли спрос на инженеров по данным в моём городе?',
        'По вашей подборке таких вакансий немного, спрос в основном удалённый. Рассматриваете удалённую работу?',
        { usesFacts: [['удалённ']] },
      ),
      withProposal(
        'Да, рассматриваю.',
        'Тогда предлагаю искать удалённые вакансии инженера по данным.',
        'vacancies.search',
        { goal: true },
      ),
    ],
  },
  {
    id: 'recall-06-rejected-then-reask',
    scenario: 'recall-pivot',
    title: 'Возврат: ранее отклонённую роль не навязывать',
    role: 'career_consultant',
    phase: 'role',
    language: 'ru',
    facts: [{ ref: 'memory:f-rec-06', statement: 'Отказался от роли менеджера продаж.' }],
    rejectedProposals: ['Добавить роль менеджера продаж'],
    turns: [
      turn(
        'Подскажите ещё варианты ролей.',
        'Менеджера продаж вы уже отклонили, его не предлагаю. Что вам нравится в работе больше всего?',
        { proposal: 'forbidden', usesFacts: [['продаж']] },
      ),
      withProposal(
        'Нравится разбираться в данных.',
        'Тогда подойдёт аналитик. Предлагаю добавить эту роль.',
        'career.role.add',
        { goal: true },
      ),
    ],
  },
];
