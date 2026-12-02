// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '../kit/testDom';
import { DebriefWays } from './DebriefWays';

const desktop = vi.hoisted(() => ({ inApp: false }));
vi.mock('../../../services/desktop/desktopBridge', () => ({
  isTauriEnvironment: () => desktop.inApp,
}));

vi.mock('../shell/ShellContext', () => ({ useShell: () => ({ navigate: vi.fn() }) }));

let view: Mounted | null = null;
afterEach(() => view?.unmount());
const labels = () =>
  Array.from(view!.container.querySelectorAll('a,button')).map((node) => node.textContent?.trim());

it('в вебе с записью: загрузка, своими словами и ссылка на приложение', () => {
  desktop.inApp = false;
  view = mount(<DebriefWays responseId="r1" recording />);
  expect(labels()).toEqual(['Загрузить запись', 'Своими словами', 'Записать в приложении']);
  expect(view.container.querySelector('a[download]')).not.toBeNull();
});

it('в .app с записью: три способа', () => {
  desktop.inApp = true;
  view = mount(<DebriefWays responseId="r1" recording />);
  expect(labels()).toEqual(['Записать в приложении', 'Загрузить запись', 'Своими словами']);
});

it('без флага записи остаются только заметки своими словами', () => {
  desktop.inApp = false;
  view = mount(<DebriefWays responseId="r1" recording={false} />);
  expect(labels()).toEqual(['Своими словами']);
});
