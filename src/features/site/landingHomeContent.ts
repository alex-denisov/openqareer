/**
 * B569: copy of the home page, taken from the approved mockup 01-home.html.
 * Tariff names and prices come from tariffsData.ts; only the card texts live
 * here, because the mockup words them for the landing.
 */
import { CALC_COUNTRIES } from '../../../shared/salaryCalculator';
import { TARIFF_LEVELS, TARIFF_NAMES } from '../tariffs/tariffsData';
import { PUBLIC_TARIFF_LEVELS, type PublicTierId } from './publicTariffs';

export const HOW_STEPS = [
  [
    'Загрузите резюме или расскажите о себе',
    'Соберём резюме из вашего опыта и проверим его на ATS.',
  ],
  [
    'Узнайте, кем вам работать',
    'Покажем должности, на которые вы проходите, даже если не знаете, куда идти, и зарплаты по ним.',
  ],
  [
    'Выберите вакансии',
    'Вакансии из разных источников в одном списке без дублей, у каждой процент совпадения с вашим опытом.',
  ],
  [
    'Откликнитесь',
    'Резюме под вакансию и ATS и сопроводительное письмо из ваших фактов. Вы проверяете, правите и отправляете сами.',
  ],
  [
    'Пройдите собеседование и обсудите оффер',
    'Тренировки собеседований, разбор записи интервью и подготовка к разговору о деньгах: какую сумму назвать и как её обосновать.',
  ],
] as const;

export interface HomeAbility {
  readonly name: string;
  readonly text: string;
}

export interface HomeAbilityGroup {
  readonly title: string;
  readonly items: readonly HomeAbility[];
}

/** What openqareer does, named the way candidates search for it. */
export const HOME_ABILITIES: readonly HomeAbilityGroup[] = [
  {
    title: 'Роли и вакансии',
    items: [
      {
        name: 'Подбор подходящих должностей',
        text: 'Должности, на которые вы проходите, и зарплаты по ним.',
      },
      {
        name: 'Подходящие вам вакансии',
        text: 'Вакансии из разных источников без дублей, у каждой процент совпадения.',
      },
      { name: 'Оценка переезда', text: 'Какие пути открыты с вашим паспортом и профессией.' },
    ],
  },
  {
    title: 'Резюме',
    items: [
      {
        name: 'Импорт данных из LinkedIn и hh.ru',
        text: 'Один источник на профиль: LinkedIn или hh.ru, остальное соберём из него.',
      },
      {
        name: 'Конструктор резюме',
        text: 'Резюме по шагам, с шаблонами и примерами. Скачать в PDF и DOCX.',
      },
      { name: 'Улучшение резюме и профиля', text: 'Оценка и подсказки, что усилить.' },
      {
        name: 'Резюме под вакансию',
        text: 'Адаптация под требования вакансии, только из ваших фактов.',
      },
      { name: 'Проверка на ATS', text: 'Что прочитает система компании в вашем резюме.' },
    ],
  },
  {
    title: 'Отклики',
    items: [
      { name: 'Сопроводительные письма', text: 'Письмо под вакансию из ваших фактов.' },
      {
        name: 'Отклики',
        text: 'Готовим отклик: письмо и резюме под вакансию. Вы проверяете, правите и отправляете сами.',
      },
      {
        name: 'Отклики на сайтах работодателей и ATS',
        text: 'Отклик для формы на сайте работодателя и в его ATS-системе.',
      },
      { name: 'Хочу в компанию', text: 'Путь к людям внутри нужной вам компании.' },
    ],
  },
  {
    title: 'Собеседование',
    items: [
      { name: 'Тренировки собеседований', text: 'Вопросы и разбор ваших ответов по схеме STAR.' },
      { name: 'Вопросы к собеседованиям', text: 'Вопросы по профессии и по вашей вакансии.' },
      {
        name: 'Разбор записи интервью',
        text: 'Расшифровка записи и разбор: что прошло хорошо и что подтянуть.',
      },
      { name: 'Подготовка к торгу по офферу', text: 'Какую сумму назвать и как её обосновать.' },
    ],
  },
  {
    title: 'Карьерный рост',
    items: [
      {
        name: 'Адаптация на новом месте',
        text: 'Раздел карьерного дневника для работы на новом месте.',
      },
      {
        name: 'Цели и KPI в карьерном дневнике',
        text: 'Ставьте цели, загружайте показатели и ведите их в карьерном дневнике.',
      },
      { name: 'Проверка навыков', text: 'Что из требований роли ваш опыт уже подтверждает.' },
    ],
  },
  {
    title: 'Консультант и LinkedIn',
    items: [
      { name: 'ИИ карьерный консультант', text: 'Знает ваш профиль и помогает с каждым решением.' },
      { name: 'Оптимизация профиля LinkedIn', text: 'Разбор профиля и что в нём усилить.' },
      { name: 'Ведение аккаунта LinkedIn', text: 'Темы и черновики постов, комментарии.' },
    ],
  },
];

export type ToolIcon = 'list' | 'calc' | 'target' | 'doc' | 'chat' | 'globe';

export interface HomeTool {
  readonly href: string;
  readonly icon: ToolIcon;
  readonly title: string;
  readonly text: string;
}

export const HOME_TOOLS: readonly HomeTool[] = [
  {
    href: '/vacancies',
    icon: 'list',
    title: 'Каталог вакансий',
    text: 'По городам и профессиям, удалённые тоже.',
  },
  {
    href: '/tools/salary-calculator',
    icon: 'calc',
    title: 'Сколько останется на руки',
    text: `НДФЛ 2026 и налоги ещё в ${CALC_COUNTRIES.length - 1} странах.`,
  },
  {
    href: '/salaries',
    icon: 'target',
    title: 'Зарплаты по профессиям',
    text: 'Сколько просить на вашей должности и в вашем городе.',
  },
  {
    href: '/tools/resume',
    icon: 'doc',
    title: 'Собрать резюме',
    text: 'По шагам, с примерами. Скачать в PDF и DOCX.',
  },
  {
    href: '/tools/interview-questions',
    icon: 'chat',
    title: 'Вопросы на собеседовании',
    text: 'По профессиям, с разбором сильного ответа.',
  },
  {
    href: '/tools/relocation',
    icon: 'globe',
    title: 'В какую страну переехать',
    text: 'Какие пути открыты с вашим паспортом и профессией.',
  },
];

export interface HomeTier {
  readonly id: PublicTierId;
  readonly name: string;
  readonly who: string;
  readonly price: string;
  readonly term: string;
  readonly lead?: string;
  readonly items: readonly string[];
  readonly action: { readonly label: string; readonly href: string };
  readonly memberAction?: { readonly label: string; readonly href: string };
  readonly recommended: boolean;
}

interface TierText {
  readonly who: string;
  readonly term: string;
  readonly price?: string;
  readonly lead?: string;
  readonly items: readonly string[];
  readonly action: { readonly label: string; readonly href: string };
  /** Shown instead of `action` to a signed-in visitor (B574, rule of #191). */
  readonly memberAction?: { readonly label: string; readonly href: string };
}

const TIER_TEXT: Record<PublicTierId, TierText> = {
  free: {
    who: 'Узнайте, кем и где вам работать',
    term: 'навсегда',
    items: [
      'Подбор подходящих должностей и зарплат',
      'Подходящие вам вакансии: по 1 роли',
      'Отклики: 2 в месяц',
      'ИИ карьерный консультант: небольшой объём, около 3 разборов',
    ],
    action: { label: 'Начать бесплатно', href: '/signup?from=home-tariffs' },
    memberAction: { label: 'Открыть кабинет', href: '/app' },
  },
  go: {
    who: 'Больше ролей и откликов',
    term: 'в месяц',
    lead: 'Всё из Free, плюс:',
    items: [
      'Подходящие вам вакансии: по 3 ролям',
      'Отклики: 30 в месяц',
      'Тренировки собеседований: 3 в месяц',
      'ИИ карьерный консультант: расширенный объём, около 10 разборов',
    ],
    action: { label: `Выбрать ${TARIFF_NAMES.go}`, href: '/signup?plan=basic&from=home' },
  },
  pro: {
    who: 'Плотный поиск по всем ролям',
    term: 'в месяц',
    lead: 'Всё из Standard, плюс:',
    items: [
      'Подходящие вам вакансии: по всем ролям',
      'Отклики: 150 в месяц',
      'Тренировки собеседований: 15 в месяц',
      'ИИ карьерный консультант: большой объём, около 40 разборов',
      'Оптимизация профиля и ведение аккаунта LinkedIn',
    ],
    action: { label: `Выбрать ${TARIFF_NAMES.pro}`, href: '/signup?plan=pro&from=home' },
  },
  max: {
    who: 'Без ограничений',
    term: 'в месяц',
    lead: 'Всё из Pro, плюс:',
    items: [
      'Отклики: без лимита',
      'Тренировки собеседований: без лимита',
      'ИИ карьерный консультант: без ограничений',
    ],
    action: { label: `Выбрать ${TARIFF_NAMES.max}`, href: '/signup?plan=max&from=home' },
  },
};

/** Tiers in the order and with the names and prices of tariffsData.ts. */
export const HOME_TIERS: readonly HomeTier[] = PUBLIC_TARIFF_LEVELS.map((level) => {
  const text = TIER_TEXT[level.id];
  return {
    id: level.id,
    name: level.name,
    who: text.who,
    price: text.price ?? level.price,
    term: text.term,
    ...(text.lead ? { lead: text.lead } : {}),
    items: text.items,
    action: text.action,
    ...(text.memberAction ? { memberAction: text.memberAction } : {}),
    recommended: level.id === 'pro',
  };
});

export interface HomeFaqLink {
  readonly text: string;
  readonly href: string;
}

export interface HomeFaq {
  readonly question: string;
  readonly answer: string;
  readonly links?: readonly HomeFaqLink[];
}

const COUNTRIES = CALC_COUNTRIES.length;
/** Cheapest paid tier, so the answer follows tariffsData.ts when prices change. */
const FROM_PRICE = TARIFF_LEVELS.find((level) => level.id === 'go')?.price ?? '';

/** Two columns of four. */
export const HOME_FAQ: readonly (readonly HomeFaq[])[] = [
  [
    {
      question: 'Что я получу бесплатно?',
      answer:
        'Free остаётся с вами навсегда, карта не нужна. В нём оценка профиля, должности, на которые вы проходите, подбор вакансий по одной роли с процентом совпадения и 2 отклика в месяц с резюме и письмом под вакансию.',
    },
    {
      question: 'Сколько стоит?',
      answer: `Free бесплатно и без срока, карта не нужна. Платные тарифы от ${FROM_PRICE} в месяц.`,
    },
    {
      question: 'Кем я могу работать с моим опытом?',
      answer:
        'Загрузите резюме или расскажите о себе. Покажем должности, на которые вы проходите уже сейчас, чего не хватает для соседних и сколько там платят. Знать свою профессию заранее не нужно.',
    },
    {
      question: 'Как составить резюме, если не умею?',
      answer:
        'Подключите LinkedIn или hh.ru, загрузите резюме или просто расскажите о себе. ИИ задаст вопросы о ваших результатах и соберёт резюме сам. Можно начать и с нуля в конструкторе резюме.',
      links: [{ text: 'конструкторе резюме', href: '/tools/resume' }],
    },
  ],
  [
    {
      question: 'Кто отправляет отклики?',
      answer:
        'Резюме и письмо под каждую вакансию готовим мы, из ваших фактов. Вы проверяете, правите и отправляете сами. Все отклики видны одним списком, а сколько их в месяц, зависит от тарифа.',
    },
    {
      question: 'Что с моим резюме и данными?',
      answer:
        'Профиль видите только вы. Работодатели его не видят, отклик получает только компания, куда он отправлен. Резюме и письма собираются из ваших фактов, и вы правите текст до отправки.',
    },
    {
      question: 'Можно ли вернуть деньги?',
      answer:
        'Да, напишите на support@openqareer.com. Если отмените платный тариф, профиль и история останутся на Free.',
    },
    {
      question: 'Подходит ли, если я хочу переехать или работать удалённо?',
      answer: `Да: удалённые и зарубежные вакансии, расчёт зарплаты на руки в ${COUNTRIES} странах и оценка путей переезда.`,
      links: [
        { text: 'расчёт зарплаты на руки', href: '/tools/salary-calculator' },
        { text: 'оценка путей переезда', href: '/tools/relocation' },
      ],
    },
  ],
];
