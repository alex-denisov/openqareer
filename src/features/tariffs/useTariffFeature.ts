import { useEffect, useState } from 'react';
import {
  FEATURE_PLAN_NAMES,
  TARIFF_FEATURES,
  featureAllowedOnPlan,
  type FeaturePlanId,
  type TariffFeatureId,
} from '../../../server/billing/tariffFeatures';
import { getCandidateBillingSummary } from '../shell/candidateBillingApi';

const CACHE_MS = 30_000;
let cached: { readonly at: number; readonly plan: Promise<FeaturePlanId | null> } | null = null;

/** Тариф кандидата из кабинета; `null` — не удалось узнать, и тогда функция не закрывается (закрывает сервер). */
function currentPlan(): Promise<FeaturePlanId | null> {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) return cached.plan;
  const plan = getCandidateBillingSummary().then(
    (summary) => summary.currentPlan,
    () => null,
  );
  cached = { at: now, plan };
  return plan;
}

export function resetTariffFeatureCache(): void {
  cached = null;
}

export interface TariffFeatureAccess {
  readonly state: 'loading' | 'open' | 'locked';
  readonly label: string;
  /** Название тарифа, где функция открыта: «Standard», «Pro», «Max». */
  readonly requiredPlanName: string;
}

/** Открыта ли функция на тарифе кандидата; общий хук кабинета для всех закрытых функций. */
export function useTariffFeature(feature: TariffFeatureId | null): TariffFeatureAccess {
  const [plan, setPlan] = useState<FeaturePlanId | null | undefined>(undefined);
  useEffect(() => {
    if (!feature) return undefined;
    let active = true;
    void currentPlan().then((next) => {
      if (active) setPlan(next);
    });
    return () => {
      active = false;
    };
  }, [feature]);
  if (!feature) return { state: 'open', label: '', requiredPlanName: '' };
  const { label, minPlan } = TARIFF_FEATURES[feature];
  const requiredPlanName = FEATURE_PLAN_NAMES[minPlan];
  if (plan === undefined) return { state: 'loading', label, requiredPlanName };
  const locked = plan !== null && !featureAllowedOnPlan(feature, plan);
  return { state: locked ? 'locked' : 'open', label, requiredPlanName };
}
