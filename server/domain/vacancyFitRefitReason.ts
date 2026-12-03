import { assessmentsOf } from './vacancyFitAssessor';
import type { ParsedFitRequest } from './vacancyFitRecompute';
import type { FitAnswerLineage } from '../data/vacancyFitAnswerCache';
import { createHash } from 'node:crypto';

/**
 * 02.12: why the model was asked about a pair again. Counters only: a reason class per call, no
 * text, no ids. Gate and checked-fact changes never reach this point (exact stored answer).
 */
export type RefitReason =
  | 'stored_exact' | 'stored_after_removal'
  | 'new_vacancy' | 'no_lineage' | 'lineage_unreadable' | 'instructions_changed' | 'requirements_changed'
  | 'answer_unusable' | 'cited_fact_removed' | 'cited_fact_changed' | 'fact_added' | 'fact_changed' | 'other';

type Newest = 'none' | 'legacy' | 'unreadable' | { readonly question: string; readonly head: string };
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

export function refitReason(
  request: ParsedFitRequest | undefined,
  lineage: FitAnswerLineage | undefined,
  earlier: { readonly answer: string; readonly facts: Readonly<Record<string, string>> } | undefined,
  newest: () => Newest,
): RefitReason {
  if (!request || !lineage) return 'other';
  if (!earlier) {
    const last = newest();
    if (last === 'none') return 'new_vacancy';
    if (last === 'legacy') return 'no_lineage';
    if (last === 'unreadable') return 'lineage_unreadable';
    return last.head !== lineage.head ? 'instructions_changed' : 'requirements_changed';
  }
  let cited: ReadonlySet<string>;
  try {
    cited = new Set(assessmentsOf(earlier.answer, request.requirements.length).flatMap((row) => row.evidence.map((entry) => entry.factId)));
  } catch { return 'answer_unusable'; }
  const now = new Map(request.facts.map((fact) => [fact.id, digest(fact.statement)]));
  const was = (id: string) => earlier.facts[id];
  const citedIds = [...cited];
  if (citedIds.some((id) => !now.has(id))) return 'cited_fact_removed';
  if (citedIds.some((id) => now.get(id) !== was(id))) return 'cited_fact_changed';
  if (request.facts.some((fact) => was(fact.id) === undefined)) return 'fact_added';
  if (request.facts.some((fact) => was(fact.id) !== now.get(fact.id))) return 'fact_changed';
  return 'other';
}
