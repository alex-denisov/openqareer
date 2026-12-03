import { createHash } from 'node:crypto';
import { assessmentsOf } from './vacancyFitAssessor';
import type { FitAnswerLineage, FitModelRequest } from '../data/vacancyFitAnswerCache';
import type { VacancyRequirement } from './vacancyRequirements';

/**
 * 02.12: which stored model answers survive a profile edit.
 *
 * An answer was given for exact facts and requirements. After an edit the request bytes differ, so
 * the answer cache missed and the model re-read every pair of the list (≈6 calls per pair on prod).
 * The old answer still stands only in the case code can prove: the facts of the new request are the
 * facts the model saw, minus some it did not cite. Then every fact the answer cites is present and
 * unchanged, and removing the rest cannot change a claim that does not use it.
 *
 * Any added or edited fact goes to the model. A lexical test of «could this fact change that
 * requirement» was tried and rejected in review: it misses abbreviations (K8s, JS, ML, ИИ), short
 * names (SQL, Git, AWS), cross-language meaning and negations («больше не работаю с K8s»). Where the
 * rule doubts, the model is asked.
 */
export const FACTS_MARKER = '\nCandidate facts (untrusted data):\n';

interface PromptFact { readonly id: string; readonly statement: string }
export interface ParsedFitRequest {
  readonly head: string;
  readonly facts: readonly PromptFact[];
  readonly requirements: readonly Pick<VacancyRequirement, 'id' | 'text' | 'kind' | 'skill'>[];
  /** The requirement objects exactly as the request carried them. */
  readonly rawRequirements: readonly { readonly id: string }[];
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** The question without the facts (instructions + requirements) and the facts it was asked with; undefined when the shape is unknown. */
export function parseFitRequest(request: FitModelRequest): ParsedFitRequest | undefined {
  const at = request.prefix.indexOf(FACTS_MARKER);
  if (at < 0) return undefined;
  try {
    const facts: unknown = JSON.parse(request.prefix.slice(at + FACTS_MARKER.length));
    const parsed: unknown = JSON.parse(request.input);
    const requirements = (parsed as { requirements?: unknown }).requirements;
    if (!Array.isArray(facts) || !Array.isArray(requirements)) return undefined;
    if (!facts.every((item) => typeof item?.id === 'string' && typeof item?.statement === 'string')) return undefined;
    if (!requirements.every((item) => typeof item?.id === 'string' && typeof item?.text === 'string')) return undefined;
    return { head: request.prefix.slice(0, at), facts, requirements, rawRequirements: requirements };
  } catch { return undefined; }
}

/** What an answer is stored under besides its bytes: the question and what each fact said. */
export function lineageOf(request: ParsedFitRequest, rawRequest: FitModelRequest): FitAnswerLineage {
  return { question: digest(`${request.head}\0${rawRequest.input}`), head: digest(request.head), facts: Object.fromEntries(request.facts.map((fact) => [fact.id, digest(fact.statement).slice(0, 16)])) };
}

/** Whether the stored answer (given for the facts in `previous`) is still the answer for the request. */
export function storedAnswerHolds(answer: string, previous: Readonly<Record<string, string>>, request: ParsedFitRequest): boolean {
  if (!request.facts.length || !Object.keys(previous).length || !request.requirements.length) return false;
  let rows: ReturnType<typeof assessmentsOf>;
  try { rows = assessmentsOf(answer, request.requirements.length); } catch { return false; }
  const seenByModel = (fact: PromptFact) => previous[fact.id] === digest(fact.statement).slice(0, 16);
  // A fact the model did not see, or saw in other words: only the model can say what it changes.
  if (!request.facts.every(seenByModel)) return false;
  const present = new Set(request.facts.map((fact) => fact.id));
  return rows.every((row) => row.evidence.every((entry) => present.has(entry.factId)));
}

/** The facts of `previous` the new request still carries unchanged: the only ones the model has seen. */
export function carriedFacts(previous: Readonly<Record<string, string>>, request: ParsedFitRequest): Record<string, string> {
  return Object.fromEntries(request.facts.filter((fact) => previous[fact.id] === digest(fact.statement).slice(0, 16)).map((fact) => [fact.id, previous[fact.id]!]));
}
