import type { CandidateSnapshot } from '../data/candidateStore';
import type { WorkplaceSkills } from '../domain/manualApplyQuestions';

/** Места работы профиля с текстами описания и пунктов: по ним считаются годы опыта (B641). */
export function profileWorkplaces(
  snapshot: Pick<CandidateSnapshot, 'memory' | 'resume'>,
): readonly WorkplaceSkills[] {
  const statements = new Map(snapshot.memory.map((item) => [item.id, item.statement]));
  const textOf = (id: string | undefined): readonly string[] => {
    const text = id ? statements.get(id) : undefined;
    return text ? [text] : [];
  };
  return (snapshot.resume?.draft.experience ?? []).map((place) => ({
    ...(place.startDate ? { startDate: place.startDate } : {}),
    ...(place.endDate ? { endDate: place.endDate } : {}),
    current: place.current,
    ...(place.skills ? { skills: place.skills } : {}),
    ...(place.title ? { title: place.title } : {}),
    ...(place.teamSize ? { teamSize: place.teamSize } : {}),
    texts: [textOf(place.descriptionMemoryId), ...place.bulletMemoryIds.map(textOf)].flat(),
  }));
}
