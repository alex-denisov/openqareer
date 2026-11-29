// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { NextMeetings } from './NextMeetings';

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('NextMeetings (d01c → s03d)', () => {
  it('добавляет встречу «что, день, время» и убирает её', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const onSave = vi.fn().mockResolvedValue(undefined);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const meetings = [{ id: 'm0', what: 'Ревью', at: '2026-12-20T10:00' }];
    await act(async () => root.render(<NextMeetings meetings={meetings} onSave={onSave} />));
    expect(host.textContent).toContain('20 декабря, 10:00');
    await act(async () => {
      type(host.querySelector<HTMLInputElement>('#nm-what')!, 'Один на один');
      type(host.querySelector<HTMLInputElement>('#nm-time')!, '11:00');
    });
    const day = host.querySelector<HTMLInputElement>('#nm-day');
    await act(async () => type(day!, '15.12.2026'));
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
    {
      expect(onSave).toHaveBeenCalledWith([
        meetings[0],
        expect.objectContaining({ what: 'Один на один', at: '2026-12-15T11:00' }),
      ]);
    }
    const remove = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Убрать')!;
    await act(async () => remove.click());
    expect(onSave).toHaveBeenLastCalledWith([]);
    act(() => root.unmount());
    host.remove();
  });
});
