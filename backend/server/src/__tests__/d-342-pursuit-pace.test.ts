/** D-342 §42 slice 1 (2026-12-07; the owner: "a two hour out of 30 hour piano practice with 10 more days to Xmas, it is
 *  logical to push more right?", then "do slice 1") — where a pursuit stands against a number to reach by a day, and the
 *  host's offer of a smaller goal. The pure working-out and the offers' own store; the read that carries them is
 *  `d-342-pursuit-suggestions.test.ts`. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, type Asset, type AssetReading } from '@recued/contracts';
import { pursuitTargetNumber } from '../situations/asset-types.js';
import { createPursuitPaceOffers, paceOfferSignature, pursuitPace, pursuitTargetStanding, PACE_OFFER_HOLD_MS } from '../situations/pursuit-pace.js';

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
const paceOf = (numbers: AssetReading[], patch: Patch = {}, extra: { lastDone?: number; now?: number; timeZone?: string; unjudged?: boolean } = {}) =>
  pursuitPace(pursuit(numbers, patch), { history: numbers, ...(extra.lastDone !== undefined ? { lastDone: extra.lastDone } : {}),
    now: extra.now ?? NOW, timeZone: extra.timeZone ?? 'UTC', ...(extra.unjudged ? { unjudged: true } : {}) });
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
