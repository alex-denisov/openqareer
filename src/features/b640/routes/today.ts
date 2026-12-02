import type { NodeRow } from './types';

/** Узлы раздела «today»: правит только карточка этого раздела. */
export const TODAY_ROWS: readonly NodeRow[] = [
  ['s03', 's03-segodnya-posle-smeny', 'today', 'today', '/app/today', 'Сегодня', 'desk'],
  [
    'n01b',
    'n01b-vse-uvedomleniya',
    'today',
    'settings',
    '/app/notifications',
    'Все уведомления',
    'list',
    { parent: 'n02', tabs: 'account', tabOf: 'n02' },
  ],
];
