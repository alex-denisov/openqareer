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
      'Мои связи',
      'Что о вас в сети',
      'История',
    ]);
  });

  it('LinkedIn, hh.ru, журнал и лента живут внутри «Что о вас в сети»', () => {
    for (const code of ['a03', 'a03b', 'a03p', 'a05', 'a11', 'a05c'])
      expect(nodeByCode(code)?.tabOf, code).toBe('p02');
  });
});
