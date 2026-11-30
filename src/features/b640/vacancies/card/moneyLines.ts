import {
  formatMarketSalaryRange,
  formatSalaryAmount,
} from '../../../../../shared/marketSalaryEstimate';
import type { CurrencyRates } from '../../../../../shared/currencyRates';
import type { MatchedVacancyItem } from '../../../coach/cabinetTypes';
import { formatStatedCompensation } from '../../../vacancies/vacancyCompensation';
import { moneyView, pluralRu, type MoneyCurrency } from '../format';
import type { Expectation } from './moneyScale';

const TARGETS: readonly MoneyCurrency[] = ['RUB', 'USD', 'EUR', 'AED', 'ORIG'];

/** B593: валюта, в которой показываем суммы: выбор в «Приложении», затем валюта условий, иначе рубли. */
export function targetMoneyCurrency(
  preferred: string | null,
  conditions: string | undefined,
): MoneyCurrency {
  const code = (preferred ?? conditions)?.toUpperCase();
  return TARGETS.find((value) => value === code) ?? 'RUB';
}

export interface MoneyLines {
  /** Крупная сумма. */
  readonly big: string;
  readonly small: string;
  /** «в вакансии 5–6,5 тыс. $, курс ЦБ на 10.11» — только у пересчитанных денег. */
  readonly converted?: string;
  /** Текст ⓘ: рынок по роли и ожидания кандидата, без площадок и дат (решение владельца 30.11). */
  readonly tip: string;
}

function ratesDate(rates: CurrencyRates): string {
  const [, month, day] = rates.date.split('-');
  return `${day}.${month}`;
}

const NO_MARKET = 'Рынка по этой роли нет: мало вакансий с зарплатой.';

/** Точка в конце фразы; сумма в валюте уже кончается на «тыс.». */
const sentence = (text: string): string => (text.endsWith('.') ? text : `${text}.`);

type MarketView = NonNullable<MatchedVacancyItem['explanation']['marketSalary']>;

/** «380–520 тыс. ₽, 96 вакансий»: число — только если сервер его знает (B800). */
function marketText(market: MarketView, tail: (count: number) => string): string {
  const range = formatMarketSalaryRange(market).replace(/^≈ /u, '');
  const count = market.vacancyCount ?? 0;
  return count > 0 ? `${range}, ${tail(count)}` : range;
}

const withSalary = (count: number): string =>
  `${count} ${pluralRu(count, 'вакансия', 'вакансии', 'вакансий')} с зарплатой`;
const vacanciesOnly = (count: number): string =>
  `${count} ${pluralRu(count, 'вакансия', 'вакансии', 'вакансий')}`;

/** «Рынок по роли 380–520 тыс. ₽, 96 вакансий с зарплатой. Ваши ожидания — 500 тыс. ₽.» */
export function moneyTip(item: MatchedVacancyItem, expectation?: Expectation): string {
  const market = item.explanation.marketSalary;
  if (!market) return NO_MARKET;
  const range = marketText(market, withSalary);
  const mine = expectation
    ? ` Ваши ожидания — ${sentence(formatSalaryAmount(expectation.amount, expectation.currency))}`
    : '';
  return `${sentence(`Рынок по роли ${range}`)}${mine}`;
}

function marketLines(item: MatchedVacancyItem, expectation?: Expectation): MoneyLines | null {
  const market = item.explanation.marketSalary;
  if (!market) return null;
  return {
    big: formatMarketSalaryRange(market),
    small: 'Оценка openqareer',
    tip: moneyTip(item, expectation),
  };
}

/** Деньги карточки: сумма вакансии (при необходимости пересчитанная) или оценка рынка. */
export function moneyLines(
  item: MatchedVacancyItem,
  rates: CurrencyRates | undefined,
  currency: MoneyCurrency,
  expectation?: Expectation,
): MoneyLines | null {
  const salary = item.cluster.salary;
  if (!salary || (salary.from === undefined && salary.to === undefined)) {
    return marketLines(item, expectation);
  }
  const view = moneyView(item, { currency, rates });
  const converted =
    view.title && rates
      ? `в вакансии ${formatStatedCompensation(salary, rates)}, курс ЦБ на ${ratesDate(rates)}`
      : undefined;
  return {
    big: view.text,
    small: 'в вакансии',
    ...(converted ? { converted } : {}),
    tip: moneyTip(item, expectation),
  };
}

/** aria-label шкалы: «Шкала: рынок 380–520 тыс. ₽, 96 вакансий; вилка вакансии и ваши ожидания 500 тыс. ₽ отмечены». */
export function scaleLabel(
  item: MatchedVacancyItem,
  parts: { readonly fork: boolean; readonly me: boolean },
  expectation?: Expectation,
): string {
  const market = item.explanation.marketSalary;
  const head = market ? `рынок ${marketText(market, vacanciesOnly)}` : 'рынка по роли нет';
  const mine =
    parts.me && expectation
      ? `ваши ожидания ${formatSalaryAmount(expectation.amount, expectation.currency)}`
      : undefined;
  const marked = [parts.fork ? 'вилка вакансии' : undefined, mine].filter(Boolean);
  if (marked.length === 0) return `Шкала: ${head}`;
  return `Шкала: ${head}; ${marked.join(' и ')} ${marked.length > 1 ? 'отмечены' : 'отмечена'}`;
}
