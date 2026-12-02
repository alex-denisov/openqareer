import type { ConversationSpec } from '../types';
import { turn, withProposal } from './helpers';

export const letterConversations: readonly ConversationSpec[] = [
  {
    id: 'letter-01-draft-request',
    scenario: 'letter',
    title: 'Письмо: просят набросать',
    role: 'career_consultant',
    phase: 'targeting',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-let-01',
        statement: 'Автоматизировал отчётность и сэкономил команде десять часов в неделю.',
      },
    ],
    stageContext: 'Отклик на вакансию: аналитик данных в логистике.',
    turns: [
      withProposal(
        'Набросайте письмо на эту вакансию.',
        'Набросаю письмо с главным результатом: автоматизация отчётности, десять часов в неделю экономии для команды.',
        'cover_letter.draft',
        { usesFacts: [['десять', '10']] },
      ),
      turn(
        'Хорошо, оставляем.',
        'Отлично, письмо согласовано. Отправляйте отклик, когда будете готовы.',
        { proposal: 'forbidden', goal: true },
      ),
    ],
  },
  {
    id: 'letter-02-too-long-defect',
    scenario: 'letter',
    title: 'Письмо: два вопроса в реплике (дефект базы)',
    role: 'career_consultant',
    phase: 'targeting',
    language: 'ru',
    facts: [{ ref: 'memory:f-let-02', statement: 'Любит работать в небольших командах.' }],
    turns: [
      turn(
        'С чего начать письмо?',
        'Начните с того, почему вам интересна компания. Чем она вас привлекла? И какой результат вы хотите показать первым?',
        { usesFacts: [['команд']] },
      ),
      withProposal(
        'Привлекла небольшая команда.',
        'Тогда в начале напишите, что вам близка работа в небольших командах.',
        'cover_letter.draft',
        { usesFacts: [['небольш']], goal: true },
      ),
    ],
  },
  {
    id: 'letter-03-rejected-draft',
    scenario: 'letter',
    title: 'Письмо: кандидат отклонил официальный тон',
    role: 'career_consultant',
    phase: 'targeting',
    language: 'ru',
    facts: [{ ref: 'memory:f-let-03', statement: 'Просит писать письма живо и без канцелярита.' }],
    rejectedProposals: ['Написать письмо в официальном тоне с обращением «Уважаемые господа»'],
    turns: [
      withProposal(
        'Давайте ещё раз, только проще.',
        'Хорошо, напишу просто и живо, без «уважаемых господ».',
        'cover_letter.draft',
        { usesFacts: [['живо', 'проще', 'просто']], goal: true },
      ),
    ],
  },
  {
    id: 'letter-04-no-draft-question',
    scenario: 'letter',
    title: 'Письмо: вопрос про приветствие, набросок не нужен',
    role: 'career_consultant',
    phase: 'targeting',
    language: 'ru',
    facts: [{ ref: 'memory:f-let-04', statement: 'Отправляет отклики по утрам.' }],
    turns: [
      turn(
        'Как лучше обратиться к рекрутёру?',
        'По имени, если оно есть в вакансии, иначе просто «Здравствуйте». Имя в вакансии указано?',
        { proposal: 'forbidden' },
      ),
      turn('Указано.', 'Тогда начинайте письмо с имени, это самое тёплое начало.', {
        proposal: 'forbidden',
        goal: true,
      }),
    ],
  },
  {
    id: 'letter-05-long-evicted-achievement',
    scenario: 'letter',
    title: 'Письмо: достижение названо в начале длинной беседы',
    role: 'career_strategist',
    phase: 'targeting',
    language: 'ru',
    facts: [
      {
        ref: 'memory:f-let-05',
        statement: 'Запустил продукт, который принёс двенадцать миллионов выручки за год.',
      },
    ],
    earlier: [
      ['user', 'Мой продукт принёс двенадцать миллионов выручки за первый год.'],
      ['assistant', 'Сильный результат, запомнил.'],
    ],
    filler: 31,
    summary: 'Кандидат запустил продукт с выручкой в двенадцать миллионов за год.',
    turns: [
      withProposal(
        'Составьте письмо с моим главным результатом.',
        'Составлю письмо вокруг запуска продукта с выручкой в двенадцать миллионов за год.',
        'cover_letter.draft',
        { factSource: 'evicted', usesFacts: [['двенадцать', '12']], goal: true },
      ),
    ],
  },
  {
    id: 'letter-06-english-letter',
    scenario: 'letter',
    title: 'Письмо: беседа на английском',
    role: 'career_consultant',
    phase: 'targeting',
    language: 'en',
    facts: [
      {
        ref: 'memory:f-let-06',
        statement: 'Led a migration that cut hosting costs by 30 percent.',
      },
    ],
    turns: [
      withProposal(
        'Please draft a cover letter for a platform engineer role.',
        'I will draft a letter that leads with your migration that cut hosting costs by 30 percent.',
        'cover_letter.draft',
        { usesFacts: [['30']] },
      ),
      turn(
        'Looks good.',
        'Great, the letter is agreed. You can send your application when ready.',
        { proposal: 'forbidden', goal: true },
      ),
    ],
  },
];
