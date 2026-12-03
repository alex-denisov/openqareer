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
      'Подбор подходящих должностей и зарплат',
      'Подходящие вам вакансии: по 1 роли',
      'Резюме: конструктор, импорт данных, проверка на ATS',
      'Отклики: 2 в месяц, с резюме и письмом под вакансию',
      'ИИ карьерный консультант: небольшой объём, около 3 разборов',
    ],
    hint: { text: 'Standard — когда на отклики нет ответа', href: '/faq#why-no-job-offers' },
    cta: { label: 'Начать бесплатно', href: '/signup?from=tariffs' },
  },
  {
    id: 'go',
    name: name('go'),
    who: 'Больше ролей и откликов',
    price: price('go'),
    term: 'в месяц',
    lead: 'Всё из Free, плюс:',
    points: [
      'Подходящие вам вакансии: по 3 ролям',
      'Отклики: 30 в месяц',
      'Тренировки собеседований: 3 в месяц',
      'Хочу в компанию и адаптация на новом месте',
      'ИИ карьерный консультант: расширенный объём, около 10 разборов',
    ],
    cta: { label: 'Выбрать Standard', href: '/signup?plan=basic&from=tariffs' },
  },
  {
    id: 'pro',
    name: name('pro'),
    who: 'Подготовка к собеседованиям и все роли',
    price: price('pro'),
    term: 'в месяц',
    lead: 'Всё из Standard, плюс:',
    points: [
      'Подходящие вам вакансии: по всем ролям',
      'Отклики: 150 в месяц',
      'Тренировки собеседований: 15 в месяц',
      'Вопросы к собеседованию под вашу вакансию, проверка навыков',
      'ИИ карьерный консультант: большой объём, около 40 разборов',
    ],
    cta: { label: 'Выбрать Pro', href: '/signup?plan=pro&from=tariffs' },
    recommended: true,
  },
  {
    id: 'max',
    name: name('max'),
    who: 'Интенсивный поиск без компромиссов',
    price: price('max'),
    term: 'в месяц',
    lead: 'Всё из Pro, плюс:',
    points: [
      'Автоотклики по вашим правилам (скоро)',
      'Отклики: 600 в месяц, тренировки: 100 в месяц',
      'Разбор записи интервью и подготовка к торгу по офферу',
      'Ведение аккаунта и оптимизация профиля LinkedIn',
      'ИИ карьерный консультант: около 200 разборов',
    ],
    cta: { label: 'Выбрать Max', href: '/signup?plan=max&from=tariffs' },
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
    text: 'Вы читаете, правите и отправляете отклик сами. Автоотклики по вашим правилам появятся на Max.',
    accent: true,
  },
];

/** A cell is «y» (included), «n» (not included) or its own short text, e.g. «3 в месяц». */
export type CompareRow =
  { readonly group: string } | { readonly label: string; readonly cells: readonly string[] };

/** `cells`: one value per tariff, in the order Free, Standard, Pro, Max. */
export const COMPARE_ROWS: readonly CompareRow[] = [
  { group: 'Роли и вакансии' },
  { label: 'Подбор подходящих должностей', cells: ['y', 'y', 'y', 'y'] },
  { label: 'Подходящие вам вакансии', cells: ['1 роль', '3 роли', 'все роли', 'все роли'] },
  { label: 'Оценка переезда', cells: ['базовый', 'базовый', 'полный', 'полный'] },
  { group: 'Резюме' },
  { label: 'Конструктор резюме', cells: ['y', 'y', 'y', 'y'] },
  { label: 'Импорт данных из LinkedIn и hh.ru', cells: ['y', 'y', 'y', 'y'] },
  { label: 'Улучшение резюме и профиля', cells: ['y', 'y', 'y', 'y'] },
  { label: 'Проверка на ATS', cells: ['y', 'y', 'y', 'y'] },
  { group: 'Отклики' },
  {
    label: 'Отклики с резюме и письмом под вакансию',
    cells: ['2 в месяц', '30 в месяц', '150 в месяц', '600 в месяц'],
  },
  { label: 'Отклики на сайтах работодателей и ATS', cells: ['y', 'y', 'y', 'y'] },
  { label: 'Хочу в компанию: путь к людям внутри компании', cells: ['n', 'y', 'y', 'y'] },
  { label: 'Автоотклики по вашим правилам', cells: ['n', 'n', 'n', 'скоро'] },
  { group: 'Собеседование' },
  {
    label: 'Тренировки собеседований',
    cells: ['n', '3 в месяц', '15 в месяц', '100 в месяц'],
  },
  { label: 'Вопросы к собеседованию под вашу вакансию', cells: ['n', 'n', 'y', 'y'] },
  { label: 'Разбор записи интервью', cells: ['n', 'n', 'базовый', 'полный'] },
  { label: 'Подготовка к торгу по офферу', cells: ['n', 'n', 'n', 'y'] },
  { group: 'Карьерный рост' },
  { label: 'Адаптация на новом месте', cells: ['n', 'y', 'y', 'y'] },
  { label: 'Цели и KPI в карьерном дневнике', cells: ['n', 'базовый', 'полный', 'полный'] },
  { label: 'Проверка навыков', cells: ['n', 'n', 'y', 'y'] },
  { group: 'Консультант и LinkedIn' },
  {
    label: 'ИИ карьерный консультант',
    cells: ['небольшой объём', 'расширенный объём', 'большой объём', 'около 200 разборов'],
  },
  { label: 'Ведение аккаунта LinkedIn', cells: ['n', 'n', 'n', 'y'] },
  { label: 'Оптимизация профиля LinkedIn', cells: ['n', 'n', 'n', 'y'] },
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
      a: 'Сейчас нет: openqareer готовит резюме и письмо под вакансию, а вы проверяете, правите и отправляете отклик сами. Автоотклики по вашим правилам появятся на Max.',
    },
  ],
];
