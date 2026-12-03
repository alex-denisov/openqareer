import { CALC_COUNTRIES } from '../../../shared/salaryCalculator';

/** The number of countries comes from the calculator data, never typed by hand. */
export const CALC_COUNTRY_COUNT = CALC_COUNTRIES.length;
export const CALC_H1 = 'Калькулятор зарплаты на руки после вычета налогов';
export const CALC_TITLE = 'Калькулятор зарплаты на руки и НДФЛ 2026 | openqareer';
export const CALC_DESCRIPTION = `Расчёт зарплаты на руки после вычета налогов. НДФЛ 2026 по месяцам и ещё ${CALC_COUNTRY_COUNT - 1} стран. Личный бюджет расходов и сравнение двух стран.`;

export const CALC_SCALE: readonly { readonly rate: string; readonly range: string }[] = [
  { rate: '13 %', range: 'до 2,4 млн ₽' },
  { rate: '15 %', range: '2,4–5 млн ₽' },
  { rate: '18 %', range: '5–20 млн ₽' },
  { rate: '20 %', range: '20–50 млн ₽' },
  { rate: '22 %', range: 'свыше 50 млн ₽' },
];

export const CALC_NEXT: readonly {
  readonly href: string;
  readonly title: string;
  readonly text: string;
}[] = [
  {
    href: '/salaries/accountant',
    title: 'Зарплаты по профессиям',
    text: 'Вилки из вакансий по городам, с выборкой и датой.',
  },
  {
    href: '/salaries/germany',
    title: 'Германия: сколько остаётся на руки',
    text: 'Таблица от 2 000 до 10 000 € в месяц и порог Blue Card.',
  },
  {
    href: '/tools/relocation',
    title: 'Куда переехать работать',
    text: 'Пути переезда, которые открыты вам, с требованиями и зарплатой после налогов.',
  },
  {
    href: '/signup?from=calc',
    title: 'Вакансии от нужной суммы',
    text: 'Задайте зарплату на руки, и openqareer покажет вакансии, где столько платят.',
  },
];

export const CALC_FAQ: readonly { readonly q: string; readonly a: string }[] = [
  {
    q: 'Как рассчитать зарплату на руки после вычета налогов?',
    a: 'Выберите страну, укажите сумму до налогов или нужную на руки. Калькулятор покажет налоги и взносы по ставкам 2026 года и зарплату на руки в месяц. Для России расчёт идёт по месяцам, с учётом прогрессивной ставки НДФЛ.',
  },
  {
    q: 'Сколько будет на руки со 150 000 ₽?',
    a: '130 500 ₽ в месяц, НДФЛ 13 % составляет 19 500 ₽. За год выходит 1,8 млн ₽, это меньше 2,4 млн ₽, поэтому ставка не повышается.',
  },
  {
    q: 'Когда НДФЛ становится 15 %?',
    a: 'С той части дохода за год, которая превышает 2,4 млн ₽, и только начиная с месяца, когда сумма с начала года перешла порог. При 300 000 ₽ в месяц это сентябрь: за 8 месяцев набирается ровно 2,4 млн ₽.',
  },
  {
    q: 'Учитываются ли вычеты?',
    a: 'Нет: калькулятор считает без стандартных и имущественных вычетов. С вычетами на руки будет больше.',
  },
  {
    q: 'Почему в Германии на руки меньше, чем «минус налог»?',
    a: 'Из зарплаты удерживаются ещё пенсионный взнос, медстраховка, страхование по безработице и уходу. Калькулятор считает их по ставкам 2026 года для I налогового класса.',
  },
  {
    q: 'Откуда берутся расходы на жильё и жизнь?',
    a: 'Суммы аренды, страховки и прочих расходов вы задаёте сами. Рыночные индексы Numbeo не подключены; расчёт подходит только для наёмной зарплаты, не для ИП и digital nomad.',
  },
];

const SITE = 'https://openqareer.com';

export const CALC_STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: 'Зарплаты', item: `${SITE}/salaries` },
        {
          '@type': 'ListItem',
          position: 3,
          name: 'Калькулятор зарплаты на руки',
          item: `${SITE}/tools/salary-calculator`,
        },
      ],
    },
    {
      '@type': 'WebApplication',
      name: CALC_H1,
      url: `${SITE}/tools/salary-calculator`,
      description: CALC_DESCRIPTION,
      applicationCategory: 'FinanceApplication',
      operatingSystem: 'Web',
      inLanguage: 'ru-RU',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'RUB' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: CALC_FAQ.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    },
  ],
};
