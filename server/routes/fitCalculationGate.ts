import type { VacancyFitInput } from '../domain/vacancyFit';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RouteDeps } from './deps';
import { sendError } from './helpers';

export interface FitRefusal {
  readonly code: 'fit_limit_reached' | 'fit_guarded';
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/** Ключ пары «вакансия + версия профиля»: повтор пары не считается новым расчётом. */
export const fitPairKey = (
  input: Pick<VacancyFitInput, 'vacancyId' | 'profileContextHash'>,
): string => `${input.vacancyId}|${input.profileContextHash ?? ''}`;

const NEEDS_CALCULATION = new Set(['not_requested', 'failed', 'refreshing']);

/**
 * Лестница 03.12: Free считает процент только вручную (20 карточек в месяц), платные тарифы
 * тратят квоту расчётов подбора, но только на новые или изменившиеся пары. Без включённого
 * биллинга ворота открыты. Сообщения без технических слов.
 */
export function admitFitCalculation(
  deps: Partial<Pick<RouteDeps, 'config' | 'billingRepository'>>,
  candidateId: string,
  input: Pick<VacancyFitInput, 'vacancyId' | 'profileContextHash'>,
  state: string,
): FitRefusal | null {
  const billing = deps.config?.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing || !NEEDS_CALCULATION.has(state)) return null;
  const now = new Date().toISOString();
  const manual = billing.consumeManualFit(candidateId, input.vacancyId, now);
  if (manual.kind === 'exhausted') {
    return {
      code: 'fit_limit_reached',
      message: 'Проценты этого месяца посчитаны. Обновление — в начале следующего месяца.',
      details: {
        limit: manual.limit,
        used: manual.used,
        resetsAt: manual.resetsAt,
        upgradePlan: 'basic',
      },
    };
  }
  const paid = billing.consumeFitCalculation(candidateId, fitPairKey(input), now);
  if (paid.kind === 'allowed') return null;
  return {
    code: paid.kind === 'guarded' ? 'fit_guarded' : 'fit_limit_reached',
    message: 'Проценты этого периода посчитаны. Обновление — в начале следующего периода.',
    details: { limit: paid.limit, used: paid.used, resetsAt: paid.resetsAt },
  };
}

/**
 * Фоновый подбор (страница, догрузка, фоновый проход): платные тарифы тратят квоту расчётов на
 * новую пару; Free автоматически не считает — его проценты идут только через `admitFitCalculation`
 * при открытии карточки. `false` — расчёт не ставим.
 */
export function admitBackgroundFit(
  deps: Partial<Pick<RouteDeps, 'config' | 'billingRepository'>>,
  candidateId: string,
  input: Pick<VacancyFitInput, 'vacancyId' | 'profileContextHash'>,
): boolean {
  const billing = deps.config?.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing) return true;
  const now = new Date().toISOString();
  if (billing.getEffectivePlanForCandidate(candidateId, now) === 'free') return false;
  return billing.consumeFitCalculation(candidateId, fitPairKey(input), now).kind === 'allowed';
}

export function sendFitRefusal(reply: FastifyReply, request: FastifyRequest, refusal: FitRefusal) {
  return sendError(reply, request, 402, refusal.code, refusal.message, false, undefined, {
    ...refusal.details,
  });
}
