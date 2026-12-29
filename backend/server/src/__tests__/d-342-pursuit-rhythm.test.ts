/** D-342 §109 — how the owner goes about a pursuit: Slowly, Steadily, As much as possible, once a month, or Off. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { calendarDayMs, PURSUIT_DAYS, PURSUIT_HOW_OFTEN_CHOICES, PURSUIT_HOW_OFTEN_DAYS, PURSUIT_RHYTHM_NEW, PURSUIT_RHYTHMS, pursuitCadence, pursuitDays, pursuitHowOften,
  pursuitRhythm, pursuitRhythmSettings, pursuitStepRhythm, type PursuitDay } from '@recued/contracts';
import { createPursuitStepOffers, stepAfterBreak, stepComesOn, stepDueOn, stepFloorShare, stepsBetween, stepShareOn, type StepRhythm } from '../situations/pursuit-steps.js';

const DAY = 86_400_000;
const at = (day: string): number => calendarDayMs(day)!;
const on = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const weekday = (ms: number): PursuitDay => PURSUIT_DAYS[(new Date(ms).getUTCDay() + 6) % 7]!;
/** The days a pursuit comes up on over `weeks` from Friday 1 January 2027, the owner doing it each time, `late` days after. */
const comes = (settings: Record<string, unknown>, weeks: number, scale?: StepRhythm['scale'], late = 0): string[] => {
  const out: string[] = []; let offered: number | undefined; const from = at('2027-01-01');
  for (let now = from; now < from + weeks * 7 * DAY; now += DAY) {
    const last = offered === undefined ? undefined : offered + late * DAY;
    if (last !== undefined && now < last) continue;
    const candidate = { id: 'p', ...pursuitStepRhythm(settings), ...(scale ? { scale } : {}), ...(last !== undefined ? { last_done: last } : {}) };
    if (stepComesOn(candidate, offered, 'UTC', now) !== now) continue;
    out.push(on(now)); offered = now;
  }
  return out;
};
const settings = (rhythm: Parameters<typeof pursuitRhythmSettings>[0], days?: readonly PursuitDay[]): Record<string, unknown> =>
  ({ ...pursuitRhythmSettings(rhythm), ...(days ? { days } : {}) });

describe('D-342 §109, one choice kept in two settings', () => {
  it('reads each choice back as it was written, and writes both settings every time', () => {
    for (const rhythm of PURSUIT_RHYTHMS) {
      const kept = pursuitRhythmSettings(rhythm);
      expect(Object.keys(kept).sort()).toEqual(['every_time', 'how_often']);
      expect(pursuitRhythm(kept)).toBe(rhythm);
    }
    expect(PURSUIT_RHYTHM_NEW).toBe('steadily');
  });
  it('uses the default week when reading every_time without how_often', () => {
    expect(pursuitRhythm({ every_time: true })).toBe('steadily');
  });
  it('clears the weekly or daily switch even when the next choice ignores it', () => {
    const daily = pursuitRhythmSettings('as_much_as_possible');
    for (const how_often of ['monthly', 'off'] as const) {
      expect(pursuitRhythmSettings(how_often, daily)).toEqual({ how_often, every_time: null });
      expect(pursuitStepRhythm({ how_often, every_time: true })).toEqual(pursuitStepRhythm({ how_often }));
    }
  });
  it('leaves nothing of the choice before it, whatever that was', () => {
    for (const before of PURSUIT_RHYTHMS) for (const next of PURSUIT_RHYTHMS)
      expect(pursuitRhythm({ ...pursuitRhythmSettings(before), ...pursuitRhythmSettings(next, pursuitRhythmSettings(before)) })).toBe(next);
  });
  it('reads a pursuit from before as slowly, a monthly one and one that is off as they are', () => {
    expect([undefined, {}, { how_often: 'weekly' }, { how_often: 'daily' }, { how_often: 'monthly' }, { how_often: 'off' }].map((one) => pursuitRhythm(one)))
      .toEqual(['slowly', 'slowly', 'slowly', 'slowly', 'monthly', 'off']);
    // Only the word itself: a value from somewhere else brings nobody a step every day.
    expect(['true', 1, false, null].map((every_time) => pursuitRhythm({ how_often: 'daily', every_time }))).toEqual(['slowly', 'slowly', 'slowly', 'slowly']);
    expect(pursuitRhythm({ how_often: 'off', every_time: true })).toBe('off');
  });
  it('keeps a Daily one from before at its own days when Slowly is what it has and what is chosen', () => {
    expect(pursuitRhythmSettings('slowly', { how_often: 'daily' })).toEqual({ how_often: 'daily', every_time: null });
    // As much as possible is Daily too: slower from there is every other week.
    expect(pursuitRhythmSettings('slowly', pursuitRhythmSettings('as_much_as_possible'))).toEqual({ how_often: 'weekly', every_time: null });
  });
});

describe('D-342 §109, when each comes up', () => {
  it('brings Steadily up every week from the first, and Slowly every other', () => {
    expect(comes(settings('steadily'), 5)).toEqual(['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29']);
    expect(comes(settings('slowly'), 5)).toEqual(['2027-01-01', '2027-01-15', '2027-01-29']);
  });
  it('brings As much as possible up every day, or each of the days ticked', () => {
    expect(comes(settings('as_much_as_possible'), 4)).toHaveLength(28);
    const some = comes(settings('as_much_as_possible', ['mon', 'wed', 'fri']), 4);
    expect(some).toHaveLength(12);
    expect(new Set(some.map((day) => weekday(at(day))))).toEqual(new Set(['mon', 'wed', 'fri']));
  });
  it('counts a week from completion when every day is open and the owner works a day after each offer', () => {
    const offers = comes(settings('steadily'), 52, undefined, 1);
    expect(offers.slice(0, 4)).toEqual(['2027-01-01', '2027-01-09', '2027-01-17', '2027-01-25']);
    expect(offers).toHaveLength(46);
  });
  it('keeps Saturday when the owner does each Saturday’s step on Sunday', () => {
    const offers = comes(settings('steadily', ['sat']), 52, undefined, 1);
    expect(offers.slice(0, 4)).toEqual(['2027-01-02', '2027-01-09', '2027-01-16', '2027-01-23']);
    expect(offers).toHaveLength(52);
  });
  it('keeps the chosen weekday when the owner works early, on time or up to three days late', () => {
    const saturdays = ['2027-01-02', '2027-01-09', '2027-01-16', '2027-01-23'];
    for (const late of [0, 2, 3]) expect(comes(settings('steadily', ['sat']), 4, undefined, late), `${String(late)} days late`).toEqual(saturdays);
    // Done on the Friday, it was that week's: the Saturday after it is not a day later.
    const early = { id: 'p', ...pursuitStepRhythm(settings('steadily', ['sat'])), last_done: at('2027-01-08') };
    expect(on(stepComesOn(early, undefined, 'UTC', at('2027-01-09')))).toBe('2027-01-16');
    // Two days a week ticked is still once a week, on the one it was done for.
    expect(comes(settings('steadily', ['tue', 'thu']), 4)).toEqual(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']);
  });
  it('counts a Wednesday session from Tuesday when Tuesday and Thursday are equally near', () => {
    const weekly = { id: 'p', ...pursuitStepRhythm(settings('steadily', ['tue', 'thu'])), last_done: at('2027-01-06') };
    expect(on(stepDueOn(weekly, undefined, 'UTC'))).toBe('2027-01-12');
  });
  it('keeps tomorrow available for a daily pursuit even after a session outside its chosen days', () => {
    const daily = { id: 'p', ...pursuitStepRhythm(settings('as_much_as_possible', ['sat'])), last_done: at('2027-01-08') };
    expect(on(stepDueOn(daily, undefined, 'UTC'))).toBe('2027-01-09');
  });
  it('uses the share on the due day, including a target that day', () => {
    const last = at('2027-01-01');
    const goal = { id: 'p', ...pursuitStepRhythm(settings('slowly')), last_done: last, scale: { dates: [{ since: last, on: at('2027-01-08') }] } };
    expect(on(stepDueOn(goal, undefined, 'UTC'))).toBe('2027-01-08');
  });
  it('gives a date, being behind and the last weeks nothing more to add to every one of its days', () => {
    const scale = { dates: [{ since: at('2027-01-01'), on: at('2027-03-01') }], behind: true };
    for (const rhythm of ['steadily', 'as_much_as_possible'] as const) {
      expect(comes(settings(rhythm), 8, scale)).toEqual(comes(settings(rhythm), 8));
      expect(stepShareOn({ ...pursuitStepRhythm(settings(rhythm)), scale }, at('2027-01-02'))).toBe(1);
    }
    expect(comes(settings('slowly'), 8, scale).length).toBeGreaterThan(comes(settings('slowly'), 8).length);
  });
  it('counts the steps to a date by the days they come, which their sizes go by', () => {
    const between = (rhythm: Parameters<typeof pursuitRhythmSettings>[0]) => stepsBetween(pursuitStepRhythm(settings(rhythm)), at('2027-01-01'), at('2027-03-26'));
    expect([between('slowly'), between('steadily'), between('as_much_as_possible')]).toEqual([6, 12, 84]);
  });
  it('calls two weeks without one a break, whatever was chosen, and four for Slowly', () => {
    const back = (rhythm: Parameters<typeof pursuitRhythmSettings>[0], days: number) => stepAfterBreak(pursuitStepRhythm(settings(rhythm)), at('2027-01-01'), at('2027-01-01') + days * DAY);
    expect([back('as_much_as_possible', 14), back('as_much_as_possible', 15), back('steadily', 14), back('steadily', 15)]).toEqual([false, true, false, true]);
    expect([back('slowly', 28), back('slowly', 29)]).toEqual([false, true]);
  });
});

describe('D-342 §109, several pursuits share the two steps of a morning', () => {
  /** How often each gets a step over `days` mornings of two, nothing recorded, and the most mornings running one due waits. */
  const share = (ids: readonly string[], days: number, each: object = { every_time: true }, leaves?: string) => {
    const offers = createPursuitStepOffers(new Database(':memory:')); const got = new Map(ids.map((id) => [id, 0])); const waits = new Map<string, number>(); let longest = 0;
    for (let n = 0; n < days; n += 1) {
      const now = at('2027-01-01') + n * DAY + 7 * 3_600_000;
      const chosen = offers.takeUpTo(ids.map((id) => ({ id, every_days: 1, ...each })), now, 'UTC', 2);
      // What the morning wrote: a line for each step, but none for the one it leaves out.
      offers.settle(chosen.filter((id) => id !== leaves).map((id) => `- ${id} at 18:00: a step.`).join('\n'), (id) => id, now, now + 60_000);
      for (const id of ids) {
        if (chosen.includes(id) && id !== leaves) { got.set(id, got.get(id)! + 1); waits.set(id, 0); }
        else { waits.set(id, (waits.get(id) ?? 0) + 1); if (id !== leaves) longest = Math.max(longest, waits.get(id)!); }
      }
    }
    return { got: ids.map((id) => got.get(id)!), longest };
  };
  it.each([[2, 1], [3, 2 / 3], [4, 1 / 2], [5, 2 / 5], [6, 1 / 3]])('gives each of %i that come every day the same share, whichever was made first', (count, part) => {
    const ids = ['Piano', 'Spanish', 'Tennis', 'Pottery', 'Violin', 'Chess'].slice(0, count);
    for (const order of [ids, [...ids].reverse()]) {
      const { got, longest } = share(order, 120);
      for (const n of got) expect(Math.abs(n - 120 * part)).toBeLessThanOrEqual(1);
      expect(longest).toBeLessThanOrEqual(Math.ceil(count / 2) - 1);
    }
  });
  it('gives the others the morning of one its suggestions leave out', () => {
    // Violin is marked in its turn and never named. The other three still share what is left of it alike.
    const { got } = share(['Violin', 'Piano', 'Spanish', 'Tennis'], 120, { every_time: true }, 'Violin');
    expect(got[0]).toBe(0);
    expect(Math.max(...got.slice(1)) - Math.min(...got.slice(1))).toBeLessThanOrEqual(3);
  });
  it('puts the work on record and the days since before the turns, and lets an old wait fade', () => {
    const each = { every_days: 1, every_time: true as const }; const now = (n: number) => at('2027-01-01') + n * DAY + 7 * 3_600_000;
    const db = new Database(':memory:'); const offers = createPursuitStepOffers(db);
    // Piano was passed over twice, a month ago, and has had its turn since. Spanish was once, yesterday.
    const passes = db.prepare('INSERT INTO pursuit_step_turns (asset_id, passes, passed_at) VALUES (?, ?, ?)');
    passes.run('Piano', 2, now(-30)); passes.run('Spanish', 1, now(-1));
    const next = (piano: object, spanish: object) => offers.peekUpTo([{ id: 'Piano', ...each, ...piano }, { id: 'Spanish', ...each, ...spanish }], now(0), 'UTC', 1);
    expect(next({}, {})).toEqual(['Spanish']);
    // The one worked on less, then the one left longest, before either.
    expect(next({ load: 1 }, { load: 2 })).toEqual(['Piano']);
    expect(next({ last_done: now(-3) }, { last_done: now(-2) })).toEqual(['Piano']);
  });
  it('counts a morning whose suggestions left one out toward its turn', () => {
    const db = new Database(':memory:'); const offers = createPursuitStepOffers(db); const now = at('2027-01-01') + 7 * 3_600_000;
    offers.takeUpTo([{ id: 'Piano', every_days: 1, every_time: true }], now, 'UTC', 2);
    offers.settle('Nothing today.', (id) => id, now, now + 60_000);
    expect(db.prepare('SELECT asset_id, passes FROM pursuit_step_turns').all()).toEqual([{ asset_id: 'Piano', passes: 1 }]);
  });
  it('leaves the turns of pursuits from before as they were', () => {
    // Three in their last weeks, each due every day: as before, the first made comes each morning and the others take turns.
    const { got } = share(['Piano', 'Spanish', 'Tennis'], 30, { scale: { dates: [{ since: at('2026-06-01'), on: at('2027-01-31') }] } });
    expect(got).toEqual([30, 15, 15]);
  });
});

describe('D-342 §109, a pursuit from before goes on as it did', () => {
  // The rule as it stood before every_time, from the settings alone: every pursuit made until now is one of these.
  const before = PURSUIT_HOW_OFTEN_CHOICES.flatMap((how_often) => ([undefined, ['sat'], ['mon', 'wed', 'fri']] as const).map((days) => ({ how_often, ...(days ? { days } : {}) })));
  it('hands the rule what it read before, for each How often and its days', () => {
    for (const kept of [{}, ...before]) {
      expect(pursuitStepRhythm(kept)).toEqual({ every_days: PURSUIT_HOW_OFTEN_DAYS[pursuitCadence(kept) ?? 'weekly'], days: pursuitDays(kept) });
      expect(stepFloorShare(pursuitStepRhythm(kept))).toBe(stepFloorShare({ every_days: PURSUIT_HOW_OFTEN_DAYS[pursuitCadence(kept) ?? 'weekly'], days: pursuitDays(kept) }));
    }
  });
  it('keeps the two-week limit for an old Daily pursuit with only one or two days ticked', () => {
    const daily = (days: readonly PursuitDay[]) => pursuitStepRhythm({ how_often: 'daily', days });
    expect(stepFloorShare(daily(['sat']))).toBe(1 / 2);
    expect(stepFloorShare(daily(['tue', 'thu']))).toBe(1 / 4);
    expect(stepFloorShare(daily(['mon', 'wed', 'fri']))).toBe(1 / 5);
    expect(stepFloorShare(pursuitStepRhythm({ how_often: 'monthly' }))).toBe(1);
  });
  it('counts its weeks from the day it was done, as before, not from its day of the week', () => {
    const sunday = { id: 'p', ...pursuitStepRhythm({ how_often: 'weekly', days: ['sat'] }), last_done: at('2027-01-03') };
    // Two of its Saturdays on, the first of them a whole week after the Sunday: as the rule had it.
    expect(on(stepDueOn(sunday, undefined, 'UTC'))).toBe('2027-01-23');
    expect(pursuitHowOften({ how_often: 'weekly' })).toBe('weekly');
  });
});
