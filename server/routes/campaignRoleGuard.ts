import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RoleSelectionRefusal } from '../billing/ladderRepository';
import { readCampaign } from './campaignContext';
import type { RouteDeps } from './deps';
import { sendError } from './helpers';

export type CampaignRoleGuard =
  | { readonly refused: true; readonly refusal: RoleSelectionRefusal }
  | { readonly refused: false; readonly changed: boolean };

/** Лестница 03.12: число ролей подбора и смена роли Free раз в месяц. Без биллинга ворота открыты. */
export function checkCampaignRoles(
  deps: RouteDeps,
  candidateId: string,
  /** Набор после действия; функция получает текущие роли из той же выборки, что видит проверка. */
  nextOf: readonly string[] | ((current: readonly string[]) => readonly string[]),
  now: string,
): CampaignRoleGuard {
  const billing = deps.config.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing) return { refused: false, changed: false };
  // Сравнение идёт с сохранённым ЯВНЫМ набором: запасные роли (автоподбор, цель резюме, гипотезы)
  // выбором кандидата не являются, иначе первое явное сохранение считалось бы сменой.
  const resolved = readCampaign(deps.candidateStore, candidateId, undefined, { noRoleLimit: true });
  const current = resolved.roles.origin === 'explicit' ? resolved.roles.value : [];
  const next = typeof nextOf === 'function' ? nextOf(current) : nextOf;
  const refusal = billing.ladder.checkRoleSelection(candidateId, current, next, now);
  if (refusal) return { refused: true, refusal };
  // Первый выбор из пустого набора сменой не считается: счётчик месяца не трогаем.
  const changed =
    current.length > 0 &&
    (current.length !== next.length || next.some((role) => !current.includes(role)));
  return { refused: false, changed };
}

/** Записывает смену роли; `false` — база занята и смена не записана (кампанию тогда не меняем). */
export function recordRoleChange(deps: RouteDeps, candidateId: string, now: string): boolean {
  return deps.billingRepository?.ladder.noteRoleChange(candidateId, now) ?? true;
}

export function sendRoleChangeBusy(reply: FastifyReply, request: FastifyRequest) {
  return sendError(
    reply,
    request,
    503,
    'role_change_busy',
    'Сейчас не получилось сохранить выбор. Попробуйте ещё раз через минуту.',
    true,
  );
}

export function sendCampaignRoleRefusal(
  reply: FastifyReply,
  request: FastifyRequest,
  refusal: RoleSelectionRefusal,
) {
  if (refusal.kind === 'role_limit') {
    const message =
      refusal.max === 1
        ? 'В подборе доступна одна роль.'
        : `В подборе доступно до ${refusal.max} ролей.`;
    return sendError(reply, request, 402, 'role_limit', message, false, undefined, {
      max: refusal.max,
      plan: refusal.plan,
      upgradePlan: refusal.upgradePlan,
    });
  }
  return sendError(
    reply,
    request,
    409,
    'role_change_locked',
    'Роль подбора можно сменить раз в месяц.',
    false,
    undefined,
    {
      changeAvailableFrom: refusal.changeAvailableFrom,
    },
  );
}
