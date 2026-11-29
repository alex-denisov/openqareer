import { describe, expect, it, vi } from 'vitest';

vi.mock('./hhDesktop', () => ({}));
vi.mock('./hhSessionApi', () => ({}));
import { copyFailureText } from './useHhHiddenCopy';

describe('B787: тексты сбоя копии', () => {
  it('hh.ru не открыл меню — не «резюме нет», а повтор', () => {
    const text = copyFailureText('menu_timeout');
    expect(text).toBe('hh.ru не открыл меню резюме. Нажмите «Повторить».');
    expect(text).not.toContain('нет на hh.ru');
  });
});
