import type {
  FactCorrectionChange,
  FactCorrectionOutcome,
  FactCorrectionProposal,
  FactCorrectionTarget,
} from '../../../../shared/factCorrection';

/** Запись, которую меняет карточка: одна запись — одна карточка. */
export const targetKey = (target: FactCorrectionTarget): string =>
  `${target.kind}:${'id' in target ? target.id : ''}`;

/** Предложения из нескольких сохранений: на запись — первое. */
export function uniqueProposals(
  proposals: readonly FactCorrectionProposal[],
): FactCorrectionProposal[] {
  const seen = new Set<string>();
  return proposals.filter(({ target }) => {
    const key = targetKey(target);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Список после «Применить»: записи, которые правка уже изменила, пропадают (их «Было» устарело),
 * новые предложения встают в конец, если записи нет в списке и её не применяли.
 */
export function afterApplied(
  list: readonly FactCorrectionProposal[],
  applied: FactCorrectionProposal,
  outcome: Pick<FactCorrectionOutcome, 'changes' | 'proposals'>,
  appliedKeys: ReadonlySet<string>,
): FactCorrectionProposal[] {
  const own = targetKey(applied.target);
  const changed = new Set(
    outcome.changes.map(({ target }: FactCorrectionChange) => targetKey(target)),
  );
  const kept = list.filter(({ target }) => {
    const key = targetKey(target);
    return key === own || !changed.has(key);
  });
  const taken = new Set([
    ...kept.map(({ target }) => targetKey(target)),
    ...appliedKeys,
    ...changed,
  ]);
  const added = uniqueProposals(outcome.proposals).filter(
    ({ target }) => !taken.has(targetKey(target)),
  );
  return [...kept, ...added];
}
