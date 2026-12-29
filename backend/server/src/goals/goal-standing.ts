/** D-419 §5.2 — where a goal stands: on track, behind, reached or over. The server's arithmetic, from its complete
 *  readings, its target and its date, as a pursuit's pace is (`pursuitPace`). ⛔ Never the AI's, and never from a read
 *  that failed or was incomplete. */

import { assetDateAt, calendarDayMs, zonedWallClockToEpochMs, type Goal, type GoalReading, type GoalStanding, type GoalTarget } from '@recued/contracts';

const DAY = 86_400_000;
/** The least and the most days before a pace says anything: a tenth of the goal's time, within these. */
const EARLY_MIN_DAYS = 1;
const EARLY_MAX_DAYS = 14;

/** Whether a value is at its target, or past it. */
export const goalTargetMet = (target: GoalTarget, value: number): boolean =>
  target.way === 'down' ? value <= target.value : value >= target.value;

/** The owner's day `at` falls on, as the UTC midnight of its date: days of theirs apart are whole days here. */
const dayOf = (at: number, timeZone: string): number => calendarDayMs(assetDateAt(at, timeZone))!;

/** Whether a goal keeps still at a moment (`goalQuiet`). */
export type GoalStill = (at: number) => boolean;
const NEVER: GoalStill = () => false;
/** The day a goal counts a moment to (§5.5): its owner's, which goes on through the night after it until the goal's morning.
 *  Quiet hours that begin in the evening leave that evening to its own day. */
export const goalDayOf = (at: number, timeZone: string, quiet: GoalStill): string => {
  const today = assetDateAt(at, timeZone); const midnight = zonedWallClockToEpochMs(today, timeZone) ?? at;
  return at - midnight < DAY / 2 && quiet(midnight) && quiet(at) ? assetDateAt(midnight - 1, timeZone) : today;
};

/** The owner's days left to reach it, today counted; 0 once its date has passed. */
export const goalDaysLeft = (targetOn: string, now: number, timeZone: string): number =>
  Math.max(0, Math.round((calendarDayMs(targetOn)! - dayOf(now, timeZone)) / DAY) + 1);

const hundredths = (value: number): number => Math.round(value * 100) / 100;

/** An even pace from the first complete reading to `to`, and what the last one is against it. `to`: its target, or how near it
 *  can still come (`goal-reach.ts`). */
export const goalPace = ({ target, target_on }: Pick<Goal, 'target' | 'target_on'>, { from, now }: Required<Pick<GoalStanding, 'from' | 'now'>>, to: number, timeZone: string, quiet: GoalStill = NEVER,
): Pick<GoalStanding, 'expected'> & { readonly kind: 'early' | 'on_track' | 'behind' } => {
  const start = dayOf(from.at, timeZone);
  const length = Math.round((calendarDayMs(target_on)! - start) / DAY);
  // Set on its last day, or later than it: no pace fits in what is left.
  if (length <= 0) return { kind: 'early' };
  const even = (days: number): number => from.value + (to - from.value) * Math.min(1, Math.max(0, days) / length);
  // Judged on the day it was read: a number last read a week ago says where it stood then, not today. That day was not
  // over, so it is held to what the days before it had to bring.
  // ⛔ `expected` is that same figure. While it was today's, "On track" stood over a number worse than the pace beside it.
  // ⛔ LIVE, 2026-12-26: a run that had nothing to do with it ended at 2:34, so its number was read then, and held to all that
  // the day before had to bring. It fell behind in the night, and a turn worked at 2:42.
  const days = Math.round((calendarDayMs(goalDayOf(now.at, timeZone, quiet))! - start) / DAY);
  const needed = even(days - 1); const expected = hundredths(needed);
  if (days < Math.min(EARLY_MAX_DAYS, Math.max(EARLY_MIN_DAYS, Math.ceil(length / 10)))) return { expected, kind: 'early' };
  return { expected, kind: (target.way === 'down' ? now.value > needed + 1e-9 : now.value < needed - 1e-9) ? 'behind' : 'on_track' };
};

/** Where it stands. `readings` in any order; only the complete ones since what it is measured by, its target or its
 *  date last changed (`paced_from`) count, since an older one was read against something else. */
export const goalStanding = (
  goal: Pick<Goal, 'number' | 'target' | 'target_on' | 'paced_from' | 'started_at'>,
  readings: readonly GoalReading[], now: number, timeZone: string, quiet?: GoalStill,
): GoalStanding => {
  const days_left = goalDaysLeft(goal.target_on, now, timeZone);
  const since = goal.paced_from ?? goal.started_at ?? 0;
  const read = readings.filter((reading): reading is Extract<GoalReading, { state: 'read' }> => reading.state === 'read' && reading.at >= since)
    .sort((a, b) => a.at - b.at);
  const from = read[0]; const last = read.at(-1);
  if (from === undefined || last === undefined) return { kind: days_left === 0 ? 'over' : 'unread', days_left };
  const base = {
    now: { value: last.value, ...(last.unit !== undefined ? { unit: last.unit } : {}), ...(last.not_counted !== undefined ? { not_counted: last.not_counted } : {}), at: last.at },
    from: { value: from.value, at: from.at }, days_left,
  };
  if (goalTargetMet(goal.target, last.value)) return { ...base, kind: 'reached' };
  if (days_left === 0) return { ...base, kind: 'over' };
  if (goal.number.kind === 'owner' && goal.number.answer === 'yes_no') return { ...base, kind: 'open' };
  return { ...base, ...goalPace(goal, base, goal.target.value, timeZone, quiet) };
};
