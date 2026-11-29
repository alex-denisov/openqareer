// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, mount, type Mounted } from '../kit/testDom';
import { SkillSuggestions, type SkillSuggestionsProps } from './SkillSuggestions';

let view: Mounted | null = null;
afterEach(() => view?.unmount());

function render(drafts: Record<string, { accepted: boolean; statement: string }> = {}) {
  const onSave = vi.fn();
  const onSkip = vi.fn();
  const run = {
    status: 'suggestions',
    suggestions: [
      { id: 'a', statement: 'Вёл релизы' },
      { id: 'b', statement: 'Нанимал команду' },
    ],
  } as unknown as SkillSuggestionsProps['run'];
  const state = {
    suggestionDrafts: drafts,
    busy: false,
    error: null,
  } as unknown as SkillSuggestionsProps['state'];
  view = mount(
    <SkillSuggestions
      run={run}
      state={state}
      onToggle={() => undefined}
      onSave={onSave}
      onSkip={onSkip}
      onRetry={() => undefined}
    />,
  );
  const buttons = [...view.container.querySelectorAll('button')];
  const boxes = [...view.container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  return { onSave, onSkip, buttons, boxes };
}

describe('SkillSuggestions: c04b без тупика (B801)', () => {
  it('неподтверждённые факты не отмечены заранее', () => {
    const { boxes, buttons } = render();
    expect(boxes.every((box) => !box.checked)).toBe(true);
    expect(buttons.some((b) => b.textContent?.startsWith('Добавить в профиль'))).toBe(false);
  });

  it('отмеченный по одному факт считается в кнопке', () => {
    const { buttons } = render({ a: { accepted: true, statement: 'Вёл релизы' } });
    expect(buttons.some((b) => b.textContent === 'Добавить в профиль · 1')).toBe(true);
  });

  it('проверку можно пропустить, ничего не добавив', () => {
    const { buttons, onSkip, onSave } = render({ a: { accepted: true, statement: 'Вёл релизы' } });
    click(buttons.find((b) => b.textContent === 'Пропустить') ?? null);
    expect(onSkip).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });
});
