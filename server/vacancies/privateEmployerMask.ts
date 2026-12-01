import { isJobCommunityName } from '../../shared/jobCommunity';
import { PRIVATE_EMPLOYER, publicEmployerName } from '../../shared/privateEmployer';

interface EmployerCluster {
  readonly canonicalCompany: string;
  readonly employerIsPerson?: boolean;
}

/** Работодатель — частное лицо: признак площадки или форма ФИО (INC-023). */
export function isPrivateEmployerCluster(cluster: EmployerCluster): boolean {
  return (
    publicEmployerName(cluster.canonicalCompany, cluster.employerIsPerson) === PRIVATE_EMPLOYER
  );
}

/**
 * CPO 26.10: кабинет, как публичный каталог (#100), не показывает ФИО
 * работодателя. Имя заменяется до ответа, поэтому в клиент оно не уходит.
 * Имя страницы-сообщества вакансий работодателем не показывается (B801).
 */
export function maskPrivateEmployers<T extends { readonly cluster: EmployerCluster }>(
  items: readonly T[],
): T[] {
  return items.map((item) => {
    if (isPrivateEmployerCluster(item.cluster)) {
      return {
        ...item,
        cluster: { ...item.cluster, canonicalCompany: PRIVATE_EMPLOYER, employerIsPerson: true },
      };
    }
    return isJobCommunityName(item.cluster.canonicalCompany)
      ? { ...item, cluster: { ...item.cluster, canonicalCompany: '' } }
      : item;
  });
}

/**
 * B815: компания в отклике. Снимок вакансии с площадки мог сохранить ФИО частного работодателя;
 * запись, внесённую кандидатом руками (без вакансии подборки и адреса), показываем как есть.
 */
export function maskPrivateVacancyCompany<
  T extends { readonly company: string; readonly url: string },
>(vacancy: T, clusterId: string | null): T {
  if (!clusterId && !vacancy.url) return vacancy;
  const company = publicEmployerName(vacancy.company);
  return company === vacancy.company ? vacancy : { ...vacancy, company };
}
