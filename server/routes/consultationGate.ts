import type { FastifyReply, FastifyRequest } from 'fastify';
import { ABUSE_GUARD } from '../billing/tariffLadder';
import { consultationOnFull } from '../billing/consultationVolume';
import type { RouteDeps } from './deps';
import { sendError } from './helpers';

type GateDeps = Pick<RouteDeps, 'config' | 'billingRepository'>;

/**
 * Перед ходом консультанта. Режим `block` (по настройке, решение владельца не принято): при
 * исчерпанном объёме консультант не отвечает. Режим `warn` (по умолчанию): ответ идёт, состояние
 * помечается в `meta.consultation`. Max: мягкая защита от автоматизации, 100 ходов в сутки.
 * Без включённого биллинга ворота открыты. Возвращает `false`, если ответ уже отправлен.
 */
export function gateConsultationTurn(
  deps: Partial<GateDeps>,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
): boolean {
  const billing = deps.config?.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing) return true;
  const now = new Date().toISOString();
  if (
    billing.planOfCandidate(candidateId, now) === 'max' &&
    billing.usedToday(candidateId, 'coach_turns', now) >= ABUSE_GUARD.coachTurnsPerDay
  ) {
    request.log.warn({ guard: 'coach_turns_per_day' }, 'automation-guard');
    sendError(
      reply,
      request,
      429,
      'too_many_requests',
      'Слишком много запросов за сутки. Попробуйте позже.',
      true,
    );
    return false;
  }
  const state = billing.getConsultation(candidateId, now);
  if (state?.state === 'full' && consultationOnFull() === 'block') {
    sendError(
      reply,
      request,
      402,
      'consultation_full',
      'Консультация этого месяца использована.',
      false,
      undefined,
      {
        state: 'full',
        usedPercent: state.usedPercent,
        resetsAt: state.resetsAt,
      },
    );
    return false;
  }
  return true;
}

/** Добавляет состояние шкалы в `meta` ответа хода; чужие формы ответа не трогает. */
export function withConsultationMeta<T>(
  deps: Partial<GateDeps>,
  candidateId: string,
  result: T,
): T {
  const billing = deps.config?.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing || typeof result !== 'object' || result === null || !('meta' in result))
    return result;
  const meta = (result as { meta?: unknown }).meta;
  if (typeof meta !== 'object' || meta === null) return result;
  const consultation = billing.getConsultation(candidateId, new Date().toISOString());
  return { ...result, meta: { ...meta, consultation } };
}
