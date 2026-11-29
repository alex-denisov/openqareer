import { useRef, useState } from 'react';
import type {
  FactCorrectionOutcome,
  FactCorrectionProposal,
} from '../../../../shared/factCorrection';
import { afterApplied, targetKey, uniqueProposals } from './correctionListModel';
import { FactCorrectionCard } from './FactCorrectionCard';

/**
 * B796: карточки «Было/Станет» одним списком. После каждого «Применить» список пересчитывается:
 * изменённые записи пропадают, новые предложения без повторов — устаревшую карточку нажать нельзя.
 */
export function FactCorrectionList({
  proposals,
}: {
  readonly proposals: readonly FactCorrectionProposal[];
}) {
  const [list, setList] = useState(() => uniqueProposals(proposals));
  const applied = useRef(new Set<string>());
  const onApplied = (proposal: FactCorrectionProposal, outcome: FactCorrectionOutcome) => {
    applied.current = new Set([...applied.current, targetKey(proposal.target)]);
    setList((current) => afterApplied(current, proposal, outcome, applied.current));
  };
  return (
    <>
      {list.map((proposal) => (
        <FactCorrectionCard
          key={targetKey(proposal.target)}
          proposal={proposal}
          onApplied={(outcome) => onApplied(proposal, outcome)}
        />
      ))}
    </>
  );
}
