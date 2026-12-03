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
  next: readonly string[],
  now: string,
): CampaignRoleGuard {
  const billing = deps.config.billingEnforcement === true ? deps.billingRepository : undefined;
  if (!billing) return { refused: false, changed: false };
  const current = readCampaign(deps.candidateStore, candidateId, undefined, { noRoleLimit: true })
    .roles.value;
  const refusal = billing.ladder.checkRoleSelection(candidateId, current, next, now);
  if (refusal) return { refused: true, refusal };
  const changed = current.length !== next.length || next.some((role) => !current.includes(role));
  return { refused: false, changed };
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
