import type { HintSection } from '../../../../shared/sectionHints';

/**
 * Узлы-входы разделов: подсказка раздела показывается на них при первом заходе.
 * Вложенные экраны (правка места работы, карточка вакансии) её не тратят.
 */
export const HINT_ROOT_NODES: Readonly<Record<string, HintSection>> = {
  s03: 'today',
  s01: 'profile',
  s09: 'career',
  s10: 'career',
  s11: 'career',
  s12: 'career',
  s07: 'vacancies',
  o01: 'responses',
};

export function hintSectionOf(nodeCode: string | null | undefined): HintSection | null {
  return (nodeCode && HINT_ROOT_NODES[nodeCode]) || null;
}
