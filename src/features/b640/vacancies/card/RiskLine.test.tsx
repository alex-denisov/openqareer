import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { onlyArea } from './Head';
import { RiskLine } from './RiskLine';

const RISK = 'Сначала проверьте страну: удалённо только из EMEA, Россия в тексте не названа.';

describe('RiskLine (v04f)', () => {
  it('риск страны стоит строкой на карточке, в слоте вопроса макета', () => {
    const html = renderToStaticMarkup(<RiskLine risk={RISK} />);
    expect(html).toContain('class="v4-ask"');
    expect(html).toContain('class="vg-ask"');
    expect(html).toContain(RISK);
  });
  it('без риска строки нет', () => {
    expect(renderToStaticMarkup(<RiskLine risk={undefined} />)).toBe('');
  });
});

describe('onlyArea (v04f)', () => {
  it('подзаголовок карточки с риском: «Удалённо · только EMEA»', () => {
    expect(onlyArea('Удалённо · EMEA')).toBe('Удалённо · только EMEA');
    expect(onlyArea('Удалённо · только EMEA')).toBe('Удалённо · только EMEA');
    expect(onlyArea('Москва')).toBe('Москва');
  });
});
