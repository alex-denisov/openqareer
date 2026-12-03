import type { FastifyReply, FastifyRequest } from 'fastify';
import { ABUSE_GUARD } from '../billing/tariffLadder';
import { quotaExhaustedMessage, type QuotaKey } from '../billing/tariffQuotas';
import type { RouteDeps } from './deps';
import { sendError } from './helpers';

/**
 * B579: списывает единицу квоты до вызова модели. Исчерпанная квота — 402
 * `quota_exhausted` с названием квоты и тарифом, где её больше; это не 429:
 * частоту запросов вошедших не ограничиваем (B557).
 */
export function requireTariffQuota(
  deps: Partial<Pick<RouteDeps, 'config' | 'billingRepository'>>,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
  key: QuotaKey,
  unitKey: string,
): boolean {
  if (deps.config?.billingEnforcement !== true || !deps.billingRepository) return true;
  if (key === 'applications' && applicationsGuarded(deps.billingRepository, candidateId)) {
    request.log.warn({ guard: 'applications_per_day' }, 'automation-guard');
    sendError(reply, request, 429, 'too_many_requests', 'Слишком много откликов за сутки. Попробуйте завтра.', true);
    return false;
  }
  const result = deps.billingRepository.consumeQuota(
    candidateId,
    key,
    unitKey,
    new Date().toISOString(),
  );
  if (result.kind === 'allowed') return true;
  const { status } = result;
  sendError(
    reply,
    request,
    402,
    'quota_exhausted',
    quotaExhaustedMessage(status),
    false,
    undefined,
    {
      quota: status.key,
      label: status.label,
      limit: status.limit,
      used: status.used,
      plan: result.plan,
      upgradePlan: status.upgradePlan,
    },
  );
  return false;
}

/** Возвращает единицу квоты, если модель не дала результат. */
export function releaseTariffQuota(
  deps: Partial<Pick<RouteDeps, 'config' | 'billingRepository'>>,
  candidateId: string,
  key: QuotaKey,
  unitKey: string,
): void {
  if (deps.config?.billingEnforcement !== true || !deps.billingRepository) return;
  deps.billingRepository.releaseQuota(candidateId, key, unitKey);
}

/** Защита Max от автоматизации: больше 30 откликов в сутки — мягкий отказ и запись в журнал. */
function applicationsGuarded(
  billing: NonNullable<RouteDeps['billingRepository']>,
  candidateId: string,
): boolean {
  const now = new Date().toISOString();
  return (
    billing.planOfCandidate(candidateId, now) === 'max' &&
    billing.usedToday(candidateId, 'applications', now) >= ABUSE_GUARD.applicationsPerDay
  );
}
