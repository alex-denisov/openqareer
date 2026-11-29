import type { ResidenceOrigin, ResumeCandidateInput } from './resumeDraft';

const RANK: Readonly<Record<ResidenceOrigin['kind'], number>> = {
  linkedin: 1,
  hh: 2,
  candidate_entered: 3,
};

function originOf(platform: string | undefined, at: string): ResidenceOrigin | undefined {
  return platform === 'hh' || platform === 'linkedin' ? { kind: platform, at } : undefined;
}

/**
 * B641 (решение владельца 29.11): город проживания при импорте. Город, введённый кандидатом,
 * импорт не трогает; город из hh.ru (area резюме) сильнее LinkedIn location; импорт без
 * города оставляет прежний. Возвращает новый кандидатский блок черновика.
 */
export function importedResidence(
  previous: ResumeCandidateInput | undefined,
  next: ResumeCandidateInput,
  platform: string | undefined,
  at: string,
): ResumeCandidateInput {
  const kept = previous?.contact?.location?.trim();
  const incoming = next.contact?.location?.trim();
  const origin = originOf(platform, at);
  const keptRank = previous?.locationOrigin ? RANK[previous.locationOrigin.kind] : 0;
  const incomingRank = origin ? RANK[origin.kind] : 0;
  const keep = Boolean(kept) && (!incoming || keptRank > incomingRank);
  if (keep) {
    const { locationOrigin: _dropped, ...rest } = next;
    return {
      ...rest,
      contact: { ...next.contact, location: kept },
      ...(previous?.locationOrigin ? { locationOrigin: previous.locationOrigin } : {}),
    };
  }
  const { locationOrigin: _dropped, ...rest } = next;
  return incoming && origin ? { ...rest, locationOrigin: origin } : rest;
}
