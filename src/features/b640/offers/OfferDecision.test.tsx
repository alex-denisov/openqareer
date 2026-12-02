// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, mount, type Mounted } from '../kit/testDom';
import { OfferDecisions } from './OfferDecision';
import type { OfferCard } from './model/offerModel';

const put = vi.hoisted(() => vi.fn());
vi.mock('./data/offersApi', () => ({ putOfferDecision: put }));

function card(id: string, company: string, decision: 'accepted' | 'declined' | null): OfferCard {
  return {
    applicationId: id,
    company,
    title: 'Руководитель',
    terms: {},
    respondBy: null,
    view: { applicationId: id, decision } as OfferCard['view'],
  };
}

let view: Mounted | null = null;
afterEach(() => {
  view?.unmount();
  put.mockReset();
});

function group(company: string): HTMLElement {
  const found = Array.from(view!.container.querySelectorAll<HTMLElement>('fieldset.decide')).find(
    (f) => f.querySelector('legend')?.textContent === `Решение по офферу: ${company}`,
  );
  if (!found) throw new Error(`нет группы ${company}`);
  return found;
}

function radio(company: string, label: string): HTMLInputElement {
  const found = Array.from(group(company).querySelectorAll('label')).find(
    (l) => l.textContent?.trim() === label,
  );
  return found!.querySelector('input') as HTMLInputElement;
}

describe('OfferDecisions', () => {
  it('у каждого оффера своё решение: выбранное показано, запись идёт по своему отклику', async () => {
    put.mockResolvedValue({ offer: {}, proposeStatus: null });
    view = mount(
      <OfferDecisions cards={[card('a', 'Вектор Банк', 'accepted'), card('b', 'Гринкод', null)]} />,
    );
    expect(view.container.querySelectorAll('fieldset.decide')).toHaveLength(2);
    expect(radio('Вектор Банк', 'Принимаю').checked).toBe(true);
    expect(radio('Гринкод', 'Думаю').checked).toBe(true);

    await act(async () => click(radio('Гринкод', 'Отказываюсь')));
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith('b', 'declined');
    expect(radio('Гринкод', 'Отказываюсь').checked).toBe(true);
    expect(radio('Вектор Банк', 'Принимаю').checked).toBe(true);
  });

  it('один оффер — одна группа', () => {
    view = mount(<OfferDecisions cards={[card('a', 'Вектор Банк', null)]} />);
    expect(view.container.querySelectorAll('fieldset.decide')).toHaveLength(1);
  });
});
