/**
 * B702 (прод 30.11): чтение снятых записей подборки (`closedSelection`) шло на веб-потоке и, в
 * зависимости от того, что вытеснено из кэша страниц, занимало от 40 мс до 2,7 с — самая частая
 * стоянка цикла >1 с за сутки (72 из 163). Чтение идёт вне цикла, ответ живёт окно: сверка живости
 * снимает по 25 записей в минуту, поэтому минута устаревания строку подборки не меняет заметно.
 */
export interface ClosedSelectionMemoOptions {
  readonly ttlMs: number;
  readonly now?: () => number;
}

export const CLOSED_SELECTION_TTL_MS = 60_000;

export function memoizeClosedSelection(
  read: () => Promise<ReadonlySet<string>>,
  { ttlMs, now = Date.now }: ClosedSelectionMemoOptions,
): () => Promise<ReadonlySet<string>> {
  let known: { readonly ids: ReadonlySet<string>; readonly at: number } | undefined;
  let pending: Promise<ReadonlySet<string>> | undefined;

  const refresh = async (): Promise<ReadonlySet<string>> => {
    // Отказ чтения уходит вызывающему, как у прежнего синхронного чтения, и не запоминается.
    try {
      const ids = await read();
      known = { ids, at: now() };
      return ids;
    } finally {
      pending = undefined;
    }
  };

  return () => {
    if (known && now() - known.at < ttlMs) return Promise.resolve(known.ids);
    pending ??= refresh();
    return pending;
  };
}
