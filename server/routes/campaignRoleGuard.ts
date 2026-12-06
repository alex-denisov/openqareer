import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RoleSelectionRefusal } from '../billing/ladderRepository';
import { careerRoleId } from '../../shared/roleProposals';
import { rejectedCareerRoleIds } from './campaignContext';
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
  // Выбор кандидата — только явно сохранённые роли без снятых на «Карьере». `careerRoles` система пишет
  // сама при каждом чтении вакансий, запасные роли (автоподбор, цель резюме) тоже выбором не являются.
  const rejected = rejectedCareerRoleIds(deps.candidateStore, candidateId);
  const saved = deps.candidateStore.getCandidateWorkspace(candidateId)?.campaign?.roles ?? [];
  const current = saved.filter((role) => !rejected.has(careerRoleId(role)));
  const next = typeof nextOf === 'function' ? nextOf(current) : nextOf;
  // Сравнение по нормализованному ключу роли: регистр и пробелы выбором не меняются.
  const currentIds = [...new Set(current.map(careerRoleId))];
  const nextIds = [...new Set(next.map(careerRoleId))];
  const refusal = billing.ladder.checkRoleSelection(candidateId, currentIds, nextIds, now);
  if (refusal) return { refused: true, refusal };
  // Первый выбор из пустого набора сменой не считается: счётчик месяца не трогаем.
  const changed =
    currentIds.length > 0 &&
    (currentIds.length !== nextIds.length || nextIds.some((id) => !currentIds.includes(id)));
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

const CAREER_ROLE_KEY_PREFIX = 'career-role:';

/**
 * Отклонение роли консультантом (`career-role:<id>`) убирает явную роль из подбора, то есть меняет выбор:
 * оно проходит те же ворота, что и смена роли (Free раз в месяц), и записывается как смена. Другие ключи
 * ворот не касаются. `null` — можно отклонять.
 */
export function guardRoleRejection(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  candidateId: string,
  proposalKey: string,
): FastifyReply | null {
  if (!proposalKey.startsWith(CAREER_ROLE_KEY_PREFIX)) return null;
  const roleId = proposalKey.slice(CAREER_ROLE_KEY_PREFIX.length);
  const now = new Date().toISOString();
  const guard = checkCampaignRoles(
    deps,
    candidateId,
    (current) => current.filter((role) => careerRoleId(role) !== roleId),
    now,
  );
  if (guard.refused) return sendCampaignRoleRefusal(reply, request, guard.refusal);
  if (guard.changed && !recordRoleChange(deps, candidateId, now)) return sendRoleChangeBusy(reply, request);
  return null;
}
