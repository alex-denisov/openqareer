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
  /** B837: диалоги с консультантом; пока сервер не отдаёт, поля нет. */
  readonly consultation?: TariffConsultation | null;
}

/** `ok` — можно писать, `full` — диалогов в месяце больше нет, `dialog_full` — текущий диалог заполнен. */
export type ConsultationState = 'ok' | 'full' | 'dialog_full';

export interface TariffConsultation {
  readonly dialogsUsed: number;
  /** `null` — без ограничений (Max). */
  readonly dialogsLimit: number | null;
  readonly state: ConsultationState;
  readonly resetsAt: string;
  readonly upgradePlan: Exclude<TariffQuotaPlanId, 'free'> | null;
}

export const CONSULTATION_LABEL = 'Диалоги с консультантом';

/** Коды отказа сервера: новый диалог не открыть / текущий заполнен. */
export const CONSULTATION_EXHAUSTED_CODE = 'consultation_dialogs_exhausted';
export const CONSULTATION_FULL_CODE = 'consultation_dialog_full';

export function consultationLeft(consultation: TariffConsultation): number | null {
  return consultation.dialogsLimit === null
    ? null
    : Math.max(0, consultation.dialogsLimit - consultation.dialogsUsed);
}

/** «Диалоги с консультантом: осталось 7 из 10 в этом месяце»; на Max — «без ограничений». */
export function consultationLine(consultation: TariffConsultation): string {
  const left = consultationLeft(consultation);
  if (left === null || consultation.dialogsLimit === null)
    return `${CONSULTATION_LABEL}: без ограничений`;
  const counts = `${formatQuotaNumber(left)} из ${formatQuotaNumber(consultation.dialogsLimit)}`;
  return `${CONSULTATION_LABEL}: осталось ${counts} в этом месяце`;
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
