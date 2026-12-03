/**
 * B569: copy of the public /tariffs page. Names and prices come from the
 * cabinet's tariff table, so the two cannot drift apart. The grid follows
 * docs/product-strategy/2026-12-03-tariff-grid-spec.md.
 */
import { TARIFF_LEVELS, type TariffTierId } from '../tariffs/tariffsData';
import { SUPPORT_EMAIL } from './publicSiteContent';

function levelField(id: TariffTierId, field: 'name' | 'price'): string {
  const level = TARIFF_LEVELS.find((candidate) => candidate.id === id);
  if (!level) throw new Error(`tariff ${id} is not defined`);
  return level[field];
}

const name = (id: TariffTierId) => levelField(id, 'name');
const price = (id: TariffTierId) => levelField(id, 'price');

export const TARIFFS_TITLE = `Тарифы openqareer: Free и подписка от ${price('go')}`;
export const TARIFFS_DESCRIPTION = `Free без срока, Standard ${price('go')}, Pro ${price('pro')}, Max ${price('max')} в месяц: подбор вакансий, резюме и письмо под вакансию, консультант, тренировки.`;

export interface PlanCard {
  readonly id: TariffTierId;
  readonly name: string;
  readonly who: string;
  readonly price: string;
  readonly term: string;
  /** First line "Всё из …, плюс:" has no tick. */
  readonly lead?: string;
  readonly points: readonly string[];
  readonly hint?: { readonly text: string; readonly href: string };
  readonly cta: { readonly label: string; readonly href: string };
  readonly recommended?: boolean;
}

export const PLAN_CARDS: readonly PlanCard[] = [
  {
    id: 'free',
    name: name('free'),
    who: 'Увидеть свой рынок',
    price: price('free'),
    term: 'навсегда',
    points: [
      'Оценка профиля и ролей, на которые вы проходите',
      'Подбор вакансий с процентом совпадения по одной выбранной роли раз в месяц',
      'Консультант: небольшой объём, около 3 разборов в месяц',
      '2 отклика в месяц: резюме и письмо под вакансию',
      'Все отклики в одном списке, дневник целей',
    ],
    hint: { text: 'Standard — когда на отклики нет ответа', href: '/faq#why-no-job-offers' },
    cta: { label: 'Загрузить резюме', href: '/signup?from=tariffs' },
  },
  {
    id: 'go',
    name: name('go'),
    who: 'Резюме и письмо под каждую вакансию',
    price: price('go'),
    term: 'в месяц',
    lead: 'Всё из Free, плюс:',
    points: [
      'Подбор вакансий по трём ролям',
      'Консультант: расширенный объём, около 10 подробных разборов в месяц',
      '30 откликов в месяц с резюме и письмом под вакансию',
      '3 тренировки собеседования в месяц',
    ],
    cta: { label: 'Выбрать Standard', href: '/signup?plan=basic&from=tariffs' },
  },
  {
    id: 'pro',
    name: name('pro'),
    who: 'Больше откликов и тренировок, плюс LinkedIn',
    price: price('pro'),
    term: 'в месяц',
    lead: 'Всё из Standard, плюс:',
    points: [
      'Подбор вакансий по всем вашим ролям',
      'Консультант: большой объём, около 40 подробных разборов в месяц',
      '150 откликов в месяц с резюме и письмом под вакансию',
      '15 тренировок собеседования в месяц',
      'Черновики постов и разбор профиля LinkedIn',
    ],
    cta: { label: 'Выбрать Pro', href: '/signup?plan=pro&from=tariffs' },
    recommended: true,
  },
  {
    id: 'max',
    name: name('max'),
    who: 'Без ограничений',
    price: price('max'),
    term: 'в месяц',
    lead: 'Всё из Pro, плюс:',
    points: [
      'Консультант без ограничений',
      'Отклики с резюме и письмом без лимита',
      'Тренировки собеседования без лимита',
    ],
    cta: { label: 'Выбрать Max', href: '/signup?plan=max&from=tariffs' },
  },
  {
    id: 'exec',
    name: name('exec'),
    who: 'Для руководителей: позиции, которых нет в вакансиях',
    price: 'от 150 тыс. ₽',
    term: 'разово, по заявке: 150–300 тыс. ₽',
    points: [
      'Поиск командой под ключ',
      'Закрытый рынок и рекрутеры',
      'Знакомство с работодателем через связи',
    ],
    cta: { label: 'Оставить заявку', href: '#executive-form' },
  },
];

export interface ReplyMode {
  readonly badge: string;
  readonly title: string;
  readonly text: string;
  readonly accent?: boolean;
}

/** How a response is made on every tariff: the platform prepares, the person sends. */
export const REPLY_MODES: readonly ReplyMode[] = [
  {
    badge: 'Шаг 1',
    title: 'Вакансия из подборки',
    text: 'Вы выбираете вакансию с процентом совпадения и видите, чего не хватает.',
  },
  {
    badge: 'Шаг 2',
    title: 'Резюме и письмо',
    text: 'openqareer готовит резюме и письмо под вакансию из ваших фактов.',
  },
  {
    badge: 'Шаг 3',
    title: 'Проверка и отправка',
    text: 'Вы читаете, правите и отправляете отклик сами. Ничего не уходит без вас.',
    accent: true,
  },
];

export type CompareRow =
  { readonly group: string } | { readonly label: string; readonly marks: string };

/** `marks`: one letter per tariff (Free, Standard, Pro, Max, Executive): y = included. */
export const COMPARE_ROWS: readonly CompareRow[] = [
  { group: 'Профиль и подбор' },
  { label: 'Оценка профиля и ролей, проверка резюме на ATS', marks: 'yyyyy' },
  { label: 'Подбор вакансий с процентом совпадения по одной роли', marks: 'yyyyy' },
  { label: 'Подбор по трём ролям', marks: 'nyyyy' },
  { label: 'Подбор по всем ролям', marks: 'nnyyy' },
  { group: 'Отклики' },
  { label: 'Резюме и письмо под вакансию', marks: 'yyyyy' },
  { label: 'Все отклики и ответы в одном месте', marks: 'yyyyy' },
  { group: 'Консультант и подготовка' },
  { label: 'Консультант: небольшой объём', marks: 'yyyyy' },
  { label: 'Консультант: расширенный и большой объём', marks: 'nyyyy' },
  { label: 'Консультант без ограничений', marks: 'nnnyy' },
  { label: 'Тренажёр собеседования', marks: 'nyyyy' },
  { label: 'Черновики постов и разбор профиля LinkedIn', marks: 'nnyyn' },
  { group: 'Другое' },
  { label: 'Калькулятор зарплаты на руки', marks: 'yyyyy' },
  { label: 'Дневник целей', marks: 'yyyyy' },
  { label: 'Поиск командой и закрытый рынок', marks: 'nnnny' },
];

export interface PaymentQuestion {
  readonly q: string;
  readonly a: string;
  readonly open?: boolean;
  readonly more?: { readonly text: string; readonly href: string };
}

export const PAYMENT_FAQ: readonly (readonly PaymentQuestion[])[] = [
  [
    {
      q: 'Как отменить подписку?',
      a: 'В кабинете, в один клик. Подписка помесячная, с автопродлением. Тариф работает до конца оплаченного месяца.',
      open: true,
    },
    {
      q: 'Что будет после отмены?',
      a: 'Профиль, роли и история откликов остаются на Free.',
    },
    {
      q: 'Можно ли вернуть деньги?',
      a: `Да, по письму на ${SUPPORT_EMAIL}.`,
    },
  ],
  [
    {
      q: 'Что можно бесплатно?',
      a: 'Оценку профиля и ролей, подбор вакансий по одной роли, консультанта и 2 отклика в месяц с резюме и письмом. Free остаётся без срока.',
      more: { text: 'Подробнее', href: '/faq#service' },
    },
    {
      q: 'Как оплатить?',
      a: 'Картой, через СБП, SberPay или T-Pay. Оплата помесячная, договор не нужен.',
    },
    {
      q: 'Отправит ли openqareer отклик сам?',
      a: 'Нет. openqareer готовит резюме и письмо под вакансию, а вы проверяете, правите и отправляете отклик сами.',
    },
  ],
];
