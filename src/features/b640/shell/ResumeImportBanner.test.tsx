// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { resetResumeImport, startResumeImport } from '../profile/resumeImportStore';
import { mount, type Mounted } from '../kit/testDom';
import { ResumeImportBanner } from './ResumeImportBanner';

const api = vi.hoisted(() => ({ importResume: vi.fn(), refinement: vi.fn() }));
vi.mock('../../resume/resumeApi', () => ({
  importCandidateResume: api.importResume,
  getResumeRefinement: api.refinement,
}));
vi.mock('../../workspace/pdfResume', () => ({
  extractPdfResume: async () => ({ text: 'резюме', fileName: 'cv.pdf' }),
  PdfResumeImportError: class extends Error {},
}));
vi.mock('./Link', () => ({
  Link: ({ to, children }: { to: string; children: string }) => <a href={to}>{children}</a>,
}));

const file = new File(['x'], 'cv.pdf', { type: 'application/pdf' });
let view: Mounted | null = null;
afterEach(() => {
  view?.unmount();
  resetResumeImport();
  vi.useRealTimers();
});

it('B811: идущий разбор виден на другом экране, итог ведёт к записям', async () => {
  vi.useFakeTimers();
  api.importResume.mockResolvedValue({ refinement: 'pending' });
  api.refinement.mockResolvedValue({ status: 'refined' });
  view = mount(<ResumeImportBanner node="s07" />);
  await act(async () => void startResumeImport(file));
  expect(view.container.textContent).toBe('Читаем резюме…');
  await act(async () => vi.advanceTimersByTimeAsync(4_000));
  expect(view.container.textContent).toContain('Резюме прочитано');
  expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/app/profile/review');
});

it('B811: сбой разбора виден и ведёт к загрузке', async () => {
  api.importResume.mockRejectedValue(new Error('boom'));
  view = mount(<ResumeImportBanner node="s03" />);
  await act(async () => startResumeImport(file));
  expect(view.container.textContent).toContain('Не удалось прочитать резюме.');
  expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/app/profile/sources');
});

it('B811: на экране результата плашки нет и итог считается увиденным', async () => {
  api.importResume.mockResolvedValue({});
  await startResumeImport(file);
  view = mount(<ResumeImportBanner node="p06" />);
  expect(view.container.textContent).toBe('');
});
