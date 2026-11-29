import { useEffect, useState } from 'react';
import {
  hhSectionsRead,
  type HhResumeEdit,
  type HhResumeSnapshot,
} from '../../../../../shared/hhCandidateSession';
import { CoachApiError } from '../../../coach/apiClient';
import { getHhResumeEdits, HH_EDITS_POLL_MAX, HH_EDITS_POLL_MS } from './hhSessionApi';

/**
 * B678: правки выбранного резюме hh.ru. Просим их, когда у выбранного резюме прочитаны разделы;
 * сбой — сообщение с «Повторить»; отклик можно отправить выбранным резюме как есть.
 */
export interface HhResumeEditsState {
  readonly edits: readonly HhResumeEdit[];
  /** Правки этого выбора ещё считаются. */
  readonly loading: boolean;
  /** B787: запрос правок не удался — сообщение и «Повторить», а не тихо пустой список. */
  readonly failed: boolean;
  /** B787: вакансию сняли (закрыта на hh.ru) — правок не будет, повтор не поможет. */
  readonly closed: boolean;
  readonly retry: () => void;
}

/** Сервер не нашёл вакансию: она снята с площадки. */
const CLOSED_CODES: ReadonlySet<string> = new Set([
  'vacancy_not_found',
  'vacancy_closed',
  'vacancy_gone',
]);
const isClosed = (reason: unknown) =>
  reason instanceof CoachApiError && CLOSED_CODES.has(reason.code);

export function useHhResumeEdits(
  vacancyId: string,
  snapshot: HhResumeSnapshot | null,
): HhResumeEditsState {
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly edits: readonly HhResumeEdit[];
    readonly failed: boolean;
    readonly closed?: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const selected = snapshot?.selected;
  const base =
    selected && hhSectionsRead(selected.sections)
      ? `${vacancyId}:${selected.id}:${snapshot?.readAt ?? ''}`
      : null;
  const key = base ? `${base}:${attempt}` : null;
  useEffect(() => {
    if (!key) return undefined;
    const controller = new AbortController();
    const settle = (edits: readonly HhResumeEdit[], failed: boolean, closed = false) => {
      if (!controller.signal.aborted) setLoaded({ key, edits, failed, closed });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (round: number) => {
      getHhResumeEdits(vacancyId, controller.signal)
        .then((result) => {
          if (!result.pending) return settle(result.edits, false);
          // B787: перевод ещё идёт — спрашиваем снова; не дождались — ошибка с «Повторить».
          if (round + 1 >= HH_EDITS_POLL_MAX) return settle([], true);
          timer = setTimeout(() => ask(round + 1), HH_EDITS_POLL_MS);
          return undefined;
        })
        .catch((reason: unknown) => settle([], true, isClosed(reason)));
    };
    ask(0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [vacancyId, key]);
  const current = loaded !== null && loaded.key === key;
  return {
    edits: current ? loaded.edits : [],
    loading: key !== null && !current,
    failed: current && loaded.failed,
    closed: current && loaded.closed === true,
    retry: () => setAttempt((value) => value + 1),
  };
}
