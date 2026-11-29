import type { CareerDiaryMeeting } from '../../../../shared/careerDiaryCards';

/** Местное время встречи «2026-12-15T11:00» как дата пояса кандидата. */
function localDate(at: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u.exec(at);
  if (!match) return null;
  const [, y, m, d, h, min] = match.map(Number);
  return new Date(y!, m! - 1, d!, h!, min!);
}

/** s03d: ближайшая будущая встреча плана; будущих нет — `null`, блока нет. */
export function nextMeeting(
  meetings: readonly CareerDiaryMeeting[],
  now: Date,
): CareerDiaryMeeting | null {
  const future = meetings
    .map((meeting) => ({ meeting, date: localDate(meeting.at) }))
    .filter((entry) => entry.date !== null && entry.date.getTime() >= now.getTime())
    .sort((a, b) => a.date!.getTime() - b.date!.getTime());
  return future[0]?.meeting ?? null;
}

/** «15 декабря, 11:00». */
export function meetingWhen(at: string): string {
  const date = localDate(at);
  if (!date) return '';
  const day = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time}`;
}
