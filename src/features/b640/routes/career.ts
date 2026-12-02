import type { B640TabSet, NodeRow } from './types';

/** Узлы раздела «career»: правит только карточка этого раздела. */
export const CAREER_ROWS: readonly NodeRow[] = [
  ['s09', 's09-karera-ishchu', 'career', 'career', '/app/career', 'Карьера', 'object'],
  ['s10', 's10-karera-ishchu-kem', 'career', 'career', '/app/career/roles', 'Карьера', 'focus'],
  ['s11', 's11-karera-menyayu', 'career', 'career', '/app/career/change', 'Карьера', 'object'],
  ['s12', 's12-karera-rabotayu', 'career', 'career', '/app/career/growth', 'Карьера', 'object'],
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
    { parent: 's09', crumb: 'Релокация' },
  ],
];

/**
 * Вкладки раздела: в v2 карьера — одна страница, на узлах `tabs` нет.
 * Набор остаётся для сборщика `routes.ts`.
 */
export const CAREER_TABS: B640TabSet = {
  label: 'Разделы карьеры',
  tabs: [
    { label: 'Роли', code: 's09' },
    { label: 'Проверка навыков', code: 'c04' },
    { label: 'Релокация', code: 'c06' },
  ],
};
