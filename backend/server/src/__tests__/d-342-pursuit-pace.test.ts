/** D-342 §42 slice 1 (2026-12-07; the owner: "a two hour out of 30 hour piano practice with 10 more days to Xmas, it is
 *  logical to push more right?", then "do slice 1") — where a pursuit stands against a number to reach by a day, and the
 *  host's offer of a smaller goal. The pure working-out and the offers' own store; the read that carries them is
 *  `d-342-pursuit-suggestions.test.ts`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, type Asset, type AssetReading, type SituationPursuitPace } from '@recued/contracts';
import { pursuitTargetNumber } from '../situations/asset-types.js';
import { createPursuitPaceOffers, paceOfferSignature, pursuitPace, pursuitTargetDone, pursuitTargetStanding, pursuitWholeOn,
  PACE_OFFER_HOLD_MS, PACE_SIZE_GAINS, type PaceSession } from '../situations/pursuit-pace.js';
import { pursuitDayMs, stepAfterBreak, stepComesOn } from '../situations/pursuit-steps.js';

const DAY = 86_400_000;
// Tuesday 15 December 2026, 07:30 UTC: Christmas is ten days off.
const NOW = Date.parse('2026-12-15T07:30:00Z');
const at = (value: number, daysAgo: number, unit = 'hours'): AssetReading => ({ value, unit, as_of: NOW - daysAgo * DAY, evidence: [] } as AssetReading);
interface Patch { target?: unknown; by?: string; settings?: Record<string, unknown>; kind?: string }
/** A pursuit kept with `target` (30 hours) by `by` (Christmas), its progress the newest of `numbers` (newest first). */
const pursuit = (numbers: AssetReading[], patch: Patch = {}): Asset => ({ class_id: PURSUIT_CLASS_ID,
  attributes: { target: 'target' in patch ? patch.target : '30 hours', ...(patch.kind ? { target_kind: patch.kind } : {}) },
  dates: { target_on: 'by' in patch ? patch.by : '2026-12-25' },
  readings: numbers.length > 0 ? { progress: numbers[0] } : {}, settings: patch.settings ?? {} } as unknown as Asset);
const paceOf = (numbers: AssetReading[], patch: Patch = {}, extra: { lastDone?: number; now?: number; timeZone?: string; unjudged?: boolean;
  size?: boolean; steps?: (from: number, to: number, apart?: number) => number } = {}) =>
  pursuitPace(pursuit(numbers, patch), { history: numbers, ...(extra.lastDone !== undefined ? { lastDone: extra.lastDone } : {}),
    now: extra.now ?? NOW, timeZone: extra.timeZone ?? 'UTC', ...(extra.unjudged ? { unjudged: true } : {}),
    ...(extra.size ? { size: true } : {}), ...(extra.steps ? { steps: extra.steps } : {}) });
/** A step a week, as the morning counts them (`stepsBetween`): so many days apart or more, every other one. */
const weeklySteps = (from: number, to: number, apart = 0): number => Math.floor((to - from) / (Math.max(1, Math.ceil(apart / 7)) * 7 * DAY));
/** Spanish, 20 units by 26 January: six weeks off, so a week at a time. */
const units = (numbers: AssetReading[]) => paceOf(numbers, { target: '20 units', by: '2027-01-26' });

describe('2026-12-07 — where a pursuit stands against a number to reach by a day (D-342 §42)', () => {
  it('reads a target as a number and what it counts, and none kept in words', () => {
    expect(pursuitTargetNumber({ target: '30 hours' })).toEqual({ value: 30, unit: 'hours' });
    expect(pursuitTargetNumber({ target: ' 21.1 km ' })).toEqual({ value: 21.1, unit: 'km' });
    for (const target of ['Finish all 20 units of the course', 'B1', '', 30, undefined, null]) expect(pursuitTargetNumber({ target })).toBeUndefined();
    expect(pursuitTargetNumber(undefined)).toBeUndefined();
  });

  it('the owner\'s piano: 2 of 30 hours, ten days to Christmas, is far behind, what is left a day against 0.2 a day so far', () => {
    expect(paceOf([at(2, 1), at(0, 11)])).toEqual({ unit: 'hours', by: '2026-12-25', days_left: 10, state: 'far_behind', to_go: 28,
      needed: { value: 2.8, per: 'day' }, so_far: { value: 0.2, per: 'day', since: '2026-12-04' } });
  });

  it('is behind while the days left need at most twice the pace so far, far behind past it, and on track at it or above', () => {
    // 4 units in the four weeks to yesterday: 1 a week.
    expect(units([at(11, 1, 'units'), at(7, 29, 'units')])).toEqual({ unit: 'units', by: '2027-01-26', days_left: 42, state: 'behind',
      to_go: 9, needed: { value: 1.5, per: 'week' }, so_far: { value: 1, per: 'week', since: '2026-11-16' } });
    // Exactly twice: still behind; a little more: far behind.
    expect(units([at(8, 1, 'units'), at(4, 29, 'units')])).toMatchObject({ state: 'behind', needed: { value: 2 }, so_far: { value: 1 } });
    expect(units([at(7.5, 1, 'units'), at(3.5, 29, 'units')])).toMatchObject({ state: 'far_behind', needed: { value: 2.08 } });
    // 7 units in four weeks: 1.75 a week, against 1 a week needed; exactly what is needed is on track too.
    expect(units([at(14, 1, 'units'), at(7, 29, 'units')])).toMatchObject({ state: 'on_track', needed: { value: 1 }, so_far: { value: 1.75 } });
    expect(units([at(14, 1, 'units'), at(10, 29, 'units')])).toMatchObject({ state: 'on_track', needed: { value: 1 }, so_far: { value: 1 } });
    // Nothing gained is far behind, whatever is needed.
    expect(units([at(19, 1, 'units'), at(19, 29, 'units')])).toMatchObject({ state: 'far_behind', to_go: 1, so_far: { value: 0 } });
  });

  it('counts the pace from the latest number on or before four weeks ago, else from the first on file', () => {
    // Four weeks ago was 17 November: from the number of 15 November, not the older one of 16 October.
    expect(units([at(5, 1, 'units'), at(3, 30, 'units'), at(1, 60, 'units')])?.so_far).toEqual({ value: 0.48, per: 'week', since: '2026-11-15' });
    // One on four weeks ago to the day is on or before it.
    expect(units([at(5, 1, 'units'), at(3, 28, 'units'), at(1, 40, 'units')])?.so_far).toEqual({ value: 0.52, per: 'week', since: '2026-11-17' });
    // Every number within the four weeks: from the first.
    expect(units([at(5, 1, 'units'), at(4, 10, 'units')])?.so_far).toEqual({ value: 0.78, per: 'week', since: '2026-12-05' });
  });

  it('gives no pace so far from one number, two under a week apart, a fall or another unit: unknown, with what is needed', () => {
    const unknown = { unit: 'hours', by: '2026-12-25', days_left: 10, state: 'unknown', to_go: 28, needed: { value: 2.8, per: 'day' } };
    expect(paceOf([at(2, 1)])).toEqual(unknown);
    expect(paceOf([at(2, 1), at(1, 7)])).toEqual(unknown);
    expect(paceOf([at(2, 1), at(1, 8)])).toMatchObject({ state: 'far_behind', so_far: { value: 0.14 } });
    expect(paceOf([at(2, 1), at(3, 11)])).toEqual(unknown);
    expect(paceOf([at(2, 1), at(0, 11, 'lessons')])).toEqual(unknown);
    expect(paceOf([at(2, 1), at(0, 11, 'Hours')])).toMatchObject({ state: 'far_behind' });
  });

  it('is not current when the number on file is over two weeks old with a session since, and then gives no numbers', () => {
    expect(paceOf([at(2, 15), at(0, 25)], {}, { lastDone: NOW - 2 * DAY })).toEqual({ unit: 'hours', by: '2026-12-25', days_left: 10, state: 'not_current' });
    // No session since the number: it is the owner's latest word.
    expect(paceOf([at(2, 15), at(0, 25)], {}, { lastDone: NOW - 15 * DAY })).toMatchObject({ state: 'far_behind', to_go: 28 });
    expect(paceOf([at(2, 15), at(0, 25)])).toMatchObject({ state: 'far_behind' });
    // Two weeks old to the day: still current.
    expect(paceOf([at(2, 14), at(0, 24)], {}, { lastDone: NOW - DAY })).toMatchObject({ state: 'far_behind' });
  });

  it('reads what is needed a day with two weeks or fewer left, else a week', () => {
    expect(paceOf([at(2, 1)], { by: '2026-12-29' })).toMatchObject({ days_left: 14, needed: { value: 2, per: 'day' } });
    expect(paceOf([at(2, 1)], { by: '2026-12-30' })).toMatchObject({ days_left: 15, needed: { value: 13.07, per: 'week' } });
  });

  it('counts the days on the owner\'s clock', () => {
    // 16:00 UTC on the 15th is 01:00 on the 16th in Tokyo.
    const late = NOW + 8.5 * 3_600_000;
    expect(paceOf([at(2, 1)], {}, { now: late, timeZone: 'Asia/Tokyo' })).toMatchObject({ days_left: 9 });
    expect(paceOf([at(2, 1)], {}, { now: late })).toMatchObject({ days_left: 10 });
  });

  it('gives none to a pursuit with no number to reach by a day, one there already, or one whose day has come', () => {
    const numbers = [at(2, 1), at(0, 11)];
    expect(paceOf(numbers, { target: undefined })).toBeUndefined();
    // A race or an exam keeps no target: it is reached on its day (D-343 §10.35).
    expect(paceOf([at(13, 1, 'km'), at(10, 11, 'km')], { target: undefined, by: '2027-04-11' })).toBeUndefined();
    expect(paceOf(numbers, { target: 'Practise 30 hours' })).toBeUndefined();
    expect(paceOf(numbers, { target: '30 km' })).toBeUndefined();
    expect(paceOf(numbers, { by: undefined })).toBeUndefined();
    expect(paceOf(numbers, { by: 'Christmas' })).toBeUndefined();
    expect(paceOf(numbers, { by: '2026-12-15' })).toBeUndefined();
    expect(paceOf(numbers, { by: '2026-12-10' })).toBeUndefined();
    expect(paceOf([at(30, 1), at(0, 11)])).toBeUndefined();
    expect(paceOf([at(31, 1), at(0, 11)])).toBeUndefined();
    expect(paceOf([])).toBeUndefined();
    // A body goal has its own pace (D-339), and a milestone no step (§39).
    expect(paceOf(numbers, { settings: { goal: { asset_id: 'body-1', reading: 'weight', target: 70, unit: 'kg', start: 80, start_day: '2026-11-01' } } }))
      .toBeUndefined();
    expect(paceOf(numbers, { settings: { milestone: true } })).toBeUndefined();
    expect(paceOf(numbers)).toMatchObject({ state: 'far_behind' });
  });
});

describe('2026-12-11 — a target is a total or a best, read in what it measures; reaching it ends nothing (D-342 §56)', () => {
  // The owner: "is it a raw string for a pursuit like running 100m at 9..65s, in this case even seconds matter", "so now
  //   we have two patterns: total, best?", then "reaching the goal does not mean that the pursuit is stopped".
  const standing = (numbers: AssetReading[], patch: Patch = {}) => pursuitTargetStanding(pursuit(numbers, patch), numbers);
  /** The fastest 100 m: 10.5 s first, forty days ago, and 10.2 s yesterday. */
  const sprint = [at(10.2, 1, 's'), at(10.5, 40, 's')];
  /** The heaviest deadlift: 60 kg first, 80 kg yesterday. */
  const lift = [at(80, 1, 'kg'), at(60, 40, 'kg')];

  it('reads a time as a clock or in parts, and none for a number with more words after it', () => {
    expect(pursuitTargetNumber({ target: '1:59:30' })).toEqual({ value: 7170, unit: 's' });
    expect(pursuitTargetNumber({ target: '2h 30m' })).toEqual({ value: 150, unit: 'min' });
    expect(pursuitTargetNumber({ target: '9.65 s' })).toEqual({ value: 9.65, unit: 's' });
    // Were 100 of "m in 9.65 s" and 1 of ":59".
    for (const target of ['100 m in 9.65 s', '1:59', 'under 2 hours']) expect(pursuitTargetNumber({ target }), target).toBeUndefined();
  });

  it('stands a total against its target in what both measure: minutes against hours, kilometres against km', () => {
    expect(standing([at(1200, 1, 'min'), at(600, 30, 'min')])).toEqual({ kind: 'total', way: 'up', unit: 'hours', target: 30, progress: 20,
      reached: false });
    expect(standing([at(1800, 1, 'minutes')])).toMatchObject({ progress: 30, reached: true });
    expect(standing([at(31, 1)])).toMatchObject({ progress: 31, reached: true });
    expect(standing([at(12, 1, 'kilometres')], { target: '21.1 km' })).toMatchObject({ unit: 'km', progress: 12, reached: false });
    expect(standing([at(19, 1, 'unit')], { target: '20 units' })).toMatchObject({ progress: 19, reached: false });
    // Another measure, or no number on either side: nothing to stand against.
    expect(standing([at(2, 1, 'km')])).toBeUndefined();
    expect(standing([at(7, 1, 'lessons')], { target: '20 units' })).toBeUndefined();
    expect(standing([at(2, 1)], { target: 'Practise 30 hours' })).toBeUndefined();
    expect(standing([], { target: '30 hours' })).toBeUndefined();
  });

  it('reads a best\'s way from its first progress on file: a time comes down, a lift goes up', () => {
    expect(standing(sprint, { target: '9.65 s', kind: 'best' })).toEqual({ kind: 'best', way: 'down', unit: 's', target: 9.65, progress: 10.2,
      reached: false });
    expect(standing([at(9.6, 0, 's'), ...sprint], { target: '9.65 s', kind: 'best' })).toMatchObject({ way: 'down', reached: true });
    expect(standing([at(9.65, 0, 's'), ...sprint], { target: '9.65 s', kind: 'best' })).toMatchObject({ reached: true });
    expect(standing(lift, { target: '100 kg', kind: 'best' })).toMatchObject({ kind: 'best', way: 'up', reached: false });
    expect(standing([at(100, 0, 'kg'), ...lift], { target: '100 kg', kind: 'best' })).toMatchObject({ way: 'up', reached: true });
    // The first number it can read: one in another measure before it is passed over.
    expect(standing([...sprint, at(3, 60, 'laps')], { target: '9.65 s', kind: 'best' })).toMatchObject({ way: 'down' });
    // With its latest number only, that is where it started.
    expect(standing([at(10.2, 1, 's')], { target: '9.65 s', kind: 'best' })).toMatchObject({ way: 'down', reached: false });
  });

  it('reads a total up whatever its first number, so a time to beat is read as one once it is named a best', () => {
    // 5 km in 25 min: 27 min first, 26 now. As a total it is past 25; as a best it comes down to it, and is not there yet.
    const fiveK = [at(26, 1, 'min'), at(27, 20, 'min')];
    expect(standing(fiveK, { target: '25 min' })).toMatchObject({ kind: 'total', way: 'up', reached: true });
    expect(standing(fiveK, { target: '25 min', kind: 'best' })).toMatchObject({ kind: 'best', way: 'down', reached: false });
    expect(standing([at(24.5, 0, 'min'), ...fiveK], { target: '25 min', kind: 'best' })).toMatchObject({ reached: true });
    // A total that went down is still read up: a fall in hours practised is not progress.
    expect(standing([at(2, 1), at(3, 11)])).toMatchObject({ way: 'up', reached: false });
  });

  it('paces a total in what both measure: piano counted in minutes against 30 hours', () => {
    // 20 hours by yesterday, none eleven days ago: 2 a day against 1 needed.
    expect(paceOf([at(1200, 1, 'min'), at(0, 11)])).toEqual({ unit: 'hours', by: '2026-12-25', days_left: 10, state: 'on_track', to_go: 10,
      needed: { value: 1, per: 'day' }, so_far: { value: 2, per: 'day', since: '2026-12-04' } });
    expect(paceOf([at(12, 1, 'kilometres'), at(2, 11, 'km')], { target: '21.1 km' })).toMatchObject({ unit: 'km', state: 'on_track', to_go: 9.1 });
  });

  it('gives a best, going down or up, what is left and the days left when asked for (`unjudged`), marked best', () => {
    // 2026-12-11 (D-342 §56 slice 4) — marked `best`; the page asks for it, and the morning since slice 4 too.
    const left = { by: '2026-12-25', days_left: 10, state: 'unknown', best: true };
    expect(paceOf(sprint, { target: '9.65 s', kind: 'best' })).toBeUndefined();
    expect(paceOf(sprint, { target: '9.65 s', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 's', to_go: 0.55 });
    // A best that goes up is not judged either: as a total, the same lift was far behind.
    expect(paceOf(lift, { target: '100 kg' })).toMatchObject({ state: 'far_behind' });
    expect(paceOf(lift, { target: '100 kg', kind: 'best' })).toBeUndefined();
    expect(paceOf(lift, { target: '100 kg', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 'kg', to_go: 20 });
    // A time to beat: named a best, what is left; as a total, past its target and none.
    expect(paceOf([at(26, 1, 'min'), at(27, 20, 'min')], { target: '25 min', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 'min', to_go: 1 });
    expect(paceOf([at(26, 1, 'min'), at(27, 20, 'min')], { target: '25 min' }, { unjudged: true })).toBeUndefined();
    // 2026-12-19 (case 1) — a best with words of how after its unit, its progress in that unit: was none for 15 weeks.
    const run = [at(1, 1, 'km'), at(0.1, 20, 'km')];
    expect(paceOf(run, { target: '5 km without stopping', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 'km', to_go: 4 });
    expect(paceOf(run, { target: '5 km a week', kind: 'best' }, { unjudged: true })).toBeUndefined();
    // 2026-12-22 (case 1's year 2) — after a comma too: "21.1 km, without stopping" had none for 14 check-ins.
    expect(paceOf(run, { target: '5 km, without stopping', kind: 'best' }, { unjudged: true }))
      .toEqual({ ...left, unit: 'km', to_go: 4 });
    // 2026-12-12 (D-342 §59) — in the finer of its two units: a best in minutes toward a target in hours has 5 min to go, not
    //   0.08 h; one in km toward a target in m keeps the target's, and so does the same unit spelled otherwise.
    expect(paceOf([at(125, 1, 'min'), at(130, 40, 'min')], { target: '2 h', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 'min', to_go: 5 });
    expect(paceOf([at(7500, 1, 's'), at(7800, 40, 's')], { target: '2 h', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 's', to_go: 300 });
    expect(paceOf([at(12, 1, 'km'), at(10, 40, 'km')], { target: '21100 m', kind: 'best' }, { unjudged: true })).toEqual({ ...left, unit: 'm', to_go: 9100 });
    expect(paceOf([at(12, 1, 'kilometres'), at(10, 40, 'kilometres')], { target: '21.1 km', kind: 'best' }, { unjudged: true }))
      .toEqual({ ...left, unit: 'km', to_go: 9.1 });
    // A total keeps its target's unit: minutes of piano toward hours are paced in hours.
    expect(paceOf([at(1200, 1, 'min'), at(0, 11)])).toMatchObject({ unit: 'hours', to_go: 10 });
    // Reached, or its day come: none on the page either.
    expect(paceOf([at(9.6, 0, 's'), ...sprint], { target: '9.65 s', kind: 'best' }, { unjudged: true })).toBeUndefined();
    expect(paceOf(sprint, { target: '9.65 s', kind: 'best', by: '2026-12-15' }, { unjudged: true })).toBeUndefined();
    // A total that climbs is judged as before, unjudged asked for or not.
    expect(paceOf([at(2, 1), at(0, 11)], {}, { unjudged: true })).toMatchObject({ state: 'far_behind', to_go: 28 });
  });
  it('gives a best that builds up the best to aim at next, for the morning that sizes its step (D-342 §89)', () => {
    // 2026-12-19 (the owner: "go ahead with both, checklist first") — case 1's run: 0.1 km toward "5 km without stopping" by
    //   19 June, 91 days and 13 weekly runs off. Its mornings gave what was left alone, and the step stayed a minute of jogging.
    const now = Date.parse('2027-03-20T07:30:00Z');
    const km = (value: number, daysAgo: number): AssetReading => ({ value, unit: 'km', as_of: now - daysAgo * DAY, evidence: [] } as AssetReading);
    const run = [km(0.1, 1), km(0.1, 20)];
    const birthday = { target: '5 km without stopping', kind: 'best', by: '2027-06-19' };
    const weekly = { ...birthday, settings: { how_often: 'weekly' } };
    const aim = (patch: Patch, history = run, at = now) => paceOf(history, patch, { now: at, unjudged: true, size: true })?.next_best;
    expect(paceOf(run, weekly, { now, unjudged: true, size: true })).toEqual({ unit: 'km', by: '2027-06-19', days_left: 91, state: 'unknown',
      to_go: 4.9, best: true, next_best: 0.5 });
    // The page and the evening size no step: none there.
    expect(paceOf(run, weekly, { now, unjudged: true })).not.toHaveProperty('next_best');
    // How often unset is weekly; daily on three days a week, 39 runs: 0.2; every day, 91: 0.2; monthly, 4: 1.3
    //   (2026-12-22, §95: the nearest tenth; rounded up, 0.3 and 1.4).
    expect(aim(birthday)).toBe(0.5);
    expect(aim({ ...birthday, settings: { how_often: 'daily', days: ['mon', 'wed', 'fri'] } })).toBe(0.2);
    expect(aim({ ...birthday, settings: { how_often: 'daily' } })).toBe(0.2);
    expect(aim({ ...birthday, settings: { how_often: 'monthly' } })).toBe(1.3);
    // From the best on file, wherever it is: 2 km with 6 weeks left, 0.5 more a run. The last week before the day, all of it.
    expect(aim(weekly, [km(2, 1), km(0.1, 60)], Date.parse('2027-05-08T07:30:00Z'))).toBe(2.5);
    expect(aim(weekly, [km(4, 1), km(0.1, 90)], Date.parse('2027-06-14T07:30:00Z'))).toBe(5);
    // Whole numbers keep whole steps: 2 of 5 hours, daily, 10 days to Christmas: 2.3, and at least one hour more: 3.
    expect(paceOf([at(2, 1), at(0, 11)], { target: '5 hours', kind: 'best', settings: { how_often: 'daily' } }, { unjudged: true, size: true }))
      .toMatchObject({ to_go: 3, next_best: 3 });
    // A time to beat comes down by hundredths, and a lift is not added to by an even share: neither is sized.
    expect(paceOf(sprint, { target: '9.65 s', kind: 'best' }, { unjudged: true, size: true })).not.toHaveProperty('next_best');
    expect(paceOf(lift, { target: '100 kg', kind: 'best' }, { unjudged: true, size: true })).not.toHaveProperty('next_best');
  });
  it('tries a new best once a week for one the owner goes about more than once a week, and asks for an easier one between (D-342 §109)', () => {
    // 2026-12-26 (the owner's "as much as possible") — a step every day had asked for a longer run than ever each morning:
    //   3 km toward "10 km without stopping", 12 weeks off, then 3.1, 3.2, 3.3 on three mornings running.
    const day = (date: string): number => Date.parse(`${date}T07:30:00Z`);
    const km = (value: number, on: string): AssetReading => ({ value, unit: 'km', as_of: day(on), evidence: [] } as AssetReading);
    const often = (settings: Record<string, unknown>): Patch => ({ target: '10 km without stopping', kind: 'best', by: '2027-04-10', settings });
    const every = { how_often: 'daily', every_time: true };
    // The steps left as the morning counts them, at least `apart` days from one to the next.
    const steps = (from: number, to: number, apart = 0): number => Math.floor((to - from) / DAY / Math.max(1, apart));
    const on = (date: string, settings: Record<string, unknown> = every, numbers = [km(3, '2027-01-16'), km(2.5, '2027-01-02')]): string => {
      const pace = paceOf(numbers, often(settings), { now: day(date), unjudged: true, size: true, steps })!;
      return pace.easier !== undefined ? `easier ${pace.easier}` : `best ${pace.next_best}`;
    };
    // Set on a Saturday: six days at two-thirds of it, and the try the Saturday after, one of eleven left: 0.6 more. The week
    //   after, still not beaten, one of ten: 0.7.
    expect(['2027-01-17', '2027-01-18', '2027-01-22', '2027-01-23', '2027-01-24', '2027-01-29', '2027-01-30'].map((date) => on(date)))
      .toEqual(['easier 2', 'easier 2', 'easier 2', 'best 3.6', 'easier 2', 'easier 2', 'best 3.7']);
    // Beaten on that Saturday, the week starts again; the day it was beaten on asks for no other.
    const beaten = [km(3.6, '2027-01-23'), km(3, '2027-01-16'), km(2.5, '2027-01-02')];
    expect(['2027-01-23', '2027-01-24', '2027-01-30'].map((date) => on(date, every, beaten))).toEqual(['easier 2.4', 'easier 2.4', 'best 4.2']);
    // On ticked days, the first of them once the week is up: set on Saturday the 16th, Monday the 25th, not the 27th.
    const three = { ...every, days: ['mon', 'wed', 'fri'] };
    expect(['2027-01-18', '2027-01-22', '2027-01-25', '2027-01-27', '2027-02-01'].map((date) => on(date, three)))
      .toEqual(['easier 2', 'easier 2', 'best 3.6', 'easier 2', 'best 3.7']);
    // None in the last three days before its own date, though a week has passed; the day before those, all of it.
    const near = [km(9, '2027-03-31'), km(8.5, '2027-03-25')];
    expect(['2027-04-07', '2027-04-08', '2027-04-09'].map((date) => on(date, every, near))).toEqual(['easier 6', 'easier 6', 'easier 6']);
    expect(on('2027-04-06', every, [km(9, '2027-03-30'), km(8.5, '2027-03-25')])).toBe('best 10');
    // Nor are those days counted as tries: with its date on a Monday, the Saturday before is none, so this one asks for all that is left.
    expect(paceOf([km(8, '2027-03-27'), km(7.5, '2027-03-20')], { ...often(every), by: '2027-04-12' },
      { now: day('2027-04-03'), unjudged: true, size: true, steps })).toMatchObject({ next_best: 10 });
    // Once a week, or on one day of it, each step is the try, as before; and a Daily one from before keeps its steps.
    for (const settings of [{ how_often: 'weekly', every_time: true }, { ...every, days: ['sat'] }, { how_often: 'daily' }, { how_often: 'weekly' }, {}]) {
      expect(on('2027-01-18', settings)).toMatch(/^best /u);
    }
    // From next to nothing there is no easier one: 0.1 km a day, a tenth more each time.
    expect(on('2027-01-18', every, [km(0.1, '2027-01-16')])).toBe('best 0.2');
    // Past a half marathon the long runs have their own rule (§105): this one only sizes what is shorter.
    const far = (value: number, date: string): SituationPursuitPace => paceOf([km(value, '2027-01-16'), km(value - 2, '2027-01-02')],
      { target: '50 km', kind: 'best', by: '2027-08-28', settings: every }, { now: day(date), unjudged: true, size: true, steps })!;
    expect(far(20, '2027-01-28')).toMatchObject({ easier: 13 });
    expect(far(24, '2027-01-28')).toHaveProperty('next_best');
    expect(far(24, '2027-01-28')).not.toHaveProperty('easier');
    // The page and the evening size none.
    expect(paceOf([km(3, '2027-01-16')], often(every), { now: day('2027-01-18'), unjudged: true })).not.toHaveProperty('easier');
    // A whole number stays whole: 12 push-ups in one go, 8 on the days between.
    const ups = (value: number, date: string): AssetReading => ({ value, unit: 'push-ups', as_of: day(date), evidence: [] } as AssetReading);
    expect(paceOf([ups(12, '2027-01-16'), ups(10, '2027-01-02')], { target: '50 push-ups', kind: 'best', by: '2027-04-10', settings: every },
      { now: day('2027-01-18'), unjudged: true, size: true, steps })).toMatchObject({ best: true, easier: 8 });
  });
  it('spreads a best\'s next over the steps that come before its date, as the morning gives them (D-342 §95)', () => {
    // 2026-12-21 (the owner chose "size each run for the steps that really come") — case 1's run, 91 days off: §89's
    //   step a week gave 13 runs and 0.5 km. Every other week, 7 with today's: 0.8 km.
    const now = Date.parse('2027-03-20T07:30:00Z');
    const km = (value: number, daysAgo: number): AssetReading =>
      ({ value, unit: 'km', as_of: now - daysAgo * DAY, evidence: [] } as AssetReading);
    const run = [km(0.1, 1), km(0.1, 20)];
    const weekly = { target: '5 km without stopping', kind: 'best', by: '2027-06-19',
      settings: { how_often: 'weekly' } };
    const asked: Array<[string, string]> = [];
    const steps = (from: number, to: number) => {
      asked.push([new Date(from).toISOString().slice(0, 10), new Date(to).toISOString().slice(0, 10)]);
      return Math.floor((to - from) / (14 * DAY));
    };
    expect(paceOf(run, weekly, { now, unjudged: true, size: true, steps })?.next_best).toBe(0.8);
    // Asked from today to the day before its date.
    expect(asked).toEqual([['2027-03-20', '2027-06-18']]);
    // None after today's: all that is left; given none, §89's count.
    expect(paceOf(run, weekly, { now, unjudged: true, size: true, steps: () => 0 })?.next_best).toBe(5);
    expect(paceOf(run, weekly, { now, unjudged: true, size: true })?.next_best).toBe(0.5);
    // The page and the evening, which size none, are not asked.
    asked.length = 0;
    expect(paceOf(run, weekly, { now, unjudged: true, steps })).not.toHaveProperty('next_best');
    expect(asked).toEqual([]);
  });
  it('rounds a best\'s next to the nearest grain, at least one more, and asks the rest at the end (D-342 §95)', () => {
    // 2026-12-22 (measured on case 1's year 2 rerun) — the half: 20.1 km to go after a best of 1 km, 20 runs with
    //   today's, so 1.005 km a run. Rounded up, that asked 3 km; the owner ran 2.
    const now = Date.parse('2028-01-22T07:30:00Z');
    const km = (value: number, daysAgo: number): AssetReading =>
      ({ value, unit: 'km', as_of: now - daysAgo * DAY, evidence: [] } as AssetReading);
    const half = { target: '21.1 km without stopping', kind: 'best', by: '2028-09-16',
      settings: { how_often: 'weekly' } };
    const next = (history: AssetReading[], steps: number) =>
      paceOf(history, half, { now, unjudged: true, size: true, steps: () => steps })?.next_best;
    const first = [km(1, 14), km(0, 21)];
    expect(paceOf(first, half, { now, unjudged: true, size: true, steps: () => 19 }))
      .toMatchObject({ days_left: 238, to_go: 20.1, next_best: 2 });
    // Over half a grain rounds up: 20.1 km over 13 runs, 2.5 next, so 3. Under one, still one more: over 70, 2.
    expect(next(first, 12)).toBe(3);
    expect(next(first, 69)).toBe(2);
    // With the owner's own gain of 1 km a run, still 1 more: bests of 1, 2 and 3, 18.1 km over 18 runs.
    expect(next([km(3, 1), km(2, 15), km(1, 29)], 17)).toBe(4);
    // The last run asks all that is left, 21.1 and not 21; so does one that would leave less than a km after it. One
    //   that leaves a km or more asks the nearest.
    expect(next([km(20, 1), km(0, 60)], 0)).toBe(21.1);
    expect(next([km(20, 1), km(0, 60)], 1)).toBe(21.1);
    expect(next([km(19, 1), km(0, 60)], 1)).toBe(20);
  });
  it('aims a best\'s next at the owner\'s own pace where that is more than its date\'s even share (D-342 §92)', () => {
    // 2026-12-20 (the owner: "for something simple like 5km … the goal is reachable in a month rather than the set 5 months …
    //   current may not really allow natural early completion?", then "go ahead with the early finish fix too").
    const now = Date.parse('2027-01-20T07:30:00Z');
    const km = (value: number, daysAgo: number): AssetReading => ({ value, unit: 'km', as_of: now - daysAgo * DAY, evidence: [] } as AssetReading);
    const birthday = { target: '5 km without stopping', kind: 'best', by: '2027-06-19', settings: { how_often: 'weekly' } };
    const aim = (history: AssetReading[], patch: Patch = birthday) => paceOf(history, patch, { now, unjudged: true, size: true })?.next_best;
    // 150 days and 22 weekly runs off, 2.5 km to go: the date's share is 0.11 km a run, 2.6 next (2026-12-22, §95: the
    //   nearest tenth; rounded up, 2.7). Bests of 1, 1.5, 2 and 2.5 km a week apart are half a kilometre each: 3 next.
    expect(aim([km(2.5, 1), km(2, 8), km(1.5, 15), km(1, 22)])).toBe(3);
    // One gain is no pace yet: the share.
    expect(aim([km(2.5, 1), km(1, 8)])).toBe(2.6);
    // Slower than the share, the share: 0.1 km a run with four runs left, 2.5 + 0.63 (rounded up, 3.2).
    expect(aim([km(2.5, 1), km(2.4, 8), km(2.3, 15)], { ...birthday, by: '2027-02-17' })).toBe(3.1);
    // Never past the target.
    expect(aim([km(4.8, 1), km(4.3, 8), km(3.8, 15)])).toBe(5);
  });
  describe('2026-12-23 — a long race is built up to its peak three weeks before its day, held there, then eased off (D-342 §98)', () => {
    // The owner chose "Teach a race build-up": case 1's marathon, 42.2 km on Saturday 20 October 2029, run weekly. From a
    //   best of 35.4 km its next bests went on to the whole distance on 30 June, 112 days before it.
    const km = (value: number, on: string, unit = 'km'): AssetReading =>
      ({ value, unit, as_of: Date.parse(`${on}T18:00:00Z`), evidence: [] } as AssetReading);
    const marathon = { target: '42.2 km', kind: 'best', by: '2029-10-20', settings: { how_often: 'weekly' } };
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const asked: Array<[string, string, number | undefined]> = [];
    const steps = (from: number, to: number, apart?: number) => { asked.push([day(from), day(to), apart]); return weeklySteps(from, to, apart); };
    const read = (history: AssetReading[], today: string, patch: Patch = marathon, sized = true) =>
      paceOf(history, patch, { now: Date.parse(`${today}T07:30:00Z`), unjudged: true, size: sized, steps });
    afterEach(() => { asked.length = 0; });

    it('aims the next best at four-fifths of the distance by three weeks before, the steps up to that day counted', () => {
      // 30.5 km on 24 March, 196 days to race day: 3.3 km to the peak over 13 runs to 29 September, 30.8 next. 2026-12-25
      //   (§105) — every other week's, past a half marathon; it was 26, one a week, and 30.6.
      expect(read([km(30.5, '2029-03-24'), km(25, '2029-02-03')], '2029-04-07')).toEqual({ unit: 'km', by: '2029-10-20',
        days_left: 196, state: 'unknown', to_go: 11.7, best: true, next_best: 30.8, peak: 33.8, peak_by: '2029-09-29' });
      expect(asked).toEqual([['2029-04-07', '2029-09-29', 10]]);
      // Two weeks before the peak's day, 32 km: 32.9 next, where the whole distance's share asked 34.6, past the peak.
      expect(read([km(32, '2029-09-01'), km(30.5, '2029-08-01')], '2029-09-15')?.next_best).toBe(32.9);
      // On that day all that is left to the peak, never past it: the owner's own gain of 1.2 km would ask 34.1.
      expect(read([km(32.9, '2029-09-15'), km(32, '2029-09-01'), km(30.5, '2029-08-01')], '2029-09-29')?.next_best).toBe(33.8);
    });

    it('holds a best at the peak or past it, with no next best, until the peak\'s day', () => {
      for (const best of [35.4, 33.8]) {
        expect(read([km(best, '2029-03-24'), km(25, '2029-02-03')], '2029-04-07')).toEqual({ unit: 'km', by: '2029-10-20',
          days_left: 196, state: 'unknown', to_go: Math.round((42.2 - best) * 100) / 100, best: true, peak: 33.8,
          peak_by: '2029-09-29', long_run: 33.8 });
      }
      expect(read([km(35.4, '2029-09-15'), km(25, '2029-02-03')], '2029-09-29')).toMatchObject({ long_run: 33.8 });
      expect(asked).toEqual([]);
    });

    it('eases off after the peak\'s day: two-thirds of the peak, or of a best below it, then a third in the last week', () => {
      const ease = (best: number, today: string) => read([km(best, '2029-09-29'), km(25, '2029-02-03')], today);
      expect(ease(35.4, '2029-10-06')).toEqual({ unit: 'km', by: '2029-10-20', days_left: 14, state: 'unknown', to_go: 6.8,
        best: true, peak: 33.8, peak_by: '2029-09-29', ease_to: 22.5 });
      expect(ease(35.4, '2029-09-30')?.ease_to).toBe(22.5);
      expect(ease(30.5, '2029-10-06')?.ease_to).toBe(20.3);
      expect(ease(35.4, '2029-10-12')?.ease_to).toBe(22.5);
      expect(ease(35.4, '2029-10-13')?.ease_to).toBe(11.3);
      expect(ease(35.4, '2029-10-19')?.ease_to).toBe(11.3);
      // Race day itself is the whole of it (§103), from three-quarters of it on: 30.5 km is not.
      expect(ease(35.4, '2029-10-20')).toEqual({ unit: 'km', by: '2029-10-20', days_left: 0, state: 'unknown', best: true, whole: 42.2 });
      expect(ease(30.5, '2029-10-20')).toBeUndefined();
      // No steps to a next best are counted; 2026-12-25 (§105) — only whether another comes within five days, soon after a
      //   long run and before the day.
      expect(asked).toEqual([['2029-09-30', '2029-10-05', undefined], ['2029-10-19', '2029-10-24', undefined]]);
    });

    it('is only a long race\'s: longer than a half marathon, a distance, on the morning that sizes its step', () => {
      // The half, 21.1 km, is often run whole before its day: two weeks before it, 2.6 km over two runs, 19.8 next, no
      //   easing off.
      const half = { ...marathon, target: '21.1 km' };
      expect(read([km(18.5, '2029-09-29'), km(15, '2029-08-01')], '2029-10-06', half)).toEqual({ unit: 'km', by: '2029-10-20',
        days_left: 14, state: 'unknown', to_go: 2.6, best: true, next_best: 19.8 });
      expect(asked).toEqual([['2029-10-06', '2029-10-19', 0]]);
      // Longer, in any unit of distance: 25 km peaks at 20, 26.2 miles at 21, 42.2 km read in metres at 33,760.
      expect(read([km(15.5, '2029-03-31'), km(10, '2029-02-03')], '2029-04-07', { ...marathon, target: '25 km' })?.peak).toBe(20);
      expect(read([km(15.5, '2029-03-31', 'mi'), km(10, '2029-02-03', 'mi')], '2029-04-07', { ...marathon, target: '26.2 mi' }))
        .toMatchObject({ unit: 'mi', peak: 21, peak_by: '2029-09-29' });
      expect(read([km(30500, '2029-03-31', 'm'), km(25000, '2029-02-03', 'm')], '2029-04-07')).toMatchObject({ unit: 'm', peak: 33760 });
      // A time held is no race; the page and the evening size no step, so read no peak.
      expect(paceOf([at(2, 1), at(0, 11)], { target: '50 hours', kind: 'best', settings: { how_often: 'daily' } },
        { unjudged: true, size: true })).not.toHaveProperty('peak');
      expect(read([km(35.4, '2029-03-31'), km(25, '2029-02-03')], '2029-04-07', marathon, false)).toEqual({ unit: 'km',
        by: '2029-10-20', days_left: 196, state: 'unknown', to_go: 6.8, best: true });
    });
  });
  describe('2026-12-24 — after a very long run, long runs come back in steps, then grow to the peak (D-342 §100)', () => {
    // The owner chose "Teach recovery": case 1 ran its marathon on Saturday 20 October 2029, its longest before it 35.4 km,
    //   then aimed at 50 km by 30 June 2030. Two weeks on, its best past the new peak of 40, the morning asked for 30 to 40.
    const run = (value: number, on: string, unit = 'km'): AssetReading =>
      ({ value, unit, as_of: Date.parse(`${on}T12:00:00Z`), evidence: [] } as AssetReading);
    const fifty = { target: '50 km', kind: 'best', by: '2030-06-30', settings: { how_often: 'weekly' } };
    const training = [run(35.4, '2029-03-31'), run(30.5, '2029-03-17')];
    const year = [run(42.2, '2029-10-20'), ...training];
    const read = (today: string, history: AssetReading[] = year, patch: Patch = fifty, sized = true) =>
      paceOf(history, patch, { now: Date.parse(`${today}T07:30:00Z`), unjudged: true, size: sized, steps: weeklySteps });

    it('rests for six days, then a third of the longest before it for two weeks, then two-thirds for two more', () => {
      expect(read('2029-11-03')).toEqual({ unit: 'km', by: '2030-06-30', days_left: 239, state: 'unknown', to_go: 7.8, best: true,
        recover_to: 11.8 });
      const sizes = ['2029-10-21', '2029-10-26', '2029-10-27', '2029-11-03', '2029-11-04', '2029-11-17'].map((day) => read(day)?.recover_to);
      expect(sizes).toEqual([0, 0, 11.8, 11.8, 23.6, 23.6]);
      expect(read('2029-11-18')).not.toHaveProperty('recover_to');
    });

    it('then grows from the longest before it to the new peak by the peak\'s day, evenly, and eases off after it', () => {
      expect(read('2029-12-01')).toEqual({ unit: 'km', by: '2030-06-30', days_left: 211, state: 'unknown', to_go: 7.8, best: true,
        peak: 40, peak_by: '2030-06-09', long_run: 35.7 });
      // Four weeks after the run, 35.4; half of the 204 days on to 9 June, half of the 4.6 km; on that day, the peak.
      expect(['2029-11-18', '2029-12-29', '2030-02-27', '2030-06-09'].map((day) => read(day)?.long_run)).toEqual([35.4, 36.3, 37.7, 40]);
      expect(read('2030-06-10')).toMatchObject({ peak: 40, ease_to: 26.7 });
      expect(read('2030-06-10')).not.toHaveProperty('long_run');
      // Trained to the peak before it: held there.
      expect(read('2029-12-01', [run(42.2, '2029-10-20'), run(40.5, '2029-09-29'), ...training])?.long_run).toBe(40);
    });

    it('is a marathon or longer: the first on file, or a tenth past the best before it, never a build-up\'s next best', () => {
      expect(read('2029-11-03', [run(42, '2029-10-20'), ...training])?.recover_to).toBe(11.8);
      expect(read('2029-11-03', [run(41.9, '2029-10-20'), ...training])).toMatchObject({ long_run: 40 });
      // The first that long, after a training run of 40.5 km: a third of the peak, which is less.
      expect(read('2029-11-03', [run(42.2, '2029-10-20'), run(40.5, '2029-09-29'), ...training])?.recover_to).toBe(13.3);
      // Past a marathon of last year by 18%, on the way to 60 km; by 7%, a next best on the way to 100 km goes on.
      const last = [run(42.2, '2028-10-21'), run(35.4, '2028-03-31')];
      expect(read('2029-11-03', [run(50, '2029-10-20'), ...last], { ...fifty, target: '60 km' })?.recover_to).toBe(14.1);
      const hundred = read('2029-11-03', [run(45, '2029-10-20'), ...last], { ...fifty, target: '100 km' });
      expect(hundred).toMatchObject({ peak: 80, next_best: 49.8 });
      expect(hundred).not.toHaveProperty('recover_to');
      // A small new best since does not start the weeks again, nor end them.
      expect(read('2029-11-12', [run(43, '2029-11-10'), ...year])?.recover_to).toBe(23.6);
      // With nothing on file before it, when it was run is not known.
      expect(read('2029-11-03', [run(42.2, '2029-10-20')])).toMatchObject({ long_run: 40 });
    });

    it('comes before the next best of a longer race, and gives way to a shorter easing off', () => {
      const hundred = { ...fifty, target: '100 km' };
      expect(read('2029-11-03', year, hundred)).toEqual({ unit: 'km', by: '2030-06-30', days_left: 239, state: 'unknown', to_go: 57.8,
        best: true, recover_to: 11.8 });
      expect(read('2029-12-01', year, hundred)).toHaveProperty('next_best');
      // Another race five weeks after it, its peak's day 3 November: back at 23.6 km, under two-thirds of its peak; in its
      //   last week a third of the peak, 12 km, is less.
      const again = { ...fifty, target: '45 km', by: '2029-11-24' };
      expect(read('2029-11-04', year, again)).toMatchObject({ recover_to: 23.6 });
      expect(read('2029-11-17', year, again)).toMatchObject({ peak: 36, ease_to: 12 });
      expect(read('2029-11-17', year, again)).not.toHaveProperty('recover_to');
    });

    it('is read in any unit of distance, only for a distance, and only on the morning that sizes its step', () => {
      const metres = [run(42200, '2029-10-20', 'm'), run(35400, '2029-03-31', 'm')];
      expect(read('2029-11-03', metres)).toMatchObject({ unit: 'm', recover_to: 11800 });
      const miles = [run(26.2, '2029-10-20', 'mi'), run(22, '2029-03-31', 'mi')];
      expect(read('2029-11-03', miles, { ...fifty, target: '31 mi' })).toMatchObject({ unit: 'mi', recover_to: 7.3 });
      const held = [run(60, '2029-10-20', 'minutes'), run(35, '2029-03-31', 'minutes')];
      expect(read('2029-11-03', held, { ...fifty, target: '90 minutes' })).not.toHaveProperty('recover_to');
      expect(read('2029-11-03', year, fifty, false)).toEqual({ unit: 'km', by: '2030-06-30', days_left: 239, state: 'unknown', to_go: 7.8,
        best: true });
      // The run counts before the history read holds it.
      expect(pursuitPace(pursuit(year, fifty), { history: training, now: Date.parse('2029-11-03T07:30:00Z'), timeZone: 'UTC', unjudged: true,
        size: true })?.recover_to).toBe(11.8);
    });
  });

  describe('2026-12-24 — after a long break the usual comes back in steps, and a date too soon for it gets a later one (D-342 §102)', () => {
    // The owner, asked "Should I fix that before recording? … long runs would build back up after a long break, and Recued
    //   would offer a later date": "yes". Case 1's fourth year: an ankle sprained after 37.9 km on Saturday 9 March 2030,
    //   50 km aimed at by 30 June, the first run back, 3 km, on 11 May: a week later the morning's long run was 39.5 km.
    const run = (value: number, on: string, unit = 'km'): AssetReading =>
      ({ value, unit, as_of: Date.parse(`${on}T12:00:00Z`), evidence: [] } as AssetReading);
    const fifty = { target: '50 km', kind: 'best', by: '2030-06-30', settings: { how_often: 'weekly' } };
    // Its usual is the longest before the marathon, 35.4 km (§100): over eight weeks off, 1.97 km a week.
    const year = [run(42.2, '2029-10-20'), run(35.4, '2029-03-31')];
    const did = (on: string, said: string): PaceSession => ({ day: Date.parse(`${on}T00:00:00Z`), said });
    const ran = (on: string, km: number) => did(on, `Ran ${km} km without stopping at 08:00 with the club`);
    // As case 1 has them from the marathon on, none over four weeks apart.
    const winter = ([['2029-11-03', 11.8], ['2029-11-17', 23.6], ['2029-12-01', 27], ['2029-12-15', 30], ['2030-01-12', 31], ['2030-01-26', 36.6],
      ['2030-02-09', 37], ['2030-02-23', 37.4], ['2030-03-09', 37.9]] as const).map(([on, km]) => ran(on, km));
    const saturdays = (from: string, to: string, every = 7): string[] => {
      const days: string[] = [];
      for (let at = Date.parse(from); at <= Date.parse(to); at += every * DAY) days.push(new Date(at).toISOString().slice(0, 10));
      return days;
    };
    // Weekly, its steps every other week: a break is over four weeks (`stepAfterBreak`).
    const isBreak = (last: number, next: number) => next - last > 28 * DAY;
    const read = (today: string, sessions: PaceSession[] | undefined, patch: Patch = fifty, history: AssetReading[] = year, size = true, rhythm = isBreak) =>
      pursuitPace(pursuit(history, patch), { history, now: Date.parse(`${today}T07:30:00Z`), timeZone: 'UTC', unjudged: true, size,
        steps: weeklySteps, ...(sessions ? { sessions, isBreak: rhythm } : {}) });
    const left = (days_left: number) => ({ unit: 'km', by: '2030-06-30', days_left, state: 'unknown', to_go: 7.8, best: true });

    it('names no size on the return, then one a little past the longest since', () => {
      expect(read('2030-05-11', winter)).toEqual({ ...left(50), returning: true });
      const back = [...winter, ran('2030-05-11', 3)];
      expect(read('2030-05-18', back)).toEqual({ ...left(43), back_to: 5, later_date: '2030-12-07' });
      // In whatever order the sessions come.
      expect(read('2030-05-18', [...back].reverse())).toMatchObject({ back_to: 5 });
      // By the best alone, as before, where no sessions are given: the page, the evening.
      expect(read('2030-05-18', undefined)).toMatchObject({ peak: 40, long_run: 39.5 });
      // Three days on, three days' worth.
      expect(read('2030-05-14', back)).toMatchObject({ back_to: 3.8 });
      // Every other week, two weeks' worth, and never more; a week's after a shorter one that came since.
      expect(read('2030-05-25', back)).toMatchObject({ back_to: 6.9 });
      expect(read('2030-06-01', back)).toMatchObject({ back_to: 6.9 });
      expect(read('2030-06-01', [...back, ran('2030-05-25', 2)])).toMatchObject({ back_to: 5 });
      expect(read('2030-05-25', [...back, ran('2030-05-22', 2)])).toMatchObject({ back_to: 5 });
    });

    it('grows week by week to the usual, then from it to the peak by the peak\'s day', () => {
      const moved = { ...fifty, by: '2030-12-07' };
      const sessions = [...winter, ran('2030-05-11', 3)];
      const asked = saturdays('2030-05-18', '2030-08-31').map((day) => {
        const pace = read(day, sessions, moved)!; const km = pace.back_to ?? pace.easy_run!; sessions.push(ran(day, km)); return km;
      });
      // 2026-12-25 (§105) — then an easier one between the runs longer than a half marathon, each two weeks' worth on; it
      //   was 23, 25, 27, 29, 31, 33 and 35 km, week after week.
      expect(asked).toEqual([5, 7, 9, 11, 13, 15, 17, 19, 21, 15.3, 24.9, 17.9, 28.8, 20.5, 32.7, 23.1]);
      // Two weeks on from 32.7 km, the usual and no more.
      expect(read('2030-09-07', sessions, moved)).toMatchObject({ back_to: 35.4 });
      // Back on that day, 70 days before 16 November: two weeks of them are 0.9 of the 4.6 km left to the peak, six 2.8.
      const back = [...sessions, ran('2030-09-07', 35.4)];
      expect(read('2030-09-21', back, moved)).toMatchObject({ peak: 40, peak_by: '2030-11-16', long_run: 36.3 });
      expect(read('2030-09-21', back, moved)).not.toHaveProperty('back_to');
      const held = back.concat(saturdays('2030-09-21', '2030-11-02', 14).map((day) => ran(day, 36)));
      const upTo = (day: string) => held.filter((each) => each.day < Date.parse(day));
      expect(read('2030-10-19', upTo('2030-10-19'), moved)).toMatchObject({ long_run: 38.2 });
      expect(read('2030-11-16', held, moved)).toMatchObject({ long_run: 40 });
    });

    it('takes as long as the break lasted, twelve weeks after more than eight', () => {
      // Five weeks off: two-thirds of 35.4 km in five weeks, 4.7 a week.
      expect(read('2030-04-20', [...winter, ran('2030-04-13', 12)])).toMatchObject({ back_to: 16.7 });
      // Six, in six (3.9 a week), until over eight weeks have gone since one of half the usual: then in twelve.
      const six = [...winter, ran('2030-04-20', 3)];
      expect(read('2030-04-27', six)).toMatchObject({ back_to: 6.9 });
      expect(read('2030-05-11', [...six, ran('2030-04-27', 6.9), ran('2030-05-04', 10.8)])).toMatchObject({ back_to: 12.8 });
      expect(read('2030-05-12', [...winter, ran('2030-05-05', 3)])).toMatchObject({ back_to: 5 });
      // Four weeks is no break by its rhythm.
      expect(read('2030-04-13', [...winter, ran('2030-04-06', 12)])).toMatchObject({ peak: 40, long_run: 38.7 });
    });

    it('is over eight weeks with none of half the usual too, whatever shorter runs they held', () => {
      const short = saturdays('2030-03-16', '2030-05-04').map((day) => ran(day, 14));
      expect(read('2030-05-04', [...winter, ...short.slice(0, -1)])).toMatchObject({ long_run: 39.2 });
      expect(read('2030-05-05', [...winter, ...short.slice(0, -1)])).toMatchObject({ back_to: 16.2 });
      expect(read('2030-05-11', [...winter, ...short])).toMatchObject({ back_to: 16 });
      // Half of it since, 17.7 km: no break.
      expect(read('2030-05-11', [...winter, ...short.slice(0, -1), ran('2030-05-04', 17.7)])).toMatchObject({ long_run: 39.3 });
    });

    it('leaves sessions that name no size to the model: a number that has not kept up, after four weeks of them', () => {
      const exercises = saturdays('2030-03-16', '2030-05-04').map((day) => did(day, 'Did the ankle exercises: calf raises and balance'));
      expect(read('2030-05-11', [...winter, ...exercises])).toEqual({ unit: 'km', by: '2030-06-30', days_left: 50, state: 'not_current' });
      expect(read('2030-04-06', [...winter, ...exercises.slice(0, 3)])).toMatchObject({ long_run: 38.6 });
      // However few runs are on record before them: whether they usually say how far is read up to the last that does.
      expect(read('2030-05-11', [...winter.slice(-4), ...exercises])).toMatchObject({ state: 'not_current' });
      // Then a first run of 3 km: a break, by its size, after nine weeks of them or five.
      expect(read('2030-05-18', [...winter, ...exercises, ran('2030-05-11', 3)])).toMatchObject({ back_to: 5 });
      expect(read('2030-04-20', [...winter, ...exercises.slice(0, 4), ran('2030-04-13', 3)])).toMatchObject({ back_to: 7.7 });
      // A monthly run has none in five weeks: its one session since says nothing new.
      const monthly = (last: number, next: number) => next - last > 62 * DAY;
      expect(read('2030-04-13', [...winter, ...exercises.slice(0, 4)], fifty, year, true, monthly)).toMatchObject({ long_run: 38.7 });
      // Nor do three weeks of them once its steps come every week, as they do from March, and a break is over two.
      const weekly = (last: number, next: number) => next - last > (last < Date.parse('2030-03-01') ? 28 : 14) * DAY;
      expect(read('2030-03-30', [...winter, ...exercises.slice(0, 2)], fifty, year, true, weekly)).toMatchObject({ long_run: 38.4 });
      // Or one of more than half the usual: runs whose length went unsaid, no break.
      const club = saturdays('2030-03-16', '2030-05-04').map((day) => did(day, 'Ran with the club'));
      expect(read('2030-05-18', [...winter, ...club, ran('2030-05-11', 24)])).toMatchObject({ long_run: 39.5 });
    });

    it('stays a return for four weeks after a break while none since names a size', () => {
      const since = saturdays('2030-04-13', '2030-05-18').map((day) => did(day, 'Ran round the park'));
      expect(read('2030-04-20', [...winter, ...since.slice(0, 1)])).toEqual({ ...left(71), returning: true });
      expect(read('2030-05-11', [...winter, ...since.slice(0, 4)])).toEqual({ ...left(50), returning: true });
      expect(read('2030-05-12', [...winter, ...since.slice(0, 4)])).toEqual({ unit: 'km', by: '2030-06-30', days_left: 49, state: 'not_current' });
      expect(read('2030-05-18', [...winter, ...since.slice(0, 5)])).toEqual({ unit: 'km', by: '2030-06-30', days_left: 43, state: 'not_current' });
      // Another break since: a return again.
      expect(read('2030-05-18', [...winter, ...since.slice(0, 1)])).toEqual({ ...left(43), returning: true });
      // A break, whatever the first to name a size: from it, over the days since the last before.
      expect(read('2030-05-25', [...winter, ...since.slice(0, 5), ran('2030-05-18', 12)])).toMatchObject({ back_to: 14 });
    });

    it('goes by the days since the return where most sessions name no size', () => {
      const club = [...saturdays('2030-01-26', '2030-03-09', 14), ...saturdays('2030-05-11', '2030-08-17')].map((day) => did(day, 'Ran with the club'));
      const upTo = (day: string) => club.filter((each) => each.day < Date.parse(day));
      const moved = { ...fifty, by: '2030-12-28' };
      expect(read('2030-05-11', upTo('2030-05-11'), moved)).toMatchObject({ returning: true });
      // A third of 35.4 km and a week's worth; twelve weeks on, the whole.
      expect(read('2030-05-18', upTo('2030-05-18'), moved)).toMatchObject({ back_to: 13.8 });
      expect(read('2030-07-27', upTo('2030-07-27'), moved)).toMatchObject({ back_to: 33.4 });
      expect(read('2030-08-03', upTo('2030-08-03'), moved)).toMatchObject({ long_run: 35.4 });
      expect(read('2030-08-24', upTo('2030-08-24'), moved)).toMatchObject({ long_run: 36.2 });
      // With no session at all, by its numbers on file: a break since the last.
      expect(read('2030-05-11', [], moved)).toMatchObject({ returning: true });
    });

    it('gives way to a shorter easing off before the day, and to a shorter coming back from a very long run', () => {
      const sessions = [...winter, ...saturdays('2030-05-11', '2030-06-22').map((day, at) => ran(day, 3 + 2 * at))];
      const upTo = (day: string) => sessions.filter((each) => each.day < Date.parse(day));
      // Two weeks before, 26.7 km is more than the way back's 13; in the last week, 13.3 is less than its 15.6.
      expect(read('2030-06-15', upTo('2030-06-15'))).toMatchObject({ back_to: 13 });
      expect(read('2030-06-15', upTo('2030-06-15'))).not.toHaveProperty('ease_to');
      expect(read('2030-06-24', upTo('2030-06-24'))).toMatchObject({ ease_to: 13.3 });
      expect(read('2030-06-24', upTo('2030-06-24'))).not.toHaveProperty('back_to');
      // Fifteen days off after the marathon, a break where steps come every week: 20 km since and 11 a week, over its 23.6.
      const every = (last: number, next: number) => next - last > 14 * DAY;
      const after = (km: number) => read('2029-11-11', [ran('2029-10-20', 42.2), ran('2029-11-04', km)], fifty, year, true, every);
      expect(after(20)).toMatchObject({ recover_to: 23.6 }); expect(after(20)).not.toHaveProperty('back_to');
      expect(after(8)).toMatchObject({ back_to: 19 }); expect(after(8)).not.toHaveProperty('recover_to');
    });

    it('offers a later date only where its own no longer fits: the weeks back, then a tenth more a week', () => {
      const back = [...winter, ran('2030-05-11', 3)];
      // From this morning's 5 km to the peak's 40: 118 days, 13 September, so a date three weeks after that or later stands.
      expect(read('2030-05-18', back, { ...fifty, by: '2030-10-04' })).not.toHaveProperty('later_date');
      expect(read('2030-05-18', back, { ...fifty, by: '2030-10-03' })).toMatchObject({ later_date: '2030-12-07' });
      // A half marathon, its best 15 km: four-fifths of it by its date in 103 days; the whole, with easier weeks, in 26.
      const half = { ...fifty, target: '21.1 km' }; const fifteen = [run(15, '2030-03-09')];
      const jogs = [ran('2030-02-23', 14), ran('2030-03-09', 15), ran('2030-05-11', 3)];
      expect(read('2030-05-18', jogs, half, fifteen)).toMatchObject({ to_go: 6.1, back_to: 3.8, later_date: '2030-11-16' });
      expect(read('2030-05-18', jogs, { ...half, by: '2030-08-29' }, fifteen)).not.toHaveProperty('later_date');
      expect(read('2030-05-18', jogs, { ...half, by: '2030-08-28' }, fifteen)).toMatchObject({ later_date: '2030-11-16' });
    });

    it('leaves a date still in reach alone, counting from the size this morning asks for', () => {
      // A step every other Saturday, 14 December agreed: 23.6 km four weeks ago, 27.5 this morning, six weeks to the peak.
      const other = [...winter, ...saturdays('2030-05-11', '2030-09-14', 14).map((day, at) => ran(day, [3, 5, 8, 8.5, 11.9, 15.8, 15.9, 19.7, 21, 23.6][at]!))];
      const agreed = { ...fifty, by: '2030-12-14' };
      expect(read('2030-10-12', other, agreed)).toMatchObject({ back_to: 27.5 });
      expect(read('2030-10-12', other, agreed)).not.toHaveProperty('later_date');
      // The same morning for a date two weeks sooner: too soon.
      expect(read('2030-10-12', other, { ...agreed, by: '2030-11-30' })).toHaveProperty('later_date');
    });

    it('grows by tenths where a week adds under one, then goes back to its next bests', () => {
      const ten = { ...fifty, target: '10 km' }; const five = [run(5, '2030-03-09'), run(4, '2030-02-09')];
      const jogs = [ran('2030-02-23', 4), ran('2030-03-09', 5), ran('2030-05-11', 2)];
      expect(read('2030-05-18', jogs, ten, five)).toMatchObject({ back_to: 2.3 });
      const again = read('2030-05-25', [...jogs, ran('2030-05-18', 4.8)], ten, five);
      expect(again).toHaveProperty('next_best');
      expect(again).not.toHaveProperty('back_to');
    });

    it('is for a distance or a time that builds up, on the morning that sizes its step', () => {
      const held = [run(210, '2030-03-09', 's'), run(180, '2030-02-09', 's')];
      const plank = { ...fifty, target: '5 min', settings: { how_often: 'weekly' } };
      const holds = [did('2030-02-23', 'Held a plank for 3 min 20 s'), did('2030-03-09', 'Held a plank for 3 min 30 s'), did('2030-05-11', 'Held a plank for 1 min 10 s')];
      expect(read('2030-05-18', holds, plank, held)).toMatchObject({ unit: 's', back_to: 82 });
      // A weight, or a time to beat, has what is left alone, as before.
      const lifts = [did('2030-02-23', 'Lifted 75 kg'), did('2030-03-09', 'Lifted 80 kg'), did('2030-05-11', 'Lifted 40 kg')];
      const heavy = read('2030-05-18', lifts, { ...fifty, target: '100 kg' }, [run(80, '2030-03-09', 'kg'), run(60, '2029-12-09', 'kg')]);
      expect(heavy).toEqual({ unit: 'kg', by: '2030-06-30', days_left: 43, state: 'unknown', to_go: 20, best: true });
      const fast = read('2030-05-18', [did('2030-03-09', 'Ran it in 27 min'), did('2030-05-11', 'Ran it in 35 min')], { ...fifty, target: '25 min' },
        [run(27, '2030-03-09', 'min'), run(30, '2030-01-09', 'min')]);
      expect(fast).toEqual({ unit: 'min', by: '2030-06-30', days_left: 43, state: 'unknown', to_go: 2, best: true });
      expect(read('2030-05-18', [...winter, ran('2030-05-11', 3)], fifty, year, false)).toEqual(left(43));
    });
  });
});

describe('2026-12-24 — a goal\'s own day, and a distance run before (D-342 §103, §104)', () => {
  const run = (value: number, on: string, unit = 'km'): AssetReading =>
    ({ value, unit, as_of: Date.parse(`${on}T12:00:00Z`), evidence: [] } as AssetReading);
  const day = (on: string) => Date.parse(`${on}T00:00:00Z`);
  const did = (on: string, said: string): PaceSession => ({ day: day(on), said });
  const ran = (on: string, km: number) => did(on, `Ran ${km} km without stopping at 08:00 with the club`);
  // Weekly, its steps every other week: a break is over four weeks (`stepAfterBreak`).
  const isBreak = (last: number, next: number) => next - last > 28 * DAY;
  const read = (today: string, sessions: PaceSession[] | undefined, patch: Patch, history: AssetReading[], size = true) =>
    pursuitPace(pursuit(history, patch), { history, now: Date.parse(`${today}T07:30:00Z`), timeZone: 'UTC', unjudged: true, size,
      steps: weeklySteps, ...(sessions ? { sessions, isBreak } : {}) });
  const onItsDay = (by: string, whole: number, unit = 'km') => ({ unit, by, days_left: 0, state: 'unknown', best: true, whole });

  describe('the day itself asks for the whole of it, near enough to it', () => {
    // The owner, asked "Should Recued say "today is the day" on a goal's own date? … if they've already run three-quarters
    //   of the distance since the break, the morning asks for all of it": "go ahead". Case 1's fourth year: 50 km on
    //   Saturday 14 December 2030, nine weeks off in the spring, its longest since then 38.5 km.
    const fifty = { target: '50 km', kind: 'best', by: '2030-12-14', settings: { how_often: 'weekly' } };
    const year = [run(42.2, '2029-10-20'), run(35.4, '2029-03-31')];
    const back = (longest: number) => ([['2030-03-09', 37.9], ['2030-05-11', 3], ['2030-06-08', 8], ['2030-07-06', 14], ['2030-08-03', 18],
      ['2030-08-31', 19.9], ['2030-09-28', 27.7], ['2030-10-19', 35.4], ['2030-11-16', longest], ['2030-11-30', 26.7],
      ['2030-12-07', 13.3]] as const).map(([on, km]) => ran(on, km));

    it('from three-quarters of it since the break, on that morning only', () => {
      expect(read('2030-12-14', back(38.5), fifty, year)).toEqual(onItsDay('2030-12-14', 50));
      expect(read('2030-12-14', back(37.5), fifty, year)).toEqual(onItsDay('2030-12-14', 50));
      expect(read('2030-12-14', back(37.4), fifty, year)).toBeUndefined();
      expect(read('2030-12-07', back(38.5).slice(0, -1), fifty, year)).toMatchObject({ days_left: 7, ease_to: 13.3 });
      expect(read('2030-12-15', back(38.5), fifty, year)).toBeUndefined();
      // The page and the evening size no step.
      expect(read('2030-12-14', back(38.5), fifty, year, false)).toBeUndefined();
    });

    it('goes by the last twelve weeks, and by the best where most of them say no size', () => {
      // 45 km in the summer, 20 km at most for the fourteen weeks since: how far they go now.
      const summer = [ran('2030-08-10', 40), ran('2030-08-24', 45)];
      const lately = ['2030-09-14', '2030-10-05', '2030-10-26', '2030-11-16', '2030-12-07'];
      const best = [run(45, '2030-08-24'), run(40, '2030-08-10'), run(30, '2030-06-01')];
      expect(read('2030-12-14', [...summer, ...lately.map((on) => ran(on, 20))], fifty, best)).toBeUndefined();
      // One who never says how far is known by the best alone; one who stopped saying, by no number (§102).
      const club = lately.map((on) => did(on, 'Ran with the club'));
      expect(read('2030-12-14', club, fifty, best)).toEqual(onItsDay('2030-12-14', 50));
      expect(read('2030-12-14', [...club, ran('2030-12-10', 12)], fifty, best)).toEqual(onItsDay('2030-12-14', 50));
      // A best set in those weeks counts, whether or not a session names it.
      expect(read('2030-12-14', lately.map((on) => ran(on, 20)), fifty, [run(45, '2030-10-26'), run(30, '2030-06-01')]))
        .toEqual(onItsDay('2030-12-14', 50));
      expect(read('2030-12-14', [...summer, ...club], fifty, best))
        .toMatchObject({ state: 'not_current' });
      expect(read('2030-12-14', undefined, fifty, best)).toEqual(onItsDay('2030-12-14', 50));
      // Twelve weeks and a day is over it: 21 September to 14 December is twelve.
      expect(read('2030-12-14', [ran('2030-09-21', 40), ...lately.map((on) => ran(on, 20))], fifty, best)).toEqual(onItsDay('2030-12-14', 50));
      expect(read('2030-12-14', [ran('2030-09-20', 40), ...lately.map((on) => ran(on, 20))], fifty, best)).toBeUndefined();
      // One who seldom says how far, six weeks off in the autumn: by the longest since, 12 km.
      const seldom = ['2030-07-06', '2030-07-27', '2030-08-17', '2030-09-07', '2030-10-19', '2030-11-09', '2030-11-30'].map((on) => did(on, 'Ran with the club'));
      expect(read('2030-12-14', [...seldom, ran('2030-12-07', 12)], fifty, best)).toBeUndefined();
      // Words that name more than they ever ran are no run of it.
      expect(read('2030-12-14', [...lately.map((on) => ran(on, 20)), did('2030-11-23', 'Entered the 50 km race')], fifty, best)).toBeUndefined();
    });

    it('never the whole of it on the return from a break, after weeks that name no size, or in the four weeks after a very long run', () => {
      expect(read('2030-12-14', [ran('2030-11-02', 38.5)], fifty, year)).toMatchObject({ days_left: 0, returning: true });
      const exercises = ['2030-10-26', '2030-11-09', '2030-11-23', '2030-12-07'].map((on) => did(on, 'Did the ankle exercises'));
      const autumn = [ran('2030-09-14', 34), ran('2030-09-28', 36), ran('2030-10-05', 37), ran('2030-10-12', 38.5)];
      expect(read('2030-12-14', [...autumn, ...exercises], fifty, year))
        .toEqual({ unit: 'km', by: '2030-12-14', days_left: 0, state: 'not_current' });
      const marathon = [run(42.2, '2030-11-16'), run(35.4, '2030-09-28')];
      expect(read('2030-12-14', [ran('2030-09-28', 35.4), ran('2030-11-16', 42.2), ran('2030-12-07', 11)], fifty, marathon)).toBeUndefined();
      expect(read('2030-12-15', [ran('2030-09-28', 35.4), ran('2030-11-16', 42.2), ran('2030-12-07', 11)], { ...fifty, by: '2030-12-15' }, marathon))
        .toEqual(onItsDay('2030-12-15', 50));
    });

    it('for any best that builds up but a weight; never a time to beat, a total, or one at its target already', () => {
      const by = '2030-12-14'; const ago = '2030-12-07'; const start = '2030-03-01';
      expect(read(by, [ran(ago, 8.2)], { ...fifty, target: '10 km' }, [run(8.2, ago), run(2, start)])).toEqual(onItsDay(by, 10));
      expect(read(by, undefined, { ...fifty, target: '50 push-ups' }, [run(42, ago, 'push-ups'), run(10, start, 'push-ups')]))
        .toEqual(onItsDay(by, 50, 'push-ups'));
      expect(read(by, undefined, { ...fifty, target: '1 h' }, [run(50, ago, 'min'), run(20, start, 'min')])).toEqual(onItsDay(by, 60, 'min'));
      expect(read(by, undefined, { ...fifty, target: '100 kg' }, [run(95, ago, 'kg'), run(60, start, 'kg')])).toBeUndefined();
      expect(read(by, undefined, { ...fifty, target: '25 min' }, [run(26, ago, 'min'), run(32, start, 'min')])).toBeUndefined();
      expect(read(by, undefined, { ...fifty, target: '30 hours', kind: 'total' }, [run(28, ago, 'hours'), run(1, start, 'hours')])).toBeUndefined();
      expect(read(by, undefined, { ...fifty, target: '10 km' }, [run(12, ago), run(2, start)])).toBeUndefined();
    });

    it('is a day its step comes on, whatever its How often, on one of its Days of week', () => {
      const at = (today: string) => Date.parse(`${today}T07:30:00Z`);
      const on = (today: string, sessions: PaceSession[], patch: Patch = fifty) => pursuitWholeOn(pursuit(year, patch),
        { history: year, now: at(today), timeZone: 'UTC', sessions, isBreak });
      expect(on('2030-12-08', back(38.5))).toBe(day('2030-12-14'));
      expect(on('2030-12-14', back(38.5))).toBe(day('2030-12-14'));
      expect(on('2030-12-15', back(38.5))).toBeUndefined();
      expect(on('2030-12-08', back(30))).toBeUndefined();
      expect(on('2030-12-08', back(38.5), { ...fifty, by: undefined })).toBeUndefined();
      // Weekly, done the day before: due in a week, and on the day itself. Offered or done that day, no more.
      const candidate = { id: 'run', every_days: 7, last_done: at('2030-12-13'), whole_on: day('2030-12-14') };
      const scale = { dates: [{ since: day('2030-01-01'), on: day('2030-12-14') }] };
      const comes = (today: string, patch: object = {}, offered?: number) =>
        new Date(stepComesOn({ ...candidate, scale, ...patch }, offered, 'UTC', at(today))).toISOString().slice(0, 10);
      expect(comes('2030-12-13')).toBe('2030-12-14');
      expect(comes('2030-12-14')).toBe('2030-12-14');
      expect(comes('2030-12-14', { whole_on: undefined })).not.toBe('2030-12-14');
      expect(comes('2030-12-14', {}, at('2030-12-14'))).not.toBe('2030-12-14');
      expect(comes('2030-12-14', { last_done: at('2030-12-14') })).not.toBe('2030-12-14');
      expect(comes('2030-12-15')).not.toBe('2030-12-14');
      // A Saturday, kept to Sundays.
      expect(comes('2030-12-13', { days: ['sun'] })).not.toBe('2030-12-14');
      // A step due before it still comes first.
      expect(comes('2030-12-08', { last_done: at('2030-12-01') })).toBe('2030-12-08');
      expect(stepAfterBreak(candidate, pursuitDayMs(at('2030-12-13'), 'UTC'), day('2030-12-14'))).toBe(false);
    });
  });

  describe('a distance run before is still to be run on its day', () => {
    // The owner, told "They hand out water at the 2030 marathon, ask for the next one after the 50 km, and run it on 18
    //   October 2031 … Recued would count that distance as already reached and plan no training for it": "go ahead".
    const again = { target: '42.2 km', kind: 'best', by: '2031-10-18', settings: { how_often: 'weekly' } };
    const years = [run(50, '2030-12-14'), run(42.2, '2029-10-20'), run(35.4, '2029-03-31'), run(5, '2027-06-19')];
    const fall = [ran('2030-10-19', 35.4), ran('2030-11-16', 38.5), ran('2030-11-30', 26.7), ran('2030-12-07', 13.3), ran('2030-12-14', 50)];
    const left = (days_left: number) => ({ unit: 'km', by: '2031-10-18', days_left, state: 'unknown', best: true });

    it('is not reached until its day is past, a long distance only', () => {
      const done = (today: string, patch: Patch = again, history = years) => pursuitTargetDone(pursuit(history, patch), history, day(today));
      expect([done('2030-12-21'), done('2031-10-18'), done('2031-10-19')]).toEqual([false, false, true]);
      expect(done('2030-12-21', { ...again, by: undefined })).toBe(true);
      expect(done('2030-12-21', { ...again, target: '21.1 km' })).toBe(true);
      expect(done('2030-12-21', { ...again, target: '26.2 mi' })).toBe(false);
      expect(done('2030-12-21', { ...again, target: '55 km' })).toBe(false);
      expect(done('2030-12-21', { target: '40 km', kind: 'total', by: '2031-10-18' })).toBe(true);
      // Coming down from 100 km to 42.2 is no distance to run on a day.
      expect(done('2030-12-21', again, [run(40, '2030-12-14'), run(100, '2029-10-20')])).toBe(true);
      const hours = (target: string) => done('2030-12-21', { target, kind: 'best', by: '2031-10-18' },
        [run(4.7, '2029-10-20', 'h'), run(6, '2029-03-31', 'h')]);
      expect([hours('4 h'), hours('5 h')]).toEqual([false, true]);
    });

    it('comes back from the 50 km, then builds up to it from two-thirds of its peak', () => {
      expect(read('2030-12-21', fall, again, years)).toEqual({ ...left(301), recover_to: 11.3 });
      const sessions = [...fall]; const sizes: Array<number | undefined> = [];
      for (let at = day('2030-12-28'); at <= day('2031-10-11'); at += (at < day('2031-08-09') ? 14 : 7) * DAY) {
        const on = new Date(at).toISOString().slice(0, 10); const pace = read(on, sessions, again, years)!;
        const km = pace.recover_to ?? pace.ease_to ?? pace.easy_run ?? pace.long_run!; sizes.push(km); sessions.push(ran(on, km));
      }
      // Held at its peak from the first of them, as a best past it is, it was 33.8 km from 12 January on. 2026-12-25 (§105) —
      //   each week from 9 August, it went on through 32, 32.6, 33.2 and 33.8 km: now an easier one in their place.
      expect(sizes).toEqual([11.3, 22.5, 23.1, 23.8, 24.4, 25, 25.6, 26.2, 26.8, 27.4, 28, 28.6, 29.2, 29.8, 30.5, 31.1, 31.7, 21.3,
        32.3, 21.7, 32.9, 22.1, 33.5, 22.5, 22.5, 11.3]);
      expect(read('2031-01-25', sessions.filter((each) => each.day < day('2031-01-25')), again, years))
        .toEqual({ ...left(266), peak: 33.8, peak_by: '2031-09-27', long_run: 23.1 });
      expect(read('2031-10-18', sessions, again, years)).toEqual(onItsDay('2031-10-18', 42.2));
      // Past its target since the 50 km, its best says nothing of now: 30 km at most lately is not near enough.
      const less = sessions.map((each) => /3[1-3]/.test(each.said) ? { ...each, said: 'Ran 30 km' } : each);
      expect(read('2031-10-18', less, again, years)).toBeUndefined();
      // The page and the evening have no pace for it.
      expect(read('2031-01-25', sessions, again, years, false)).toBeUndefined();
      expect(read('2031-10-19', sessions, again, years)).toBeUndefined();
    });

    it('comes back from a long break to that two-thirds, then goes on', () => {
      const spring = [...fall, ran('2030-12-28', 11.3), ran('2031-01-11', 22.5), ran('2031-01-25', 23.1), ran('2031-02-08', 23.8)];
      expect(read('2031-03-15', spring, again, years)).toMatchObject({ returning: true });
      // Five weeks off, 3 km a week back to 22.5.
      expect(read('2031-03-22', [...spring, ran('2031-03-15', 8)], again, years)).toEqual({ ...left(210), back_to: 11 });
      expect(read('2031-04-26', [...spring, ran('2031-03-15', 8), ran('2031-03-29', 14), ran('2031-04-12', 20)], again, years))
        .toEqual({ ...left(175), peak: 33.8, peak_by: '2031-09-27', long_run: 23.5 });
    });

    it('comes back from a first one by the best before it, its own session on record or not', () => {
      const first = [run(42.2, '2029-10-20'), run(35.4, '2029-03-31')]; const fifty = { target: '50 km', kind: 'best', by: '2030-06-30' };
      for (const sessions of [undefined, [ran('2029-09-29', 33.8), ran('2029-10-20', 42.2)]]) {
        expect(read('2029-11-03', sessions, fifty, first)).toMatchObject({ recover_to: 11.8 });
      }
    });

    it('comes back from a second marathon that was no new best, by what is on record of it', () => {
      const third = { ...again, by: '2032-10-16' }; const summer: PaceSession[] = [];
      for (let at = day('2030-12-28'); at < day('2031-09-13'); at += 14 * DAY) summer.push(ran(new Date(at).toISOString().slice(0, 10), 25));
      const autumn = [...summer, ran('2031-09-13', 33.2), ran('2031-09-27', 33.8), ran('2031-10-11', 11.3), ran('2031-10-18', 42.2)];
      const next = (today: string, sessions = autumn, patch: Patch = third, history = years) => read(today, sessions, patch, history);
      expect([next('2031-10-24'), next('2031-10-25'), next('2031-11-15')].map((pace) => pace?.recover_to)).toEqual([0, 11.3, 22.5]);
      expect(next('2031-10-25', autumn.slice(0, -1))).toMatchObject({ long_run: 27.7 });
      // One longer than the best was never kept as run; one within a tenth of the longest lately is an ultra's training.
      expect(next('2031-10-25', [...autumn.slice(0, -1), did('2031-10-18', 'Entered the 100 km race')])).not.toHaveProperty('recover_to');
      const ultra = { ...third, target: '100 km' }; const far = [run(70, '2031-06-07'), run(60, '2031-04-05')];
      expect(next('2031-10-25', [ran('2031-08-30', 56), ran('2031-09-27', 58), ran('2031-10-18', 60)], ultra, far)).not.toHaveProperty('recover_to');
      expect(next('2031-10-25', [ran('2031-08-30', 40), ran('2031-09-27', 50), ran('2031-10-18', 60)], ultra, far)).toMatchObject({ recover_to: 23 });
      expect(next('2031-10-25', [ran('2031-07-19', 58), ran('2031-09-27', 40), ran('2031-10-18', 60)], ultra, far)).toMatchObject({ recover_to: 23 });
    });

    it('builds up from the day it went on file when no one said when it was run', () => {
      const told = [run(42.2, '2031-03-01')];
      expect(read('2031-03-01', [], again, told)).toEqual({ ...left(231), peak: 33.8, peak_by: '2031-09-27', long_run: 22.5 });
      const spring = ['2031-03-15', '2031-04-05', '2031-04-26', '2031-05-17', '2031-05-31'].map((on) => ran(on, 26));
      expect(read('2031-06-14', spring, again, told)).toMatchObject({ long_run: 28.2 });
    });
  });
});

describe('2026-12-25 — an easier week between the longest runs on the way to a long race (D-342 §105)', () => {
  // The owner's yes to "Put easier weeks between the longest runs? By its own sizing, Recued would ask for 40 km on both 4 and
  //   11 January, right after the 38 km. One coach's first-50 km plan alternates: about 35, 26, 39, 26, 42 km."
  const run = (value: number, on: string, unit = 'km'): AssetReading =>
    ({ value, unit, as_of: Date.parse(`${on}T12:00:00Z`), evidence: [] } as AssetReading);
  const day = (on: string) => Date.parse(`${on}T00:00:00Z`);
  const did = (on: string, said: string): PaceSession => ({ day: day(on), said });
  const ran = (on: string, km: number) => did(on, `Ran ${km} km without stopping at 08:00 with the club`);
  const read = (today: string, patch: Patch, history: AssetReading[], sessions?: PaceSession[], steps = weeklySteps, size = true) =>
    pursuitPace(pursuit(history, patch), { history, now: Date.parse(`${today}T07:30:00Z`), timeZone: 'UTC', unjudged: true, size,
      steps, ...(sessions ? { sessions, isBreak: (last: number, next: number) => next - last > 28 * DAY } : {}) });
  /** What each day asks for, each run as long as asked. */
  const season = (days: readonly string[], patch: Patch, history: AssetReading[], sessions: PaceSession[], steps = weeklySteps) => {
    const done = [...sessions];
    return days.map((on) => {
      const pace = read(on, patch, history, done, steps)! as unknown as Record<string, number>;
      const name = ['whole', 'recover_to', 'ease_to', 'easy_run', 'back_to', 'long_run', 'next_best'].find((each) => pace[each] !== undefined)!;
      done.push(ran(on, pace[name]!)); return `${name} ${String(pace[name])}`;
    });
  };
  const marathon = { target: '42.2 km', kind: 'best', by: '2029-10-20', settings: { how_often: 'weekly' } };
  const spring = [run(35.4, '2029-03-24'), run(30.5, '2029-01-20')];
  /** On record to 25 August, every other week: no break. */
  const summer = (said: string): PaceSession[] => ['2029-04-07', '2029-04-28', '2029-05-19', '2029-06-09', '2029-06-30', '2029-07-14', '2029-07-28',
    '2029-08-11', '2029-08-25'].map((on) => did(on, said));
  const held = summer('Ran 33.8 km with the club');

  it('turns every other week at the peak into one of two-thirds, up to the easing off', () => {
    // Case 1's marathon: from 1 September each Saturday had asked for 33.8 km, five running.
    expect(season(['2029-09-01', '2029-09-08', '2029-09-15', '2029-09-22', '2029-09-29', '2029-10-06', '2029-10-13', '2029-10-20'],
      marathon, spring, [ran('2029-08-11', 33)])).toEqual(['long_run 33.8', 'easy_run 22.5', 'long_run 33.8', 'easy_run 22.5',
      'long_run 33.8', 'ease_to 22.5', 'ease_to 11.3', 'whole 42.2']);
    // Its 50 km on 1 February 2031, back from an ankle, 38 km on 28 December: 40 km on 4 January too, it was.
    const fifty = { ...marathon, target: '50 km', by: '2031-02-01' }; const years = [run(42.2, '2029-10-20'), run(35.4, '2029-03-24')];
    const back = ([['2030-03-09', 37], ['2030-05-11', 3], ['2030-05-25', 5], ['2030-06-08', 7], ['2030-06-22', 9], ['2030-07-06', 11],
      ['2030-07-27', 13.9], ['2030-08-10', 16], ['2030-08-24', 18], ['2030-09-14', 19.9], ['2030-10-05', 23.8], ['2030-10-19', 27.7],
      ['2030-11-02', 31.6], ['2030-11-16', 35.4], ['2030-11-30', 36], ['2030-12-28', 38]] as const).map(([on, km]) => ran(on, km));
    expect(read('2031-01-04', fifty, years, back)).toEqual({ unit: 'km', by: '2031-02-01', days_left: 28, state: 'unknown', to_go: 7.8, best: true,
      peak: 40, peak_by: '2031-01-11', easy_run: 26.3 });
    expect(season(['2031-01-04', '2031-01-11', '2031-01-18', '2031-01-25', '2031-02-01'], fifty, years, back))
      .toEqual(['easy_run 26.3', 'long_run 40', 'ease_to 26.7', 'ease_to 13.3', 'whole 50']);
  });

  it('is up to nine days after one of four-fifths of the size due, whichever session holds it', () => {
    const on = (today: string, ...sessions: PaceSession[]) => read(today, marathon, spring, [...held, ...sessions]);
    expect(on('2029-09-14', ran('2029-09-05', 33.8))).toMatchObject({ peak: 33.8, peak_by: '2029-09-29', easy_run: 22.5 });
    expect(on('2029-09-14', ran('2029-09-05', 33.8))).not.toHaveProperty('long_run');
    expect(on('2029-09-15', ran('2029-09-05', 33.8))).toMatchObject({ long_run: 33.8 });
    expect(on('2029-09-15', ran('2029-09-08', 27.1))).toMatchObject({ easy_run: 22.5 });
    expect(on('2029-09-15', ran('2029-09-08', 27))).toMatchObject({ long_run: 33.8 });
    // Not the easier one itself, nor a shorter one since the long one.
    expect(on('2029-09-15', ran('2029-09-08', 22.5), ran('2029-09-01', 33.8))).toMatchObject({ long_run: 33.8 });
    expect(on('2029-09-15', ran('2029-09-12', 8), ran('2029-09-08', 33.8))).toMatchObject({ easy_run: 22.5 });
  });

  it('comes between next bests too, whose steps count ten days apart past a half marathon', () => {
    const best = (km: number, before: number, first: number) => [run(km, '2029-09-08'), run(before, '2029-08-25'), run(first, '2029-08-11')];
    // 30.5 km a week ago: 32.8 next, two steps left to the peak's day; today two-thirds of it, and in a week the peak.
    expect(read('2029-09-15', marathon, best(30.5, 28, 26))).toEqual({ unit: 'km', by: '2029-10-20', days_left: 35, state: 'unknown', to_go: 11.7,
      best: true, peak: 33.8, peak_by: '2029-09-29', easy_run: 21.9 });
    expect(read('2029-09-22', marathon, best(30.5, 28, 26))).toMatchObject({ next_best: 33.8 });
    // One of 21.1 km comes week after week; past it, by turns.
    const far = { ...marathon, by: '2030-06-29' };
    expect(read('2029-09-15', far, best(20, 18.9, 17.8))).toMatchObject({ next_best: 21.1 });
    expect(read('2029-09-15', far, best(20, 18.8, 17.6))).toMatchObject({ easy_run: 14.1 });
    // The steps of a shorter best are counted week by week, a half marathon's too.
    const asked: Array<number | undefined> = [];
    const steps = (from: number, to: number, apart?: number) => { asked.push(apart); return weeklySteps(from, to, apart); };
    read('2029-09-22', marathon, best(21.1, 19, 17), undefined, steps); read('2029-09-22', marathon, best(21.2, 19, 17), undefined, steps);
    expect(asked).toEqual([0, 10]);
  });

  it('comes on the way back from a break, two weeks\' worth after it', () => {
    const fifty = { ...marathon, target: '50 km', by: '2031-02-01' }; const years = [run(42.2, '2029-10-20'), run(35.4, '2029-03-24')];
    // Nine weeks off, 1.97 km a week back to 35.4.
    const back = [ran('2030-03-09', 37), ran('2030-05-11', 3), ran('2030-06-08', 9), ran('2030-07-06', 15), ran('2030-08-03', 21),
      ran('2030-08-31', 25.1)];
    const left = (days_left: number) => ({ unit: 'km', by: '2031-02-01', days_left, state: 'unknown', to_go: 7.8, best: true });
    expect(read('2030-09-07', fifty, years, back)).toEqual({ ...left(147), easy_run: 18.1 });
    expect(read('2030-09-14', fifty, years, [...back, ran('2030-09-07', 18.1)])).toEqual({ ...left(140), back_to: 29 });
    // One about as long in between holds it to a week's worth, and the next is easier again.
    expect(read('2030-09-14', fifty, years, [...back, ran('2030-09-07', 20)])).toEqual({ ...left(140), back_to: 29 });
    expect(read('2030-09-18', fifty, years, [...back, ran('2030-09-07', 20.1)])).toEqual({ ...left(136), back_to: 28.2 });
    expect(read('2030-09-14', fifty, years, [...back, ran('2030-09-07', 24)])).toEqual({ ...left(140), easy_run: 18.1 });
    // Below a half marathon the way back goes on week by week, a shorter one since holding it back as before.
    const short = back.slice(0, 4);
    expect(read('2030-07-13', fifty, years, short)).toEqual({ ...left(203), back_to: 17 });
    expect(read('2030-07-20', fifty, years, [...short, ran('2030-07-13', 10)])).toEqual({ ...left(196), back_to: 17 });
    // Its later date is offered on an easier morning too.
    expect(read('2030-09-07', { ...fifty, by: '2030-11-02' }, years, back)).toMatchObject({ easy_run: 18.1, later_date: '2030-12-14' });
  });

  it('is only for a run longer than a half marathon on the way to a longer race, in any unit of distance', () => {
    const half = { ...marathon, target: '21.1 km' };
    expect(read('2029-10-13', half, [run(20, '2029-10-06'), run(18.5, '2029-09-29')])).toMatchObject({ next_best: 21.1 });
    // 30 km peaks at 24: easier ones there; 26 km at 20.8: held there each week.
    const twenty = summer('Ran 20 km with the club');
    expect(read('2029-09-22', { ...marathon, target: '30 km' }, [run(24.5, '2029-03-24'), run(20, '2029-01-20')],
      [...twenty, ran('2029-09-15', 24)]))
      .toMatchObject({ peak: 24, easy_run: 16 });
    expect(read('2029-09-22', { ...marathon, target: '26 km' }, [run(21.5, '2029-03-24'), run(20, '2029-01-20')],
      [...twenty, ran('2029-09-15', 20.8)]))
      .toMatchObject({ long_run: 20.8 });
    const miles = [run(22, '2029-03-24', 'mi'), run(19, '2029-01-20', 'mi')];
    expect(read('2029-09-22', { ...marathon, target: '26.2 mi' }, miles,
      [...summer('Ran 20 miles by the canal'), did('2029-09-15', 'Ran 21 miles by the canal')]))
      .toMatchObject({ unit: 'mi', peak: 21, easy_run: 14 });
    expect(read('2029-09-22', { ...marathon, target: '240 min' }, [run(180, '2029-09-15', 'min'), run(150, '2029-09-01', 'min')]))
      .toHaveProperty('next_best');
  });

  it('goes by what is on record as run: not the first number on file, nor a session that names no size', () => {
    // Told on the day it was put on file, not run then.
    expect(read('2029-09-15', marathon, [run(35.4, '2029-09-15')])).toMatchObject({ long_run: 33.8 });
    expect(read('2029-09-15', marathon, [run(35.4, '2029-09-08'), run(30, '2029-08-25')])).toMatchObject({ easy_run: 22.5 });
    expect(read('2029-09-15', marathon, spring, [...held, did('2029-09-08', 'Ran with the club')])).toMatchObject({ long_run: 33.8 });
    // One longer than the best was never kept as run.
    expect(read('2029-09-15', marathon, spring, [...held, did('2029-09-08', 'Entered the 50 km race')])).toMatchObject({ long_run: 33.8 });
  });

  it('is a third of it in the days after a long one, for one whose steps come several times a week', () => {
    // Every other day, six weeks from the race: one long run a week or an easier one, the others short.
    const often = (from: number, to: number, apart = 0) => Math.floor((to - from) / (Math.max(2, apart) * DAY));
    const days = ['2029-09-09', '2029-09-11', '2029-09-13', '2029-09-14', '2029-09-15', '2029-09-17', '2029-09-19', '2029-09-21'];
    expect(season(days, marathon, spring, held, often)).toEqual(['long_run 33.8', 'easy_run 11.3', 'easy_run 11.3', 'easy_run 11.3',
      'easy_run 22.5', 'easy_run 11.3', 'easy_run 11.3', 'long_run 33.8']);
    // After one of three-fifths of it: 20.3 km, not 20.2; for a step a week, a midweek run is no reason for a short one.
    const midweek = (km: number, steps = often) => read('2029-09-15', marathon, spring, [...held, ran('2029-09-10', km)], steps);
    expect(midweek(20.3)).toMatchObject({ easy_run: 11.3 }); expect(midweek(20.2)).toMatchObject({ long_run: 33.8 });
    expect(midweek(20.3, weeklySteps)).toMatchObject({ long_run: 33.8 });
    expect(midweek(33.8, weeklySteps)).toMatchObject({ easy_run: 22.5 });
    expect(read('2029-09-15', marathon, spring, [...held, ran('2029-09-09', 20.3)], often)).toMatchObject({ long_run: 33.8 });
    // So while it eases off, and in the days before the race whatever came before them; a week from it, nothing long since.
    const off = ['2029-09-28', '2029-09-30', '2029-10-02', '2029-10-04', '2029-10-06', '2029-10-08', '2029-10-10', '2029-10-12', '2029-10-14',
      '2029-10-16', '2029-10-18', '2029-10-20'];
    expect(season(off, marathon, spring, [...held, ran('2029-09-08', 33.8)], often)).toEqual(['long_run 33.8', 'ease_to 7.5', 'ease_to 7.5',
      'ease_to 22.5', 'ease_to 7.5', 'ease_to 7.5', 'ease_to 22.5', 'ease_to 7.5', 'ease_to 3.8', 'ease_to 3.8', 'ease_to 3.8', 'whole 42.2']);
    const last = (today: string, steps = often) => read(today, marathon, spring, [...held, ran('2029-10-06', 22.5)], steps);
    expect(last('2029-10-14')).toMatchObject({ ease_to: 11.3 }); expect(last('2029-10-15')).toMatchObject({ ease_to: 3.8 });
    expect(last('2029-10-15', weeklySteps)).toMatchObject({ ease_to: 11.3 });
    // And in the weeks after a marathon, the rest of its first days still a rest.
    const fifty = { ...marathon, target: '50 km', by: '2030-06-30' }; const year = [run(42.2, '2029-10-20'), ...spring];
    const after = ['2029-10-27', '2029-10-29', '2029-11-01', '2029-11-02', '2029-11-05', '2029-11-07'];
    expect(season(after, fifty, year, [ran('2029-10-20', 42.2)], often))
      .toEqual(['recover_to 11.8', 'recover_to 3.9', 'recover_to 3.9', 'recover_to 11.8', 'recover_to 23.6', 'recover_to 7.9']);
    expect(read('2029-10-23', fifty, year, [ran('2029-10-20', 42.2)], often)).toMatchObject({ recover_to: 0 });
    // No other step within five days: a step every six days is one a week.
    const six = (from: number, to: number, apart = 0) => Math.floor((to - from) / (Math.max(6, apart) * DAY));
    expect(midweek(33.8, six)).toMatchObject({ easy_run: 22.5 });
  });

  it('leaves the easing off, the coming back from a very long run and the day itself as they are for a step a week, and the page', () => {
    const eased = read('2029-10-06', marathon, spring, [...held, ran('2029-09-29', 33.8)]);
    expect(eased).toMatchObject({ ease_to: 22.5 }); expect(eased).not.toHaveProperty('easy_run');
    const fifty = { ...marathon, target: '50 km', by: '2030-06-30' }; const year = [run(42.2, '2029-10-20'), ...spring];
    expect(read('2029-11-17', fifty, year, [ran('2029-10-20', 42.2), ran('2029-11-10', 23.6)])).toMatchObject({ recover_to: 23.6 });
    expect(read('2029-10-20', marathon, spring, [...held, ran('2029-10-13', 33.8)])).toMatchObject({ whole: 42.2 });
    expect(read('2029-09-15', marathon, spring, [...held, ran('2029-09-08', 33.8)], weeklySteps, false)).toEqual({ unit: 'km', by: '2029-10-20',
      days_left: 35, state: 'unknown', to_go: 6.8, best: true });
  });
});

describe('2026-12-07 — a far-behind pursuit is offered a smaller goal once for each target and date (D-342 §42; §55)', () => {
  const dbs: Database.Database[] = [];
  afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
  const offers = () => { const db = new Database(':memory:'); dbs.push(db); return createPursuitPaceOffers(db); };

  const HOUR = 3_600_000;

  // 2026-12-11 (D-342 §55; the owner: "I dont know if thresholds looks like a setting because we cannot assume") — asked
  //   once, the owner's answer stands: was again a week on (§42), counted on their calendar.
  it('offers it the first time, holds it through the run that took it, then never again for the same target and date; a new one offers once', () => {
    const store = offers();
    const same = paceOfferSignature(pursuit([at(2, 1)]));
    // Tuesday the 15th at 07:30.
    expect(store.take('piano', same, NOW)).toBe(true);
    expect(store.take('piano', same, NOW + PACE_OFFER_HOLD_MS - 1)).toBe(true);
    expect(store.take('piano', same, NOW + PACE_OFFER_HOLD_MS)).toBe(false);
    expect(store.take('piano', same, NOW + DAY)).toBe(false);
    // A week on, a month on: the goal kept is not asked about again.
    expect(store.take('piano', same, NOW + 7 * DAY - 2 * HOUR)).toBe(false);
    expect(store.take('piano', same, NOW + 30 * DAY)).toBe(false);
    // The owner moves the date: still far behind, a new offer, once.
    const later = paceOfferSignature(pursuit([at(2, 1)], { by: '2027-01-31' }));
    expect(store.take('piano', later, NOW + 31 * DAY)).toBe(true);
    expect(store.take('piano', later, NOW + 31 * DAY + PACE_OFFER_HOLD_MS - 1)).toBe(true);
    expect(store.take('piano', later, NOW + 38 * DAY)).toBe(false);
    // Each pursuit its own.
    expect(store.take('spanish', same, NOW + 38 * DAY)).toBe(true);
  });

  it('holds an offer to the pursuit\'s target and its date', () => {
    const base = paceOfferSignature(pursuit([at(2, 1)]));
    expect(paceOfferSignature(pursuit([at(5, 1)]))).toBe(base);
    expect(paceOfferSignature(pursuit([at(2, 1)], { target: '20 hours' }))).not.toBe(base);
    expect(paceOfferSignature(pursuit([at(2, 1)], { by: '2026-12-24' }))).not.toBe(base);
  });
});

describe('2026-12-18 — behind, the size of a bigger step, from the owner\'s own gains (D-342 §86)', () => {
  // The owner: "bigger step can say the recorded # units, so both big or small works the same". Was no size: the step said
  // "a longer session", which an owner counting units read as one.
  /** Asked for the size, as the morning's read is (`size: true`); `history` defaults to `numbers`, newest first. */
  const sized = (numbers: AssetReading[], patch: Patch, history: AssetReading[] = numbers) =>
    pursuitPace(pursuit(numbers, patch), { history, now: NOW, timeZone: 'UTC', size: true });
  /** A unit a week for four weeks: 4 now, from none 29 days ago. */
  const weekly = [at(4, 1, 'units'), at(3, 8, 'units'), at(2, 15, 'units'), at(1, 22, 'units'), at(0, 29, 'units')];

  it('gives a usual day\'s gain and half as much again, rounded up to a whole unit, behind or far behind and only when asked', () => {
    // 26 to go in 121 days: 1.5 a week needed against 1 so far, so behind.
    expect(sized(weekly, { target: '30 units', by: '2027-04-15' })).toMatchObject({ state: 'behind', to_go: 26, size: { usual: 1, bigger: 2 } });
    // Not asked (the page, the evening): none.
    expect(paceOf(weekly, { target: '30 units', by: '2027-04-15' })).not.toHaveProperty('size');
    // On track: none, its step is the usual one.
    const onTrack = sized(weekly, { target: '30 units', by: '2027-09-25' });
    expect(onTrack).toMatchObject({ state: 'on_track' });
    expect(onTrack).not.toHaveProperty('size');
    // Far behind: sized as behind.
    expect(sized(weekly, { target: '30 units', by: '2027-02-15' })).toMatchObject({ state: 'far_behind', size: { usual: 1, bigger: 2 } });
  });

  it('gives none with one gain on file, and never more than is left', () => {
    const once = sized([at(2, 1, 'units'), at(0, 29, 'units')], { target: '30 units', by: '2027-02-15' });
    expect(once).toMatchObject({ state: 'far_behind' });
    expect(once).not.toHaveProperty('size');
    // One unit to go: the bigger step is that unit.
    expect(sized([at(4, 1, 'units'), at(3, 8, 'units'), at(2, 29, 'units')], { target: '5 units', by: '2026-12-20' }))
      .toMatchObject({ state: 'far_behind', to_go: 1, size: { usual: 1, bigger: 1 } });
  });

  it('rounds up to tenths when a gain is not whole, reads each number in the target\'s unit, and takes the middle of the gains', () => {
    expect(sized([at(1.5, 1), at(1, 8), at(0.5, 29)], {})).toMatchObject({ state: 'far_behind', size: { usual: 0.5, bigger: 0.8 } });
    // Minutes against 30 hours: gains of 1 and 2 hours, a usual day's 1.5, half as much again 2.25, so 3.
    expect(sized([at(180, 1, 'min'), at(120, 8, 'min'), at(0, 29, 'min')], {})).toMatchObject({ unit: 'hours', size: { usual: 1.5, bigger: 3 } });
    // A fall (a number corrected down) is no gain: of 2, 1 and 2, the middle is 2.
    expect(sized([at(4, 1, 'units'), at(5, 5, 'units'), at(3, 8, 'units'), at(2, 15, 'units'), at(0, 29, 'units')], { target: '30 units', by: '2027-02-15' }))
      .toMatchObject({ size: { usual: 2, bigger: 3 } });
  });

  it('counts the progress now when the history read does not hold it yet, and only the latest gains', () => {
    expect(sized(weekly, { target: '30 units', by: '2027-04-15' }, weekly.slice(1))).toMatchObject({ size: { usual: 1, bigger: 2 } });
    // Twelve gains of 3, then the latest ten of 1 (46 now, a day apart): the middle of the latest ten.
    const long = Array.from({ length: 23 }, (_, i) => at(i >= 10 ? 3 * (22 - i) : 36 + (10 - i), i + 1, 'units'));
    expect(PACE_SIZE_GAINS).toBe(10);
    expect(sized(long, { target: '500 units', by: '2027-02-15' })).toMatchObject({ state: 'far_behind', size: { usual: 1, bigger: 2 } });
  });
});
