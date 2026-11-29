// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { mount, type Mounted } from '../kit/testDom';
import { FindingDock } from './FindingDock';

let view: Mounted | null = null;
afterEach(() => view?.unmount());

type Props = Parameters<typeof FindingDock>[0];

const item = {
  id: 'r1',
  findingId: 'a'.repeat(24),
  title: 'Телефон в объявлении',
  url: 'https://board.test/ad/1',
  removal: { requestedAt: '2026-11-10T09:00:00.000Z' },
} as unknown as Props['item'];

describe('f03e: «Сайт отказал» после письма', () => {
  it('тихая кнопка рядом с «Проверить находку» открывает «Ответ сайта» и «Сохранить»', () => {
    view = mount(<FindingDock data={{} as Props['data']} item={item} reload={() => undefined} />);
    const buttons = () => [...view!.container.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons()).toEqual(['Проверить находку', 'Сайт отказал']);
    const quiet = [...view.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Сайт отказал',
    )!;
    act(() => quiet.click());
    expect(view.container.querySelector('label')?.textContent).toBe('Ответ сайта');
    expect(buttons()).toEqual(['Проверить находку', 'Сохранить']);
  });
});
