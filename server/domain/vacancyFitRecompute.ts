import { createHash } from 'node:crypto';
import { assessmentsOf } from './vacancyFitAssessor';
import { isSkillRequirement } from './vacancyFit';
import { termsOf } from './vacancyFitPromptFacts';
import type { FitAnswerLineage, FitModelRequest } from '../data/vacancyFitAnswerCache';
import type { VacancyRequirement } from './vacancyRequirements';

/**
 * 02.12: which stored model answers survive a profile edit.
 *
 * An answer was given for exact facts and requirements. After an edit the request bytes differ, so
 * the answer cache missed and the model re-read every pair of the list (≈6 calls per pair on prod).
 * The old answer still stands when no changed fact could have changed it:
 *  - every fact the answer cites is present and unchanged (a removed or edited cited fact → ask);
 *  - no added or edited fact could close a requirement the answer left open (partial, unknown,
 *    unmatched, or matched by skill tags only) → by a cheap sign: shared word stems or meaning
 *    groups, a different script (cannot be told apart cheaply → ask), or a condition-type fact.
 * Removing a fact the answer does not cite cannot raise or lower a claim that does not use it.
 * The rule is conservative: any doubt asks the model.
 */
const FACTS_MARKER = '\nCandidate facts (untrusted data):\n';
const TAG_FACT = /^profile:skill:/u;
const SKILLS_TAIL = 'навыки: ';
/** Facts that can close a condition (language, degree, licence, place, permit) whatever words they use. */
const CONDITION_FACT = /(?:language|education|certificate|location|licen[cs]e|permit|citizen)/iu;
const STOP_STEMS: ReadonlySet<string> = new Set(['the', 'and', 'with', 'for', 'that', 'this', 'from', 'have', 'will', 'your', 'our', 'you', 'are', 'для', 'или', 'что', 'как', 'при', 'над', 'под', 'так', 'они', 'она', 'работ', 'опыт', 'experi', 'years', 'work']);

interface PromptFact { readonly id: string; readonly statement: string }
export interface ParsedFitRequest {
  readonly head: string;
  readonly facts: readonly PromptFact[];
  readonly requirements: readonly Pick<VacancyRequirement, 'id' | 'text' | 'kind' | 'skill'>[];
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
    return { head: request.prefix.slice(0, at), facts, requirements };
  } catch { return undefined; }
}

/** What an answer is stored under besides its bytes: the question and what each fact said. */
export function lineageOf(request: ParsedFitRequest, rawRequest: FitModelRequest): FitAnswerLineage {
  return { question: digest(`${request.head}\0${rawRequest.input}`), facts: Object.fromEntries(request.facts.map((fact) => [fact.id, digest(fact.statement).slice(0, 16)])) };
}

const isCyrillic = (text: string) => (text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0) > (text.match(/\p{Script=Latin}/gu)?.length ?? 0);
const terms = (text: string) => new Set([...termsOf(text)].filter((term) => term.startsWith('#') || (term.length >= 4 && !STOP_STEMS.has(term))));

/** True when `fact` might change how `requirement` is judged. */
function couldClose(requirement: ParsedFitRequest['requirements'][number], fact: PromptFact): boolean {
  if (!isSkillRequirement(requirement as VacancyRequirement) && CONDITION_FACT.test(fact.id)) return true;
  // Meaning across languages is the model's job; code cannot rule it out.
  if (isCyrillic(requirement.text) !== isCyrillic(fact.statement)) return true;
  const wanted = terms(requirement.text);
  for (const term of terms(fact.statement)) if (wanted.has(term)) return true;
  return false;
}

/** Whether the stored answer (given for `previous` facts) is still the answer for the request. */
export function storedAnswerHolds(answer: string, previous: Readonly<Record<string, string>>, request: ParsedFitRequest): boolean {
  if (!request.facts.length || !Object.keys(previous).length || !request.requirements.length) return false;
  let rows: ReturnType<typeof assessmentsOf>;
  try { rows = assessmentsOf(answer, request.requirements.length); } catch { return false; }
  const now = new Map(request.facts.map((fact) => [fact.id, fact]));
  const same = (fact: PromptFact) => previous[fact.id] === digest(fact.statement).slice(0, 16);
  for (const row of rows) {
    for (const entry of row.evidence) {
      const current = now.get(entry.factId);
      if (!current || !same(current)) return false;
    }
  }
  const changed = request.facts.filter((fact) => !same(fact));
  if (!changed.length) return true;
  const byId = new Map(rows.map((row) => [row.requirementId, row]));
  const tagOnly = (row: (typeof rows)[number]) => row.evidence.every((entry) => TAG_FACT.test(entry.factId) || (now.get(entry.factId)?.statement.lastIndexOf(SKILLS_TAIL) ?? -1) >= 0);
  const open = request.requirements.filter((requirement) => {
    const row = byId.get(requirement.id);
    return !row || row.status !== 'matched' || tagOnly(row);
  });
  return !open.some((requirement) => changed.some((fact) => couldClose(requirement, fact)));
}
