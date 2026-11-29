import { describe, expect, it } from 'vitest';
import { chatAskLabel, chatMeta } from './chatFormModel';

describe('B807: модель анкеты из чата hh.ru', () => {
  it('кнопка зовёт ответить на оставшиеся вопросы', () => {
    expect(chatAskLabel(1)).toBe('Ответьте на 1 вопрос');
    expect(chatAskLabel(2)).toBe('Ответьте на 2 вопроса');
    expect(chatAskLabel(5)).toBe('Ответьте на 5 вопросов');
  });

  it('шапка называет отклик и день анкеты', () => {
    expect(
      chatMeta({
        appliedAt: '2026-11-10T10:00:00.000Z',
        source: 'hh.ru',
        receivedAt: '2026-11-12T09:30:00.000Z',
      }),
    ).toEqual(['отклик 10 ноября, hh.ru', 'анкета в чате hh.ru 12 ноября']);
    expect(chatMeta({ appliedAt: null, source: null, receivedAt: null })).toEqual([]);
    expect(
      chatMeta({ appliedAt: '2026-11-10T10:00:00.000Z', source: ' ', receivedAt: null }),
    ).toEqual(['отклик 10 ноября']);
  });

  it('площадка без внутренних пометок сбора', () => {
    const at = '2026-11-25T02:13:40.746Z';
    for (const source of ['hh.ru (страница поиска)', 'src-hh-search']) {
      expect(chatMeta({ appliedAt: at, source, receivedAt: null })).toEqual([
        'отклик 25 ноября, hh.ru',
      ]);
    }
  });
});
