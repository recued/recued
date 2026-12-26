/** 2026-12-23 — a repeat is counted twice: by Recued for its own calendar, the form's preview and the approval, and by Google
 *  from the rule it is sent. Both must come to the same dates. `expandRRule` reads such a rule as Google does (it was
 *  compared with dateutil on real calendars), so it stands in for Google here. */
import { expect, it } from 'vitest';
import {
  calendarEventOnFirstDate, calendarEventRepeatRule, calendarRepeatDays, DAY_MS, localCalendarRepeatSpans, normalizeCalendarEventRepeat, PURSUIT_DAYS,
  type CalendarEventRepeat,
} from '@recued/contracts';
import { expandRRule } from '../caldav-provider.js';

/** The same numbers each time, so a failure can be run again. */
const dice = (seed: number) => (most: number): number => {
  seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39 | 0;
  return ((seed ^ (seed >>> 12)) >>> 0) % most;
};
const some = <T>(roll: (most: number) => number, values: readonly T[], most: number): T[] =>
  [...new Set(Array.from({ length: 1 + roll(most) }, () => values[roll(values.length)]!))];

const randomRepeat = (roll: (most: number) => number): CalendarEventRepeat => {
  if (roll(3) === 0) return normalizeCalendarEventRepeat({ frequency: 'weekly', days: some(roll, PURSUIT_DAYS, 4), every_weeks: 1 + roll(8) });
  const on = roll(2) ? some(roll, [-1, ...Array.from({ length: 31 }, (_, index) => index + 1)], 3).map(day => ({ day }))
    : some(roll, [-1, 1, 2, 3, 4, 5].flatMap(nth => PURSUIT_DAYS.map(weekday => ({ nth, weekday }))), 3);
  return normalizeCalendarEventRepeat({ frequency: 'monthly', on, every_months: 1 + roll(12) });
};

it('comes to the dates Google reads from its rule, for a thousand repeats', () => {
  let kept = 0;
  for (let seed = 1; seed <= 1_000; seed += 1) {
    const roll = dice(seed), repeat = randomRepeat(roll);
    const start_at = Date.UTC(2026, 0, 1) + roll(1_500) * DAY_MS;
    const event = { is_all_day: true, timezone: 'UTC', ...calendarEventOnFirstDate({ start_at, end_at: start_at + DAY_MS, is_all_day: true, timezone: 'UTC' }, repeat) };
    const until = event.start_at + (400 + roll(3_000)) * DAY_MS;
    const ending = { ...repeat, until_date: new Date(until).toISOString().slice(0, 10) };
    let days: number[];
    // A day such as "the 31st, every 12 months from June" may never come before the end.
    try { days = calendarRepeatDays(ending, event); } catch (error) { expect(String(error)).toMatch(/comes before the repeat end date/u); continue; }
    kept += 1;
    const read = (rule: string) => expandRRule(event.start_at, rule.replace('RRULE:', ''), [], { windowStart: event.start_at, windowEnd: until }).instances;
    const said = JSON.stringify({ seed, ending, first: new Date(event.start_at).toISOString() });
    expect(days, said).toEqual(read(calendarEventRepeatRule(ending, event)));
    // With no end, as far as the reader looks.
    expect(calendarRepeatDays(repeat, event, 5).filter(day => day <= until), said).toEqual(read(calendarEventRepeatRule(repeat, event)).slice(0, 5));
    // Where the Recued calendar can keep it, those are the dates it is kept on.
    let spans: ReturnType<typeof localCalendarRepeatSpans> | undefined;
    try { spans = localCalendarRepeatSpans(ending, event); } catch { /* Too long, or two dates in one week. */ }
    if (spans) expect(spans.map(span => span.start_at), said).toEqual(days);
  }
  expect(kept).toBeGreaterThan(900);
});
