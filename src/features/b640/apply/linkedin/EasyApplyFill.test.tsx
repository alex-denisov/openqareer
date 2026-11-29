import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EasyApplyLine, easyApplyText } from './EasyApplyFill';

describe('B641: ответы в форме LinkedIn из .app', () => {
  it('готовая форма — отправку нажимает кандидат в окне LinkedIn', () => {
    expect(easyApplyText({ outcome: 'ready', failureCode: null, missing: 0 })).toBe(
      'Ответы в форме LinkedIn. Проверьте их и нажмите «Submit application» в окне LinkedIn',
    );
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
