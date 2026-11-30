import { useEffect, useState } from 'react';
import type { PanelView } from '../consultant/panelRoute';
import { retryChunk } from './chunk';
import { keepForReload } from './reopenConsultant';

/** Паузы между повторами; последняя держится, пока окно не откроется. */
export const RETRY_PAUSES_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000];

export interface WaitingOptions {
  readonly label: string;
  /** Что открыть после перезагрузки страницы. */
  readonly view: PanelView;
  readonly reload?: () => void;
}

interface Props extends WaitingOptions {
  readonly chunk: { readonly load: () => Promise<unknown> };
  /** Сколько сбоев уже было: пауза растёт и после повторной отрисовки. */
  readonly attempt: number;
  readonly onRecovered: () => void;
}

/** B812: вместо общей ошибки — видимое ожидание и повтор с паузами. */
export function ChunkWaiting({ chunk, attempt, label, view, reload, onRecovered }: Props) {
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    const step = Math.min(attempt + round, RETRY_PAUSES_MS.length - 1);
    // Новая сборка: сервер отвечает, а прежнего куска нет — помогает только перезагрузка.
    const reloadOnce = () => {
      if (active && keepForReload(view)) (reload ?? (() => window.location.reload()))();
    };
    const timer = window.setTimeout(async () => {
      const recovered = await retryChunk(chunk, reloadOnce);
      if (!active) return;
      if (recovered) onRecovered();
      else setRound((value) => value + 1);
    }, RETRY_PAUSES_MS[step]);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // Вид панели и обработчики берутся на момент шага: новый объект таймер не сбрасывает.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chunk, attempt, round]);
  return (
    <p className="ls-state" role="status">
      {label}
    </p>
  );
}
