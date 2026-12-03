import { candidateWorkspaceSchema } from '../domain/candidateWorkspace';
import { careerRoleRowKey } from '../vacancies/careerRoleKey';
import {
  resolveCampaign,
  type CampaignResolution,
  type StoredCampaignSelection,
} from '../vacancies/campaign';
import { regionOfVacancy } from '../vacancies/vacancyGeography';
import { careerGeographyOf } from '../vacancies/careerGeography';
import { roleTitlesRu } from '../vacancies/roleTitleRu';
import { careerRoleId } from '../../shared/roleProposals';
import type { RouteDeps } from './deps';

/**
 * Кампания = одна явная запись {роль(и), география} — не сборка из трёх
 * независимых источников (B247, срез 1). Явный выбор кандидата живёт в
 * `candidateWorkspace.campaign`; при его отсутствии `resolveCampaign` берёт
 * только принятые кандидатом роли (`confirmed`/`corrected`) и черновик
 * резюме — роли, лишь предложенные моделью и не принятые, подбор больше не
 * задают (найдено попутно к решению архитектора).
 *
 * Общий вход для `vacancyRoutes.ts` (подбор) и `campaignRoutes.ts` (чтение и
 * запись явного выбора) — оба обязаны видеть одну и ту же кампанию.
 */
/** Лестница 03.12: сколько ролей подбора действует у кандидата на его тарифе; `null` — все. */
type RoleLimitResolver = (candidateId: string) => number | null;
const roleLimits = new WeakMap<object, RoleLimitResolver>();

export function registerRoleLimit(
  candidateStore: RouteDeps['candidateStore'],
  resolver: RoleLimitResolver,
): void {
  roleLimits.set(candidateStore, resolver);
}

export function readCampaign(
  candidateStore: RouteDeps['candidateStore'],
  candidateId: string,
  /** Порог значимости роли (B247, срез 2) — есть только после чтения пула. */
  vacancyCountsByRole?: Readonly<Record<string, number>>,
  /** Проверки записи видят сохранённый набор целиком, без среза по тарифу. */
  options: { readonly noRoleLimit?: boolean } = {},
): CampaignResolution {
  const snapshot = candidateStore.getSnapshot(candidateId);
  const memory = snapshot?.memory ?? [];
  const resumeTargetRole = snapshot?.resume?.draft?.targetRole ?? null;
  const profileLocation = snapshot?.resume?.draft.candidate.contact?.location;

  const stored = candidateStore.getCandidateWorkspace(candidateId);
  const parsed = stored ? candidateWorkspaceSchema.safeParse(stored) : null;
  const inferredRegion = regionOfVacancy({ location: profileLocation });
  const profileRegions = inferredRegion
    ? [inferredRegion]
    : parsed?.success
      ? [...parsed.data.regions]
      : [];
  const decisionProfile = candidateStore.decisionProfileRepo?.get(candidateId);
  const explicit: StoredCampaignSelection | null =
    parsed?.success && parsed.data.campaign ? parsed.data.campaign : null;

  const resolution = resolveCampaign({
    memory: memory.map((m) => ({
      domain: m.domain,
      kind: m.kind,
      statement: m.statement,
      status: m.status,
    })),
    resumeTargetRole,
    profileRegions,
    explicit,
    auto: parsed?.success ? (parsed.data.campaign?.auto ?? null) : null,
    evidenceByRef: new Map(memory.map((fact) => [`memory:${fact.id}`, fact.statement])),
    rejectedRoleIds: rejectedCareerRoleIds(candidateStore, candidateId),
    roleIdOf: careerRoleId,
    roleKeyOf: careerRoleRowKey,
    careerGeography: careerGeographyOf(decisionProfile),
    ...(decisionProfile?.salaryCurrency ? { salaryCurrency: decisionProfile.salaryCurrency } : {}),
    ...(vacancyCountsByRole ? { vacancyCountsByRole } : {}),
  });
  // Понижение тарифа сразу сужает подбор: роли сверх лимита тарифа в подборе не участвуют.
  // Лимит тарифа читается из базы, только когда ролей больше одной: меньше любого лимита среза нет.
  const limit =
    options.noRoleLimit || resolution.roles.value.length <= 1
      ? null
      : (roleLimits.get(candidateStore)?.(candidateId) ?? null);
  return limit !== null && resolution.roles.value.length > limit
    ? { ...resolution, roles: { ...resolution.roles, value: resolution.roles.value.slice(0, limit) } }
    : resolution;
}

const CAREER_ROLE_REJECTION_PREFIX = 'career-role:';

/** Отклонения ролей «Карьеры» лежат в общем хранилище отклонённых предложений (B445). */
export function rejectedCareerRoleIds(
  candidateStore: RouteDeps['candidateStore'],
  candidateId: string,
): Set<string> {
  return new Set(
    (candidateStore.getConsultantRejections?.(candidateId) ?? [])
      .map((rejection) => rejection.proposalKey)
      .filter((key) => key.startsWith(CAREER_ROLE_REJECTION_PREFIX))
      .map((key) => key.slice(CAREER_ROLE_REJECTION_PREFIX.length)),
  );
}

/**
 * Плоский, сериализуемый вид кампании для ответа маршрута — баннер
 * расхождения профиль/кампания читает конкретные значения обеих сторон
 * отсюда, а не пересчитывает их сам (B247, срез 1).
 */
export function campaignMeta(campaign: CampaignResolution) {
  return {
    roles: { value: [...campaign.roles.value], origin: campaign.roles.origin },
    /** B737: русское название роли поиска; ключом остаётся `roles.value`. */
    titlesRu: roleTitlesRu(
      [...campaign.roles.value, ...campaign.autoRoles.map((role) => role.title)],
      campaign.ownTitlesRu,
    ),
    regions: {
      value: campaign.regions.origin === 'profile' ? [] : [...campaign.regions.value],
      origin: campaign.regions.origin === 'profile' ? 'default' : campaign.regions.origin,
    },
    remoteOnly: campaign.remoteOnly,
    autoGeneratedAt: campaign.autoGeneratedAt,
    autoRoles: campaign.autoRoles.map((role) => ({ ...role })),
    divergence: {
      roles: campaign.divergence.roles
        ? {
            campaign: [...campaign.divergence.roles.campaign],
            profile: [...campaign.divergence.roles.profile],
          }
        : null,
      regions: campaign.divergence.regions
        ? {
            campaign: [...campaign.divergence.regions.campaign],
            profile: [...campaign.divergence.regions.profile],
          }
        : null,
    },
    suggestedRegions: campaign.suggestedRegions ? [...campaign.suggestedRegions] : [],
    ...(campaign.careerGeography
      ? {
          careerGeography: {
            labels: [...campaign.careerGeography.labels],
            places: [...campaign.careerGeography.places],
            remote: campaign.careerGeography.remote,
          },
        }
      : {}),
    ...(campaign.salaryCurrency ? { salaryCurrency: campaign.salaryCurrency } : {}),
    ...(campaign.roleHypotheses
      ? { roleHypotheses: campaign.roleHypotheses.map((flag) => ({ ...flag })) }
      : {}),
  };
}

export type CampaignMeta = ReturnType<typeof campaignMeta>;
