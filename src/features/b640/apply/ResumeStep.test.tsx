// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResumeDocument } from '../../resume/resumeTypes';
import { click, mount, type Mounted } from '../kit/testDom';
import { ResumeStep } from './ResumeStep';

const api = vi.hoisted(() => ({ getResumeEdits: vi.fn(), decideResumeEdit: vi.fn() }));
vi.mock('./model/resumeEditsApi', () => api);
const preview = vi.hoisted(() => ({ loadLetterResumePreview: vi.fn() }));
vi.mock('../../vacancies/vacancyLetterResumePreview', () => preview);

const item = (value: string) => ({ value, memoryId: 'm', sourceMessageIds: [], reviewFlags: [] });
const sheet = (title: string) =>
  ({
    contact: { fullName: 'Мила Пример', location: null, links: [] },
    experience: [
      {
        id: 'e',
        title: item(title),
        employer: item('Финтех Лаб'),
        location: null,
        startDate: item('2021-01'),
        endDate: null,
        current: { ...item(''), value: true },
        bullets: [item('Команда из 9 человек')],
      },
    ],
    education: [],
    languages: [],
  }) as unknown as ResumeDocument;

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
let view: Mounted | null = null;
afterEach(() => {
  view?.unmount();
  vi.resetAllMocks();
});

describe('o03: смена языка резюме (B785)', () => {
  it('пока лист переводится, вместо прежнего листа виден каркас; затем — новый лист', async () => {
    preview.loadLetterResumePreview.mockResolvedValue({
      kind: 'targeted',
      title: 'Резюме под вакансию',
      text: '',
      document: sheet('Руководитель группы'),
      versionId: 'v-ru',
    });
    api.getResumeEdits.mockResolvedValue({ edits: [], lang: 'ru' });
    let finish: (value: unknown) => void = () => undefined;
    api.decideResumeEdit.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    view = mount(
      <ResumeStep
        vacancyId="v"
        approved={null}
        confirmed={false}
        onConfirm={async () => undefined}
        dock={null}
        onDocument={() => undefined}
      />,
    );
    await flush();
    const { container } = view;
    expect(container.querySelector('.cv-doc')?.textContent).toContain('Руководитель группы');
    click(container.querySelector('button[aria-label="English"]'));
    expect(container.querySelector('[aria-label="Резюме переводится"]')).not.toBeNull();
    expect(container.querySelector('.cv-doc')).toBeNull();
    preview.loadLetterResumePreview.mockResolvedValue({
      kind: 'targeted',
      title: 'Резюме под вакансию',
      text: '',
      document: sheet('Team Lead'),
      versionId: 'v-en',
    });
    api.getResumeEdits.mockResolvedValue({ edits: [], lang: 'en' });
    await act(async () => finish({ edits: [], lang: 'en' }));
    await flush();
    expect(container.querySelector('[aria-label="Резюме переводится"]')).toBeNull();
    expect(container.querySelector('.cv-doc')?.textContent).toContain('Team Lead');
  });
});
