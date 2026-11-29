/**
 * B786 (k06): кандидат просит поправить формулировку опыта, а новых фактов для места нет. Консультант
 * переписывает первую строку места: «Было» — строка из резюме, «Станет» — новая формулировка той же
 * строки. Модель видит только её: другие факты о месте строку не подменяют (приёмка 29.11), а числа,
 * проценты и названия берутся только из неё.
 */
import type { VariantWish } from '../../shared/textVariants';
import {
  buildFactRewriteRequest,
  type FactRewriteProposal,
  type RewriteFact,
  type RewriteMemory,
} from './experienceFactRewrite';
import type { FactRewriteVariantRequest } from './factRewriteVariant';
import type { ResumeDraft } from './resumeDraft';
import { wishInstruction } from './textVariants';

export interface RewordTarget {
  readonly experienceId: string;
  /** Строка из резюме, которую заменит правка. */
  readonly memoryId: string;
  readonly current: string;
  readonly place: FactRewriteVariantRequest['place'];
  /** Только сама строка: из неё берутся числа и названия. */
  readonly facts: readonly RewriteFact[];
}

interface SensitiveMemory extends RewriteMemory {
  readonly sensitive?: boolean;
}

/** Первая строка места; `null` — места или строк в нём нет. */
export function rewordTarget(
  draft: ResumeDraft,
  memory: readonly SensitiveMemory[],
  experienceId: string,
): RewordTarget | null {
  const entry = draft.experience.find((item) => item.id === experienceId);
  if (!entry) return null;
  const statements = new Map(memory.map((item) => [item.id, item]));
  const line = entry.bulletMemoryIds
    .map((id) => statements.get(id))
    .find((item) => item && item.sensitive !== true && item.statement.trim());
  if (!line) return null;
  const place = buildFactRewriteRequest(draft, memory).places.find(
    (item) => item.experienceId === experienceId,
  );
  if (!place) return null;
  const { employer, title, period, language } = place;
  return {
    experienceId,
    memoryId: line.id,
    current: line.statement,
    place: { employer, title, period, language },
    facts: [{ id: line.id, domain: line.domain, statement: line.statement }],
  };
}

/** Вход модели: та же ступень, что пишет «Другой вариант» пункта. */
export function rewordRequest(
  target: RewordTarget,
  avoid: readonly string[] = [],
  wish: VariantWish = { chips: [], text: '' },
): FactRewriteVariantRequest {
  return {
    place: target.place,
    facts: target.facts,
    current: target.current,
    avoid: [target.current, ...avoid],
    wish: wishInstruction(wish),
  };
}

/** Предложение из одной строки, которая встанет на место прежней. */
export function rewordProposal(
  target: RewordTarget,
  text: string,
  id: string,
): FactRewriteProposal {
  const sourceFactIds = target.facts.map((fact) => fact.id);
  return {
    id,
    places: [
      {
        experienceId: target.experienceId,
        bullets: [{ text, sourceFactIds, replacesMemoryId: target.memoryId }],
      },
    ],
    leftOutFactIds: [],
    sourceFactIds,
  };
}
