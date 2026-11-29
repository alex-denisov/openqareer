// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { FootprintNetworkStatus } from '../../../../shared/footprintRisk';
import { mount, type Mounted } from '../kit/testDom';
import { NetworkRows } from './NetworkRows';

let view: Mounted | null = null;
afterEach(() => view?.unmount());

const status = (patch: Partial<FootprintNetworkStatus> & Pick<FootprintNetworkStatus, 'network' | 'label' | 'state'>) =>
  ({ url: null, checkedAt: null, reason: null, ...patch }) as FootprintNetworkStatus;

describe('B668: четыре сети в «Проверках и запросах»', () => {
  it('найдено и не найдено — с датой; не проверено — с причиной; «Открыть» отдельной строкой', () => {
    view = mount(
      <dl>
        <NetworkRows networks={[
          status({ network: 'instagram', label: 'Instagram', state: 'not_checked',
            reason: 'Площадка не разрешает автоматический поиск', url: 'https://www.instagram.com/ada/' }),
          status({ network: 'youtube', label: 'YouTube', state: 'found',
            url: 'https://www.youtube.com/@ada', checkedAt: '2026-11-29T12:10:40.000Z' }),
          status({ network: 'reddit', label: 'Reddit', state: 'not_found', checkedAt: '2026-11-29T12:10:40.000Z' }),
        ]} />
      </dl>,
    );
    const rows = [...view.container.querySelectorAll('dt')].map((dt) =>
      [dt.textContent, [...dt.nextElementSibling!.childNodes].map((node) => node.textContent).join(' | ')]);
    expect(rows).toEqual([
      ['Instagram', 'Не проверено | Площадка не разрешает автоматический поиск | Открыть'],
      ['YouTube', 'Найдено · 29 ноября | Открыть'],
      ['Reddit', 'Не найдено · 29 ноября'],
    ]);
    const link = view.container.querySelector<HTMLAnchorElement>('a[href="https://www.youtube.com/@ada"]');
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
    expect(link?.parentElement?.className).toBe('sub');
  });

  it('старый ответ без сетей — строк нет', () => {
    view = mount(<dl><NetworkRows networks={undefined} /></dl>);
    expect(view.container.querySelectorAll('dt')).toHaveLength(0);
  });
});
