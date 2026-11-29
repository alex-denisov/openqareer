// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { click, mount, type Mounted } from '../kit/testDom';
import { FactCorrectionList } from './FactCorrectionList';

const api = vi.hoisted(() => ({ correctFact: vi.fn(), revertFactCorrection: vi.fn() }));
vi.mock('../profile/factCorrectionApi', () => api);

const ABOUT = {
  target: { kind: 'about' as const },
  before: 'SLA 99.5%+',
  after: 'SLA 99.7%+',
  place: 'О себе',
};
const ITIL = {
  target: { kind: 'project' as const, id: 'p3' },
  before: 'ITIL 99.5–100%',
  after: 'ITIL 99.7–100%',
  place: 'ITIL',
};
let view: Mounted | null = null;

afterEach(() => {
  view?.unmount();
  view = null;
  vi.clearAllMocks();
});

const apply = async () => {
  const button = [...view!.container.querySelectorAll('button')].find(
    (item) => item.textContent === 'Применить',
  );
  click(button!);
  await act(async () => {
    for (let step = 0; step < 6; step += 1) await Promise.resolve();
  });
};
const pending = () =>
  [...view!.container.querySelectorAll('button')].filter((item) => item.textContent === 'Применить')
    .length;

it('после «Применить» ×2 повторных карточек нет, устаревшая карточка не отправляется', async () => {
  api.correctFact
    .mockResolvedValueOnce({ id: 'c1', changes: [ITIL], proposals: [ABOUT, ITIL] })
    .mockResolvedValueOnce({ id: 'c2', changes: [ABOUT], proposals: [ITIL] });
  view = mount(<FactCorrectionList proposals={[ITIL, ABOUT]} />);
  await apply();
  expect(pending()).toBe(1);
  await apply();
  expect(pending()).toBe(0);
  expect(view.container.textContent?.match(/Применено/g)).toHaveLength(2);
  expect(api.correctFact).toHaveBeenCalledTimes(2);
});

it('запись, которую изменила соседняя правка, пропадает без запроса', async () => {
  api.correctFact.mockResolvedValueOnce({ id: 'c1', changes: [ITIL, ABOUT], proposals: [] });
  view = mount(<FactCorrectionList proposals={[ITIL, ABOUT]} />);
  await apply();
  expect(pending()).toBe(0);
  expect(api.correctFact).toHaveBeenCalledTimes(1);
});
