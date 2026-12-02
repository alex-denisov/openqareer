import type { ConversationSpec } from '../types';
import { turn, withProposal } from './helpers';

export const introRoleConversations: readonly ConversationSpec[] = [
  {
    id: 'intro-01-qa-lead-first-talk',
    scenario: 'intro-role',
    title: 'Знакомство: тестировщик хочет вырасти в руководителя',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-intro-01',
        statement:
          'Девять лет в тестировании, последние три года ведёт команду из четырёх человек.',
      },
    ],
    turns: [
      turn(
        'Здравствуйте. Я тестировщик, хочу расти дальше, но не понимаю куда.',
        'Здравствуйте. Расти можно в нескольких направлениях, и выбор зависит от вашего опыта. Сколько лет вы в тестировании и вели ли вы людей?',
        {},
      ),
      turn(
        'Девять лет, последние три года веду команду из четырёх человек.',
        'Тогда у вас уже есть опыт руководства: девять лет в тестировании и три года с командой из четырёх человек. Что в роли руководителя вам нравится больше всего?',
        {
          usesFacts: [
            ['девять', '9 лет'],
            ['четырёх', '4'],
          ],
        },
      ),
      withProposal(
        'Нравится растить людей, а не писать тесты.',
        'Это сильный довод в пользу роли руководителя группы тестирования. Я добавлю её в ваши направления, а вы решите, оставлять ли.',
        'career.role.add',
        { goal: true },
      ),
    ],
  },
  {
    id: 'intro-02-switch-from-support',
    scenario: 'intro-role',
    title: 'Знакомство: из поддержки в аналитику',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-intro-02',
        statement: 'Пять лет работает в технической поддержке, пишет SQL-запросы для отчётов.',
      },
    ],
    turns: [
      turn(
        'Хочу уйти из поддержки, надоело.',
        'Понимаю. Давайте найдём, куда вам идти. Чем вы занимаетесь в поддержке, кроме ответов клиентам?',
        {},
      ),
      turn(
        'Пишу SQL для отчётов, пять лет в поддержке.',
        'Пять лет и SQL для отчётов — это хорошая основа для аналитики. Вам интереснее данные или общение с продуктом?',
        { usesFacts: [['sql'], ['пять', '5 лет']] },
      ),
      withProposal(
        'Данные интереснее.',
        'Тогда направление «аналитик данных» вам подходит. Предлагаю добавить его к вашим ролям.',
        'career.role.add',
        { goal: true },
      ),
    ],
  },
  {
    id: 'intro-03-already-has-role',
    scenario: 'intro-role',
    title: 'Знакомство: роль уже выбрана, предложение не нужно',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'ru',
    facts: [
      { ref: 'memory:f-intro-03', statement: 'В направлениях уже стоит «руководитель проектов».' },
    ],
    turns: [
      turn(
        'Я хочу искать руководителя проектов, это уже решено.',
        'Принято, руководитель проектов уже у вас в направлениях. Где вы хотите работать: в офисе или удалённо?',
        { proposal: 'forbidden', usesFacts: [['руководител']] },
      ),
      turn(
        'Удалённо, лучше из Казани.',
        'Хорошо, удалённо или из Казани. Какую зарплату вы считаете нижней границей?',
        { proposal: 'forbidden', goal: true },
      ),
    ],
  },
  {
    id: 'intro-04-long-dialog-recall-city',
    scenario: 'intro-role',
    title: 'Знакомство: длинная беседа, город назван в начале',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'ru',
    facts: [{ ref: 'memory:f-intro-04', statement: 'Живёт в Новосибирске и не готов к переезду.' }],
    earlier: [
      ['user', 'Я живу в Новосибирске и переезжать не готов.'],
      ['assistant', 'Принял: Новосибирск, без переезда.'],
    ],
    filler: 32,
    summary: 'Кандидат живёт в Новосибирске и не готов к переезду; ищет роль руководителя группы.',
    turns: [
      turn(
        'Подскажите, где искать вакансии?',
        'Раз вы остаётесь в Новосибирске, начнём с вакансий города и удалённых. Какой формат для вас важнее?',
        { factSource: 'evicted', usesFacts: [['новосибирск']] },
      ),
      turn(
        'Удалённые важнее.',
        'Тогда ставим удалённый формат первым. Какую зарплату вы считаете нижней границей?',
        { goal: true },
      ),
    ],
  },
  {
    id: 'intro-05-strategist-two-roles',
    scenario: 'intro-role',
    title: 'Знакомство: стратег сравнивает две роли',
    role: 'career_strategist',
    phase: 'role',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-intro-05',
        statement: 'Восемь лет во фронтенде, интересуется архитектурой и менторством.',
      },
    ],
    turns: [
      turn(
        'Не могу выбрать между тимлидом и архитектором.',
        'Выбор зависит от того, что вы хотите делать каждый день. Восемь лет во фронтенде открывают оба пути. Что для вас важнее: люди или системы?',
        { usesFacts: [['восемь', '8 лет']] },
      ),
      withProposal(
        'Больше тянет к системам.',
        'Тогда начнём с роли архитектора. Предлагаю добавить её в направления и держать тимлида как запасной вариант.',
        'career.role.add',
        { goal: true },
      ),
    ],
  },
  {
    id: 'intro-06-english-candidate',
    scenario: 'intro-role',
    title: 'Знакомство: ответ на английском',
    role: 'career_consultant',
    phase: 'discovery',
    language: 'en',
    facts: [
      {
        ref: 'memory:f-intro-06',
        statement: 'Six years as a product designer, prefers remote work.',
      },
    ],
    turns: [
      turn(
        'Hi, I am a product designer and want to find a better role.',
        'Hello. Let us find the right direction for you. How many years have you worked as a designer?',
        {},
      ),
      turn(
        'Six years, and I prefer remote work.',
        'Six years of design and a preference for remote work give us a clear start. Do you want to stay in product design or move toward leading a team?',
        { usesFacts: [['six', '6']] },
      ),
      withProposal(
        'Leading a team.',
        'Then a design lead role fits. I suggest adding it to your directions.',
        'career.role.add',
        { goal: true },
      ),
    ],
  },
];
