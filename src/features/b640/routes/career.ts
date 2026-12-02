import type { B640TabSet, NodeRow } from './types';

/** Узлы раздела «career»: правит только карточка этого раздела. */
export const CAREER_ROWS: readonly NodeRow[] = [
  [
    's09',
    's09-karera-ishchu',
    'career',
    'career',
    '/app/career',
    'Карьера',
    'object',
    { tabs: 'career' },
  ],
  [
    's10',
    's10-karera-ishchu-kem',
    'career',
    'career',
    '/app/career/roles',
    'Карьера',
    'focus',
    { tabs: 'career', tabOf: 's09' },
  ],
  [
    's11',
    's11-karera-menyayu',
    'career',
    'career',
    '/app/career/change',
    'Карьера',
    'object',
    { tabs: 'career', tabOf: 's09' },
  ],
  [
    's12',
    's12-karera-rabotayu',
    'career',
    'career',
    '/app/career/growth',
    'Карьера',
    'object',
    { tabs: 'career', tabOf: 's09' },
  ],
  [
    'c04',
    'c04-proverka-navykov',
    'career',
    'career',
    '/app/career/skills',
    'Карьера',
    'focus',
    { parent: 's09', crumb: 'Проверка навыков' },
  ],
  [
    'c06',
    'c06-relokaciya',
    'career',
    'career',
    '/app/career/relocation',
    'Карьера',
    'list',
    { tabs: 'career', crumb: 'Релокация' },
  ],
];

/** Вкладки раздела над страницей. */
export const CAREER_TABS: B640TabSet = {
  label: 'Разделы карьеры',
  tabs: [
    { label: 'Роли', code: 's09' },
    { label: 'Проверка навыков', code: 'c04' },
    { label: 'Релокация', code: 'c06' },
  ],
};
