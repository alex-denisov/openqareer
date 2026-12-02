import type { B640TabSet, NodeRow } from './types';

/** Узлы раздела «vacancies»: правит только карточка этого раздела. */
export const VACANCIES_ROWS: readonly NodeRow[] = [
  [
    's07',
    's07-vakansii-ishchu',
    'vacancies',
    'vacancies',
    '/app/vacancies',
    'Вакансии',
    'list',
    { tabs: 'vacancies' },
  ],
  [
    'v06s',
    'v06s-sohranennye',
    'vacancies',
    'vacancies',
    '/app/vacancies/saved',
    'Вакансии',
    'list',
    { tabs: 'vacancies', crumb: 'Сохранённые' },
  ],
  [
    'v04',
    'v04-kartochka-vakansii',
    'vacancies',
    'vacancies',
    '/app/vacancies/:vacancyId',
    'Вакансия',
    'object',
    { parent: 's07' },
  ],
  [
    'v10',
    'v10-kompanii-i-lyudi',
    'companies',
    'vacancies',
    '/app/vacancies/companies',
    'Вакансии',
    'list',
    { tabs: 'vacancies', parent: 's07', crumb: 'Компании и люди' },
  ],
  [
    'o08',
    'o08-hochu-v-kompaniyu',
    'companies',
    'vacancies',
    '/app/vacancies/companies/wanted',
    'Вакансии',
    'list',
    { tabs: 'vacancies', parent: 'v10', crumb: 'Хочу в компанию', tabOf: 'v10' },
  ],
  [
    'v10b',
    'v10b-kompaniya-ladoga',
    'companies',
    'vacancies',
    '/app/vacancies/companies/:companyId',
    'Компания',
    'object',
    { parent: 'v10' },
  ],
];

/** Вкладки раздела над страницей. */
export const VACANCIES_TABS: B640TabSet = {
  label: 'Разделы вакансий',
  tabs: [
    { label: 'Подборка', code: 's07' },
    { label: 'Сохранённые', code: 'v06s' },
    { label: 'Компании и люди', shortLabel: 'Компании', code: 'v10' },
  ],
};
