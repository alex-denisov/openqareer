import type { ConversationSpec, EvalScenario } from './types';

/** Смоук: первая беседа каждого сценария плюс вторая из «резюме» (правка), всего 6. */
export function smokeSet(all: readonly ConversationSpec[]): ConversationSpec[] {
  const seen = new Set<EvalScenario>();
  const picked: ConversationSpec[] = [];
  for (const spec of all) {
    if (!seen.has(spec.scenario)) {
      seen.add(spec.scenario);
      picked.push(spec);
    }
  }
  const extra = all.find((spec) => spec.scenario === 'resume-edit' && !picked.includes(spec));
  return extra ? [...picked, extra] : picked;
}
