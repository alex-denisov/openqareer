/**
 * B569: the public take-home calculator (`/tools/salary-calculator`). Every
 * figure comes from `calculateAnnualPayroll`; the page owns only the choice
 * of countries, defaults, month-by-month Russian withholding and formatting.
 */
import { calculateAnnualPayroll } from './taxCalculators';
import { getCountryTaxData, payrollSources } from './taxData';
import type { CountryCode, TaxDataSource } from './taxData/types';

export type CalcCountry = CountryCode;
export type CalcMode = 'gross' | 'net';

export interface CalcCountryInfo {
  readonly code: CalcCountry;
  readonly label: string;
  readonly currency: string;
  readonly symbol: string;
  readonly defaultGross: number;
  readonly primary: boolean;
  readonly note: string;
}

export const CALC_COUNTRIES: readonly CalcCountryInfo[] = [
  {
    code: 'RU',
    label: 'Россия',
    currency: 'RUB',
    symbol: '₽',
    defaultGross: 300000,
    primary: true,
    note: 'Налоговый резидент РФ, без вычетов.',
  },
  {
    code: 'DE',
    label: 'Германия',
    currency: 'EUR',
    symbol: '€',
    defaultGross: 5000,
    primary: true,
    note: 'I налоговый класс, без церковного налога, медстраховка со средней надбавкой 2,9 %, без детей.',
  },
  {
    code: 'CY',
    label: 'Кипр',
    currency: 'EUR',
    symbol: '€',
    defaultGross: 4000,
    primary: true,
    note: 'Соцстрахование вычтено из базы, GeSY не вычитается, без индивидуальных вычетов.',
  },
  {
    code: 'RS',
    label: 'Сербия',
    currency: 'RSD',
    symbol: 'RSD',
    defaultGross: 300000,
    primary: true,
    note: 'Штатный работник, без годового налога на высокий доход.',
  },
  {
    code: 'AE',
    label: 'ОАЭ',
    currency: 'AED',
    symbol: 'AED',
    defaultGross: 25000,
    primary: true,
    note: 'Иностранный работник: подоходного налога и обязательных взносов нет.',
  },
  {
    code: 'GE',
    label: 'Грузия',
    currency: 'GEL',
    symbol: '₾',
    defaultGross: 5000,
    primary: true,
    note: 'Без накопительной пенсии.',
  },
  {
    code: 'GB',
    label: 'Великобритания',
    currency: 'GBP',
    symbol: '£',
    defaultGross: 4500,
    primary: false,
    note: 'Англия, Уэльс и Северная Ирландия (2026–27), National Insurance категории A.',
  },
  {
    code: 'AM',
    label: 'Армения',
    currency: 'AMD',
    symbol: '֏',
    defaultGross: 600000,
    primary: false,
    note: 'ВНЖ по работе: подоходный налог, накопительная пенсия и военный взнос.',
  },
  {
    code: 'KZ',
    label: 'Казахстан',
    currency: 'KZT',
    symbol: '₸',
    defaultGross: 750000,
    primary: false,
    note: 'Налоговый резидент: ОПВ, ОСМС и базовый вычет 30 МРП в месяц.',
  },
  {
    code: 'TR',
    label: 'Турция',
    currency: 'TRY',
    symbol: '₺',
    defaultGross: 85000,
    primary: false,
    note: 'Наёмный работник: SGK, страхование от безработицы и гербовый сбор.',
  },
  {
    code: 'UZ',
    label: 'Узбекистан',
    currency: 'UZS',
    symbol: 'сум',
    defaultGross: 12000000,
    primary: false,
    note: 'Налоговый резидент: ставка 12 %, пенсионный взнос включён в налог.',
  },
  {
    code: 'BY',
    label: 'Беларусь',
    currency: 'BYN',
    symbol: 'Br',
    defaultGross: 4500,
    primary: false,
    note: 'Без вычетов на детей, ФСЗН 1 % в пределах лимита по Белстату.',
  },
  {
    code: 'ME',
    label: 'Черногория',
    currency: 'EUR',
    symbol: '€',
    defaultGross: 2500,
    primary: false,
    note: 'Подгорица, надбавка к налогу 15 %, предел пенсионного взноса за 2025 г.',
  },
];

const NBSP = '\u00a0';
export const CALC_PATH = '/tools/salary-calculator';
export const RU_HIGH_RATE_FROM = 2_400_000;
const MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
] as const;

export function calcCountry(code: string): CalcCountryInfo | undefined {
  return CALC_COUNTRIES.find((country) => country.code === code);
}

export function formatCalcMoney(amount: number, symbol: string): string {
  return `${Math.round(amount).toLocaleString('ru-RU')}${NBSP}${symbol}`;
}

function payroll(code: CalcCountry, annualGross: number) {
  return calculateAnnualPayroll(code, annualGross, {
    germanyChildless: true,
    georgiaPensionParticipant: false,
    uaeNational: false,
  });
}

/** Monthly gross that leaves `net` a month after tax, found by bisection. */
export function grossFromNet(code: CalcCountry, net: number): number {
  if (net <= 0) return 0;
  let low = net;
  let high = net * 3;
  while (payroll(code, high * 12).netMonthlyIncome < net && high < 1e10) high *= 2;
  for (let step = 0; step < 50; step += 1) {
    const mid = (low + high) / 2;
    if (payroll(code, mid * 12).netMonthlyIncome < net) low = mid;
    else high = mid;
  }
  return Math.round(high);
}

export interface MonthRow {
  readonly month: string;
  readonly cumulative: number;
  readonly rate: number;
  readonly tax: number;
  readonly net: number;
  readonly raised: boolean;
}

export interface CalcResult {
  readonly country: CalcCountryInfo;
  readonly gross: number;
  readonly netMonthly: number;
  readonly incomeTax: number;
  readonly contributions: number;
  readonly annualTax: number;
  readonly taxRatePct: number;
  readonly netYear: number;
  /** Russia only: the month the withholding rate first exceeded 13 %. */
  readonly raisedFrom: string | undefined;
  readonly months: readonly MonthRow[];
  readonly assumptions: readonly string[];
  readonly sources: readonly TaxDataSource[];
}

function russianMonths(gross: number): readonly MonthRow[] {
  const taxTo = (cumulative: number) =>
    cumulative <= 0 ? 0 : payroll('RU', cumulative).incomeTax.amount;
  return MONTH_NAMES.map((month, index) => {
    const cumulative = gross * (index + 1);
    const tax = taxTo(cumulative) - taxTo(cumulative - gross);
    const edge = taxTo(cumulative) - taxTo(cumulative - 1);
    const rate = Math.round(edge * 100);
    return { month, cumulative, rate, tax, net: gross - tax, raised: rate > 13 };
  });
}

export function calculateSalary(code: CalcCountry, amount: number, mode: CalcMode): CalcResult {
  const country = calcCountry(code) ?? CALC_COUNTRIES[0];
  const gross = mode === 'gross' ? amount : grossFromNet(country.code, amount);
  const result = payroll(country.code, gross * 12);
  const months = country.code === 'RU' ? russianMonths(gross) : [];
  const annualTax = gross * 12 - result.netAnnualIncome;
  const taxRatePct =
    gross > 0 ? Math.round((annualTax / (gross * 12)) * 1000) / 10 : 0;
  return {
    country,
    gross,
    netMonthly: result.netMonthlyIncome,
    incomeTax: result.incomeTax.amount + result.solidaritySurcharge,
    contributions: result.employeeContributions.total,
    annualTax,
    taxRatePct,
    netYear: result.netAnnualIncome,
    raisedFrom: months.find((row) => row.raised)?.month,
    months,
    assumptions: result.assumptions,
    sources: payrollSources(getCountryTaxData(country.code)),
  };
}

export function calculateMonthlyBudget(
  netMonthly: number,
  expenses: readonly number[],
): { readonly totalExpenses: number; readonly remainder: number } {
  const totalExpenses = expenses.reduce((sum, v) => sum + (Number.isFinite(v) && v > 0 ? v : 0), 0);
  return { totalExpenses, remainder: Math.round(netMonthly - totalExpenses) };
}

export const CALC_QUICK_AMOUNTS: readonly number[] = [100000, 150000, 250000, 300000];

export interface CalcQuery {
  readonly country: CalcCountry;
  readonly mode: CalcMode;
  readonly amount: number;
}

export function parseCalcQuery(search: string): Partial<CalcQuery> {
  const params = new URLSearchParams(search);
  const country = calcCountry(params.get('country') ?? '')?.code;
  const mode = params.get('mode');
  const amount = Number.parseInt(params.get('amount') ?? '', 10);
  return {
    ...(country ? { country } : {}),
    ...(mode === 'net' || mode === 'gross' ? { mode } : {}),
    ...(amount > 0 && amount < 1e9 ? { amount } : {}),
  };
}

export function calcQueryString(query: CalcQuery): string {
  return `?country=${query.country}&amount=${query.amount}&mode=${query.mode}`;
}

/**
 * The catalog link for the result. The open catalog has no salary or country
 * filter yet (its entries carry only a salary label), so the link promises none.
 */
export function calcCatalogHref(): string {
  return '/vacancies';
}
