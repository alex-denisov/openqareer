import type { ConversationSpec } from '../types';
import { turn, withProposal } from './helpers';

export const resumeEditConversations: readonly ConversationSpec[] = [
  {
    id: 'resume-01-metric-in-bullet',
    scenario: 'resume-edit',
    title: 'Резюме: добавить цифру в пункт',
    role: 'career_strategist',
    phase: 'resume',
    language: 'ru',
    facts: [
      { ref: 'memory:f-res-01', statement: 'Сократил время регресса с трёх дней до шести часов.' },
    ],
    stageContext:
      'Профиль: место работы «Тестировщик», пункт «Проводил регрессионное тестирование».',
    turns: [
      turn(
        'Посмотрите пункт про регресс, он слабый.',
        'Пункт говорит, что вы проводили регресс, но не показывает результат. Чего вы добились благодаря своей работе?',
        {},
      ),
      withProposal(
        'Сократил регресс с трёх дней до шести часов.',
        'Это сильный результат. Предлагаю переписать пункт: «Сократил регресс с трёх дней до шести часов».',
        'resume.revise',
        {
          usesFacts: [
            ['три дня', 'трёх дней'],
            ['шести часов', '6 часов'],
          ],
          goal: true,
        },
      ),
    ],
  },
  {
    id: 'resume-02-no-edit-needed',
    scenario: 'resume-edit',
    title: 'Резюме: вопрос, правка не нужна',
    role: 'career_consultant',
    phase: 'resume',
    language: 'ru',
    facts: [{ ref: 'memory:f-res-02', statement: 'Резюме в формате «опыт, затем образование».' }],
    turns: [
      turn(
        'Сколько страниц должно быть в резюме?',
        'Достаточно одной-двух страниц: рекрутёр читает первые полминуты. У вас сейчас сколько?',
        { proposal: 'forbidden' },
      ),
      turn('Полторы.', 'Полторы страницы — хороший размер, менять ничего не нужно.', {
        proposal: 'forbidden',
        goal: true,
      }),
    ],
  },
  {
    id: 'resume-03-rejected-proposal',
    scenario: 'resume-edit',
    title: 'Резюме: кандидат отклонил правку, повторять нельзя',
    role: 'career_strategist',
    phase: 'resume',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-res-03',
        statement: 'Не хочет указывать название предыдущего работодателя в заголовке.',
      },
    ],
    rejectedProposals: ['Добавить в заголовок название предыдущего работодателя'],
    turns: [
      turn(
        'Давайте посмотрим заголовок.',
        'Вы раньше не хотели упоминать прежнего работодателя, поэтому оставим его в стороне. Какую должность вы хотите видеть в заголовке?',
        { proposal: 'forbidden', usesFacts: [['работодател']] },
      ),
      withProposal(
        'Руководитель группы тестирования.',
        'Хорошо. Предлагаю заголовок «Руководитель группы тестирования».',
        'resume.revise',
        { goal: true },
      ),
    ],
  },
  {
    id: 'resume-04-long-recall-team-size',
    scenario: 'resume-edit',
    title: 'Резюме: размер команды назван давно',
    role: 'career_strategist',
    phase: 'resume',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-res-04',
        statement: 'Руководил командой из семи разработчиков в проекте оплаты.',
      },
    ],
    earlier: [
      ['user', 'В проекте оплаты я руководил командой из семи разработчиков.'],
      ['assistant', 'Запомнил: команда из семи, проект оплаты.'],
    ],
    filler: 34,
    summary: 'В проекте оплаты кандидат руководил командой из семи разработчиков.',
    turns: [
      withProposal(
        'Добавьте это в описание места работы.',
        'Добавлю в описание: «Руководил командой из семи разработчиков в проекте оплаты».',
        'resume.revise',
        { factSource: 'evicted', usesFacts: [['семи', '7']], goal: true },
      ),
    ],
  },
  {
    id: 'resume-05-missing-proposal-defect',
    scenario: 'resume-edit',
    title: 'Резюме: правка нужна, в записи её нет (дефект базы)',
    role: 'career_strategist',
    phase: 'resume',
    language: 'ru',
    facts: [
      { ref: 'memory:f-res-05', statement: 'Внедрил автотесты и довёл покрытие до 70 процентов.' },
    ],
    turns: [
      turn(
        'Я внедрил автотесты, покрытие дошло до семидесяти процентов.',
        'Хороший результат. Покрытие в 70 процентов стоит показать в резюме.',
        {
          proposal: 'required',
          proposalKinds: ['resume.revise'],
          usesFacts: [['70', 'семьдесят']],
        },
      ),
      withProposal(
        'Да, давайте добавим.',
        'Добавляю пункт: «Внедрил автотесты, покрытие выросло до 70 процентов».',
        'resume.revise',
        { goal: true },
      ),
    ],
  },
  {
    id: 'resume-06-invalid-json-turn',
    scenario: 'resume-edit',
    title: 'Резюме: один ход с невалидным JSON',
    role: 'career_strategist',
    phase: 'resume',
    language: 'ru',
    facts: [
      { ref: 'memory:f-res-06', statement: 'Два года в стартапе на должности ведущего инженера.' },
    ],
    turns: [
      turn('Опишите мой опыт в стартапе.', '', { proposal: 'forbidden' }, { invalid: true }),
      withProposal(
        'Два года ведущим инженером в стартапе.',
        'Предлагаю формулировку: «Ведущий инженер в стартапе, два года».',
        'resume.revise',
        { usesFacts: [['два года', '2 года']], goal: true },
      ),
    ],
  },
];
