import type { UnifiedVacancy, VacancyCluster } from '../domain/unifiedVacancy';
import { extractRemoteScope } from './remoteScopeExtraction';

const CLUSTER_PREFIX = 'cluster-';

/**
 * v04f: склейка из движка не несёт области удалёнки — её пишет только проекция подборки.
 * Карточка вакансии досчитывает её из записи тем же разбором, что и проекция.
 */
export function withRemoteScope(
  cluster: VacancyCluster,
  getVacancy: (id: string) => UnifiedVacancy | undefined,
): VacancyCluster {
  if (!cluster.isRemote || cluster.remoteScope) return cluster;
  const record = getVacancy(cluster.id.replace(CLUSTER_PREFIX, ''));
  if (!record) return cluster;
  const remoteScope = extractRemoteScope({
    title: record.title,
    location: record.location,
    description: record.fullDescription ?? record.description,
  });
  return { ...cluster, remoteScope };
}
