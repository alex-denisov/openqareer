import { describe, expect, it } from 'vitest';
import { meetingWhen, nextMeeting } from './workingModel';

const now = new Date(2026, 11, 12, 9, 0);

describe('nextMeeting (s03d)', () => {
  it('ближайшая будущая встреча; прошедшие не показываются', () => {
    const meetings = [
      { id: 'a', what: 'Прошла', at: '2026-12-10T10:00' },
      { id: 'b', what: 'Позже', at: '2026-12-20T10:00' },
      { id: 'c', what: 'Один на один', at: '2026-12-15T11:00' },
    ];
    expect(nextMeeting(meetings, now)?.id).toBe('c');
  });

  it('будущих нет — null', () => {
    expect(nextMeeting([{ id: 'a', what: 'x', at: '2026-12-01T10:00' }], now)).toBeNull();
    expect(nextMeeting([], now)).toBeNull();
  });

  it('«15 декабря, 11:00»', () => {
    expect(meetingWhen('2026-12-15T11:00')).toBe('15 декабря, 11:00');
  });
});
