// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '../kit/testDom';
import { WhenForm } from './WhenForm';

const api = vi.hoisted(() => ({ createApplicationInterview: vi.fn(async () => ({})) }));
vi.mock('../../applications/applicationsApi', () => api);
const shell = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('../shell/ShellContext', () => ({ useShell: () => shell }));

let view: Mounted | null = null;
afterEach(() => view?.unmount());

function type(id: string, value: string) {
  const field = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('B749: формат интервью уходит вместе с датой', async () => {
  view = mount(<WhenForm responseId="r1" onCreated={() => undefined} />);
  type('iw-when', '12.11.2099 15:00');
  type('iw-format', ' видеозвонок ');
  await act(async () => (view!.container.querySelector('button') as HTMLButtonElement).click());
  expect(api.createApplicationInterview).toHaveBeenCalledWith('r1', {
    round: 1,
    scheduledAt: new Date(2099, 10, 12, 15, 0).toISOString(),
    format: 'видеозвонок',
  });
});

it('B817: «Интервью уже было» принимает прошедшую дату и ведёт на разбор', async () => {
  api.createApplicationInterview.mockClear();
  shell.navigate.mockClear();
  view = mount(<WhenForm responseId="r1" onCreated={() => undefined} />);
  type('iw-when', '12.11.2020 15:00');
  const held = Array.from(view.container.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('Интервью уже было'),
  ) as HTMLButtonElement;
  await act(async () => held.click());
  expect(api.createApplicationInterview).toHaveBeenCalledWith('r1', {
    round: 1,
    scheduledAt: new Date(2020, 10, 12, 15, 0).toISOString(),
    format: null,
  });
  expect(shell.navigate).toHaveBeenCalledWith(expect.stringContaining('/r1/debrief'));
});

it('B817: «Интервью уже было» не принимает будущую дату', async () => {
  api.createApplicationInterview.mockClear();
  view = mount(<WhenForm responseId="r1" onCreated={() => undefined} />);
  type('iw-when', '12.11.2099 15:00');
  const held = Array.from(view.container.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('Интервью уже было'),
  ) as HTMLButtonElement;
  await act(async () => held.click());
  expect(api.createApplicationInterview).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain('Эта дата ещё не наступила');
});
