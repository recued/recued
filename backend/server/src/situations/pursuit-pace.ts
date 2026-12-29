/** D-342 §42 (2026-12-07; the owner: "if the model is seeing enough of context: a two hour out of 30 hour piano practice
 *  with 10 more days to Xmas, it is logical to push more right?") — where a pursuit offered a step this morning stands
 *  against a number to reach by a day. Worked out when read and never stored, as `progress_since` is (§22).
 *
 *  - **Which pursuits:** one with a target that adds up (§29; D-343 §10.35: a race or an exam has none and is reached on
 *    its day), a number and what it counts in its progress's unit, a target date still to come, and progress below the
 *    target; never a body goal (D-339 has its own pace) or a milestone (§39). The read asks only for a pursuit it offers
 *    a step, so a pace never invites a line on a pursuit not due (§32).
 *    2026-12-11 (§56): its progress read in the target's measure (minutes against hours, "kilometres" against "km"), and
 *    a best's way read from its first progress on file ({@link pursuitTargetStanding}). A best is not judged: its page
 *    gives what is left and the days left, and the morning none (`unjudged`).
 *  - **The numbers:** what is left, the days left on the owner's clock, what they need a day (two weeks or fewer left) or
 *    a week, and the pace the owner's own numbers show: from the latest number on or before four weeks ago (else the
 *    first on file) to the latest.
 *  - **The state:** on track, behind (what is needed at most twice the pace so far), far behind (more than twice, none so
 *    far included), unknown (no pace to judge from), or not current (the number on file over two weeks old, with a session
 *    since: it has not kept up, so no numbers are given).
 *  - Nothing here works progress out (D-342 rulings 3 and 12): the pace reads the owner's numbers, which stay theirs.
 *  - {@link createPursuitPaceOffers} — on a far-behind pursuit the host offers a smaller goal or a later date: once for
 *    each target and date, its first morning far behind with them, held through the run that took it (2026-12-11, D-342
 *    §55: was again each week). The morning's run keeps no memory of what it said (D-340 §8), so the count is the host's. */
import type Database from 'better-sqlite3';
import { assetDateAt, calendarDayMs, isAssetDate, nextPursuitDay, PURSUIT_HOW_OFTEN_DAYS, pursuitAmountIn, pursuitAmountSaid, pursuitCadence,
  pursuitDays, pursuitIsMilestone, pursuitStepRhythm, pursuitTargetKind, readBodyGoal, type Asset, type AssetReading, type PursuitDay,
  type PursuitTargetKind, type SituationPursuitPace } from '@recued/contracts';
import { pursuitTargetNumber } from './asset-types.js';

const DAY = 86_400_000;
/** With this many days left or fewer, what is needed reads a day; with more, a week. */
export const PACE_DAILY_WITHIN_DAYS = 14;
/** The pace so far counts from the latest number on or before this many days ago (else the first on file). */
export const PACE_RECENT_DAYS = 28;
/** Two numbers fewer days apart than this give no pace. */
export const PACE_MIN_SPAN_DAYS = 7;
/** Behind while what is needed is at most this many times the pace so far; far behind past it. */
export const PACE_FAR_FACTOR = 2;
/** A number on file more than this many days old, with a session since, is not current. */
export const PACE_STALE_DAYS = 14;
/** The run that took an offer reads again within this: the same offer. */
export const PACE_OFFER_HOLD_MS = 60 * 60_000;

const hundredths = (value: number): number => Math.round(value * 100) / 100;
/** `value` to the nearest grain of a pursuit's numbers, one at least. */
const toGrain = (value: number, grain: 1 | 0.1): number => hundredths(Math.max(grain, Math.round(value / grain + 1e-9) * grain));

/** 2026-12-24 (D-342 §102) — a session on record for a pursuit (`pursuitSessions`): its day (`pursuitDayMs`), and what the
 *  owner said they did. */
export interface PaceSession { readonly day: number; readonly said: string }
export interface PursuitPaceInput {
  /** The pursuit's progress numbers, newest first, back to the first on file (`assetReadingHistory`). */
  readonly history: readonly AssetReading[];
  /** When the owner last did it (`pursuitLastDone`), if ever. */
  readonly lastDone?: number;
  readonly now: number;
  readonly timeZone: string;
  /** 2026-12-11 (D-342 §56 decision 4) — also a best's pace, which no state judges: what is left and the days left,
   *  marked `best`. The page's, and since slice 4 the morning's (replayed: the step named what was left 5 of 6, never
   *  "behind", with no words of its own). */
  readonly unjudged?: boolean;
  /** 2026-12-18 (D-342 §86) — also, behind or far behind, a bigger step's size ({@link paceSize}): the morning's read
   *  asks for it to size its step; the page and the evening, which name none, do not. */
  readonly size?: boolean;
  /** 2026-12-21 (D-342 §95; the owner chose to change it) — with `size`, how many steps come after one on a day up to
   *  another, both counted (`stepsBetween`): the morning's, so a best's next one is what is left over the steps that
   *  come before its date. §89's count by How often when not given. 2026-12-25 (§105) — or those `apart` days or more
   *  from one to the next: a long race's long runs. */
  readonly steps?: (from: number, to: number, apart?: number) => number;
  /** 2026-12-24 (D-342 §102) — with `size`, the sessions on record for it, and whether the days from one to the next are a
   *  break by its own rhythm (`stepAfterBreak`): a best in a distance or a time comes back from one in steps
   *  ({@link paceComeback}). No break is known without them. */
  readonly sessions?: readonly PaceSession[];
  readonly isBreak?: (last: number, next: number) => boolean;
  /** 2026-12-24 (D-342 §103) — the day to read it for (a `calendarDayMs`), the owner's today when absent. */
  readonly on?: number;
}

/** 2026-12-18 (D-342 §86) — how many of the owner's latest gains a usual day's is the middle of. */
export const PACE_SIZE_GAINS = 10;
/** The numbers on file, newest first, `current` ahead of them when newer than the history's newest. */
const numbersNow = (history: readonly AssetReading[], current: AssetReading): readonly AssetReading[] =>
  (history[0]?.as_of ?? Number.NEGATIVE_INFINITY) < current.as_of ? [current, ...history] : history;
/** 2026-12-20 (D-342 §92) — the owner's latest gains in `unit`, newest first, each from one number on file to the next
 *  ({@link numbersNow}), at most {@link PACE_SIZE_GAINS}: a fall, or a number not in the unit's measure, is none. */
const latestGains = (history: readonly AssetReading[], current: AssetReading, unit: string): number[] => {
  const values = numbersNow(history, current).map((reading) => (typeof reading.unit === 'string' ? pursuitAmountIn(reading.value, reading.unit, unit) : undefined));
  const gains: number[] = [];
  for (let i = 0; i + 1 < values.length && gains.length < PACE_SIZE_GAINS; i += 1) {
    const newer = values[i]; const older = values[i + 1];
    if (newer !== undefined && older !== undefined && newer > older) gains.push(newer - older);
  }
  return gains;
};
/** The middle of some gains: the middle one, or the mean of the middle two. */
const middleOf = (gains: readonly number[]): number => {
  const sorted = [...gains].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};
/** 2026-12-20 (D-342 §92; the owner: "go ahead with the early finish fix too") — what one of the owner's own new numbers
 *  usually adds: the middle of their latest gains ({@link paceSize}'s usual day); none with fewer than two. */
export const paceUsualGain = (history: readonly AssetReading[], current: AssetReading, unit: string): number | undefined => {
  const gains = latestGains(history, current, unit);
  return gains.length < 2 ? undefined : middleOf(gains);
};
/** 2026-12-18 (D-342 §86; the owner: "bigger step can say the recorded # units, so both big or small works the same") —
 *  the size of a bigger step, in the target's unit, from the owner's own numbers: what a usual day of theirs adds (the
 *  middle of their latest {@link PACE_SIZE_GAINS} gains, each from one number on file to the next) and half as much
 *  again, rounded up to the grain of those gains (whole when each is whole, else tenths) and never past what is left.
 *  None with fewer than two gains. Was no size at all: the step said "a longer session", which an owner counting units
 *  read as one (the Spanish year, 18 of 18 behind mornings). */
export const paceSize = (history: readonly AssetReading[], current: AssetReading, unit: string, left: number):
  { usual: number; bigger: number } | undefined => {
  const gains = latestGains(history, current, unit);
  if (gains.length < 2) return undefined;
  const usual = middleOf(gains);
  const grain = gains.every((gain) => Math.abs(gain - Math.round(gain)) < 1e-9) ? 1 : 0.1;
  const bigger = Math.min(left, Math.ceil((usual * 1.5) / grain - 1e-9) * grain);
  return { usual: hundredths(usual), bigger: hundredths(bigger) };
};

/** 2026-12-19 (D-342 §89; the owner: "go ahead with both, checklist first", of a best's step sized) — the best a pursuit
 *  that builds up aims at next: its best so far and what is left spread evenly over its sessions left before its date, at
 *  its How often (on its Days of week when daily; weekly when unset), rounded up to the grain of its numbers on file
 *  (`grain`: whole when each is whole, else tenths, as {@link paceSize}'s) and never past its target. None for a weight: a
 *  lift is not added to by an even share.
 *  Case 1's "Run 5 km without stopping", 0.1 km with 91 days and 13 weekly runs left: 0.5 km. Its mornings had what was
 *  left and the days left only, and the step stayed the same minute of jogging for twelve weeks ("Needed isn't provided,
 *  so nothing to say", the model's own notes).
 *  2026-12-20 (D-342 §92; the owner: "for something simple like 5km … the goal is reachable in a month rather than the set
 *  5 months … current may not really allow natural early completion?", then "go ahead with the early finish fix too") —
 *  or the best so far and what one of the owner's own new bests usually adds (`usual`, {@link paceUsualGain}), where that
 *  is more: the even share is what the date needs, not what the owner shows they can do, and a step held to it kept an
 *  owner gaining half a kilometre a week to a fifth of one.
 *  2026-12-21 (D-342 §95; the owner chose to change it) — over the steps that come (`steps`, today's counted) where the
 *  morning gives them: a weekly one with its date far off comes every other week (§84), and spread over a step a week,
 *  each step was about half what the date needs (case 1's half marathon, year 2).
 *  2026-12-22 (D-342 §95, measured on that year's rerun) — to the nearest grain, at least one past the best, and all
 *  that is left once less than a grain would be left after it. Rounded up, a share just over a whole number asked for
 *  two: the half's 20.1 km over 20 runs, 1.005 km each, asked 3 km after a best of 1, and 2 km past the best on all
 *  four runs of that part, where the date needed one. */
export const paceNextBest = (settings: Readonly<Record<string, unknown>> | undefined, unit: string, best: number, toGo: number,
  daysLeft: number, grain: 1 | 0.1, usual?: number, steps?: number): number | undefined => {
  if (!(toGo > 0) || !(daysLeft >= 1) || pursuitAmountIn(1, unit, 'kg') !== undefined) return undefined;
  const how = pursuitCadence(settings) ?? 'weekly';
  const every = how === 'daily' ? 7 / pursuitDays(settings).length : PURSUIT_HOW_OFTEN_DAYS[how];
  // 2026-12-21 (D-342 §95) — or the steps that come (`steps`, today's counted), where the morning gives them.
  const sessions = Math.max(1, steps ?? Math.ceil(daysLeft / every - 1e-9));
  // 2026-12-20 (D-342 §92) — or what one of the owner's own new bests usually adds (`usual`), where that is more: the even
  //   share is what the date needs, not what they can do.
  const step = Math.max(toGo / sessions, usual !== undefined && usual > 0 ? usual : 0);
  // 2026-12-22 (D-342 §95) — the nearest grain, not the one above it, and all that is left at the end.
  const rest = best + toGo;
  const aim = Math.max(best + grain, Math.round((best + step) / grain + 1e-9) * grain);
  return hundredths(rest - aim < grain * (1 - 1e-6) ? rest : aim);
};

/** 2026-12-23 (D-342 §98) — a best that builds up to a distance longer than this, in km, is a long race on its date, its
 *  training peaking below it. A half marathon (21.1 km) or less is often run whole before its day. */
export const RACE_LONG_KM = 21.1;
/** 2026-12-23 (D-342 §98) — a long race's longest run before its day, as a share of its distance: a marathon's 33.8 km,
 *  where plans peak at 32 to 35. */
export const RACE_PEAK_SHARE = 0.8;
/** 2026-12-23 (D-342 §98) — a long race's peak is reached by this many days before its day; after it, the easing off. */
export const RACE_PEAK_DAYS_BEFORE = 21;
/** 2026-12-23 (D-342 §98) — the easing off after a long race's peak: the share of the peak (or of the best, when less) a
 *  long run comes to over a week before race day, and in its last week. */
export const RACE_EASE_SHARES = { weeks: 2 / 3, last_week: 1 / 3 } as const;
/** 2026-12-24 (D-342 §100) — a run this long or longer, in km, takes weeks to come back from: a marathon, 42 to some. */
export const VERY_LONG_KM = 42;
/** 2026-12-24 (D-342 §100) — past the best before it by more than this share, a very long run is a race's, not the next
 *  best of a build-up to a longer one. */
export const VERY_LONG_LEAP = 0.1;
/** 2026-12-24 (D-342 §100) — coming back from a very long run: up to each many days after it, the share of the usual long
 *  run one comes to. None in its first days; then the easing off, the other way round. */
export const RECOVER_STEPS = [{ days: 6, share: 0 }, { days: 14, share: 1 / 3 }, { days: 28, share: 2 / 3 }] as const;
/** The latest very long run on file: its day, and the best before it, in the pursuit's unit. */
export interface VeryLongRun { readonly day: number; readonly before: number }
/** 2026-12-24 (D-342 §104) — how many days back what is on record says how far the owner goes now. */
export const LATELY_DAYS = 84;
/** 2026-12-25 (D-342 §105; the owner's yes to "Put easier weeks between the longest runs? By its own sizing, Recued would ask
 *  for 40 km on both 4 and 11 January, right after the 38 km") — on the way to a long race, a run longer than
 *  {@link RACE_LONG_KM} comes this many days or more after one about as long (`from` of its size or more); before that, an
 *  easier one, the `share` of it. Plans alternate near the top: 20, 12, 20 miles before a marathon (Hal Higdon's), 22, 16,
 *  24, 16, 26 before 50 km (Sean Meissner's). */
export const LONG_RUNS_APART_DAYS = 10;
export const EASIER_RUN = { from: 4 / 5, share: 2 / 3 } as const;
/** 2026-12-25 (D-342 §105) — and for one whose steps come within `days` days of each other, one such run a week: up to that
 *  many days after one of `from` of its size, or before the day itself, the `share` of it, a short one. */
export const SHORT_RUN = { days: 5, from: 3 / 5, share: 1 / 3 } as const;
/** 2026-12-26 (D-342 §109) — a best the owner goes about more than once a week, a step on each of its days: one try at its
 *  next best a week, on the first of its days once a week has passed since the best was set, and each week from there; none
 *  in the last `before` days ahead of its own date. On its other days an easier one, the `share` of its best. A step every
 *  day had asked for a longer run than ever each morning. One from before the choice (no `every_time`) keeps its steps. */
export const BEST_TRY = { every: 7, share: 2 / 3, before: 3 } as const;
/** Whether today is the week's day for a try at the next best, for a best set on `since`: {@link BEST_TRY}. */
const tryToday = (since: number, today: number, byDay: number, days: readonly PursuitDay[]): boolean => {
  const week = since + Math.floor((today - since) / (BEST_TRY.every * DAY)) * BEST_TRY.every * DAY;
  return week > since && byDay - today > BEST_TRY.before * DAY
    && calendarDayMs(nextPursuitDay(days, new Date(week).toISOString().slice(0, 10))) === today;
};
/** A size on record, in a pursuit's unit, and its day. */
interface SizeOnRecord { readonly day: number; readonly value: number }
/** Whether `size` is a run longer than a half marathon ({@link RACE_LONG_KM}). */
const longRun = (size: number, unit: string): boolean => (pursuitAmountIn(size, unit, 'km') ?? 0) > RACE_LONG_KM + 1e-6;
/** Whether a run of `size` or more is among those on record (`ran`) in the last `days` days. */
const ranSince = (ran: readonly SizeOnRecord[], today: number, days: number, size: number): boolean =>
  ran.some(({ day, value }) => today - day <= days * DAY && value >= size - 1e-9);
/** With `several` steps a week, the short run one of `size` gives way to so soon after one on record, or before the day
 *  itself (`byDay`): {@link SHORT_RUN}. None otherwise. */
const paceShortRun = (size: number, grain: 1 | 0.1, today: number, byDay: number, ran: readonly SizeOnRecord[],
  several: () => boolean): number | undefined =>
  (byDay - today <= SHORT_RUN.days * DAY || ranSince(ran, today, SHORT_RUN.days, size * SHORT_RUN.from)) && several()
    ? toGrain(size * SHORT_RUN.share, grain) : undefined;
/** The easier run a long one of `size` gives way to so soon after one on record: the `short` one, or {@link EASIER_RUN}. */
const paceEasierRun = (size: number, unit: string, grain: 1 | 0.1, today: number, ran: readonly SizeOnRecord[],
  short: (size: number) => number | undefined): number | undefined => !longRun(size, unit) ? undefined
  : short(size) ?? (ranSince(ran, today, LONG_RUNS_APART_DAYS - 1, size * EASIER_RUN.from) ? toGrain(size * EASIER_RUN.share, grain) : undefined);
/** And so while easing off, or coming back from a very long run: one run of that size a week, the others `short`. */
const onceAWeek = (race: PaceRace | undefined, short: (size: number) => number | undefined): PaceRace | undefined =>
  race?.ease_to !== undefined ? { ...race, ease_to: short(race.ease_to) ?? race.ease_to }
    : race?.recover_to ? { ...race, recover_to: short(race.recover_to) ?? race.recover_to } : race;
/** The numbers on file, each on its day in `unit`; none in another measure. */
const sizesOnFile = (numbers: readonly AssetReading[], unit: string, dayOf: (at: number) => number): SizeOnRecord[] =>
  numbers.flatMap((reading) => {
    const value = typeof reading.unit === 'string' ? pursuitAmountIn(reading.value, reading.unit, unit) : undefined;
    return value === undefined ? [] : [{ value, day: dayOf(reading.as_of) }];
  });
/** The sessions that say how far, each with its size in `unit`. None past the `best` on file: its words name a run that was
 *  not kept as one ("Entered the 50 km race"). */
const sizesTold = (sessions: readonly PaceSession[], unit: string, best: number): SizeOnRecord[] =>
  sessions.flatMap(({ day, said }) => {
    const value = pursuitAmountSaid(said, unit);
    return value === undefined || value > best + 1e-9 ? [] : [{ day, value }];
  });
/** 2026-12-24 (D-342 §100) — the latest very long run among `numbers` (newest first; a best's are on file only when beaten):
 *  {@link VERY_LONG_KM} or more, and the first that long or past the best before it by over {@link VERY_LONG_LEAP}. None
 *  with nothing on file before it: when that best was run is not known. 2026-12-24 (§104) — or a later one that was no new
 *  best, so only among what is on record of it (`sessions`): a second marathon, by the same two measures against the
 *  longest in the {@link LATELY_DAYS} days before it. */
export const paceVeryLongRun = (numbers: readonly AssetReading[], unit: string, dayOf: (at: number) => number,
  sessions: readonly PaceSession[] = []): VeryLongRun | undefined => {
  const long = pursuitAmountIn(VERY_LONG_KM, 'km', unit);
  if (long === undefined) return undefined;
  const veryLong = (value: number, before: number): boolean =>
    value >= long - 1e-9 && (before < long - 1e-9 || value > before * (1 + VERY_LONG_LEAP));
  const runs = sizesOnFile(numbers, unit, dayOf);
  let latest: VeryLongRun | undefined;
  for (let i = 0; latest === undefined && i + 1 < runs.length && runs[i]!.value >= long - 1e-9; i += 1) {
    const before = Math.max(...runs.slice(i + 1).map((run) => run.value));
    if (veryLong(runs[i]!.value, before)) latest = { day: runs[i]!.day, before };
  }
  const best = Math.max(0, ...runs.map((run) => run.value));
  const told = sizesTold(sessions, unit, best);
  for (const { day, value } of told) {
    if (day <= (latest?.day ?? Number.NEGATIVE_INFINITY)) continue;
    const before = [...told, ...runs].filter((run) => run.day < day && day - run.day <= LATELY_DAYS * DAY).map((run) => run.value);
    if (veryLong(value, Math.max(0, ...before))) latest = { day, before: best };
  }
  return latest;
};
/** A long race's peak, to the grain of its numbers; none for a half marathon or less, nor for what is no distance. */
const pacePeak = (target: number, unit: string, grain: 1 | 0.1): number | undefined => {
  const km = pursuitAmountIn(target, unit, 'km');
  return km === undefined || !(km > RACE_LONG_KM + 1e-6) ? undefined : toGrain(target * RACE_PEAK_SHARE, grain);
};
/** 2026-12-24 (D-342 §104) — the long run a distance run before is built up from again: what the weeks after a very long
 *  run end on ({@link RECOVER_STEPS}), two-thirds of the peak. */
const raceAgainFrom = (peak: number): number => peak * RECOVER_STEPS.at(-1)!.share;
/** A long race's build-up as the morning reads it ({@link paceRace}). */
export interface PaceRace { readonly peak?: number; readonly peak_by?: string; readonly long_run?: number; readonly ease_to?: number;
  readonly recover_to?: number }
/** 2026-12-23 (D-342 §98; the owner chose "Teach a race build-up", of case 1's year 3: from a best of 35.4 km, the morning's
 *  next bests grew 1.3 km a fortnight to the marathon's whole 42.2 km on 30 June, 112 days before it, the last of them
 *  at 15:30 and 19:00) — a long race's build-up, for a best that builds up to more than {@link RACE_LONG_KM} by its day
 *  (`byDay`): its longest run before the day (`peak`: {@link RACE_PEAK_SHARE} of `target`, to the grain of its numbers),
 *  never the whole distance, by three weeks before (`peak_by`); once the best is there, held (`long_run`); after
 *  `peak_by`, the easing off (`ease_to`, {@link RACE_EASE_SHARES}). None for a shorter one: the owner's ruling of
 *  2026-12-04 ("marathon runners don't train on the accumulative target") made the date the race, and this is the
 *  training before it.
 *  2026-12-24 (D-342 §100; the owner chose "Teach recovery": two weeks after the marathon, aimed at 50 km by June, the
 *  morning asked for 30 to 40 km, its best of 42.2 past the new peak of 40) — after a very long run (`ran`), the coming
 *  back first (`recover_to`, {@link RECOVER_STEPS}, of the best before it or the peak, when less), unless the easing off
 *  is shorter. Then, that best past the peak and the one before it short of it, the long run grows from the one before
 *  to the peak by `peak_by`, evenly over the days: the runs between are no new bests, so none is on file.
 *  2026-12-24 (D-342 §104) — a distance run before (`best` at `target` or past it) is built up to again: from the
 *  two-thirds of the peak those weeks end on, not held at the peak from the first of them, months before its day. */
export const paceRace = (target: number, unit: string, best: number, grain: 1 | 0.1, byDay: number,
  today: number, ran?: VeryLongRun, back_on = Number.NEGATIVE_INFINITY): PaceRace | undefined => {
  const peak = pacePeak(target, unit, grain);
  if (peak === undefined) return undefined;
  const peakByDay = byDay - RACE_PEAK_DAYS_BEFORE * DAY;
  const easeShare = byDay - today > 7 * DAY ? RACE_EASE_SHARES.weeks : RACE_EASE_SHARES.last_week;
  const ease_to = today > peakByDay ? toGrain(Math.min(peak, best) * easeShare, grain) : undefined;
  const usual = Math.min(peak, ran?.before ?? peak);
  const step = ran === undefined ? undefined : RECOVER_STEPS.find(({ days }) => today - ran.day <= days * DAY);
  if (step !== undefined) {
    const recover_to = step.share === 0 ? 0 : toGrain(usual * step.share, grain);
    if (ease_to === undefined || recover_to < ease_to) return { recover_to };
  }
  const plan = { peak, peak_by: new Date(peakByDay).toISOString().slice(0, 10) };
  if (ease_to !== undefined) return { ...plan, ease_to };
  if (best < peak - 1e-9) return plan;
  const from = best >= target - 1e-9 ? raceAgainFrom(peak) : usual;
  // 2026-12-24 (D-342 §102) — or from the day they were back from a long break since (`back_on`), where that is later.
  const back = Math.max(ran !== undefined ? ran.day + RECOVER_STEPS.at(-1)!.days * DAY : Number.NEGATIVE_INFINITY, back_on);
  if (from >= peak || back === Number.NEGATIVE_INFINITY) return { ...plan, long_run: peak };
  return { ...plan, long_run: toGrain(from + (peakByDay > back ? (peak - from) * (today - back) / (peakByDay - back) : 0), grain) };
};

/** 2026-12-24 (D-342 §103; the owner, asked "Should Recued say "today is the day" on a goal's own date? … if they've
 *  already run three-quarters of the distance since the break, the morning asks for all of it": "go ahead") — the share
 *  of its target a best has come to, since any long break, for its own day to be the whole of it. */
export const WHOLE_FROM_SHARE = 0.75;
/** 2026-12-24 (D-342 §102) — a break of more days than this takes {@link BACK_LONG_DAYS} to come back from; a shorter one,
 *  as long as it lasted: the running coach Jack Daniels' rule for time off. */
export const BACK_LONG_OFF_DAYS = 56;
export const BACK_LONG_DAYS = 84;
/** 2026-12-24 (D-342 §102) — the share of the usual the way back is counted from, and the size of a return whose record
 *  names none. */
export const BACK_FROM_SHARE = 1 / 3;
/** 2026-12-24 (D-342 §102) — the most days one step back grows by: those of a step every other week. */
export const BACK_GROWS_DAYS = 14;
/** 2026-12-24 (D-342 §102) — to tell whether a date still fits: past the usual, a tenth more a week; and in the later date
 *  offered, an easier week after each three. */
export const BACK_PAST_USUAL = 0.1;
export const BACK_EASIER_WEEKS = 4 / 3;
/** 2026-12-24 (D-342 §102) — sessions that name no size: the most days after the last that does that the usual still says
 *  how far the owner can go, and after a break that the next is still a return. */
export const BACK_UNSIZED_DAYS = 28;
/** Coming back from the latest long break: `returning`, none done since, or none that names a size for up to
 *  {@link BACK_UNSIZED_DAYS} days, so the next is the return itself; else the longest since (`longest`), what a week adds to it
 *  (`week`) and the next one's size (`size`), or, once the usual is a week away, the day it first was (`back_on`). Or `unsized`: sessions kept coming, but over {@link BACK_UNSIZED_DAYS} days none
 *  says how far, where most do. */
export type PaceComeback = { readonly returning: true; readonly unsized?: undefined; readonly size?: undefined; readonly back_on?: undefined }
  | { readonly unsized: true; readonly returning?: undefined; readonly size?: undefined; readonly back_on?: undefined }
  | { readonly returning?: undefined; readonly unsized?: undefined; readonly longest: number; readonly week: number;
    readonly size?: number; readonly back_on?: number };
/** 2026-12-24 (D-342 §102; the owner, asked "Should I fix that before recording? … long runs would build back up after a
 *  long break": "yes") — how a best in a distance or a time comes back after a long break, to its `usual` (the best, or
 *  what {@link paceRace} holds a long run to). Until then a morning read the best alone: after nine weeks off with a
 *  sprained ankle, a week after an easy 3 km, case 1's long run was 39.5 km.
 *  - **The break:** the latest, by `isBreak`, between two sessions that name a size (its numbers on file among them), where
 *    most up to the last that does name one: nothing at all on record over a break's days between them, or the later one
 *    under half the usual; else between any two. Or over {@link BACK_LONG_OFF_DAYS} days with none of half the usual, whatever shorter
 *    ones they held.
 *  - **Sessions that name none since the last that does** (`unsized`) may be an ankle's exercises or runs whose length went
 *    unsaid: which, only their words tell, so the morning gives no number (`not_current`) and the model reads them, told
 *    to go by the latest. Replayed (deepseek-flash) on six weeks with three ankle exercises, the long runs before them
 *    still listed: an easy run 18 of 18; and "Ran with the club" in their place, the usual run 13 of 13. With no number and
 *    no more words, 6 of 14 after the exercises were the usual long run; with the pace and no size, a try past 42.2 km.
 *  - **The way back:** from a third of the usual to the whole in as long as the break lasted ({@link BACK_LONG_DAYS} after a
 *    longer one), so a week adds that much to the longest since: 2 km for a marathoner nine weeks off, 4.5 km after
 *    five. By the days since that longest, a week's worth where one no longer came after it, {@link BACK_GROWS_DAYS} days'
 *    at most. With no size on record since, by the days since the return, from the third.
 *  2026-12-25 (D-342 §105) — past a half marathon, an easier one after a long one ({@link EASIER_RUN}) holds nothing back:
 *  the days count from the last that came to four-fifths of the longest. */
export const paceComeback = (numbers: readonly AssetReading[], unit: string, usual: number, today: number,
  dayOf: (at: number) => number, sessions: readonly PaceSession[], isBreak: (last: number, next: number) => boolean): PaceComeback | undefined => {
  if (pursuitAmountIn(1, unit, 'km') === undefined && pursuitAmountIn(1, unit, 'min') === undefined) return undefined;
  const told = sessions.map(({ day, said }) => ({ day, size: pursuitAmountSaid(said, unit) }));
  const all = [...numbers.map((reading) => ({ day: dayOf(reading.as_of),
    size: typeof reading.unit === 'string' ? pursuitAmountIn(reading.value, reading.unit, unit) : undefined })), ...told]
    .sort((a, b) => a.day - b.day);
  // Whether they usually say how far: not counting what came since, which may be weeks of exercises.
  const lastTold = Math.max(...told.map((one) => one.size !== undefined ? one.day : Number.NEGATIVE_INFINITY));
  const until = told.filter((one) => one.day <= lastTold);
  const done = until.filter((one) => one.size !== undefined).length * 2 > until.length ? all.filter((one) => one.size !== undefined) : all;
  const last = done.at(-1);
  if (last === undefined) return undefined;
  const daysSince = (day: number): number => (today - day) / DAY;
  /** The first day with anything on record after the latest break from `day` to `next`, or `next` itself; none without one. */
  const backAfter = (day: number, next: number): number | undefined => {
    const days = [day, ...all.flatMap((one) => one.day > day && one.day < next ? [one.day] : []), next];
    return days.findLast((each, index) => index > 0 && isBreak(days[index - 1]!, each));
  };
  const again = backAfter(last.day, today);
  if (again !== undefined && daysSince(again) <= BACK_UNSIZED_DAYS) return { returning: true };
  if (isBreak(last.day, today) && daysSince(last.day) > BACK_UNSIZED_DAYS) return { unsized: true };
  let from = done.length - 1;
  while (from > 0 && !(isBreak(done[from - 1]!.day, done[from]!.day)
    && (backAfter(done[from - 1]!.day, done[from]!.day) !== undefined || done[from]!.size! < usual / 2))) from -= 1;
  let off = from > 0 ? (done[from]!.day - done[from - 1]!.day) / DAY : 0;
  if (done !== all) {
    const half = done.map((one) => one.size! >= usual / 2).lastIndexOf(true);
    if (half >= 0 && daysSince(done[half]!.day) > BACK_LONG_OFF_DAYS) { off = daysSince(done[half]!.day); from = Math.max(from, half + 1); }
  }
  const back = done.slice(from);
  if (off === 0 || back.length === 0) return undefined;
  const span = off > BACK_LONG_OFF_DAYS ? BACK_LONG_DAYS : off;
  const week = usual * (1 - BACK_FROM_SHARE) * 7 / span;
  let longest = 0; let since = back[0]!.day; let back_on: number | undefined;
  for (const { day, size } of back) {
    if (size !== undefined && size > longest + 1e-9) { longest = size; since = day; }
    if (back_on === undefined && longest + week >= usual - 1e-9) back_on = day;
  }
  if (back_on !== undefined) return { longest, week, back_on };
  if (longest === 0) {
    const size = usual * BACK_FROM_SHARE + week * daysSince(since) / 7;
    return size < usual - 1e-9 ? { longest: size, week, size } : { longest: usual, week, back_on: since + span * DAY };
  }
  const level = longRun(longest + week, unit) ? back.findLast(({ size }) => (size ?? 0) >= longest * EASIER_RUN.from)!.day : last.day;
  const grows = Math.min(BACK_GROWS_DAYS, daysSince(since), Math.max(7, daysSince(level)));
  return { longest, week, size: Math.min(usual, longest + week * grows / 7) };
};
/** 2026-12-24 (D-342 §102; the owner's "yes" to "Recued would offer a later date") — a later date for a target its own no
 *  longer fits, while coming back from a long break: none where the days left hold the weeks back to its usual, and past
 *  it a tenth more a week, to a long race's peak by its day, or to four-fifths of a shorter one by the date, from the
 *  size this morning asks for. Counted in whole weeks from the longest before it, as the date offered is, 27.5 km on 12
 *  October was too late for 14 December, and the date would have moved five weeks (case 1's year 4, worked through before
 *  its run, a step every other Saturday). The date offered holds the whole of a shorter one, and an easier week after
 *  each three. */
export const paceLaterDate = (back: { readonly longest: number; readonly week: number; readonly size?: number }, usual: number,
  target: number, peak: number | undefined, byDay: number, today: number): string | undefined => {
  const way = (from: number, to: number): number => Math.max(0, (Math.min(to, usual) - from) / back.week);
  const past = (to: number): number => (to > usual ? Math.log(to / usual) / Math.log(1 + BACK_PAST_USUAL) : 0);
  const ease = peak !== undefined ? RACE_PEAK_DAYS_BEFORE : 0; const least = peak ?? target * RACE_PEAK_SHARE;
  if (today + (way(back.size ?? back.longest, least) + past(least)) * 7 * DAY <= byDay - ease * DAY) return undefined;
  const whole = peak ?? target; const steps = Math.ceil(way(back.longest, whole) - 1e-9) + Math.ceil(past(whole) - 1e-9);
  const weeks = Math.ceil(steps * BACK_EASIER_WEEKS - 1e-9);
  return new Date(today + (weeks * 7 + ease) * DAY).toISOString().slice(0, 10);
};

/** 2026-12-11 (D-342 §56; the owner: "so now we have two patterns: total, best?") — where a pursuit's progress stands
 *  against its target, each in the target's unit (`pursuitAmountIn`: a time, a distance or a weight converted, any other
 *  unit as written). A total adds up, so it climbs. A best's way is read from its first progress on file, as a Body goal's
 *  from its start (`bodyGoalWay`): down when the target is below it, as a time to beat. Reached at or past the target that
 *  way; the pursuit stays active (the owner: "reaching the goal does not mean that the pursuit is stopped"). None without
 *  a target and a progress read in one measure, for a Body goal (D-339 reads its own) or for a milestone (§39). Read as a
 *  total, a time to beat not named a best is past its target while still above it: the chat names the pattern (§56
 *  slice 3), and the owner on the page. */
export interface PursuitTargetStanding {
  readonly kind: PursuitTargetKind;
  readonly way: 'up' | 'down';
  /** The target's unit, and the target and the progress in it. */
  readonly unit: string; readonly target: number; readonly progress: number;
  readonly reached: boolean;
}
export const pursuitTargetStanding = (asset: Pick<Asset, 'class_id' | 'attributes' | 'readings' | 'settings'>,
  history: readonly AssetReading[]): PursuitTargetStanding | undefined => {
  if (readBodyGoal(asset.settings) !== undefined || pursuitIsMilestone(asset)) return undefined;
  const progress = asset.readings.progress; const target = pursuitTargetNumber(asset.attributes);
  if (!progress || typeof progress.unit !== 'string' || !target) return undefined;
  const inTarget = (reading: AssetReading): number | undefined =>
    typeof reading.unit === 'string' ? pursuitAmountIn(reading.value, reading.unit, target.unit) : undefined;
  const now = inTarget(progress);
  if (now === undefined) return undefined;
  const kind = pursuitTargetKind(asset.attributes);
  // `history` is newest first: the first on file that reads in the target's measure is the last such.
  const start = kind === 'total' ? undefined : history.map(inTarget).filter((value): value is number => value !== undefined).at(-1) ?? now;
  const way = start !== undefined && target.value < start ? 'down' as const : 'up' as const;
  return { kind, way, unit: target.unit, target: target.value, progress: now, reached: way === 'down' ? now <= target.value : now >= target.value };
};

/** 2026-12-24 (D-342 §103) — the longest a best came to in the {@link LATELY_DAYS} days up to `today`, by its numbers on file
 *  and the sessions on record then; none where most of those say no size, or nothing is on record. */
const longestLately = (numbers: readonly AssetReading[], unit: string, best: number, today: number,
  dayOf: (at: number) => number, sessions: readonly PaceSession[]): number | undefined => {
  const lately = (day: number): boolean => today - day <= LATELY_DAYS * DAY;
  const held = sessions.filter(({ day }) => lately(day)); const told = sizesTold(held, unit, best);
  if (held.length > 0 && told.length * 2 <= held.length) return undefined;
  const onFile = sizesOnFile(numbers, unit, dayOf).filter(({ day }) => lately(day));
  const sizes = [...onFile, ...told].map(({ value }) => value);
  return sizes.length > 0 ? Math.max(...sizes) : undefined;
};
/** Whether a target is a distance longer than a half marathon, run whole on its day ({@link RACE_LONG_KM}). */
const longDistance = (standing: Pick<PursuitTargetStanding, 'kind' | 'way' | 'target' | 'unit'>): boolean =>
  standing.kind === 'best' && standing.way === 'up' && longRun(standing.target, standing.unit);
/** 2026-12-24 (D-342 §104; the owner, told "Recued would count that distance as already reached and plan no training for
 *  it": "go ahead") — whether a pursuit's target is reached on `today` (a `calendarDayMs`): its number is at it or past
 *  it, unless it is a long distance whose day is today or still to come. That one is run on its day, whatever was run
 *  before it (the owner, 2026-12-04, of a race's training): a marathon after a marathon, or after 50 km. */
export const pursuitTargetDone = (asset: Pick<Asset, 'class_id' | 'attributes' | 'dates' | 'readings' | 'settings'>,
  history: readonly AssetReading[], today: number): boolean => {
  const standing = pursuitTargetStanding(asset, history);
  if (standing?.reached !== true) return false;
  const on = typeof asset.dates.target_on === 'string' ? calendarDayMs(asset.dates.target_on) : null;
  return !(longDistance(standing) && on !== null && on !== undefined && on >= today);
};

/** 2026-12-11 (D-342 §56 slice 4, decision 3: "a better result replaces a best on the owner's yes … a no-better one never
 *  replaces it") — why a new progress for a best is refused: it does not beat the best on file in its way. None for a total,
 *  a best whose way is not known (no target in one measure with its progress), or a number in another measure. The owner
 *  corrects a best on its page. */
export const pursuitBestNotBeaten = (asset: Pick<Asset, 'class_id' | 'name' | 'attributes' | 'readings' | 'settings'>,
  next: { readonly value: number; readonly unit: string }, history: readonly AssetReading[]): string | undefined => {
  if (pursuitTargetKind(asset.attributes) !== 'best') return undefined;
  const best = asset.readings.progress;
  const standing = pursuitTargetStanding(asset, history);
  if (!best || !standing) return undefined;
  const value = pursuitAmountIn(next.value, next.unit, standing.unit);
  if (value === undefined) return undefined;
  if (standing.way === 'down' ? value < standing.progress : value > standing.progress) return undefined;
  return `${asset.name}'s progress is its best, ${String(best.value)} ${String(best.unit)} (${standing.way === 'down' ? 'lower' : 'higher'} is better), `
    + `and ${String(next.value)} ${next.unit} does not beat it, so it stays. Keep that result in the day's record, not as its progress; `
    + 'the owner can correct a best on its page.';
};

/** 2026-12-12 (D-342 §61; the owner: "go ahead") — why a chat's change that takes a reached target off is refused: keeping on
 *  with a pursuit as it is leaves its target on file, reached (§56: "reaching the goal does not mean that the pursuit is
 *  stopped"). Told "I'll keep going with it as it is", the close sent `target: null` and `target_kind: null` (kept, live), or
 *  the words "Keep my Spanish up" (refused as words): 3 of 5 live evenings tried one or the other. None for a target not
 *  reached, a change that leaves the target and its kind as they are, or a new target, which replaces it. `next`: the
 *  progress the same change sends, read as on file. Taking a reached target off is the owner's, on its page. */
export const pursuitReachedTargetKept = (asset: Pick<Asset, 'class_id' | 'name' | 'attributes' | 'readings' | 'settings'>,
  patch: Readonly<Record<string, unknown>>, history: () => readonly AssetReading[], next?: AssetReading): string | undefined => {
  const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value));
  const target = words(asset.attributes.target);
  if (target === '') return undefined;
  // A new target replaces it; the same one sent again does not.
  if (Object.hasOwn(patch, 'target') && words(patch.target) !== '' && words(patch.target) !== target) return undefined;
  const clears = Object.hasOwn(patch, 'target') && words(patch.target) === '';
  const turns = Object.hasOwn(patch, 'target_kind') && pursuitTargetKind({ ...asset.attributes, ...patch }) !== pursuitTargetKind(asset.attributes);
  if (!clears && !turns) return undefined;
  const standing = pursuitTargetStanding(next ? { ...asset, readings: { ...asset.readings, progress: next } } : asset, history());
  if (standing?.reached !== true) return undefined;
  return `${asset.name}'s target, ${target}, is reached, and stays on file, reached, while they keep on with it: to keep it as it is, `
    + 'send no `target` or `target_kind`. A new target replaces it; the owner can take one off on its page.';
};

/** 2026-12-20 (D-342 §90; the owner: "yes the fixes … can go first") — why a chat's change that gives a reached target a
 *  new date without a new target is refused: the date goes on the target on file, so the pursuit reads as a goal already
 *  reached by a day still to come, one nobody set. On the year's birthday the owner ran 5 km and said "Next: 10 km, by the
 *  10 km race in the Phoenix Park next June"; the close sent the progress and `target_on` 2028-06-10 only, told them "its
 *  next target date is 10 June 2028 for the 10 km race", and "Run 5 km without stopping" read 5 km by June 2028, reached:
 *  no morning of the 26 Saturdays left asked for more than 5 km. None for a target not reached, a date as on file, or a new
 *  target sent with it (the same amount in other words is not new; taking one off is §61's). `next`: the progress the
 *  same change sends, read as on file. 2026-12-24 (D-342 §104) — nor for a long distance sent again with its new day: the
 *  marathon again next year is a goal of its own. The day alone is still refused: it may be another number's. */
export const pursuitReachedTargetRedated = (asset: Pick<Asset, 'class_id' | 'name' | 'attributes' | 'dates' | 'readings' | 'settings'>,
  patch: Readonly<Record<string, unknown>>, targetOn: unknown, history: () => readonly AssetReading[], next?: AssetReading): string | undefined => {
  if (!isAssetDate(targetOn) || targetOn === asset.dates.target_on) return undefined;
  const target = pursuitTargetNumber(asset.attributes);
  if (!target) return undefined;
  if (Object.hasOwn(patch, 'target')) {
    const sent = pursuitTargetNumber(patch);
    const inTarget = sent === undefined ? undefined : pursuitAmountIn(sent.value, sent.unit, target.unit);
    if (inTarget === undefined || hundredths(inTarget) !== hundredths(target.value)) return undefined;
  }
  const standing = pursuitTargetStanding(next ? { ...asset, readings: { ...asset.readings, progress: next } } : asset, history());
  if (standing?.reached !== true) return undefined;
  if (Object.hasOwn(patch, 'target') && longDistance(standing)) return undefined;
  const words = String(asset.attributes.target).trim();
  return `${asset.name}'s target, ${words}, is reached, so \`target_on\` ${targetOn} alone would read as ${words} by that day. `
    + 'A new date belongs to the target it is for: send the number the owner named for it as `target` with the date; '
    + 'if they named none, leave the date as it is and ask them.';
};

/** Where `asset` stands against its target by its target date, without the host's offer; none for a pursuit that has no
 *  number to reach by a day, or one already at it or past its day. 2026-12-24 (D-342 §102) — with the later date it could
 *  be offered (`later_date`: whether it is this morning is the host's to say), and whether today's is a return after a
 *  break by the sizes on record (`returning`), which the step's own mark says. 2026-12-24 (§103) — on its day itself, for
 *  the morning that sizes its step, a best near enough has the whole of it (`whole`); nothing else is given that day.
 *  (§104) — a long distance run before is not reached until its day ({@link pursuitTargetDone}), its build-up the
 *  morning's alone. */
export const pursuitPace = (asset: Pick<Asset, 'class_id' | 'attributes' | 'dates' | 'readings' | 'settings'>,
  input: PursuitPaceInput): (Omit<SituationPursuitPace, 'offer_smaller'> & { returning?: true }) | undefined => {
  const standing = pursuitTargetStanding(asset, input.history);
  const progress = asset.readings.progress;
  if (!standing || !progress) return undefined;
  const by = asset.dates.target_on;
  const byDay = typeof by === 'string' && isAssetDate(by) ? calendarDayMs(by) : undefined;
  if (typeof by !== 'string' || byDay === undefined || byDay === null) return undefined;
  const dayOf = (at: number): number => calendarDayMs(assetDateAt(at, input.timeZone)) ?? at;
  const today = input.on ?? dayOf(input.now);
  const days_left = Math.round((byDay - today) / DAY);
  const sizes = standing.kind === 'best' && input.size === true;
  if (days_left < (sizes ? 0 : 1) || (standing.reached && (!sizes || pursuitTargetDone(asset, input.history, today)))) return undefined;
  const left = Math.abs(standing.target - standing.progress);
  const base = { unit: standing.unit, by, days_left };
  // 2026-12-11 (D-342 §56 decision 4) — a best is not judged, either way: a 100 m time moves by hundredths over months, and
  //   a lift is not added to. What is left and the days left, and no offer of a smaller goal.
  if (standing.kind === 'best') {
    if (!input.unjudged) return undefined;
    // 2026-12-12 (D-342 §59; the owner: "go ahead") — and in the finer of its two units, its progress's when that is finer
    //   than its target's: a best of 125 min toward "2 h" has 5 min to go, where it said 0.08 h ("0.08 h to go in 6 days" on its
    //   page; the morning named the five minutes 2 of 5 times). The same unit spelled otherwise, or a coarser one, keeps the
    //   target's. A total's numbers stay in its target's unit.
    const own = progress.unit;
    const size = typeof own === 'string' && own !== standing.unit ? pursuitAmountIn(1, own, standing.unit) : undefined;
    const fine = typeof own === 'string' && size !== undefined && size < 1 ? pursuitAmountIn(left, standing.unit, own) : undefined;
    const unit = typeof own === 'string' && fine !== undefined ? own : standing.unit;
    // 2026-12-19 (D-342 §89) — and, for the morning that sizes its step (`size`), the best to aim at next, for one that
    //   builds up (higher is better). A time to beat, which moves by hundredths, is not sized.
    const numbers = [progress, ...input.history].map((reading) => typeof reading.unit === 'string' ? pursuitAmountIn(reading.value, reading.unit, unit) : undefined);
    const grain = numbers.every((value) => value === undefined || Math.abs(value - Math.round(value)) < 1e-9) ? 1 : 0.1;
    // 2026-12-20 (D-342 §92) — and at the owner's own pace where that is more than the date's: what one of their new bests
    //   usually adds, in the same unit.
    const sized = input.size === true && standing.way === 'up';
    const best = fine !== undefined ? progress.value : standing.progress;
    // 2026-12-23 (D-342 §98) — a long race's build-up ({@link paceRace}): its next best aims at its peak by `peak_by`,
    //   the steps up to that day counted; none once the peak is reached, nor while easing off. 2026-12-24 (§100) — nor
    //   while coming back from a very long run.
    const target = sized ? pursuitAmountIn(standing.target, standing.unit, unit) : undefined;
    const numbered = numbersNow(input.history, progress);
    const ran = target !== undefined ? paceVeryLongRun(numbered, unit, dayOf, input.sessions) : undefined;
    const shown = { ...base, unit, state: 'unknown' as const, ...(standing.reached ? {} : { to_go: hundredths(fine ?? left) }), best: true as const };
    // 2026-12-24 (D-342 §102) — after a long break, first the return, an easy one with no size, then steps back to the usual.
    const peak = target !== undefined ? pacePeak(target, unit, grain) : undefined;
    const usual = standing.reached && peak !== undefined ? raceAgainFrom(peak) : Math.min(peak ?? Number.POSITIVE_INFINITY, ran?.before ?? best);
    const back = target !== undefined && input.sessions !== undefined && input.isBreak !== undefined
      ? paceComeback(numbered, unit, usual, today, dayOf, input.sessions, input.isBreak) : undefined;
    if (back?.returning === true) return { ...shown, returning: true };
    if (back?.unsized === true) return { ...base, state: 'not_current' };
    // 2026-12-24 (D-342 §103) — the day itself: the whole of it, once they have come near enough lately, or since any long
    //   break where their sessions do not say. Not a weight, as {@link paceNextBest}; nor in the weeks after a very long run.
    if (days_left === 0) {
      const resting = ran !== undefined && today - ran.day <= RECOVER_STEPS.at(-1)!.days * DAY;
      const near = longestLately(numbered, unit, best, today, dayOf, input.sessions ?? []) ?? back?.longest ?? best;
      return target === undefined || resting || pursuitAmountIn(1, unit, 'kg') !== undefined || near < target * WHOLE_FROM_SHARE - 1e-9
        ? undefined : { ...base, unit, state: 'unknown', best: true, whole: hundredths(target) };
    }
    // 2026-12-24 (D-342 §104) — a distance run before, with no word of when: built up to from the day it went on file.
    const back_on = back?.back_on ?? (standing.reached && ran === undefined ? dayOf(progress.as_of) : undefined);
    // 2026-12-25 (D-342 §105) — on the way to a long race, an easier one so soon after a long one ({@link paceEasierRun}).
    //   Not after the first number on file, which may only have been told: when that was run is not known.
    const onRecord = [...sizesOnFile(numbered.slice(0, -1), unit, dayOf), ...sizesTold(input.sessions ?? [], unit, best)];
    const several = (): boolean => (input.steps?.(today, today + SHORT_RUN.days * DAY) ?? 0) > 0;
    const short = (size: number): number | undefined => paceShortRun(size, grain, today, byDay, onRecord, several);
    const easier = (size: number): number | undefined => paceEasierRun(size, unit, grain, today, onRecord, short);
    const race = target !== undefined ? onceAWeek(paceRace(target, unit, best, grain, byDay, today, ran, back_on), short) : undefined;
    if (target !== undefined && back?.size !== undefined) {
      // In tenths where a week adds under one: rounded to a whole, it would never grow.
      const back_to = toGrain(back.size, back.week < 1 ? 0.1 : grain);
      const later_date = paceLaterDate(back, usual, target, peak, byDay, today);
      const less = race?.ease_to ?? race?.recover_to; const easy_run = easier(back_to);
      return { ...shown, ...(less !== undefined && less <= back_to ? race : easy_run !== undefined ? { easy_run } : { back_to }),
        ...(later_date !== undefined ? { later_date } : {}) };
    }
    const peakByDay = byDay - RACE_PEAK_DAYS_BEFORE * DAY;
    const aim = race === undefined ? { left: fine ?? left, days: days_left, last: byDay - DAY }
      : race.peak !== undefined && race.long_run === undefined && race.ease_to === undefined
        ? { left: race.peak - best, days: Math.round((peakByDay - today) / DAY) + 1, last: peakByDay } : undefined;
    // 2026-12-26 (D-342 §109) — with several steps a week by the owner's choice, one try a week ({@link BEST_TRY}); not where
    //   the easier one would be no less than the best (0.1 km), nor past a half marathon, which has its own rule (§105).
    const rhythm = pursuitStepRhythm(asset.settings); const light = toGrain(best * BEST_TRY.share, grain);
    const often = rhythm.every_time === true && rhythm.every_days < BEST_TRY.every && rhythm.days.length > 1
      && light < best - 1e-9 && !longRun(best, unit);
    const next = sized && aim !== undefined
      ? paceNextBest(asset.settings, unit, best, aim.left, aim.days, grain, paceUsualGain(input.history, progress, unit),
        // 2026-12-21 (D-342 §95) — over the steps that come before its date, today's counted, where the morning gives
        //   them. 2026-12-25 (§105) — a long race's long runs alone, once its best is one. 2026-12-26 (§109) — or the tries.
        input.steps === undefined ? undefined : 1 + input.steps(today, often ? aim.last - BEST_TRY.before * DAY : aim.last,
          longRun(best, unit) ? LONG_RUNS_APART_DAYS : often ? BEST_TRY.every : 0)) : undefined;
    const due = next ?? race?.long_run; const easy_run = due !== undefined ? easier(due) : undefined;
    if (easy_run !== undefined && race?.peak !== undefined && race.peak_by !== undefined) {
      return { ...shown, peak: race.peak, peak_by: race.peak_by, easy_run };
    }
    if (due !== undefined && often && !tryToday(dayOf(progress.as_of), today, byDay, rhythm.days)) return { ...shown, easier: light };
    return { ...shown, ...(next !== undefined ? { next_best: next } : {}), ...(race ?? {}) };
  }
  // The number on file has not kept up: over two weeks old, and the owner has done it since.
  if (Math.round((today - dayOf(progress.as_of)) / DAY) > PACE_STALE_DAYS && input.lastDone !== undefined && input.lastDone > progress.as_of) {
    return { ...base, state: 'not_current' };
  }
  const per = days_left <= PACE_DAILY_WITHIN_DAYS ? 'day' as const : 'week' as const;
  const scale = per === 'week' ? 7 : 1;
  const neededPerDay = left / days_left;
  const numbers = { to_go: hundredths(left), needed: { value: hundredths(neededPerDay * scale), per } };
  // From the latest number on or before the window's first day, else the first on file, to the latest.
  const start = today - PACE_RECENT_DAYS * DAY;
  const from = input.history.find((reading) => dayOf(reading.as_of) <= start) ?? input.history.at(-1);
  const span = from ? Math.round((dayOf(progress.as_of) - dayOf(from.as_of)) / DAY) : 0;
  // 2026-12-11 (D-342 §56) — each in the target's unit: minutes then hours, or "km" then "kilometres", read as one.
  const fromValue = from && typeof from.unit === 'string' ? pursuitAmountIn(from.value, from.unit, standing.unit) : undefined;
  const gained = fromValue !== undefined ? standing.progress - fromValue : NaN;
  if (!from || from.as_of >= progress.as_of || fromValue === undefined || span < PACE_MIN_SPAN_DAYS || !(gained >= 0)) {
    return { ...base, state: 'unknown', ...numbers };
  }
  const soFarPerDay = gained / span;
  const state = soFarPerDay >= neededPerDay ? 'on_track' as const
    : neededPerDay <= PACE_FAR_FACTOR * soFarPerDay ? 'behind' as const : 'far_behind' as const;
  // 2026-12-18 (D-342 §86) — behind or far behind, the size of the bigger step the morning asks for.
  const size = input.size === true && state !== 'on_track' ? paceSize(input.history, progress, standing.unit, left) : undefined;
  return { ...base, state, ...numbers, so_far: { value: hundredths(soFarPerDay * scale), per, since: assetDateAt(from.as_of, input.timeZone) },
    ...(size ? { size } : {}) };
};

/** 2026-12-24 (D-342 §103) — the day (a `calendarDayMs`) a best is due whole, its own date, as {@link pursuitPace} reads it
 *  on that day from what is on record now; none for one not near enough, or with no day to come. */
export const pursuitWholeOn = (asset: Pick<Asset, 'class_id' | 'attributes' | 'dates' | 'readings' | 'settings'>,
  input: Omit<PursuitPaceInput, 'unjudged' | 'size' | 'on' | 'steps'>): number | undefined => {
  const on = typeof asset.dates.target_on === 'string' ? calendarDayMs(asset.dates.target_on) : null;
  if (on === null || on === undefined || on < (calendarDayMs(assetDateAt(input.now, input.timeZone)) ?? input.now)) return undefined;
  return pursuitPace(asset, { ...input, unjudged: true, size: true, on })?.whole !== undefined ? on : undefined;
};

/** What an offer of a smaller goal is held to: a new target or a new date is a new offer. */
export const paceOfferSignature = (asset: Pick<Asset, 'attributes' | 'dates'>): string =>
  JSON.stringify([asset.attributes.target ?? null, asset.dates.target_on ?? null]);

export interface PursuitPaceOffers {
  /** Whether this morning's read offers the far-behind pursuit `id` a smaller goal or a later date: once for each target
   *  and date (`signature`), the first morning it is far behind with them; the run that took one reads it again within
   *  the hour. An offer it makes is recorded at `at`. */
  take(id: string, signature: string, at: number): boolean;
}

export const createPursuitPaceOffers = (db: Database.Database): PursuitPaceOffers => {
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_pace_offers (asset_id TEXT PRIMARY KEY, offered_at INTEGER NOT NULL, signature TEXT NOT NULL)');
  const one = db.prepare('SELECT offered_at, signature FROM pursuit_pace_offers WHERE asset_id=?');
  const save = db.prepare(`INSERT INTO pursuit_pace_offers (asset_id, offered_at, signature) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET offered_at=excluded.offered_at, signature=excluded.signature`);
  return {
    take: (id, signature, at) => db.transaction((): boolean => {
      const last = one.get(id) as { offered_at: number; signature: string } | undefined;
      // The run that took it reads again: the same offer. Then none while the target and the date stay as they were.
      //   2026-12-11 (D-342 §55; the owner, of the bounds that make a pursuit far behind: "I dont know if thresholds looks
      //   like a setting because we cannot assume") — asked once, the owner's answer stands: one who keeps the goal is not
      //   asked again each week, and a new target or date, still far behind, is asked about once. Was: again a week on.
      if (last !== undefined && last.signature === signature) return at - last.offered_at < PACE_OFFER_HOLD_MS;
      save.run(id, at, signature);
      return true;
    })(),
  };
};
