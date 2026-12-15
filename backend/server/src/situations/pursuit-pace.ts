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
import { assetDateAt, calendarDayMs, isAssetDate, pursuitAmountIn, pursuitIsMilestone, pursuitTargetKind, readBodyGoal, type Asset,
  type AssetReading, type PursuitTargetKind, type SituationPursuitPace } from '@recued/contracts';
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
}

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

/** Where `asset` stands against its target by its target date, without the host's offer; none for a pursuit that has no
 *  number to reach by a day, or one already at it or past its day. */
export const pursuitPace = (asset: Pick<Asset, 'class_id' | 'attributes' | 'dates' | 'readings' | 'settings'>,
  input: PursuitPaceInput): Omit<SituationPursuitPace, 'offer_smaller'> | undefined => {
  const standing = pursuitTargetStanding(asset, input.history);
  const progress = asset.readings.progress;
  if (!standing || standing.reached || !progress) return undefined;
  const by = asset.dates.target_on;
  const byDay = typeof by === 'string' && isAssetDate(by) ? calendarDayMs(by) : undefined;
  if (typeof by !== 'string' || byDay === undefined || byDay === null) return undefined;
  const dayOf = (at: number): number => calendarDayMs(assetDateAt(at, input.timeZone)) ?? at;
  const today = dayOf(input.now);
  const days_left = Math.round((byDay - today) / DAY);
  if (days_left < 1) return undefined;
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
    return typeof own === 'string' && fine !== undefined ? { ...base, unit: own, state: 'unknown', to_go: hundredths(fine), best: true }
      : { ...base, state: 'unknown', to_go: hundredths(left), best: true };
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
  return { ...base, state, ...numbers, so_far: { value: hundredths(soFarPerDay * scale), per, since: assetDateAt(from.as_of, input.timeZone) } };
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
