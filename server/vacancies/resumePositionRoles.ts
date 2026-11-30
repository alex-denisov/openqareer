import type { NamedRole } from '../../shared/roleProposals';
import { careerRoleRowKey } from './careerRoleKey';

/** Меньше двух названий — выбирать не из чего. */
const FORK_MIN = 2;
const RESUME_ROLES_MAX = 5;
const REASON = 'Вы работали в этой роли';

interface Place {
  readonly title?: string;
  readonly chronologyMemoryId?: string;
}

/**
 * B811: названия ролей даёт модель, а без неё (бесплатный тариф, отказ провайдера)
 * развилки не было даже при нескольких должностях в резюме. Тогда роли — сами
 * должности кандидата, свежие первыми, каждая с опорой на своё место работы.
 */
export function withResumeRoles(
  named: readonly NamedRole[],
  experience: readonly Place[],
): readonly NamedRole[] {
  if (named.length >= FORK_MIN) return named;
  const keyOf = (title: string) => careerRoleRowKey(title) ?? title.toLocaleLowerCase('ru');
  const taken = new Set(named.map((role) => keyOf(role.title.trim())));
  const added = experience.flatMap<NamedRole>((place) => {
    const title = place.title?.trim();
    const memoryId = place.chronologyMemoryId;
    if (!title || !memoryId) return [];
    const key = keyOf(title);
    if (taken.has(key)) return [];
    taken.add(key);
    const ref = memoryId.startsWith('memory:') ? memoryId : `memory:${memoryId}`;
    return [{ title, reason: REASON, evidenceRefs: [ref] }];
  });
  return added.length ? [...named, ...added.slice(0, RESUME_ROLES_MAX)] : named;
}
