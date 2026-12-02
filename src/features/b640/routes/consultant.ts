import type { NodeRow } from './types';

/** Узлы раздела «consultant»: правит только карточка этого раздела. */
export const CONSULTANT_ROWS: readonly NodeRow[] = [
  ['k01', 'k01-konsultant-dialog', 'consultant', null, '/app/consultant', 'ИИ-консультант', 'list'],
  [
    'k05',
    'k05-konsultant-istoriya',
    'consultant',
    null,
    '/app/consultant/history',
    'ИИ-консультант',
    'list',
    { parent: 'k01', crumb: 'История разговоров' },
  ],
];
