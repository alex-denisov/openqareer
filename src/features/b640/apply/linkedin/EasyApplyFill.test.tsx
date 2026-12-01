import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EasyApplyLine, easyApplyAction, easyApplyText } from './EasyApplyFill';

describe('B641: ответы в форме LinkedIn из .app', () => {
  it('готовая форма — кандидат проверяет её и подтверждает отправку в приложении', () => {
    expect(easyApplyText({ outcome: 'ready', failureCode: null, missing: 0 })).toBe(
      'Ответы в форме LinkedIn. Проверьте их в окне LinkedIn и нажмите «Отправить в LinkedIn»',
    );
    expect(easyApplyAction({ kind: 'done', outcome: 'ready', text: '' })).toBe('send');
    expect(easyApplyAction({ kind: 'idle' })).toBe('fill');
    expect(easyApplyAction({ kind: 'done', outcome: 'needs_candidate', text: '' })).toBe('fill');
  });

  it('отправка не прошла — кандидату путь в вакансию, без кодов', () => {
    expect(
      easyApplyText({ outcome: 'failed', failureCode: 'form_timeout', missing: 0 }, true),
    ).toBe('Отклик не отправился. Откройте вакансию и отправьте в ней');
  });

  it('оставшиеся вопросы кандидат заполняет сам', () => {
    expect(easyApplyText({ outcome: 'needs_candidate', failureCode: null, missing: 2 })).toBe(
      'Ответы в форме LinkedIn. Осталось 2 вопроса — ответьте в окне LinkedIn и отправьте',
    );
  });

  it('ошибка без кодов и технических слов', () => {
    const text = easyApplyText({ outcome: 'failed', failureCode: 'no_easy_apply', missing: 0 });
    expect(text).toBe('Форма LinkedIn не заполнилась. Откройте вакансию и ответьте в ней');
    expect(renderToStaticMarkup(<EasyApplyLine state={{ kind: 'error', text }} />)).not.toContain(
      'no_easy_apply',
    );
  });
});
