import { createHash } from 'node:crypto';
import type { BulkLlmInput } from '../providers/bulkLlmClient';
import { assessmentsOf } from './vacancyFitAssessor';
import type { ParsedFitRequest } from './vacancyFitRecompute';

/**
 * 02.12 shadow mode of the incremental question. Beside the full question a short one is asked:
 * the requirements the stored answer left open, and only the facts that are new or edited. Only the
 * agreement of statuses is counted; the percent comes from the full answer alone. When ≥ 300 real
 * pairs agree on the open requirements, the short question may replace the full one.
 */
export const SHADOW_TASK = 'vacancy-fit-shadow';
const TAG_FACT = /^profile:skill:/u;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export interface ShadowPlan {
  readonly changedFacts: readonly { readonly id: string; readonly statement: string }[];
  readonly openIds: readonly string[];
  /** Requirements the stored answer called matched, with their stored status, for the drift count. */
  readonly stored: ReadonlyMap<string, string>;
}

/** A plan only for a pair whose cited facts are intact, that has new/edited facts and an open requirement. */
export function shadowPlan(request: ParsedFitRequest, earlierAnswer: string, earlierFacts: Readonly<Record<string, string>>): ShadowPlan | undefined {
  let rows: ReturnType<typeof assessmentsOf>;
  try { rows = assessmentsOf(earlierAnswer, request.requirements.length); } catch { return undefined; }
  const now = new Map(request.facts.map((fact) => [fact.id, fact]));
  const same = (id: string) => earlierFacts[id] !== undefined && earlierFacts[id] === digest(now.get(id)?.statement ?? '\0').slice(0, 16);
  if (rows.some((row) => row.evidence.some((entry) => !now.has(entry.factId) || !same(entry.factId)))) return undefined;
  const changedFacts = request.facts.filter((fact) => !same(fact.id));
  if (!changedFacts.length) return undefined;
  const byId = new Map(rows.map((row) => [row.requirementId, row]));
  const open = request.requirements.filter((requirement) => {
    const row = byId.get(requirement.id);
    return !row || row.status !== 'matched' || row.evidence.every((entry) => TAG_FACT.test(entry.factId));
  });
  if (!open.length) return undefined;
  return { changedFacts, openIds: open.map((item) => item.id), stored: new Map(rows.map((row) => [row.requirementId, row.status])) };
}

/** The short question: the same instructions, the changed facts, the open requirements. */
export function shadowRequest(request: ParsedFitRequest, plan: ShadowPlan, full: BulkLlmInput, marker: string): BulkLlmInput {
  const open = new Set(plan.openIds);
  return {
    // The same lane as the full question, or the status comparison would mix two models.
    runId: full.runId, task: SHADOW_TASK, dataClass: 'candidate', patientVertex: full.patientVertex, firstLane: full.firstLane, maxTokens: 2048,
    prefix: `${request.head}${marker}${JSON.stringify(plan.changedFacts)}`,
    input: JSON.stringify({ requirements: request.rawRequirements.filter((item) => open.has(item.id)) }),
    accept: (content) => { try { return assessmentsOf(content, open.size).length > 0; } catch { return false; } },
  };
}

export interface ShadowOutcome {
  readonly matched: boolean;
  readonly requirements: number;
  /** Requirements not asked whose full-answer status differs from the stored one: the short question would miss them. */
  readonly unaskedDrift: number;
}

/** Statuses of the asked requirements in the short answer against the full one. */
export function compareShadow(plan: ShadowPlan, fullAnswer: string, shadowAnswer: string, total: number): ShadowOutcome | undefined {
  try {
    const full = new Map(assessmentsOf(fullAnswer, total).map((row) => [row.requirementId, row.status]));
    const short = new Map(assessmentsOf(shadowAnswer, plan.openIds.length).map((row) => [row.requirementId, row.status]));
    const asked = new Set(plan.openIds);
    const matched = plan.openIds.every((id) => (short.get(id) ?? 'unknown') === (full.get(id) ?? 'unknown'));
    const unaskedDrift = [...plan.stored].filter(([id, status]) => !asked.has(id) && (full.get(id) ?? 'unknown') !== status).length;
    return { matched, requirements: plan.openIds.length, unaskedDrift };
  } catch { return undefined; }
}

/** Deterministic sample of pairs: the same pair is in or out every time. */
export function inShadowSample(candidateId: string, vacancyId: string, percent: number): boolean {
  if (percent <= 0) return false;
  return parseInt(createHash('sha256').update(`${candidateId}\0${vacancyId}`).digest('hex').slice(0, 8), 16) % 100 < Math.min(100, percent);
}
