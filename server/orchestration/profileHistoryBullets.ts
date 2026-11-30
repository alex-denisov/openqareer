import type { ProfileChangeEntry } from '../data/sqliteProfileChangeLogRepository';
import { isInternalField } from '../domain/profileChangeDiff';

/** Строка макета p10 для добавленной или убранной строки результата места. */
export const RESULT_LINE_LABEL = 'Пример из опыта';

type Item = Record<string, unknown>;

function parsed(value: string): Item | null {
  if (!value.startsWith('{')) return null;
  try {
    return JSON.parse(value) as Item;
  } catch {
    return null;
  }
}

const bulletsOf = (item: Item | null): readonly string[] =>
  Array.isArray(item?.bulletMemoryIds) ? (item.bulletMemoryIds as string[]) : [];

/** Различаются ли видимые поля места, кроме строк результата и служебных ссылок. */
function fieldsDiffer(before: Item, after: Item): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].some(
    (key) =>
      key !== 'id' &&
      key !== 'bulletMemoryIds' &&
      !isInternalField(key) &&
      JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
}

export type EntryView =
  | { readonly kind: 'default' }
  | { readonly kind: 'hidden' }
  | {
      readonly kind: 'resultLine';
      readonly label: string;
      readonly previousText: string;
      readonly appliedText: string;
    };

/**
 * Правка существующего места, где менялись только строки результата или служебные ссылки:
 * строки результата — словами («Пример из опыта»), остальное в истории не показывается.
 * Создание и удаление места, правки видимых полей идут обычной строкой.
 */
export function experienceEntryView(
  entry: ProfileChangeEntry,
  statementOf: (memoryId: string) => string | null,
): EntryView {
  if (entry.section !== 'experience' || entry.kind !== 'value') return { kind: 'default' };
  const before = parsed(entry.previous);
  const after = parsed(entry.applied);
  if (!before || !after || fieldsDiffer(before, after)) return { kind: 'default' };
  const [was, now] = [bulletsOf(before), bulletsOf(after)];
  const words = (ids: readonly string[]) =>
    ids.map(statementOf).filter((text): text is string => Boolean(text?.trim()));
  const removed = words(was.filter((id) => !now.includes(id)));
  const added = words(now.filter((id) => !was.includes(id)));
  if (removed.length === 0 && added.length === 0) return { kind: 'hidden' };
  return {
    kind: 'resultLine',
    label: RESULT_LINE_LABEL,
    previousText: removed.join('; ') || '—',
    appliedText: added.join('; ') || '—',
  };
}
