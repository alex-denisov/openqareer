import { apiFetch, readData } from '../coach/apiClient';

/** B579: месячные квоты тарифа; сервер считает их по периоду подписки. */
export type TariffQuotaKey =
  'applications' | 'auto_applications' | 'coach_turns' | 'interview_trainings' | 'linkedin_drafts';
export type TariffQuotaPlanId = 'free' | 'basic' | 'pro' | 'max';

export interface TariffQuotaStatus {
  readonly key: TariffQuotaKey;
  readonly label: string;
  /** `null` — без лимита (Max). */
  readonly limit: number | null;
  readonly used: number;
  readonly remaining: number | null;
  readonly upgradePlan: TariffQuotaPlanId | null;
}

export interface TariffQuotaSummary {
  readonly plan: TariffQuotaPlanId | null;
  readonly unlimited: boolean;
  readonly period: { readonly startedAt: string; readonly endsAt: string } | null;
  readonly quotas: readonly TariffQuotaStatus[];
  readonly fitPercentLimit: number | null;
  /** Лестница 03.12: роли подбора, ручные проценты Free, расчёты подбора платных тарифов. */
  readonly ladder?: TariffLadderState | null;
  /** Шкала консультации за месяц; `null` — у тарифа шкалы нет (Max). */
  readonly consultation?: TariffConsultation | null;
}

export interface TariffLadderCounter {
  readonly limit: number | null;
  readonly used: number;
  readonly remaining: number | null;
  readonly resetsAt: string;
}

export interface TariffLadderState {
  readonly roles: {
    readonly selected: number;
    readonly max: number | null;
    readonly canChange: boolean;
    readonly changeAvailableFrom: string | null;
  };
  readonly manualFit: TariffLadderCounter | null;
  readonly fitCalculations: TariffLadderCounter | null;
}

export async function fetchTariffQuotas(): Promise<TariffQuotaSummary> {
  return readData<TariffQuotaSummary>(await apiFetch('/api/v1/candidate/billing/quotas'));
}

export const QUOTA_PLAN_NAMES: Readonly<Record<TariffQuotaPlanId, string>> = {
  free: 'Free',
  basic: 'Standard',
  pro: 'Pro',
  max: 'Max',
};

/** Счётчики в тексте — с неразрывным пробелом тысяч: «3 000». */
export function formatQuotaNumber(value: number): string {
  return new Intl.NumberFormat('ru-RU').format(value);
}

export interface TariffConsultation {
  readonly usedPercent: number;
  readonly state: 'ok' | 'soft' | 'full';
  readonly resetsAt: string;
}
