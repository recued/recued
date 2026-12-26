/** D-343 (the owner's day over Telegram, 2026-11-14) — asked to move a call "to 5 pm today", the
 *  model wrote the Unix ms for 5 pm the NEXT day, the approval read "due_at: 16 Nov 2026, 17:00 UTC",
 *  and the chat said "today". A work tool's `due_at` may now be the day, or the day and time on the
 *  user's clock, converted where the dispatch begins; and the approval shows it on that clock. */
import { describe, expect, it } from 'vitest';
import { isDateOnlyDue, tier1CallDetails } from '@recued/contracts';
import { dueValueLabels, withTurnDates } from '../chat-clock.js';

describe('D-343 — a due date as the user means it', () => {
  it('converts the day and time on the turn\'s clock, and the day alone as a date-only due', () => {
    expect(withTurnDates('work.update', { kind: 'task', id: 't', due_at: '2026-11-15T17:00' }, 'Europe/Dublin'))
      .toEqual({ kind: 'task', id: 't', due_at: Date.parse('2026-11-15T17:00:00Z') });
    expect(withTurnDates('work.create', { kind: 'task', title: 'x', due_at: '2026-07-15T17:00' }, 'Europe/Dublin'))
      .toMatchObject({ due_at: Date.parse('2026-07-15T16:00:00Z') });
    expect(withTurnDates('work.create', { kind: 'task', title: 'x', due_at: '2026-11-15' }, 'America/Los_Angeles'))
      .toMatchObject({ due_at: Date.parse('2026-11-15T00:00:00Z') });
    // Unix ms, anything it cannot read, and other tools, as they came.
    expect(withTurnDates('work.update', { due_at: 1 }, 'UTC')).toEqual({ due_at: 1 });
    expect(withTurnDates('work.update', { due_at: 'tomorrow' }, 'UTC')).toEqual({ due_at: 'tomorrow' });
    expect(withTurnDates('calendar.update', { due_at: '2026-11-15T17:00' }, 'UTC')).toEqual({ due_at: '2026-11-15T17:00' });
  });

  it('⛔ keeps a time a time where it falls on midnight UTC, and the approval says that time', () => {
    // A due at exactly midnight UTC is kept as a whole DAY (`due-day.ts`): 6:00 PM in Chicago on the 23rd was saved, and asked about,
    // as "Thu 24 Dec" (2026-12-24).
    for (const [due_at, zone, said] of [['2026-12-23T18:00', 'America/Chicago', 'Wed 23 Dec, 18:00'], ['2026-12-23T19:00', 'America/New_York', 'Wed 23 Dec, 19:00'],
      ['2026-12-24T09:00', 'Asia/Tokyo', 'Thu 24 Dec, 09:00'], ['2026-12-24T00:00', 'UTC', 'Thu 24 Dec, 00:00']] as const) {
      const read = withTurnDates('work.create', { kind: 'task', title: 'x', due_at }, zone) as { due_at: number };
      expect([due_at, isDateOnlyDue(read.due_at), read.due_at - Date.parse('2026-12-24T00:00:00Z')]).toEqual([due_at, false, 1]);
      expect(dueValueLabels('work.create', read, zone)).toEqual({ due_at: { [String(read.due_at)]: said } });
    }
  });

  it('labels it on the owner\'s clock, under "Due"', () => {
    const at = Date.parse('2026-11-15T17:00:00Z');
    expect(dueValueLabels('work.update', { due_at: at }, 'Europe/Dublin')).toEqual({ due_at: { [String(at)]: 'Sun 15 Nov, 17:00' } });
    expect(dueValueLabels('work.update', { due_at: at }, 'America/New_York')).toEqual({ due_at: { [String(at)]: 'Sun 15 Nov, 12:00' } });
    const day = Date.parse('2026-11-15T00:00:00Z');
    expect(dueValueLabels('work.create', { due_at: day }, 'America/Los_Angeles')).toEqual({ due_at: { [String(day)]: 'Sun 15 Nov' } });
    expect(dueValueLabels('memory.write', { due_at: at }, 'UTC')).toBeUndefined();
    // D-343 (the owner's day audit, 2026-11-15) — a change says what it was: a date-only due, none, or the same.
    expect(dueValueLabels('work.update', { due_at: at }, 'Europe/Dublin', day)).toEqual({ due_at: { [String(at)]: 'Sun 15 Nov → 17:00 that day' } });
    expect(dueValueLabels('work.update', { due_at: at }, 'Europe/Dublin', Date.parse('2026-11-15T09:00:00Z')))
      .toEqual({ due_at: { [String(at)]: 'Sun 15 Nov, 09:00 → 17:00' } });
    expect(dueValueLabels('work.update', { due_at: at }, 'Europe/Dublin', Date.parse('2026-11-14T00:00:00Z')))
      .toEqual({ due_at: { [String(at)]: 'Sat 14 Nov → Sun 15 Nov, 17:00' } });
    expect(dueValueLabels('work.update', { due_at: at }, 'Europe/Dublin', null)).toEqual({ due_at: { [String(at)]: 'no due date → Sun 15 Nov, 17:00' } });
    expect(dueValueLabels('work.update', { due_at: at }, 'Europe/Dublin', at)).toEqual({ due_at: { [String(at)]: 'Sun 15 Nov, 17:00' } });
    // 2026-12-23 — and one taken away, what it was; with none known, contracts' own words say it goes.
    expect(dueValueLabels('work.update', { clear_due_at: true }, 'Europe/Dublin', at)).toEqual({ clear_due_at: { true: 'Sun 15 Nov, 17:00 → no due date' } });
    expect([null, undefined].map((before) => dueValueLabels('work.update', { clear_due_at: true }, 'Europe/Dublin', before))).toEqual([undefined, undefined]);
    expect(dueValueLabels('work.update', { clear_due_at: false }, 'Europe/Dublin', at)).toBeUndefined();
    const shown = tier1CallDetails('work.update', { kind: 'task', id: 't', due_at: at }, { due_at: { [String(at)]: 'Sun 15 Nov, 17:00' } });
    expect(shown.args).toHaveProperty('Due', at);
    expect(shown.args).not.toHaveProperty('due_at');
    expect(shown.labels).toEqual({ Due: { [String(at)]: 'Sun 15 Nov, 17:00' } });
  });
});
