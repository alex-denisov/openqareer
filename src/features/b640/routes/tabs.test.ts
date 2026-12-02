import { describe, expect, it } from 'vitest';
import { B640_TAB_SETS, nodeByCode } from '../routes';

describe('вкладки разделов', () => {
  it('вкладки разделов ведут на существующие узлы', () => {
    for (const [id, tabSet] of Object.entries(B640_TAB_SETS)) {
      expect(tabSet.tabs.length, id).toBeGreaterThan(1);
      for (const tab of tabSet.tabs)
        expect(nodeByCode(tab.code), `${id}: ${tab.label}`).toBeDefined();
    }
    expect(B640_TAB_SETS.profile.tabs.map((tab) => tab.label)).toEqual([
      'Мой опыт',
      'Цифровой след',
      'LinkedIn',
      'hh.ru',
      'Мои связи',
      'Журнал',
      'История изменений',
    ]);
  });
});
