import { describe, expect, it } from 'vitest';
import type { ProposedRole } from '../../../../shared/roleProposals';
import { closestRoleFork } from './closestRoleModel';

const role = (over: Partial<ProposedRole> = {}): ProposedRole =>
  ({
    id: 'r',
    title: 'Head of Development',
    titleRu: 'Руководитель разработки',
    origin: 'market',
    reason: null,
    evidenceRefs: [],
    family: null,
    confirmation: {
      state: 'observed',
      sampleSize: 120,
      observedFrom: '2026-10-11',
      observedTo: '2026-11-10',
      sources: [{ source: 'hh.ru', count: 120 }],
      repeatedRequirements: ['Go', 'Kubernetes', 'Найм'],
      matchedRequirements: 2,
      matchedRequirementNames: ['Go', 'Kubernetes'],
      wage: { sampleSize: 96, min: 380_000, max: 520_000 },
    },
    ...over,
  }) as ProposedRole;

describe('closestRoleFork (s03c)', () => {
  it('вилка, число вакансий и один неподтверждённый факт', () => {
    const fork = closestRoleFork(role());
    expect(fork.title).toBe('Ближе всего — роль «Руководитель разработки»');
    expect(fork.wage).toMatch(/380.520/u);
    expect(fork.line).toContain('за 30 дней');
    expect(fork.tip).toContain('96');
    expect(fork.factsLeft).toBe(1);
  });

  it('без выборки — вилки нет', () => {
    const fork = closestRoleFork(role({ confirmation: { state: 'not-found' } }));
    expect(fork.wage).toBeNull();
    expect(fork.tip).toBeNull();
  });
});
