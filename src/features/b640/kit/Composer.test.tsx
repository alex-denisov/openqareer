// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, mount, press, type Mounted } from './testDom';
import { Composer } from './Composer';

let view: Mounted | null = null;
const idle = {
  supported: false,
  recording: false,
  settling: false,
  denied: false,
  start: () => undefined,
  stop: () => undefined,
};
afterEach(() => view?.unmount());

function typeText(v: Mounted, value: string): HTMLTextAreaElement {
  const area = v.container.querySelector('textarea.cmp-in') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return area;
}

describe('Composer', () => {
  it('разметка макета', () => {
    view = mount(
      <Composer
        label="Ваш вопрос ИИ-консультанту"
        placeholder="Спросите своими словами"
        onSubmit={() => undefined}
      />,
    );
    const form = view.container.querySelector('form.compose.cmp') as HTMLFormElement;
    const area = form.querySelector('textarea.cmp-in') as HTMLTextAreaElement;
    expect(form.querySelector('label.vh')?.getAttribute('for')).toBe(area.id);
    expect(area.placeholder).toBe('Спросите своими словами');
    expect(form.querySelector('button.cmp-send[type=submit]')?.getAttribute('aria-label')).toBe(
      'Отправить',
    );
    expect(form.querySelector('.cmp-field > textarea.cmp-in')).not.toBeNull();
    expect(form.querySelector('.cmp-mic, .cmp-caret, .cmp-menu')).toBeNull();
  });
  it('has-text появляется с текстом', () => {
    view = mount(<Composer label="Вопрос" placeholder="…" onSubmit={() => undefined} />);
    typeText(view, 'Привет');
    expect(view.container.querySelector('form')?.classList.contains('has-text')).toBe(true);
  });
  it('Enter отправляет и очищает, Shift+Enter — нет', () => {
    const onSubmit = vi.fn();
    view = mount(<Composer label="Вопрос" placeholder="…" onSubmit={onSubmit} />);
    const area = typeText(view, '  Как сменить роль?  ');
    press(area, 'Enter', { shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    press(area, 'Enter');
    expect(onSubmit).toHaveBeenCalledWith('Как сменить роль?');
    expect(area.value).toBe('');
  });
  it('занято: отправка недоступна', () => {
    const onSubmit = vi.fn();
    view = mount(<Composer label="Вопрос" placeholder="…" busy onSubmit={onSubmit} />);
    const area = typeText(view, 'Текст');
    press(area, 'Enter');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(view.container.querySelector('.cmp-send')?.getAttribute('aria-busy')).toBe('true');
  });
  it('закрытый ввод: строка сверху, поле и отправка недоступны', () => {
    const onSubmit = vi.fn();
    view = mount(
      <Composer
        label="Вопрос"
        placeholder="…"
        onSubmit={onSubmit}
        closed={<span className="cmp-line-t">Лимит сообщений исчерпан</span>}
        dictation={{ ...idle, supported: true }}
      />,
    );
    const form = view.container.querySelector('form.compose.cmp.is-off') as HTMLFormElement;
    expect(form.querySelector('p.cmp-line[role=status]')?.textContent).toBe(
      'Лимит сообщений исчерпан',
    );
    expect((form.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true);
    expect((form.querySelector('.cmp-send') as HTMLButtonElement).disabled).toBe(true);
    expect((form.querySelector('.cmp-mic') as HTMLButtonElement).disabled).toBe(true);
    act(() => form.requestSubmit());
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it('управляемый текст: значение и правки идут через владельца, после отправки — пусто', () => {
    const onText = vi.fn();
    const onSubmit = vi.fn();
    view = mount(
      <Composer label="Вопрос" placeholder="…" onSubmit={onSubmit} text="Готово" onText={onText} />,
    );
    const area = view.container.querySelector('textarea') as HTMLTextAreaElement;
    expect(area.value).toBe('Готово');
    expect(view.container.querySelector('form')?.classList.contains('has-text')).toBe(true);
    typeText(view, 'Готово!');
    expect(onText).toHaveBeenLastCalledWith('Готово!');
    press(area, 'Enter');
    expect(onSubmit).toHaveBeenCalledWith('Готово');
    expect(onText).toHaveBeenLastCalledWith('');
  });
  it('микрофон внутри поля: начинает запись с текущим текстом, той же кнопкой останавливает', () => {
    const start = vi.fn();
    const stop = vi.fn();
    const onSubmit = vi.fn();
    const render = (recording: boolean) => (
      <Composer
        label="Вопрос"
        placeholder="…"
        onSubmit={onSubmit}
        text="Вёл сам"
        onText={() => undefined}
        dictation={{ ...idle, supported: true, recording, start, stop }}
      />
    );
    view = mount(render(false));
    const mic = view.container.querySelector('.cmp-field > .cmp-mic') as HTMLButtonElement;
    expect(mic.getAttribute('aria-label')).toBe('Надиктовать');
    expect(mic.type).toBe('button');
    click(mic);
    expect(start).toHaveBeenCalledWith('Вёл сам');
    view.unmount();
    view = mount(render(true));
    const rec = view.container.querySelector('.cmp-mic.is-rec') as HTMLButtonElement;
    expect(rec.getAttribute('aria-label')).toBe('Остановить диктовку');
    expect(rec.getAttribute('aria-pressed')).toBe('true');
    click(rec);
    expect(stop).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    // «Отправить» снаружи поля и не меняется при записи.
    const send = view.container.querySelector('.cmp-row > .cmp-send') as HTMLElement;
    expect(send.getAttribute('aria-label')).toBe('Отправить');
  });
  it('запись дописывает последние слова: микрофон недоступен', () => {
    view = mount(
      <Composer
        label="Вопрос"
        placeholder="…"
        onSubmit={() => undefined}
        dictation={{ ...idle, supported: true, settling: true }}
      />,
    );
    expect((view.container.querySelector('.cmp-mic') as HTMLButtonElement).disabled).toBe(true);
  });
  it('диктовки нет, если браузер не умеет; отказ показывает строку', () => {
    view = mount(
      <Composer label="Вопрос" placeholder="…" onSubmit={() => undefined} dictation={idle} />,
    );
    expect(view.container.querySelector('.cmp-mic')).toBeNull();
    view.unmount();
    view = mount(
      <Composer
        label="Вопрос"
        placeholder="…"
        onSubmit={() => undefined}
        dictation={{ ...idle, supported: true, denied: true }}
      />,
    );
    expect(view.container.querySelector('.cmp-toast')?.textContent).toBe('Нет доступа к микрофону');
  });
  it('обводка поля только с клавиатуры: касание и мышь её не включают', () => {
    view = mount(<Composer label="Вопрос" placeholder="…" onSubmit={() => undefined} />);
    const field = view.container.querySelector('.cmp-field') as HTMLElement;
    const area = field.querySelector('textarea') as HTMLTextAreaElement;
    const focus = () => act(() => area.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    const blur = () => act(() => area.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    act(() => area.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    focus();
    expect(field.classList.contains('is-ring')).toBe(false);
    blur();
    focus();
    expect(field.classList.contains('is-ring')).toBe(true);
  });
});
