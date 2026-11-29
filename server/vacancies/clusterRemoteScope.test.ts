import { describe, expect, it } from 'vitest';
import type { UnifiedVacancy, VacancyCluster } from '../domain/unifiedVacancy';
import { withRemoteScope } from './clusterRemoteScope';

const cluster = { id: 'cluster-ats-x:1', isRemote: true } as VacancyCluster;
const record = {
  id: 'ats-x:1',
  title: 'Head of DevOps',
  location: 'Remote - EMEA',
  isRemote: true,
  description: '',
} as unknown as UnifiedVacancy;

describe('withRemoteScope (v04f: карточка знает область удалёнки)', () => {
  it('досчитывает область из записи вакансии, как проекция подборки', () => {
    expect(withRemoteScope(cluster, () => record).remoteScope).toBe('EMEA');
  });
  it('уже посчитанную область и не удалёнку не трогает', () => {
    const scoped = { ...cluster, remoteScope: 'RU' };
    expect(withRemoteScope(scoped, () => record)).toBe(scoped);
    const office = { ...cluster, isRemote: false };
    expect(withRemoteScope(office, () => record)).toBe(office);
  });
  it('записи нет — склейка как была', () => {
    expect(withRemoteScope(cluster, () => undefined)).toBe(cluster);
  });
});
