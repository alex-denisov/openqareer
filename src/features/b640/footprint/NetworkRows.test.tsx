// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { FootprintNetworkStatus } from '../../../../shared/footprintRisk';
import { mount, type Mounted } from '../kit/testDom';
import { NetworkRows } from './NetworkRows';

let view: Mounted | null = null;
afterEach(() => view?.unmount());

const status = (
  network: FootprintNetworkStatus['network'],
  label: string,
  state: FootprintNetworkStatus['state'],
  url: string | null = null,
): FootprintNetworkStatus => ({ network, label, state, url });

describe('B668: четыре сети в «Проверках и запросах»', () => {
  it('у каждой сети своё состояние; есть страница — «Открыть» в новой вкладке', () => {
    view = mount(
      <dl>
        <NetworkRows
          networks={[
            status('instagram', 'Instagram', 'not_checked', 'https://www.instagram.com/ada/'),
            status('tiktok', 'TikTok', 'not_checked'),
            status('youtube', 'YouTube', 'found', 'https://www.youtube.com/@ada'),
            status('reddit', 'Reddit', 'not_found'),
          ]}
        />
      </dl>,
    );
    const rows = [...view.container.querySelectorAll('dt')].map(
      (dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`,
    );
    expect(rows).toEqual([
      'Instagram: Не провереноОткрыть',
      'TikTok: Не проверено',
      'YouTube: НайденоОткрыть',
      'Reddit: Не найдено',
    ]);
    expect(view.container.querySelector('dd .sub a')?.textContent).toBe('Открыть');
    const link = view.container.querySelector<HTMLAnchorElement>(
      'a[href="https://www.youtube.com/@ada"]',
    );
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
  });

  it('старый ответ без сетей — строк нет', () => {
    view = mount(
      <dl>
        <NetworkRows networks={undefined} />
      </dl>,
    );
    expect(view.container.querySelectorAll('dt')).toHaveLength(0);
  });
});
