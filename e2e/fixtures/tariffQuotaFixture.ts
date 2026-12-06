/** B579: остаток квот тарифа в мок-кабинете — по сетке квот `server/billing/tariffQuotas.ts`. */
type FixtureQuotaPlan = 'free' | 'basic' | 'pro' | 'max';

/** `null` — без лимита (Max: отклики, автоотклики, диалоги, тренировки). */
const LIMITS: Record<FixtureQuotaPlan, readonly (number | null)[]> = {
  free: [2, 0, 3, 0, 0],
  basic: [30, 0, 10, 3, 0],
  pro: [150, 0, 40, 15, 0],
  max: [null, null, null, null, 210],
};

const KEYS = [
  ['applications', 'Отклики с резюме и письмом'],
  ['auto_applications', 'Автоотклики'],
  ['coach_turns', 'Диалоги с консультантом'],
  ['interview_trainings', 'Тренировки интервью'],
  ['linkedin_drafts', 'Черновики LinkedIn'],
] as const;

export function tariffQuotaSummary(plan: FixtureQuotaPlan) {
  return {
    plan,
    unlimited: false,
    period: { startedAt: '2026-10-08T00:00:00.000Z', endsAt: '2026-11-08T00:00:00.000Z' },
    fitPercentLimit: plan === 'free' ? 300 : null,
    quotas: KEYS.map(([key, label], index) => {
      const limit = LIMITS[plan][index] ?? null;
      if (limit === null)
        return { key, label, limit, used: 3, remaining: null, unlimited: true, upgradePlan: null };
      const used = Math.min(limit, 3);
      return {
        key,
        label,
        limit,
        used,
        remaining: limit - used,
        unlimited: false,
        upgradePlan: null,
      };
    }),
  };
}
