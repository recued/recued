/** Smart Backfill — Phase 5 (revised: time-based catch-up, system-wide window).
 *
 *  No per-cycle missed_due records anywhere. The cloud doesn't track
 *  misses at all. The server's local scheduler runs one check per
 *  enabled schedule per tick: if at least one cron-matched cycle
 *  passed since the last fire AND the wait until the next regular
 *  cycle is longer than `BACKFILL_WINDOW_MIN`, fire one catch-up
 *  now.
 *
 *  ⛔ D-266 OVERTURNS THE PARAGRAPH THAT USED TO STAND HERE. It read
 *  "backfill behaviour is system-wide, not a per-recipe knob — recipe
 *  schemas describe WHAT a recipe does, not HOW the system runs it",
 *  and proposed deriving a catch-up opt-out from `risk_tier` instead
 *  of adding a field. That reasoning holds for the RECIPE and fails
 *  for the SCHEDULE: it is the owner, not the author, who knows
 *  whether a late run is worth having, and the same recipe answers
 *  differently on two schedules. So `missed_policy` hangs off the
 *  SCHEDULE (an owner-written record) and not the recipe — which is
 *  why no recipe-schema field appears anywhere in this change, and
 *  why the original rule is still right about what it was about.
 *
 *  ⛔ THE MISSED-CYCLE COUNT IS NO LONGER AN OBSERVED-CADENCE ESTIMATE.
 *  It used to divide the gap by `prev_run_at → last_run_at`; that pair
 *  SPANS AN OUTAGE (nothing ran in between), so the first judgement
 *  after any real downtime read an outage-width "interval" and called a
 *  month-long gap fresh. It now COUNTS cron-matched occurrences, which
 *  is exact for irregular crons too — see `countOutstandingOccurrences`
 *  for why every arithmetic substitute is not. */

import { DEFAULT_MISSED_SCHEDULE_POLICY, workingDayClosedDates } from '@recued/contracts';
import type { Schedule } from './types.js';
import { isFixedTimeCron, localMinuteAt, nextCronMatch } from './cron-interval.js';

/** System-wide catch-up window in minutes. 30 is the conservative
 *  default — failures of catch-up (skipped catch-up) are silent and
 *  the next regular cycle handles it; spurious catch-ups (double
 *  fires) are visible side effects. Tighter values shift the
 *  trade-off toward freshness, looser toward safety. */
export const BACKFILL_WINDOW_MIN = 30;

/** Minimal shape `shouldCatchUp` needs. Accepts the server-local
 *  `Schedule` directly and the cloud cron's `ScheduleRow` after
 *  string-to-ms conversion of timestamps — same logic, two callers. */
type ScheduleTiming = Pick<Schedule, 'cron_expression' | 'time_zone' | 'skipped_occurrences' | 'pause_until_at'
  | 'working_day_closed_dates' | 'working_day_calendar' | 'recurrence_effective_at'>;
type ScheduleProgress = Pick<Schedule, 'last_run_at' | 'mailbox_sync_skip' | 'pause_until_at' | 'recurrence_effective_at'>;
export type ScheduleForCatchUp = ScheduleTiming & ScheduleProgress;

/** Mailbox skips and pauses advance the cursor independently of actual runs. */
export const scheduleHandledThrough = (schedule: ScheduleProgress): number | null => {
  const pause = schedule.pause_until_at === undefined ? Number.NEGATIVE_INFINITY
    : Math.ceil(schedule.pause_until_at / 60_000) * 60_000 - 60_000;
  const latest = Math.max(schedule.last_run_at ?? Number.NEGATIVE_INFINITY, schedule.mailbox_sync_skip?.at ?? Number.NEGATIVE_INFINITY,
    pause, schedule.recurrence_effective_at ?? Number.NEGATIVE_INFINITY);
  return Number.isFinite(latest) ? latest : null;
};

/** The zone a schedule's cron is read in (D-269): its own `time_zone`,
 *  else the zone declared for the server, else host-local (`undefined`).
 *
 *  ⛔⛔ THE MATCH AND THE MISSED-RUN COUNT MUST READ THE CRON IN THE SAME
 *  ZONE. The tick matched in the schedule's zone while every function in
 *  this file read the cron host-local, so on a UTC host a Hong Kong
 *  `0 7 * * *` ran at 07:00 and again at 15:00 as a "missed-run catch-up",
 *  every day: 15:00 HKT is 07:00 UTC, which this file counted as a cycle
 *  the 07:00 HKT run had not covered. A laptop whose own zone changed did
 *  the same. Every caller that matches or counts a schedule's cron takes
 *  its zone from here.
 *
 *  ⚠ An empty string falls through to the next rung: `Intl` throws a
 *  RangeError on `timeZone: ''`, which would kill the tick rather than
 *  fall back. */
export const scheduleCronZone = (
  schedule: { time_zone?: string },
  serverTimeZone: string | undefined,
): string | undefined => {
  const own = schedule.time_zone;
  if (typeof own === 'string' && own.length > 0) return own;
  return serverTimeZone !== undefined && serverTimeZone.length > 0 ? serverTimeZone : undefined;
};

const skippedMinute = (parts: string[], skipped: readonly number[], at: number, zone?: string): boolean =>
  skipped.includes(at) || (isFixedTimeCron(parts) && skipped.some(time =>
    Math.abs(time - at) < 86_400_000 && localMinuteAt(time, zone) === localMinuteAt(at, zone)));

const pausedMinute = (parts: string[], until: number | undefined, at: number, zone?: string): boolean => {
  if (until === undefined) return false;
  if (at < until) return true;
  if (at - until >= 86_400_000 || !isFixedTimeCron(parts)) return false;
  // Fixed-time cron treats a repeated local minute as one slot. If its
  // first copy fell before resume, the second copy stays skipped too.
  const local = localMinuteAt(at, zone);
  const offsetDrop = localMinuteAt(at - 86_400_000, zone) + 1_440 - local;
  const first = at - offsetDrop * 60_000;
  return offsetDrop > 0 && first < until && localMinuteAt(first, zone) === local;
};

export const isScheduleOccurrenceSkipped = (schedule: ScheduleTiming, at: number, serverTimeZone?: string): boolean => {
  if (schedule.pause_until_at === undefined && !schedule.skipped_occurrences?.length) return false;
  const parts = schedule.cron_expression.trim().split(/\s+/);
  const zone = scheduleCronZone(schedule, serverTimeZone);
  return pausedMinute(parts, schedule.pause_until_at, at, zone)
    || skippedMinute(parts, schedule.skipped_occurrences ?? [], at, zone);
};

/** Find a cron minute on or after `from`, excluding owner skips. For a
 * fixed-time cron, the two copies of a repeated local minute are one slot. */
export function nextScheduleMatch(schedule: ScheduleTiming, from: number, serverTimeZone?: string): number | null {
  const parts = schedule.cron_expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const zone = scheduleCronZone(schedule, serverTimeZone);
  const skipped = schedule.skipped_occurrences ?? [];
  const resume = schedule.pause_until_at === undefined ? from : Math.ceil(schedule.pause_until_at / 60_000) * 60_000;
  const nextAfterEdit = schedule.recurrence_effective_at === undefined ? from : schedule.recurrence_effective_at + 60_000;
  let cursor = Math.max(from, resume, nextAfterEdit);
  const dates = workingDayClosedDates(schedule);
  for (;;) {
    const match = nextCronMatch(parts, cursor, undefined, zone, dates);
    if (match === null) return null;
    if (!pausedMinute(parts, schedule.pause_until_at, match, zone) && !skippedMinute(parts, skipped, match, zone)) return match;
    cursor = match + 60_000;
  }
}

/** Should the scheduler fire a catch-up for this schedule on this
 *  tick? `true` only when (1) the schedule has fired before, (2) at
 *  least one cron-matched minute passed since the last fire, and
 *  (3) the wait until the next regular cycle is longer than
 *  `BACKFILL_WINDOW_MIN`. `serverTimeZone` is the server's declared zone;
 *  the cron is read in `scheduleCronZone`'s answer. */
export function shouldCatchUp(
  schedule: ScheduleForCatchUp,
  now: number,
  serverTimeZone?: string,
): boolean {
  // (1) Never fired — no fires can have been missed; schedule starts
  // fresh on its next regular cycle.
  if (schedule.last_run_at === null) return false;

  const parts = schedule.cron_expression.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const zone = scheduleCronZone(schedule, serverTimeZone);

  // (2) Did at least one cron-matched minute pass between last_run_at
  // and now? `nextCronMatch` returns the current minute when it
  // matches, so step strictly forward by 1 min from the last fire.
  // If the next expected match is still in the future, the regular
  // tick handles it — no catch-up.
  const nextExpected = nextScheduleMatch(schedule, scheduleHandledThrough(schedule)! + 60_000, zone);
  if (nextExpected === null || nextExpected > now) return false;

  // (3) Catch up only when the wait until the next regular cycle is
  // longer than the window. Step forward by 1 min for the same
  // reason — we want strictly future matches.
  const nextFromNow = nextScheduleMatch(schedule, now + 60_000, zone);
  if (nextFromNow === null) return false;
  return (nextFromNow - now) / 60_000 > BACKFILL_WINDOW_MIN;
}

/** Where the DISPLAY count stops. Ninety-nine is chosen so the scan
 *  cost stays bounded for a long outage (a daily cron stops after 99
 *  days of walking, ~36 ms) while covering every outage an owner would
 *  read a number off. Past it the honest rendering is "99+". */
export const DISPLAY_OCCURRENCE_LIMIT = 99;

/** Where the AUDIT count stops — high enough to be exact for any real
 *  outage (10,000 daily occurrences is 27 years).
 *
 *  🔑 IT CAN AFFORD TO BE, AND THE CARD'S LIMIT CANNOT, because of WHEN
 *  each runs. The card's count is recomputed every tick for as long as
 *  the owner has not answered; this one runs ONCE, on the catch-up fire
 *  itself. The scan is bounded by `now` regardless, so this limit is a
 *  rail against a pathological cron rather than a truncation anyone
 *  should meet. */
export const AUDIT_OCCURRENCE_LIMIT = 10_000;

/** How many cron-matched occurrences fall in `(lastRunAt, now]`,
 *  counted only as far as `limit`.
 *
 *  ⛔ THIS REPLACED AN OBSERVED-CADENCE ESTIMATE, AND THE REASON IS A
 *  MEASURED DEFECT, NOT TIDINESS. The old measure divided the gap by
 *  `last_run_at - prev_run_at` — and after a real outage that PAIR
 *  SPANS THE OUTAGE, because nothing ran in between. A daily schedule
 *  down thirty days and then run once recorded a THIRTY-ONE DAY
 *  "interval", so the next judgement read a 34-day gap as well under
 *  one cycle and called it fresh. For `'ask'` that is the wrong
 *  direction in kind: a run the owner asked to be consulted about fires
 *  silently.
 *
 *  🔑 COUNTING OCCURRENCES IS EXACT WHERE EVERY ARITHMETIC SHORTCUT IS
 *  NOT, and the weekday case is the proof. `cronIntervalMs` — the
 *  obvious substitute — returns the MINIMUM spacing, so `0 8 * * 1-5`
 *  reads one day and a Friday-to-Monday gap scores two missed cycles
 *  that never existed. Driven: this returns 1 (catch it up), and 2 only
 *  once a genuine second weekday has passed.
 *
 *  ⚠ THE `limit` IS LOAD-BEARING, NOT A GUARD. The scan walks the
 *  window a minute at a time (`nextCronMatch` resumes from each match,
 *  so the whole loop is ONE linear pass), which means cost tracks the
 *  WINDOW, not the number of matches: a daily cron down a year is
 *  ~525k steps ≈ 135 ms. Stopping at the smallest count that answers
 *  the question is what keeps that off the tick — the decision needs
 *  only "is there a second one?" and passes 2, measured at ≤ 16 ms for
 *  the worst cadence (monthly). Callers that want a number for display
 *  pass a larger limit and must render `capped` as "N+", never as N.
 *
 *  `timeZone` is the zone the cron is read in — a schedule's comes from
 *  `scheduleCronZone`. Absent ⇒ host-local. */
export function countOutstandingOccurrences(
  cronExpression: string,
  lastRunAt: number,
  now: number,
  limit: number,
  timeZone?: string,
  skipped: readonly number[] = [],
  pauseUntil?: number,
  closedDates?: readonly string[],
): { count: number; capped: boolean } {
  const { count, capped } = scanOutstandingOccurrences(
    cronExpression, lastRunAt, now, limit, timeZone, skipped, pauseUntil, closedDates);
  return { count, capped };
}

/** That count, with the last occurrence it reached. */
function scanOutstandingOccurrences(
  cronExpression: string,
  lastRunAt: number,
  now: number,
  limit: number,
  timeZone?: string,
  skipped: readonly number[] = [],
  pauseUntil?: number,
  closedDates?: readonly string[],
): { count: number; capped: boolean; last?: number } {
  const parts = cronExpression.trim().split(/\s+/);
  if (parts.length !== 5 || limit <= 0) return { count: 0, capped: false };
  let count = 0;
  let last: number | undefined;
  let at = lastRunAt;
  for (;;) {
    // Step strictly forward: `nextCronMatch` returns the current minute
    // when it matches, so starting at `at` would count it again.
    const match = nextCronMatch(parts, at + 60_000, undefined, timeZone, closedDates);
    if (match === null || match > now) return { count, capped: false, last };
    at = match;
    if (pausedMinute(parts, pauseUntil, match, timeZone) || skippedMinute(parts, skipped, match, timeZone)) continue;
    count += 1;
    last = match;
    if (count >= limit) return { count, capped: true, last };
  }
}

/** Missed cycles BEYOND the single catch-up on offer — the number the
 *  audit row and the missed-run card show.
 *
 *  ⚠ `'unknown'` now means "the cron could not be read", NOT "no
 *  `prev_run_at` to sample yet". The measure no longer samples anything:
 *  a schedule that has run exactly once reports a real count from its
 *  first run onward, where the old one reported `'unknown'` for the
 *  whole of its first catch-up.
 *
 *  ⚠ `capped` is dropped here because this scans to
 *  `AUDIT_OCCURRENCE_LIMIT`, which no real outage reaches — the audit
 *  row gets an exact number. A caller that needs the CHEAP bounded scan
 *  (the missed-run card, recomputed every tick) must call
 *  `countOutstandingOccurrences` itself and render its `capped` as
 *  "N+". */
export function countMissedCycles(
  schedule: ScheduleForCatchUp,
  now: number,
  serverTimeZone?: string,
): number | 'unknown' {
  const missed = scanMissedCycles(schedule, now, serverTimeZone);
  return missed === null ? 'unknown' : Math.max(0, missed.count - 1);
}

/** Every occurrence the schedule missed; null when that cannot be read. */
function scanMissedCycles(schedule: ScheduleForCatchUp, now: number, serverTimeZone?: string):
{ count: number; capped: boolean; last?: number } | null {
  const last = scheduleHandledThrough(schedule);
  if (last === null || schedule.cron_expression.trim().split(/\s+/).length !== 5) return null;
  return scanOutstandingOccurrences(
    schedule.cron_expression, last, now, AUDIT_OCCURRENCE_LIMIT,
    scheduleCronZone(schedule, serverTimeZone), schedule.skipped_occurrences, schedule.pause_until_at,
    workingDayClosedDates(schedule),
  );
}

/** Build the audit metadata payload that rides on a catch-up fire's
 *  AuditEntry. The webclient renderer surfaces these fields so
 *  operators see the missed count + the prior last_run_at without
 *  scanning two rows. */
export interface BackfillMetadata {
  missed_cycles: number | 'unknown';
  /** The `last_run_at` value the schedule had BEFORE this catch-up
   *  bumped it. Lets operators see the actual outage window without
   *  computing it from two rows. */
  last_run_at_before: number;
  /** When this run was due: the last occurrence that was missed. A step
   *  that keeps a weekly rhythm counts from it, for this run stands in
   *  for that one, however late it starts. Absent when nothing says. */
  due_at?: number;
}

export function buildBackfillMetadata(
  schedule: ScheduleForCatchUp,
  now: number,
  serverTimeZone?: string,
): BackfillMetadata {
  const missed = scanMissedCycles(schedule, now, serverTimeZone);
  return {
    missed_cycles: missed === null ? 'unknown' : Math.max(0, missed.count - 1),
    last_run_at_before: schedule.last_run_at!,
    ...(missed?.last !== undefined && !missed.capped ? { due_at: missed.last } : {}),
  };
}

// ────────────────────────────────────────────────────────────────
// D-266 — owner-declared missed-schedule policy
// ────────────────────────────────────────────────────────────────

/** Is a SECOND cron-matched occurrence outstanding — i.e. more than the
 *  one a catch-up would fire?
 *
 *  This is the STALENESS bound, and it is a genuinely different question
 *  from `BACKFILL_WINDOW_MIN` above, which is a NEXT-OCCURRENCE-
 *  PROXIMITY bound ("don't catch up when the regular cycle is
 *  imminent"). The proximity bound was never wrong; it just never
 *  bounded staleness, and the two only diverge once the gap exceeds
 *  roughly one interval. Both must pass.
 *
 *  🔑 TWO is the whole threshold, and it is not a tunable pretending to
 *  be one. "Exactly one occurrence outstanding" is the case every
 *  policy agrees to fire — hourly twenty minutes late, daily a day
 *  late, a weekday cron on the Monday after a weekend. A second
 *  outstanding occurrence is the first moment the schedule is
 *  measurably behind rather than merely late. Allowing N would mean
 *  counting past 2, which is what makes the scan expensive. */
const isStale = (
  cronExpression: string,
  lastRunAt: number,
  now: number,
  timeZone: string | undefined,
  skipped?: readonly number[],
  pauseUntil?: number,
  closedDates?: readonly string[],
): boolean => countOutstandingOccurrences(cronExpression, lastRunAt, now, 2, timeZone, skipped, pauseUntil, closedDates).count >= 2;

/** What the scheduler should do about this schedule's missed cycle.
 *
 *   - `'none'` — nothing is owed. Either nothing was missed, or the
 *     next regular cycle is close enough to serve as the catch-up.
 *   - `'fire'` — dispatch one catch-up now (today's behaviour).
 *   - `'skip'` — do not run it; record that it was skipped.
 *   - `'ask'`  — decide nothing; leave the miss pending and put it in
 *     front of the owner. */
export type MissedAction = 'none' | 'fire' | 'skip' | 'ask';

export type ScheduleForMissedAction =
  ScheduleForCatchUp
  & Pick<Schedule, 'prev_run_at' | 'missed_policy' | 'missed_answer'>;

/** Resolve the owner's policy against the two measures that already
 *  ship. This is the ONE place the four policies branch.
 *
 *  ⚠ `countMissedCycles` returns `'unknown'` when there is no
 *  `prev_run_at` to sample a cadence from — the first catch-up after
 *  a schedule is created. Unknown is read as NOT STALE, deliberately:
 *  it preserves pre-D-266 behaviour for a brand-new schedule, and the
 *  alternative (treat unmeasurable as suspect) would ask the owner a
 *  question on the first miss of every schedule they ever write,
 *  which is exactly the fatigue that makes `'ask'` the first option
 *  anyone switches off. */
export function resolveMissedAction(
  schedule: ScheduleForMissedAction,
  now: number,
  serverTimeZone?: string,
): MissedAction {
  // The proximity bound gates everything: when it says no, no cycle is
  // outstanding (or the regular tick is about to cover it), and there
  // is nothing for any policy to decide.
  if (!shouldCatchUp(schedule, now, serverTimeZone)) return 'none';

  // An explicit answer outranks the standing policy — the owner is
  // deciding this occurrence, which is the whole point of `'ask'`. It is
  // live only while it post-dates the last run: any later run moves
  // `last_run_at` past it and spends it.
  //
  // ⛔ BOTH VERDICTS ARE TERMINAL HERE. `'skip'` returning `'none'` is
  // what stops the question coming back: a skip deliberately moves no
  // timestamp, so without reading the answer the miss is still
  // outstanding on the next tick and the ask the owner just answered is
  // raised again, forever.
  const answered = schedule.missed_answer;
  const handledThrough = scheduleHandledThrough(schedule)!;
  if (
    answered !== undefined
    && schedule.last_run_at !== null
    && answered.at > Math.max(schedule.last_run_at, schedule.pause_until_at ?? schedule.last_run_at)
  ) return answered.answer === 'run' ? 'fire' : 'none';

  const policy = schedule.missed_policy ?? DEFAULT_MISSED_SCHEDULE_POLICY;
  if (policy === 'catch_up') return 'fire';
  if (policy === 'skip') return 'skip';

  // `shouldCatchUp` above already returned false for a null `last_run_at`
  // (a schedule that never fired can have missed nothing), so this is a
  // number by the time we reach it — narrowed rather than asserted.
  const stale = isStale(schedule.cron_expression, handledThrough, now,
    scheduleCronZone(schedule, serverTimeZone), schedule.skipped_occurrences, schedule.pause_until_at, workingDayClosedDates(schedule));

  // `'ask'` gets its trigger for free: a fresh miss is not a question,
  // a stale one is. Without this the strongest option would fire a
  // prompt every time a laptop lid closed over a single cycle.
  if (policy === 'ask') return stale ? 'ask' : 'fire';

  return stale ? 'skip' : 'fire';
}

/** One line of the wake card: a dish with at least one schedule waiting
 *  on the owner.
 *
 *  ⛔ KEYED BY DISH, NOT BY SCHEDULE, AND THAT DECIDES HOW MANY RUNS
 *  HAPPEN. D-266: "one run per recipe, but the count stays visible" —
 *  a brief supersedes a brief. D-319 made the unit the dish: two dishes of
 *  one recipe run with different settings, so each is its own brief. Two
 *  schedules of one dish that both missed produce ONE entry and, on `run`,
 *  ONE fire; the others are recorded skipped. `schedule_ids` therefore
 *  carries all of them, and `run_schedule_id` names the single one that
 *  would actually fire. */
export interface MissedRunEntry {
  recipe_id: string;
  /** D-319 — the dish these schedules belong to. Absent for rows written
   *  before D-319, which group by recipe. */
  dish_id?: string;
  /** Every schedule of this dish currently waiting on an answer,
   *  most-recently-run first. */
  schedule_ids: string[];
  /** The one that fires on `run` — the most recent, since only the
   *  latest cycle is worth running. */
  run_schedule_id: string;
  /** Full cycles missed beyond the single catch-up on offer; the
   *  largest across this dish's waiting schedules. `'unknown'` only
   *  when the cron cannot be read. NOT the number of runs offered — it
   *  is the record of the outage, and the only place the owner learns
   *  the machine was off for three days. */
  missed_cycles: number | 'unknown';
  /** The count stopped at `DISPLAY_OCCURRENCE_LIMIT` — the real figure
   *  is at least this, and a renderer MUST show "N+" rather than N.
   *
   *  ⛔ REACHED IN PRACTICE, not a theoretical edge: an hourly schedule
   *  down four days passes 99 occurrences, and every schedule on this
   *  card is hourly-or-rarer by construction (the proximity bound keeps
   *  frequent crons out entirely). Without this flag the card would
   *  state a precise "missed 99" for an outage of any length above it. */
  missed_cycles_capped: boolean;
  /** When `run_schedule_id` last actually ran. */
  last_run_at: number;
}

/** Everything the one-per-wake card needs, recomputed from live
 *  schedule rows.
 *
 *  🔑 THIS IS A READ, NOT A DURABLE ASK. The set of outstanding misses
 *  is fully re-derivable from `last_run_at` + the cron + the clock, so
 *  storing it would buy nothing and cost the usual: a row that can
 *  disagree with the world, an answer that clears a still-true
 *  finding, an expiry nobody tends. Nothing here persists; the card is
 *  gone the moment the underlying schedules stop qualifying. */
export interface MissedRunReport {
  /** Start of the outage window — the OLDEST `last_run_at` among the
   *  waiting entries. Null when there are none. */
  outage_from: number | null;
  /** The clock this report was computed against. */
  outage_to: number;
  entries: MissedRunEntry[];
}

export function buildMissedRunReport(
  schedules: readonly (Schedule & { enabled: boolean })[],
  now: number,
  serverTimeZone?: string,
): MissedRunReport {
  // D-319 — one line per DISH: two dishes of one recipe run independently,
  // so each catches up on its own. A brief supersedes a brief within a dish.
  const byDish = new Map<string, Schedule[]>();
  for (const schedule of schedules) {
    if (!schedule.enabled) continue;
    if (resolveMissedAction(schedule, now, serverTimeZone) !== 'ask') continue;
    const key = JSON.stringify([schedule.recipe_id, schedule.dish_id ?? null]);
    const bucket = byDish.get(key);
    if (bucket) bucket.push(schedule);
    else byDish.set(key, [schedule]);
  }

  const entries: MissedRunEntry[] = [];
  for (const group of byDish.values()) {
    const { recipe_id, dish_id } = group[0]!;
    // Most recent first — the head is the cycle worth running.
    group.sort((a, b) => (b.last_run_at ?? 0) - (a.last_run_at ?? 0));
    let missed: number | 'unknown' = 'unknown';
    let capped = false;
    for (const schedule of group) {
      if (schedule.last_run_at === null) continue;
      const scan = countOutstandingOccurrences(
        schedule.cron_expression, scheduleHandledThrough(schedule)!, now, DISPLAY_OCCURRENCE_LIMIT,
        scheduleCronZone(schedule, serverTimeZone), schedule.skipped_occurrences, schedule.pause_until_at,
        workingDayClosedDates(schedule),
      );
      const count = Math.max(0, scan.count - 1);
      if (missed === 'unknown' || count > missed) {
        missed = count;
        capped = scan.capped;
      }
    }
    entries.push({
      recipe_id,
      ...(dish_id !== undefined ? { dish_id } : {}),
      schedule_ids: group.map((s) => s.schedule_id),
      run_schedule_id: group[0]!.schedule_id,
      missed_cycles: missed,
      missed_cycles_capped: capped,
      last_run_at: group[0]!.last_run_at!,
    });
  }

  // Longest-waiting first: the outage reads top-down.
  entries.sort((a, b) => a.last_run_at - b.last_run_at);
  return {
    outage_from: entries.length === 0 ? null : entries[0]!.last_run_at,
    outage_to: now,
    entries,
  };
}
