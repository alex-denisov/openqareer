// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { click, mount, type Mounted } from '../kit/testDom';
import { CityRow } from './CityRow';

const saved: ResumeDraft[] = [];
vi.mock('../../resume/resumeApi', () => ({
  saveResumeStudioDraft: vi.fn(async (draft: ResumeDraft) => {
    saved.push(draft);
    return { draft };
  }),
}));
vi.mock('./ExperienceEditScreen', () => ({
  PROFILE_CHANGED: 'test-profile-changed',
  freshDraft: async () => ({ candidate: { contact: { location: 'Dubai', links: [] } } }),
}));

let view: Mounted | null = null;
afterEach(() => view?.unmount());

const withCity = {
  candidate: {
    contact: { location: 'Dubai' },
    locationOrigin: { kind: 'linkedin', at: '2026-11-01T00:00:00.000Z' },
  },
} as ResumeDraft;

it('B641 s01g: «Город: …» и «Изменить» без пометки источника', () => {
  view = mount(<CityRow draft={withCity} />);
  expect(view.container.textContent).toBe('Город: DubaiИзменить');
  expect(view.container.querySelector('button')?.className).toBe('row-act');
});

it('B811: без города — вопрос «Где вы ищете работу?» и «Указать город»', () => {
  view = mount(<CityRow draft={{ candidate: { contact: {} } } as ResumeDraft} />);
  expect(view.container.textContent).toBe('Где вы ищете работу?Указать город');
  // Вопрос переносится, а не обрезается на телефоне.
  expect(view.container.querySelector('p')?.className).toBe('phead-city is-ask');
});

it('B641 s01h: поле «Город» без подсказок, «Отменить» закрывает, «Сохранить» пишет candidate_entered', async () => {
  view = mount(<CityRow draft={withCity} />);
  click(view.container.querySelector('button'));
  const input = view.container.querySelector<HTMLInputElement>('input#city-input')!;
  expect(view.container.querySelector('label[for="city-input"]')?.textContent).toBe('Город');
  expect(input.placeholder).toBe('');
  click([...view.container.querySelectorAll('button')].find((b) => b.textContent === 'Отменить')!);
  expect(view.container.querySelector('input')).toBeNull();
  click(view.container.querySelector('button'));
  const field = view.container.querySelector<HTMLInputElement>('input#city-input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      field,
      'Москва',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    view!.container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(saved.at(-1)?.candidate.contact?.location).toBe('Москва');
  expect(saved.at(-1)?.candidate.locationOrigin?.kind).toBe('candidate_entered');
  expect(view.container.querySelector('input')).toBeNull();
});
