// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { click, mount, type Mounted } from '../../kit/testDom';

const api = vi.hoisted(() => ({
  getHhResumes: vi.fn(),
  getHhResumeEdits: vi.fn(),
  saveHhResumes: vi.fn(),
  chooseHhResumeFor: vi.fn(),
  getHhResumeReview: vi.fn(),
  saveHhCopyFor: vi.fn(),
  getSettledHhResumeEdits: vi.fn(),
  HH_EDITS_POLL_MS: 3_000,
  HH_EDITS_POLL_MAX: 10,
}));
const desktop = vi.hoisted(() => ({
  readHhResumeContent: vi.fn(),
  readHhResumes: vi.fn(),
  copyHhResume: vi.fn(),
  hideHhCopy: vi.fn(),
}));
const bridge = vi.hoisted(() => ({ isTauriEnvironment: vi.fn() }));
vi.mock('../../shell/ShellContext', () => ({
  useShell: () => ({ path: '/', navigate: () => undefined }),
}));
vi.mock('./hhSessionApi', () => api);
vi.mock('./hhDesktop', async (original) => ({ ...(await original<object>()), ...desktop }));
vi.mock('../../../../services/desktop/desktopBridge', async (original) => ({
  ...(await original<object>()),
  ...bridge,
}));
vi.mock('../../kit', async (original) => ({
  ...(await original<object>()),
  useToast: () => ({ show: vi.fn() }),
}));
import { HhResumeStep } from './HhResumeStep';

const SECTIONS = {
  title: 'IT Директор / CIO / CTO',
  about: 'Руковожу ИТ 15 лет.',
  skills: ['ITIL'],
  places: [{ employer: 'Россети', title: 'CIO', period: '2020 — 2023', text: 'Вёл поддержку' }],
};
const RESUMES = [
  { id: 'cio', title: 'IT Директор / CIO / CTO' },
  { id: 'coo', title: 'COO' },
];
const READ = {
  resumes: RESUMES,
  selected: { id: 'cio', title: RESUMES[0]!.title, text: 'x', sections: SECTIONS },
  readAt: 'x',
};

let view: Mounted | null = null;
const onConfirm = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  api.getHhResumes.mockResolvedValue(READ);
  api.getHhResumeEdits.mockResolvedValue({ edits: [] });
  api.getHhResumeReview.mockResolvedValue({
    resumes: [{ resumeId: 'cio', status: 'fits', matched: [], missing: [] }],
  });
  bridge.isTauriEnvironment.mockReturnValue(false);
  desktop.readHhResumeContent.mockRejectedValue(new Error('hh_resume_not_read'));
});
afterEach(() => view?.unmount());

async function render(): Promise<string> {
  view = await mount(
    <HhResumeStep
      vacancyId="v1"
      vacancyTitle="Head of Platform"
      confirmed={false}
      onConfirm={onConfirm}
      dock={null}
    />,
  );
  await act(async () => undefined);
  await act(async () => undefined);
  return view.container.textContent ?? '';
}
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(text))!;

it('показывает резюме hh.ru вакансии и его содержимое, без листа PDF', async () => {
  const text = await render();
  expect(api.getHhResumes).toHaveBeenCalledWith(expect.anything(), 'v1');
  for (const part of ['CIO', 'Вёл поддержку', 'ITIL', 'Руковожу ИТ 15 лет.'])
    expect(text).toContain(part);
  expect(document.querySelector('.cv-stage')).toBeNull();
  expect(text).not.toContain('Скачать');
  click(button('Одобрить резюме'));
  expect(onConfirm).toHaveBeenCalledOnce();
});

it('выбор хранится за вакансией', async () => {
  api.chooseHhResumeFor.mockResolvedValue({
    ...READ,
    selected: { ...READ.selected, id: 'coo', title: 'COO' },
  });
  await render();
  const select = document.querySelector('select')!;
  await act(async () => {
    select.value = 'coo';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(api.chooseHhResumeFor).toHaveBeenCalledWith('v1', 'coo');
  expect(api.saveHhResumes).not.toHaveBeenCalled();
  expect(select.value).toBe('coo');
});

it('чтение без опыта — не прочиталось: правки не запрашиваются, в приложении можно повторить', async () => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumes.mockResolvedValue({
    ...READ,
    selected: {
      ...READ.selected,
      sections: { ...SECTIONS, places: [], about: 'Уровень дохода не указан' },
    },
  });
  const text = await render();
  expect(text).toContain('не прочиталось');
  expect(text).not.toContain('Уровень дохода');
  expect(api.getHhResumeEdits).not.toHaveBeenCalled();
  expect(desktop.readHhResumeContent).toHaveBeenCalledTimes(1);
  await act(async () => click(button('Повторить')));
  expect(desktop.readHhResumeContent).toHaveBeenCalledTimes(2);
});

it('B704: условия поиска из старого снимка не показаны как «О себе»', async () => {
  const about = 'Постоянная работа · Полная занятость · Удалённо';
  api.getHhResumes.mockResolvedValue({
    ...READ,
    selected: { ...READ.selected, sections: { ...SECTIONS, about } },
  });
  const text = await render();
  expect(text).not.toContain(about);
  expect(text).not.toContain('О себе');
});

it('в браузере непрочитанное резюме сразу названо непрочитанным, hh.ru не читается', async () => {
  api.getHhResumes.mockResolvedValue({ ...READ, selected: { id: 'coo', title: 'COO', text: '' } });
  expect(await render()).toContain('не прочиталось');
  expect(desktop.readHhResumeContent).not.toHaveBeenCalled();
});

it('правки — без «Применить» в браузере', async () => {
  api.getHhResumeEdits.mockResolvedValue({
    edits: [{ id: 'skills', section: 'skills', was: 'ITIL', now: 'ITIL, SQL', added: ['SQL'] }],
  });
  const text = await render();
  expect(text).toContain('1 правка под эту вакансию');
  expect(button('Применить')).toBeUndefined();
});

it('в браузере без прочитанных резюме — без выбора, в приложении — «Выбрать резюме hh.ru»', async () => {
  api.getHhResumes.mockResolvedValue(null);
  await render();
  expect(document.querySelector('select')).toBeNull();
  expect(button('К письму')).toBeTruthy();
  view?.unmount();
  bridge.isTauriEnvironment.mockReturnValue(true);
  await render();
  expect(button('Выбрать резюме hh.ru')).toBeTruthy();
});

const GAPS = { resumes: [{ resumeId: 'cio', status: 'gaps', matched: [], missing: ['Kotlin'] }] };
const EDITS = {
  edits: [{ id: 's', section: 'skills', was: 'ITIL', now: 'ITIL, Kotlin', added: ['Kotlin'] }],
};
const COPY = { sourceId: 'cio', knownIds: ['cio', 'coo'], copyId: 'new' };

it('B787: резюме подходит, правки есть — по умолчанию копия под вакансию, исходное не правим', async () => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumeEdits.mockResolvedValue(EDITS);
  await render();
  const group = document.querySelector('[role="radiogroup"][aria-label="Куда внести правки"]')!;
  expect(group.querySelector('input:checked')!.closest('label')!.textContent).toBe(
    'Копия под вакансию',
  );
  expect(button('Создать резюме под вакансию')).toBeDefined();
  expect(button('Применить все на hh.ru')).toBeUndefined();
  expect(button('Применить')).toBeUndefined();
});

it('B787: не подходит — одно нажатие создаёт, это резюме на hh.ru не правим', async () => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumeReview.mockResolvedValue(GAPS);
  api.getHhResumeEdits.mockResolvedValue(EDITS);
  api.saveHhCopyFor.mockResolvedValue(READ);
  desktop.readHhResumes.mockResolvedValue({ kind: 'ready', resumes: RESUMES });
  desktop.copyHhResume.mockResolvedValue({ outcome: 'failed', failureCode: 'limit_reached' });
  expect(await render()).toContain('Не хватает: Kotlin');
  expect(button('Применить')).toBeUndefined();
  click(button('Создать резюме под вакансию'));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(desktop.copyHhResume).toHaveBeenCalledWith('cio', ['cio', 'coo']);
  expect(view!.container.textContent).toContain('На hh.ru уже 20 резюме');
  expect(button('Повторить')).toBeDefined();
});

it('B787: править нечем или не приложение — не предлагаем', async () => {
  api.getHhResumeReview.mockResolvedValue(GAPS);
  bridge.isTauriEnvironment.mockReturnValue(true);
  await render();
  expect(button('Создать резюме под вакансию')).toBeUndefined();
  view?.unmount();
  bridge.isTauriEnvironment.mockReturnValue(false);
  api.getHhResumeEdits.mockResolvedValue(EDITS);
  await render();
  expect(button('Создать резюме под вакансию')).toBeUndefined();
});

it.each([
  ['hidden', false],
  ['ready', true],
])('B787: копия «%s» — одобрить можно: %s', async (stage, can) => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumes.mockResolvedValue({
    ...READ,
    selected: { ...READ.selected, id: 'new' },
    copy: { ...COPY, stage },
  });
  const text = await render();
  expect(button('Одобрить резюме') !== undefined).toBe(can);
  expect(button('Продолжить создание') !== undefined).toBe(!can);
  expect(text.includes('не видно никому')).toBe(can);
});

it('B787: правки не подготовились — сообщение и «Повторить», повтор запрашивает снова', async () => {
  api.getHhResumeEdits
    .mockRejectedValueOnce(new Error('edits_failed'))
    .mockResolvedValue({ edits: [] });
  const text = await render();
  expect(text).toContain('Правки под вакансию не подготовились.');
  click(button('Повторить'));
  await act(async () => undefined);
  await act(async () => undefined);
  expect(api.getHhResumeEdits).toHaveBeenCalledTimes(2);
  expect(view?.container.textContent).not.toContain('не подготовились');
});

it('B787: начатая копия без подтверждённого id — «Продолжить создание» у исходного резюме', async () => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumes.mockResolvedValue({
    ...READ,
    readAt: new Date().toISOString(),
    copy: { sourceId: 'cio', knownIds: ['cio', 'coo'], stage: 'creating' },
  });
  const text = await render();
  expect(text).toContain('Продолжить создание');
  expect(text).not.toContain('Одобрить резюме');
});

it('B787: перепривязанная скрытая копия при выбранном исходном — «Продолжить создание»', async () => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumeEdits.mockResolvedValue(EDITS);
  api.getHhResumes.mockResolvedValue({
    ...READ,
    readAt: new Date().toISOString(),
    copy: { ...COPY, stage: 'hidden' },
  });
  const text = await render();
  expect(text).toContain('Продолжить создание');
  expect(text).not.toContain('Создать резюме под вакансию');
  expect(text).not.toContain('Одобрить резюме');
});

it('B787: перевод правок ещё идёт — шаг переспрашивает и показывает дошедшие правки', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const edit = {
      id: 'experience:0',
      section: 'experience',
      place: 'Fishance',
      employer: 'Fishance',
      position: 'CTO',
      was: 'Старый',
      now: 'Построил платформу.',
    };
    api.getHhResumeEdits
      .mockResolvedValueOnce({ resumeId: 'cio', vacancyId: 'v1', edits: [], pending: true })
      .mockResolvedValue({ resumeId: 'cio', vacancyId: 'v1', edits: [edit] });
    const text = await render();
    expect(text).toContain('Готовим правки');
    expect(text).not.toContain('не подготовились');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    await act(async () => undefined);
    expect(api.getHhResumeEdits).toHaveBeenCalledTimes(2);
    expect(view?.container.textContent).toContain('Построил платформу.');
  } finally {
    vi.useRealTimers();
  }
});

it('B787: выбор «Правки в текущее» — без копии, правки применяются к выбранному резюме', async () => {
  bridge.isTauriEnvironment.mockReturnValue(true);
  api.getHhResumeReview.mockResolvedValue(GAPS);
  api.getHhResumeEdits.mockResolvedValue(EDITS);
  desktop.readHhResumes.mockResolvedValue({ kind: 'ready', resumes: RESUMES });
  await render();
  const group = document.querySelector('[role="radiogroup"][aria-label="Куда внести правки"]')!;
  expect(group.textContent).toContain('Копия под вакансию');
  expect(button('Создать резюме под вакансию')).toBeDefined();
  const current = [...group.querySelectorAll('label')].find(
    (label) => label.textContent === 'Правки в текущее',
  )!;
  click(current.querySelector('input')!);
  await act(async () => undefined);
  expect(button('Создать резюме под вакансию')).toBeUndefined();
  expect(button('Применить')).toBeDefined();
  expect(desktop.copyHhResume).not.toHaveBeenCalled();
});

it('B787: пока список резюме не пришёл — «Читаем резюме hh.ru», не пустая колонка', async () => {
  api.getHhResumes.mockReturnValue(new Promise(() => undefined));
  expect(await render()).toContain('Читаем резюме hh.ru');
});

it('B787: список резюме не загрузился — сообщение, не пустая колонка', async () => {
  api.getHhResumes.mockRejectedValue(new Error('network'));
  expect(await render()).toContain('Резюме hh.ru не загрузились.');
});

it('B787: вакансия закрыта (vacancy_not_found) — «Вакансия закрыта на hh.ru», без «Повторить»', async () => {
  const { CoachApiError } = await import('../../../coach/apiClient');
  api.getHhResumeEdits.mockRejectedValue(
    new CoachApiError('Вакансия не найдена.', 'vacancy_not_found', false),
  );
  const text = await render();
  expect(text).toContain('Вакансия закрыта на hh.ru');
  expect(text).not.toContain('не подготовились');
  expect(button('Повторить')).toBeUndefined();
  const back = [...document.querySelectorAll('a')].find(
    (link) => link.textContent === 'К подборке',
  );
  expect(back?.getAttribute('href')).toBe('/app/vacancies');
  expect(back?.className).toBe('btn');
});
