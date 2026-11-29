import { isDateOnlyInstant } from '../../../../shared/interviewDate';
import type { ApplicationView } from '../../applications/applicationsApi';
import type { ResponseRow } from '../responses/model/responseRow';

/** s03b: последнее прошедшее интервью без разбора и сколько ещё откликов ждут кандидата. */
export interface AfterInterview {
  readonly responseId: string;
  readonly company: string;
  /** «12 ноября в 15:00» или «12 ноября», если время не выбрано. */
  readonly when: string;
  /** Остальные отклики, где ход за кандидатом. */
  readonly waiting: number;
  /** «Вектор Банк, ответ на оффер до 14 ноября»; нет других — `null`. */
  readonly nearest: string | null;
}

type RowOf = (
  application: ApplicationView,
) => Pick<ResponseRow, 'id' | 'company' | 'action' | 'yours' | 'urgency' | 'next'>;

function lastPast(application: ApplicationView, now: Date): string | null {
  const past = (application.interviewScheduledAt ?? [])
    .filter((value) => {
      const time = Date.parse(value);
      return Number.isFinite(time) && time <= now.getTime();
    })
    .sort();
  return past.at(-1) ?? null;
}

export function interviewWhenLong(value: string, timeZone?: string): string {
  const date = new Date(value);
  if (isDateOnlyInstant(value)) {
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
  const zone = timeZone ? { timeZone } : {};
  const day = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...zone });
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', ...zone });
  return `${day} в ${time}`;
}

function lowerFirst(text: string): string {
  return text ? text[0].toLowerCase() + text.slice(1) : text;
}

export function afterInterview(
  items: readonly ApplicationView[],
  now: Date,
  rowOf: RowOf,
  timeZone?: string,
): AfterInterview | null {
  const rows = items.map((item) => ({ item, row: rowOf(item) }));
  const debriefs = rows
    .map((entry) => ({ ...entry, at: lastPast(entry.item, now) }))
    .filter((entry) => entry.row.action?.kind === 'debrief' && entry.at !== null)
    .sort((a, b) => (a.at! < b.at! ? 1 : -1));
  const head = debriefs[0];
  if (!head) return null;
  const others = rows
    .filter((entry) => entry.row.id !== head.row.id && entry.row.yours)
    .sort((a, b) => a.row.urgency - b.row.urgency);
  const first = others[0]?.row;
  return {
    responseId: head.row.id,
    company: head.row.company,
    when: interviewWhenLong(head.at!, timeZone),
    waiting: others.length,
    nearest: first ? `${first.company}, ${lowerFirst(first.next)}` : null,
  };
}
