// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ResumeDraft } from '../../resume/resumeTypes';
import { click, mount, type Mounted } from '../kit/testDom';
import { ResidenceRow } from './ResidenceRow';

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

const draft = {
  candidate: {
    contact: { location: 'Dubai' },
    locationOrigin: { kind: 'linkedin', at: '2026-11-01T00:00:00.000Z' },
  },
} as ResumeDraft;

it('B641: «Живу: город · источник · Изменить», правка сохраняет город с ваших слов', async () => {
  view = mount(<ResidenceRow draft={draft} />);
  expect(view.container.textContent).toBe('Живу: Dubai·LinkedIn·Изменить');
  click(view.container.querySelector('button'));
  const input = view.container.querySelector<HTMLInputElement>('input#ph-live')!;
  expect(input.value).toBe('Dubai');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, 'Москва');
    input.dispatchEvent(new Event('input', { bubbles: true }));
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
