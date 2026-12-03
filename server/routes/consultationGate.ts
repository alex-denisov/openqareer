import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RouteDeps } from './deps';
import { sendError } from './helpers';

const NEXT_PLAN = { free: 'basic', basic: 'pro', pro: 'max', max: null } as const;

type GateDeps = Partial<Pick<RouteDeps, 'config' | 'billingRepository'>>;

/**
 * Перед ходом консультанта. Суточный потолок (100 ходов) и месячный предохранитель действуют на всех
 * тарифах и в режиме `warn`. Исчерпанный объём: `warn` (по умолчанию) — ответ идёт и помечается в
 * `meta.consultation`; `block` — консультант не отвечает. Повтор с тем же Idempotency-Key отказа не
 * получает. Без включённого биллинга ворота открыты. `false` — ответ уже отправлен.
 */
export function gateConsultationTurn(
  deps: GateDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
  idempotencyKey: string,
): boolean {
  const billing = deps.config?.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing) return true;
  const decision = billing.consultation.gate(
    candidateId,
    idempotencyKey,
    new Date().toISOString(),
    deps.config?.consultationOnFull ?? 'warn',
  );
  if (decision.kind === 'ok') return true;
  if (decision.kind === 'daily') {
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
      usedPercent: decision.state.usedPercent,
      resetsAt: decision.state.resetsAt,
      plan: decision.plan,
      upgradePlan: NEXT_PLAN[decision.plan],
    },
  );
  return false;
}

/** Добавляет состояние шкалы в `meta` ответа хода; чужие формы ответа не трогает. */
export function withConsultationMeta<T>(deps: GateDeps, candidateId: string, result: T): T {
  const billing = deps.config?.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing || typeof result !== 'object' || result === null || !('meta' in result))
    return result;
  const meta = (result as { meta?: unknown }).meta;
  if (typeof meta !== 'object' || meta === null) return result;
  const consultation = billing.consultation.getState(candidateId, new Date().toISOString());
  return { ...result, meta: { ...meta, consultation } };
}
