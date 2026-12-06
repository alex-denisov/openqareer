// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '../../kit/testDom';
import { RoleLimitLine, roleLimitText } from './RoleLimitLine';

const quotas = vi.hoisted(() => vi.fn());
vi.mock('../../../tariffs/tariffQuotaApi', () => ({ fetchTariffQuotas: quotas }));
vi.mock('../../kit', () => ({
  Link: ({ to, children }: { to: string; children: unknown }) => (
    <a href={to}>{children as never}</a>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let view: Mounted | null = null;
afterEach(() => {
  view?.unmount();
  view = null;
  quotas.mockReset();
});

async function open(roles: object | null) {
  quotas.mockResolvedValue({ ladder: roles ? { roles } : null });
  await act(async () => {
    view = mount(<RoleLimitLine />);
  });
  return view!.container;
}

describe('RoleLimitLine (B836)', () => {
  it('Free: одна роль и переход на тарифы со Standard', async () => {
    const box = await open({ selected: 1, max: 1, canChange: true, changeAvailableFrom: null });
    expect(box.textContent).toContain('В подборке одна роль');
    const link = box.querySelector('a');
    expect(link?.textContent).toBe('Другие роли на Standard');
    expect(link?.getAttribute('href')).toBe('/app/tariffs');
  });

  it('Standard: выбрано 2 из 3 без кнопки', async () => {
    const box = await open({ selected: 2, max: 3, canChange: true, changeAvailableFrom: null });
    expect(box.textContent).toContain('Выбрано 2 из 3 ролей');
    expect(box.querySelector('a')).toBeNull();
  });

  it('Pro и Max: строки нет; без данных тоже', async () => {
    expect(
      (await open({ selected: 5, max: null, canChange: true, changeAvailableFrom: null }))
        .textContent,
    ).toBe('');
    view?.unmount();
    expect((await open(null)).textContent).toBe('');
  });

  it('Free после смены: дата, когда роль можно сменить', () => {
    const line = roleLimitText({
      selected: 1,
      max: 1,
      canChange: false,
      changeAvailableFrom: '2027-01-03T00:00:00.000Z',
    });
    expect(line?.text).toBe('Сменить роль можно 3 января');
  });
});
