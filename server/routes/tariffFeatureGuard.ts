import type { FastifyInstance } from 'fastify';
import {
  FEATURE_PLAN_NAMES,
  TARIFF_FEATURES,
  featureAllowedOnPlan,
  featureForRoute,
  featureLockedMessage,
} from '../billing/tariffFeatures';
import type { RouteDeps } from './deps';
import { authenticateSession, candidatePlan, sendError } from './helpers';

type GuardDeps = Pick<RouteDeps, 'config' | 'billingRepository' | 'candidateStore' | 'authService'>;

/**
 * B836: закрытые по тарифу функции отказывают на сервере, а не только прячут кнопку.
 * Ответ 402 `feature_locked` называет функцию и тариф, где она открыта. Без включённого
 * биллинга хук ничего не делает, как и остальные проверки тарифа. Запрос без сессии
 * идёт дальше: 401 отдаёт сам маршрут.
 */
export function registerTariffFeatureGuard(app: FastifyInstance, deps: GuardDeps): void {
  app.addHook('preHandler', async (request, reply) => {
    if (deps.config.billingEnforcement !== true || !deps.billingRepository) return;
    const feature = featureForRoute(request.routeOptions.url ?? '');
    if (!feature) return;
    const authorization = request.headers.authorization;
    const bearer = authorization?.startsWith('Bearer ')
      ? deps.candidateStore.authenticate(authorization.slice('Bearer '.length))
      : null;
    const candidate =
      bearer ?? authenticateSession(request, deps.authService, deps.config)?.candidate;
    if (!candidate) return;
    const plan = candidatePlan(deps, candidate.id);
    if (featureAllowedOnPlan(feature, plan)) return;
    const { label, minPlan } = TARIFF_FEATURES[feature];
    return sendError(
      reply,
      request,
      402,
      'feature_locked',
      featureLockedMessage(feature),
      false,
      undefined,
      {
        feature,
        label,
        plan,
        requiredPlan: minPlan,
        requiredPlanName: FEATURE_PLAN_NAMES[minPlan],
      },
    );
  });
}
