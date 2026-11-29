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
  it('найдено и не найдено — с датой; «проверьте сами» без пояснения; не проверено — с причиной; «Открыть» отдельной строкой', () => {
    view = mount(
      <dl>
        <NetworkRows networks={[
          status({ network: 'instagram', label: 'Instagram', state: 'check_yourself',
            url: 'https://www.instagram.com/explore/search/keyword/?q=ada' }),
          status({ network: 'tiktok', label: 'TikTok', state: 'not_checked', reason: 'Нет ника или ссылки на канал' }),
          status({ network: 'youtube', label: 'YouTube', state: 'found',
            url: 'https://www.youtube.com/@ada', checkedAt: '2026-11-29T12:10:40.000Z' }),
          status({ network: 'reddit', label: 'Reddit', state: 'not_found', checkedAt: '2026-11-29T12:10:40.000Z' }),
          status({ network: 'tiktok', label: 'TikTok', state: 'found', unconfirmed: true,
            url: 'https://www.tiktok.com/@ada', checkedAt: '2026-11-29T12:10:40.000Z' }),
        ]} />
      </dl>,
    );
    const rows = [...view.container.querySelectorAll('dt')].map((dt) =>
      [dt.textContent, [...dt.nextElementSibling!.childNodes].map((node) => node.textContent).join(' | ')]);
    expect(rows).toEqual([
      ['Instagram', 'Проверьте сами | Открыть'],
      ['TikTok', 'Не проверено | Нет ника или ссылки на канал'],
      ['YouTube', 'Найдено · 29 ноября | Открыть'],
      ['Reddit', 'Не найдено · 29 ноября'],
      ['TikTok', 'Найдено · 29 ноября · не подтверждено | Открыть'],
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
