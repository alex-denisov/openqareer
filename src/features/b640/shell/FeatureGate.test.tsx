// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '../kit/testDom';
import { resetTariffFeatureCache } from '../../tariffs/useTariffFeature';
import { FeatureGate } from './FeatureGate';
import { NODE_FEATURE } from './nodeFeatures';

const getSummary = vi.hoisted(() => vi.fn());
vi.mock('../../shell/candidateBillingApi', () => ({
  getCandidateBillingSummary: getSummary,
}));
vi.mock('./Link', () => ({
  Link: ({ to, children, className }: { to: string; children: unknown; className?: string }) => (
    <a href={to} className={className}>
      {children as never}
    </a>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const node = (code: string) =>
  ({
    code,
    slug: code,
    section: 'diary',
    nav: null,
    path: '/x',
    title: 'x',
    template: 'list',
  }) as never;

let view: Mounted | null = null;
async function open(code: string): Promise<HTMLElement> {
  await act(async () => {
    view = mount(
      <FeatureGate node={node(code)} loading={<p>loading</p>}>
        <p>screen</p>
      </FeatureGate>,
    );
  });
  return view!.container;
}

beforeEach(() => resetTariffFeatureCache());
afterEach(() => {
  view?.unmount();
  view = null;
  getSummary.mockReset();
});

describe('FeatureGate (B836)', () => {
  it('shows the lock with the plan name and a link to tariffs on Free', async () => {
    getSummary.mockResolvedValue({ currentPlan: 'free' });
    const box = await open('c04');
    expect(box.textContent).toContain('Проверка навыков: на тарифе Pro');
    expect(box.textContent).not.toContain('screen');
    const link = box.querySelector('a');
    expect(link?.textContent).toContain('Перейти на Pro');
    expect(link?.getAttribute('href')).toBe('/app/tariffs');
  });

  it('opens the screen on the plan that has the feature', async () => {
    getSummary.mockResolvedValue({ currentPlan: 'basic' });
    expect((await open('d01')).textContent).toContain('screen');
  });

  it('keeps the screen if the plan is unknown; map holds no open nodes', async () => {
    getSummary.mockRejectedValue(new Error('offline'));
    expect((await open('c04')).textContent).toContain('screen');
    expect(Object.keys(NODE_FEATURE)).not.toContain('s09');
  });
});
