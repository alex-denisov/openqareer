/**
 * B836: одна таблица доступа к функциям кабинета по тарифам. Источник истины для
 * сервера (отказ 402 `feature_locked`) и кабинета (замок и кнопка «Тарифы»).
 * Повторяет сетку `COMPARE_ROWS` публичной страницы тарифов; числовые квоты (отклики,
 * тренировки, диалоги) живут в `tariffQuotas.ts`, сюда они не входят.
 * Открыты всем и в таблице не перечислены: рекомендации по должностям, оценка переезда,
 * конструктор резюме, подключение LinkedIn и hh.ru, усиление резюме и ATS, подготовка отклика.
 */
export type FeaturePlanId = 'free' | 'basic' | 'pro' | 'max';

export const FEATURE_PLAN_ORDER: readonly FeaturePlanId[] = ['free', 'basic', 'pro', 'max'];

export const FEATURE_PLAN_NAMES: Readonly<Record<FeaturePlanId, string>> = {
  free: 'Free',
  basic: 'Standard',
  pro: 'Pro',
  max: 'Max',
};

export const TARIFF_FEATURE_IDS = [
  'company_connections',
  'adaptation',
  'career_goals_kpi',
  'interview_questions',
  'skill_checks',
  'interview_debrief',
  'offer_negotiation',
  'linkedin_management',
] as const;
export type TariffFeatureId = (typeof TARIFF_FEATURE_IDS)[number];

export interface TariffFeature {
  readonly label: string;
  /** Самый младший тариф, где функция открыта. */
  readonly minPlan: Exclude<FeaturePlanId, 'free'>;
  /** Шаблоны маршрутов Fastify (`routeOptions.url`); `*` в конце — любой хвост. Пусто — отказа на сервере нет. */
  readonly routes: readonly string[];
}

const C = '/api/v1/candidate';

export const TARIFF_FEATURES: Readonly<Record<TariffFeatureId, TariffFeature>> = {
  company_connections: {
    label: 'Хочу в компанию: поиск связей для рекомендаций',
    minPlan: 'basic',
    routes: [
      `${C}/vacancies/:vacancyId/connection-circles`,
      `${C}/connection-contacts`,
      `${C}/connection-contacts/:contactId`,
      `${C}/companies/wants/recruiter-search`,
      `${C}/b640/connections`,
      `${C}/b640/contacts*`,
      // Нет в сетке: ближайшая строка — «Хочу в компанию» (решение CPO 06.12).
      `${C}/b640/contact-messages*`,
    ],
  },
  adaptation: {
    label: 'Адаптация на новом месте',
    minPlan: 'basic',
    routes: [
      '/api/v1/coach/adaptation-proposals/:key',
      '/api/v1/coach/adaptation-context/:key',
      `${C}/career-diary/workplaces/:workplaceId/adaptation-steps`,
    ],
  },
  career_goals_kpi: {
    label: 'Цели и KPI в карьерном дневнике',
    minPlan: 'basic',
    routes: [
      `${C}/career-diary/kpi-imports*`,
      `${C}/career-diary/goal-cards/:goalId/task-suggestion*`,
      `${C}/career-diary/goal-examples`,
      `${C}/career-diary/goal-baseline`,
    ],
  },
  interview_questions: {
    label: 'Вопросы к собеседованиям',
    minPlan: 'pro',
    routes: [`${C}/b640/interview-tasks*`, `${C}/b640/interview-sessions/:id/system-design-task`],
  },
  skill_checks: {
    label: 'Проверка навыков',
    minPlan: 'pro',
    routes: [`${C}/role-skill-assessments*`, `${C}/skill-quiz/*`],
  },
  interview_debrief: {
    label: 'Разбор прохождения интервью',
    minPlan: 'max',
    // Нет в сетке: расшифровка записей закрыта как разбор интервью. Запись создаётся только здесь;
    // чтение и дозапись по id общие с диктовкой голосом, её не закрываем.
    routes: [`${C}/applications/:id/interviews/:iid/recordings*`],
  },
  // Отдельного серверного маршрута у торга нет: он идёт через консультанта на экране офферов.
  offer_negotiation: { label: 'Помощь в торге по офферу', minPlan: 'max', routes: [] },
  linkedin_management: {
    label: 'Ведение аккаунта и оптимизация профиля LinkedIn',
    minPlan: 'max',
    routes: [`${C}/b640/linkedin/*`],
  },
};

export function planRank(plan: FeaturePlanId): number {
  return FEATURE_PLAN_ORDER.indexOf(plan);
}

export function featureAllowedOnPlan(feature: TariffFeatureId, plan: FeaturePlanId): boolean {
  return planRank(plan) >= planRank(TARIFF_FEATURES[feature].minPlan);
}

function patternMatches(pattern: string, url: string): boolean {
  return pattern.endsWith('*') ? url.startsWith(pattern.slice(0, -1)) : url === pattern;
}

/** Функция, к которой относится маршрут Fastify, или `null` — маршрут открыт всем. */
export function featureForRoute(routeUrl: string): TariffFeatureId | null {
  for (const id of TARIFF_FEATURE_IDS) {
    if (TARIFF_FEATURES[id].routes.some((pattern) => patternMatches(pattern, routeUrl))) return id;
  }
  return null;
}

export function featureLockedMessage(feature: TariffFeatureId): string {
  const { label, minPlan } = TARIFF_FEATURES[feature];
  return `${label}: доступно на тарифе ${FEATURE_PLAN_NAMES[minPlan]} и выше.`;
}

/** Роли подбора: сколько на тарифе. `null` — все. Считает и проверяет их `tariffLadder` (PR 1487). */
export const FIT_ROLE_LIMITS: Readonly<Record<FeaturePlanId, number | null>> = {
  free: 1,
  basic: 3,
  pro: null,
  max: null,
};
