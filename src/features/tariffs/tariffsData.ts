export type TariffTierId = 'free' | 'go' | 'pro' | 'max' | 'exec';

export interface TariffLevel {
  readonly id: TariffTierId;
  readonly name: string;
  readonly sub: string;
  readonly price: string;
  readonly term: string;
  readonly promise: string;
  readonly vol: readonly string[];
  readonly auto: readonly string[];
  readonly now?: boolean;
  readonly next?: boolean;
  readonly request?: boolean;
}

export const TARIFF_NAMES: Record<TariffTierId, string> = {
  free: 'Free',
  go: 'Standard',
  pro: 'Pro',
  max: 'Max',
  exec: 'Executive',
};

export const TARIFF_LEVELS: readonly TariffLevel[] = [
  {
    id: 'free',
    name: 'Free',
    sub: 'Профиль, роли, вакансии',
    price: '0 ₽',
    term: 'без срока',
    now: true,
    promise: 'Увидеть, где вы стоите: профиль с источниками, роли и подборка вакансий.',
    vol: [
      'Профиль из LinkedIn и hh.ru, источник у каждого факта',
      'Оценка резюме',
      'Гипотезы ролей и подборка вакансий с источниками',
      'Воронка откликов вручную',
      'Консультант: 3 диалога в месяц',
    ],
    auto: [
      'Считает процент совпадения для первых 300 вакансий подборки',
      'Готовит 2 письма к вакансиям в месяц',
    ],
  },
  {
    id: 'go',
    name: 'Standard',
    sub: 'Материалы и подготовка',
    price: '990 ₽',
    term: 'в месяц, автопродление',
    promise: 'Материалы под вакансию, путь к людям в компании и тренировки к интервью уже готовы.',
    vol: [
      'Резюме и письма под вакансии: 30 в месяц',
      'Консультант: 10 диалогов в месяц',
      '«Хочу в компанию»',
      'Путь к компании по трём кругам',
      'Мок-интервью с ИИ и STAR: 3 тренировки в месяц',
      'Проверка навыков',
      'Аудит LinkedIn и темы постов',
      'План первых 100 дней после найма',
    ],
    auto: [
      'Собирает подборку каждый день',
      'Готовит письма и резюме под вакансии, отправляете вы сами',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    sub: 'Все роли и LinkedIn',
    price: '2 400 ₽',
    term: 'в месяц, автопродление',
    next: true,
    promise: 'Подбор по всем ролям, больше откликов и тренировок, черновики LinkedIn.',
    vol: [
      'Всё из Standard в большем объёме: консультант — 40 диалогов в месяц, 15 тренировок интервью',
      'Резюме и письма под вакансии: 150 в месяц',
      '90 черновиков LinkedIn в месяц',
      'Конвейер постов LinkedIn',
      'Цифровой след и Country Fit',
      'Подготовка к торгу по офферу',
      '100 дней с недельным разбором',
    ],
    auto: ['Подбор вакансий по всем ролям', 'Каждый отклик вы проверяете и отправляете сами'],
  },
  {
    id: 'max',
    name: 'Max',
    sub: 'Без лимитов',
    price: '5 900 ₽',
    term: 'в месяц, автопродление',
    promise: 'Всё из Pro без лимитов на отклики, тренировки и консультанта.',
    vol: [
      'Всё из Pro',
      'Диалоги с консультантом без лимита',
      'Отклики с резюме и письмом без лимита',
      'Тренировки интервью без лимита',
      'Анонимный режим',
      'Приоритет в очередях',
    ],
    auto: [
      'Готовит справку о компании к каждым воротам',
      'Напоминает о триггерах: назначено интервью, пришёл оффер',
    ],
  },
  {
    id: 'exec',
    name: 'Executive',
    sub: 'Поиск под ключ',
    price: '150–300 тыс. ₽',
    term: 'разово, купить нельзя',
    request: true,
    promise: 'Поиск командой для руководителей: скрытый рынок и представления через связи.',
    vol: [
      'Поиск под ключ силами команды',
      'Скрытый рынок и рекрутеры',
      'Представления через связи, без гарантий результата',
    ],
    auto: [
      'Ведёт процессы и напоминает о сроках',
      'Заявка попадёт в очередь команды. Срок ответа пока не подтверждён.',
    ],
  },
] as const;

export interface ComparisonStep {
  readonly title: string;
  readonly tierIndex: number;
  readonly note?: string;
  readonly isHere?: boolean;
}

export const COMPARISON_STEPS: readonly ComparisonStep[] = [
  { title: 'Профиль с источниками', tierIndex: 0 },
  { title: 'Гипотезы ролей и подборка вакансий', tierIndex: 0 },
  { title: 'Консультант с памятью', tierIndex: 1, note: 'на Free 3 диалога в месяц' },
  { title: 'Карьерный дневник и план адаптации', tierIndex: 0 },
  { title: 'Резюме и письма под вакансию', tierIndex: 1 },
  { title: '«Хочу в компанию» и путь к компании', tierIndex: 1 },
  { title: 'Мок-интервью ИИ, STAR, навыки', tierIndex: 1 },
  { title: 'LinkedIn: аудит и темы', tierIndex: 1 },
  {
    title: 'Отклики: резюме и письма под вакансию',
    tierIndex: 1,
    note: 'на Free 2 в месяц',
    isHere: true,
  },
  { title: 'Конвейер постов LinkedIn', tierIndex: 2 },
  { title: 'Цифровой след и Country Fit', tierIndex: 2 },
  { title: 'Подготовка к торгу по офферу', tierIndex: 2 },
  { title: 'Без лимитов на отклики и тренировки', tierIndex: 3 },
  { title: 'Анонимный режим', tierIndex: 3 },
  { title: 'Скрытый рынок и представления через связи', tierIndex: 4 },
] as const;

export interface TariffSubscriptionInfo {
  readonly activeUntil: string;
  readonly autoRenew: boolean;
  readonly amount: string;
  readonly nextChargeDate: string;
  readonly paymentMethod: string;
  readonly todayUsage: {
    readonly used: number;
    readonly total: number;
  };
}
