import type {
  CandidateBillingSummary,
  CandidateCurrentPlanId,
} from '../../shell/candidateBillingApi';

/** Строка состава тарифа (макет B832 T1/T2). `none` — механика в тариф не входит. */
export interface TariffRow {
  readonly label: string;
  readonly value: string;
  readonly none?: boolean;
  /** Пример объёма под значением. */
  readonly example?: string;
}

export interface TariffGridTier {
  readonly id: CandidateCurrentPlanId;
  readonly name: string;
  readonly lead: string;
  /** Цена в месяц, ₽. Утверждена владельцем 03.12.2026; сервер пока отдаёт старые (см. PR). */
  readonly priceRub: number;
  readonly rows: readonly TariffRow[];
}

const row = (label: string, value: string, example?: string): TariffRow => ({
  label,
  value,
  example,
});
const no = (label: string): TariffRow => ({ label, value: 'нет', none: true });

const NUMBER = new Intl.NumberFormat('ru-RU');

export function tierPrice(tier: Pick<TariffGridTier, 'priceRub'>): string {
  return `${NUMBER.format(tier.priceRub)} ₽`;
}

/**
 * Состав тарифов по спецификации сетки от 03.12.2026. Числа — стартовые гипотезы владельца;
 * цены тоже здесь, в одном месте.
 */
export const TARIFF_GRID: readonly TariffGridTier[] = [
  {
    id: 'free',
    priceRub: 0,
    name: 'Free',
    lead: 'Находит вакансии по одной роли',
    rows: [
      row('Подбор вакансий', '1 роль, раз в месяц'),
      row('Консультант', 'небольшой объём', '≈ 3 небольших разбора в месяц'),
      row('Отклики с письмом', '2 в месяц'),
      no('Тренировки собеседований'),
      no('LinkedIn'),
    ],
  },
  {
    id: 'basic',
    priceRub: 990,
    name: 'Standard',
    lead: 'Подбирает по трём ролям, готовит отклики, тренирует интервью',
    rows: [
      row('Подбор вакансий', 'до 3 ролей'),
      row('Консультант', 'расширенный', '≈ 10 подробных разборов в месяц'),
      row('Отклики с письмом', '30 в месяц'),
      row('Тренировки собеседований', '3 в месяц'),
      no('LinkedIn'),
    ],
  },
  {
    id: 'pro',
    priceRub: 2400,
    name: 'Pro',
    lead: 'Работает по всем ролям и ведёт LinkedIn',
    rows: [
      row('Подбор вакансий', 'все роли'),
      row('Консультант', 'большой объём', '≈ 40 подробных разборов в месяц'),
      row('Отклики с письмом', '150 в месяц'),
      row('Тренировки собеседований', '15 в месяц'),
      row('LinkedIn', 'да'),
    ],
  },
  {
    id: 'max',
    priceRub: 5900,
    name: 'Max',
    lead: 'Всё из Pro без лимитов',
    rows: [
      row('Подбор вакансий', 'все роли'),
      row('Консультант', 'без ограничений'),
      row('Отклики с письмом', 'без лимита'),
      row('Тренировки собеседований', 'без лимита'),
      row('LinkedIn', 'да'),
    ],
  },
];

export const TARIFF_NOTE =
  'Один разбор: одна тема, например профиль, вакансия, письмо или подготовка к интервью.';

const DAY_MONTH = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

function day(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : DAY_MONTH.format(date);
}

/**
 * Строка под текущим платным тарифом. Free и чужие тарифы её не получают;
 * без автопродления продление не обещаем.
 */
export function renewNote(summary: CandidateBillingSummary): string | null {
  const { subscription, currentPlan } = summary;
  if (currentPlan === 'free' || !subscription) return null;
  if (subscription.status !== 'active') return null;
  const tier = TARIFF_GRID.find((item) => item.id === currentPlan);
  const price = tier ? tierPrice(tier) : null;
  const next = subscription.autoRenew ? day(subscription.nextChargeAt) : null;
  if (next && price) return `Продлится ${next}, ${price}.`;
  const until = day(subscription.currentPeriodEndsAt);
  return until ? `Действует до ${until}.` : null;
}
