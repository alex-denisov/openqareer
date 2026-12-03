import { z } from 'zod';
import {
  candidateWorkspaceSchema,
  type CandidateWorkspaceState,
} from '../domain/candidateWorkspace';
import type { Handler } from './candidateRoutes';
import { checkCampaignRoles, sendCampaignRoleRefusal } from './campaignRoleGuard';
import { authenticateCandidate, csrfError, hasSafeMutationOrigin, sendError } from './helpers';

export const handleGetWorkspace: Handler = async (
  { authService, candidateStore, config },
  request,
  reply,
) => {
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;
  return {
    data: candidateStore.getCandidateWorkspace(candidate.id),
    meta: { requestId: request.id },
  };
};

/**
 * The wizard's answers are the candidate's own words; no engine can recompute
 * them. Keeping them only in browser storage meant signing out erased the
 * candidate's career context (INC-024).
 */
export const handlePutWorkspace = workspaceMutation(false);
export const handleCompleteWorkspace = workspaceMutation(true);

function workspaceMutation(complete: boolean): Handler {
  return async (deps, request, reply) => {
    const { authService, candidateStore, config } = deps;
    if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
    const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
    if (!candidate) return undefined;
    const body = z.object({ workspace: candidateWorkspaceSchema }).strict().parse(request.body);
    const stored = candidateStore.getCandidateWorkspace(candidate.id);
    // Кампанию пишет сервер; пришедшая от клиента при ещё не сохранённой кампании идёт через ворота ролей.
    const incoming = !stored?.campaign ? body.workspace.campaign : undefined;
    if (incoming) {
      const guard = checkCampaignRoles(deps, candidate.id, incoming.roles, new Date().toISOString());
      if (guard.refused) return sendCampaignRoleRefusal(reply, request, guard.refusal);
    }
    const workspace = { ...body.workspace, ...serverOwnedWorkspaceFields(stored) };
    if (complete && !candidateStore.completeCandidateWorkspace) {
      return sendError(reply, request, 503, 'unavailable', 'Завершение настройки временно недоступно.', true);
    }
    return {
      data: complete
        ? candidateStore.completeCandidateWorkspace!(candidate.id, workspace)
        : candidateStore.saveCandidateWorkspace(candidate.id, workspace),
      meta: { requestId: request.id },
    };
  };
}

/**
 * Кампанию и отметки визита пишет только сервер (`/campaign`, пересборка ролей,
 * `/today`). Клиент шлёт свою часть рабочего пространства целиком — без этих
 * полей замена стирала роли кандидата и сдвигала «с прошлого визита».
 */
function serverOwnedWorkspaceFields(
  stored: CandidateWorkspaceState | null,
): Partial<
  Pick<
    CandidateWorkspaceState,
    | 'campaign'
    | 'lastVisitedAt'
    | 'previousVisitedAt'
    | 'todayChangesDismissedAt'
    | 'todayDecisionSelection'
    | 'todayActionDeferral'
  >
> {
  if (!stored) return { todayDecisionSelection: undefined };
  return {
    todayDecisionSelection: stored.todayDecisionSelection,
    ...(stored.todayActionDeferral ? { todayActionDeferral: stored.todayActionDeferral } : {}),
    ...(stored.campaign ? { campaign: stored.campaign } : {}),
    ...(stored.lastVisitedAt ? { lastVisitedAt: stored.lastVisitedAt } : {}),
    ...(stored.previousVisitedAt ? { previousVisitedAt: stored.previousVisitedAt } : {}),
    ...(stored.todayChangesDismissedAt
      ? { todayChangesDismissedAt: stored.todayChangesDismissedAt }
      : {}),
  };
}
