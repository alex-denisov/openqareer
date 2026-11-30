import { describe, expect, it } from 'vitest';
import type { CurrencyRates } from '../../../../../shared/currencyRates';
import type { MatchedVacancyItem } from '../../../coach/cabinetTypes';
import { moneyLines, scaleLabel, targetMoneyCurrency } from './moneyLines';

function item(salary: unknown, marketSalary?: unknown): MatchedVacancyItem {
  return { cluster: { salary }, explanation: { marketSalary } } as unknown as MatchedVacancyItem;
}

const MARKET = {
  low: 380_000,
  high: 520_000,
  currency: 'RUB',
  period: 'month',
  tax: 'unknown',
  computedAt: '2026-11-10T00:00:00Z',
};

const rates = { date: '2026-11-10', rubPerUnit: { USD: 91, EUR: 99 } } as unknown as CurrencyRates;

describe('B593: валюта показа сумм', () => {
  it('выбор в «Приложении» важнее валюты условий; без выбора — условия, иначе рубли', () => {
    expect(targetMoneyCurrency('USD', 'EUR')).toBe('USD');
    expect(targetMoneyCurrency(null, 'eur')).toBe('EUR');
    expect(targetMoneyCurrency('AED', 'USD')).toBe('AED');
    expect(targetMoneyCurrency(null, 'GBP')).toBe('RUB');
    expect(targetMoneyCurrency(null, undefined)).toBe('RUB');
  });
});

describe('moneyLines', () => {
  it('рубли в вакансии: крупно сумма, подпись «в вакансии», пересчёта нет', () => {
    const lines = moneyLines(
      item({ from: 480_000, to: 580_000, currency: 'RUB' }),
      undefined,
      'RUB',
    )!;
    expect(lines.big).toContain('480');
    expect(lines.small).toBe('в вакансии');
    expect(lines.converted).toBeUndefined();
    expect(lines.tip).toBe('Рынка по этой роли нет: мало вакансий с зарплатой.');
  });

  it('доллары пересчитаны по курсу: исходная сумма и дата курса отдельной строкой', () => {
    const lines = moneyLines(item({ from: 5_000, to: 6_500, currency: 'USD' }), rates, 'RUB')!;
    expect(lines.big.startsWith('≈ ')).toBe(true);
    expect(lines.converted).toMatch(/^в вакансии \$5–7 тыс\., курс ЦБ на 10\.11$/u);
    expect(lines.tip).not.toMatch(/курс|ЦБ|Пересчёт/u);
  });

  it('нет зарплаты, есть оценка рынка — крупно она, подпись «Оценка openqareer»', () => {
    const lines = moneyLines(item(undefined, MARKET), undefined, 'RUB')!;
    expect(lines.big).toContain('380–520');
    expect(lines.small).toBe('Оценка openqareer');
    expect(lines.tip).toBe('Рынок по роли 380–520 тыс. ₽.');
  });

  it('число вакансий с зарплатой — в подсказке и шкале; неизвестно — без числа', () => {
    const counted = item(undefined, { ...MARKET, vacancyCount: 96 });
    expect(moneyLines(counted, undefined, 'RUB', { amount: 500_000, currency: 'RUB' })!.tip).toBe(
      'Рынок по роли 380–520 тыс. ₽, 96 вакансий с зарплатой. Ваши ожидания — 500 тыс. ₽.',
    );
    expect(moneyLines(item(undefined, { ...MARKET, vacancyCount: 1 }), undefined, 'RUB')!.tip).toBe(
      'Рынок по роли 380–520 тыс. ₽, 1 вакансия с зарплатой.',
    );
    expect(scaleLabel(counted, { fork: false, me: false })).toBe(
      'Шкала: рынок 380–520 тыс. ₽, 96 вакансий',
    );
  });

  it('подсказка без источников и дат: рынок и ожидания кандидата (решение владельца 30.11)', () => {
    const fork = item({ from: 480_000, to: 580_000, currency: 'RUB' }, MARKET);
    const expectation = { amount: 500_000, currency: 'RUB' };
    expect(moneyLines(fork, undefined, 'RUB', expectation)!.tip).toBe(
      'Рынок по роли 380–520 тыс. ₽. Ваши ожидания — 500 тыс. ₽.',
    );
    const usd = { ...MARKET, low: 5_000, high: 6_500, currency: 'USD' };
    expect(moneyLines(item(undefined, usd), undefined, 'RUB')!.tip).toBe(
      'Рынок по роли $5–6,5 тыс.',
    );
  });

  it('нет ни зарплаты, ни оценки — блока нет', () => {
    expect(moneyLines(item(undefined), undefined, 'RUB')).toBeNull();
  });
});

describe('scaleLabel', () => {
  it('рынок, вилка и ожидания словами, без площадок и дат', () => {
    const fork = item({ from: 480_000, to: 580_000, currency: 'RUB' }, MARKET);
    const expectation = { amount: 500_000, currency: 'RUB' };
    expect(scaleLabel(fork, { fork: true, me: true }, expectation)).toBe(
      'Шкала: рынок 380–520 тыс. ₽; вилка вакансии и ваши ожидания 500 тыс. ₽ отмечены',
    );
    expect(scaleLabel(fork, { fork: true, me: false })).toBe(
      'Шкала: рынок 380–520 тыс. ₽; вилка вакансии отмечена',
    );
  });
});
