import { describe, expect, it } from 'vitest';
import { parseResumeContent } from './resumeParser';

describe('B809: документ без раздела навыков', () => {
  it('не превращает весь текст в навыки', () => {
    const parsed = parseResumeContent(
      'Квитанция об оплате\nПолучатель платежа\nСумма, рубли\nСпасибо',
    );
    expect(parsed.skills).toEqual([]);
  });

  it('паспортные строки не попадают ни в одно поле', () => {
    const parsed = parseResumeContent('Паспорт: 45 12 345678\nСНИЛС 112-233-445 95\nНавыки\nSQL');
    expect(JSON.stringify(parsed)).not.toMatch(/345678|112-233/u);
    expect(parsed.skills).toEqual(['SQL']);
  });
});
