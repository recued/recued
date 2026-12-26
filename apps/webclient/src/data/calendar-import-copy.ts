/** What the calendar import review says about an event's time (2026-12-23: a repeating event's too). */
import { DAY_MS, type CalendarImportDateChange, type CalendarImportRepeat, type CalendarImportTiming } from '@recued/contracts';

/** An all-day event is kept at UTC midnights. A zone this browser does not know is shown in UTC. */
const zoneOf = ({ is_all_day, timezone }: CalendarImportTiming): string => {
  if (is_all_day) return 'UTC';
  try { new Intl.DateTimeFormat(undefined, { timeZone: timezone }); return timezone; } catch { return 'UTC'; }
};
const range = (event: CalendarImportTiming, day: Intl.DateTimeFormatOptions, time: Intl.DateTimeFormatOptions): string => event.is_all_day
  ? `${new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...day }).formatRange(event.start_at, event.end_at - DAY_MS)} · All day`
  : new Intl.DateTimeFormat(undefined, { timeZone: zoneOf(event), ...day, ...time }).formatRange(event.start_at, event.end_at);

const DAY: Intl.DateTimeFormatOptions = { dateStyle: 'medium' };
export const calendarImportWhen = ({ timing, repeat }: { timing: CalendarImportTiming; repeat?: CalendarImportRepeat }): string => {
  const zone = zoneOf(timing);
  const named = timing.is_all_day ? [] : [zone];
  if (!repeat) return [range(timing, DAY, { timeStyle: 'short' }), ...named].join(' · ');
  const { usual, last, count } = repeat;
  const length = Math.round((usual.end_at - usual.start_at) / DAY_MS);
  const clock = new Intl.DateTimeFormat(undefined, { timeZone: zoneOf(usual), timeStyle: 'short' });
  return [...(repeat.on ? [repeat.on] : []),
    usual.is_all_day ? length > 1 ? `${length} days each time` : 'All day' : `${clock.format(usual.start_at)} – ${clock.format(usual.end_at)}`,
    new Intl.DateTimeFormat(undefined, { timeZone: zone, ...DAY }).formatRange(timing.start_at, last.start_at),
    `${count} date${count === 1 ? '' : 's'}`, ...named].join(' · ');
};

/** For a repeating event the file goes on with. */
export const calendarImportGoesOn = ({ last }: CalendarImportRepeat): string =>
  `The file goes on after ${new Intl.DateTimeFormat(undefined, { timeZone: zoneOf(last), ...DAY }).format(last.start_at)}. Import it again later to add more dates.`;

export const calendarImportDateChange = ({ before, after }: CalendarImportDateChange): string => {
  const on = (event: CalendarImportTiming): string => range(event, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }, { hour: 'numeric', minute: '2-digit' });
  if (!before) return `${on(after!)}: added`;
  if (!after) return `${on(before)}: removed`;
  return on(before) === on(after) ? `${on(after)}: other details change` : `${on(before)} moves to ${on(after)}`;
};
