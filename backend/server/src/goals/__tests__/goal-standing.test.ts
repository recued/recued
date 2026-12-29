/** D-419 §5.2 — on track or behind is the server's arithmetic, and a read that failed or was incomplete never counts. */
import { describe, expect, it } from 'vitest';
import type { Goal, GoalReading } from '@recued/contracts';
import { goalDayOf, goalStanding } from '../goal-standing.js';

const TZ = 'Europe/Madrid';
const at = (day: string, time = '09:00'): number => Date.parse(`${day}T${time}:00+01:00`);
const read = (day: string, value: number): GoalReading => ({ at: at(day), state: 'read', value, unit: 'EUR', by: 'recipe' });
const owed: Pick<Goal, 'number' | 'target' | 'target_on' | 'paced_from' | 'started_at'> = {
  number: { kind: 'recipe', recipe_id: 'r', measure: 'Still owed', config: {} },
  target: { value: 0, way: 'down' }, target_on: '2027-01-31', started_at: at('2027-01-01', '08:00'),
};
const kindOn = (day: string, readings: GoalReading[], goal = owed): string => goalStanding(goal, readings, at(day, '18:00'), TZ).kind;

describe('D-419 — where a goal stands', () => {
  it('is unread with nothing read, and says how many days are left, today counted', () => {
    expect(goalStanding(owed, [], at('2027-01-01'), TZ)).toEqual({ kind: 'unread', days_left: 31 });
    expect(goalStanding(owed, [], at('2027-01-31', '23:30'), TZ).days_left).toBe(1);
    expect(goalStanding(owed, [], at('2027-02-01', '00:30'), TZ)).toEqual({ kind: 'over', days_left: 0 });
  });

  it('is too early to tell for the first tenth of its time, then on track or behind an even pace', () => {
    const first = read('2027-01-01', 3_000);
    expect(kindOn('2027-01-03', [first, read('2027-01-03', 3_000)])).toBe('early');
    // 30 days to clear 3,000: 100 a day. The tenth of them is not over, so it is held to what nine had to bring.
    const tenth = goalStanding(owed, [first, read('2027-01-11', 2_100)], at('2027-01-11', '18:00'), TZ);
    expect(tenth).toMatchObject({ kind: 'on_track', expected: 2_100, now: { value: 2_100, unit: 'EUR' }, from: { value: 3_000 }, days_left: 21 });
    expect(kindOn('2027-01-11', [first, read('2027-01-11', 2_101)])).toBe('behind');
  });

  it('reads the pace the other way for a number that has to grow', () => {
    const goal = { ...owed, target: { value: 1_000, way: 'up' as const } };
    const first = read('2027-01-01', 400);
    expect(kindOn('2027-01-16', [first, read('2027-01-16', 700)], goal)).toBe('on_track');
    expect(kindOn('2027-01-16', [first, read('2027-01-16', 600)], goal)).toBe('behind');
    expect(kindOn('2027-01-16', [first, read('2027-01-16', 1_000)], goal)).toBe('reached');
  });

  it('never takes a failed or an incomplete read for a number, and never for the target reached', () => {
    const readings: GoalReading[] = [read('2027-01-01', 3_000), read('2027-01-11', 2_900),
      { at: at('2027-01-12'), state: 'failed', why: 'Invoice Book could not be read', by: 'recipe' },
      { at: at('2027-01-13'), state: 'incomplete', why: 'There are more invoices than it could read', by: 'recipe' }];
    expect(goalStanding(owed, readings, at('2027-01-13', '18:00'), TZ)).toMatchObject({ kind: 'behind', now: { value: 2_900, at: at('2027-01-11') } });
    expect(kindOn('2027-01-13', readings.slice(2))).toBe('unread');
  });

  it('judges an old reading on the day it was read, not against where the pace is today', () => {
    const readings = [read('2027-01-01', 3_000), read('2027-01-11', 2_000)];
    expect(goalStanding(owed, readings, at('2027-01-21', '18:00'), TZ)).toMatchObject({ kind: 'on_track', expected: 2_100, now: { value: 2_000 } });
  });

  it('⛔ a number read in the night is of the day before: its goal does not fall behind while it keeps still', () => {
    const still = (now: number): boolean => new Date(now + 3_600_000).getUTCHours() < 8;
    const stands = (value: number, time: string, quiet?: (now: number) => boolean) =>
      goalStanding(owed, [read('2027-01-01', 3_000), { ...read('2027-01-12', value), at: at('2027-01-12', time) }], at('2027-01-12', '18:00'), TZ, quiet);
    // An even pace is at 2,100 on the 11th and at 2,000 on the 12th.
    expect(stands(2_050, '02:42', still)).toMatchObject({ kind: 'on_track', expected: 2_100 });
    expect(stands(2_050, '08:00', still)).toMatchObject({ kind: 'behind', expected: 2_000 });
    expect(stands(2_050, '02:42')).toMatchObject({ kind: 'behind', expected: 2_000 });
    // One that is worse than the day before allowed is behind at night too.
    expect(stands(2_150, '02:42', still)).toMatchObject({ kind: 'behind', expected: 2_100 });
  });

  it.each<[string, string, string, (hour: number) => boolean]>([
    ['a night goes with the day before it', '02:42', '2027-01-11', (hour) => hour < 8],
    ['the morning begins the day', '08:00', '2027-01-12', (hour) => hour < 8],
    ['⛔ quiet hours that begin in the evening leave that evening to its own day', '22:30', '2027-01-12', (hour) => hour >= 22 || hour < 7],
    ['and the night after them goes with it', '06:59', '2027-01-11', (hour) => hour >= 22 || hour < 7],
    ['⛔ somebody who sleeps by day has no night to go with it', '10:00', '2027-01-12', (hour) => hour >= 9 && hour < 17],
    ['with no quiet at all, a day is the calendar\'s', '00:01', '2027-01-12', () => false],
  ])('counts a moment to the goal\'s day: %s', (_name, time, day, quiet) => {
    expect(goalDayOf(at('2027-01-12', time), TZ, (now) => quiet(new Date(now + 3_600_000).getUTCHours()))).toBe(day);
  });

  it('⛔ the pace it shows is the one it is judged by: never "on track" beside a better one, nor "behind" beside a worse', () => {
    for (const way of ['down', 'up'] as const) {
      const goal = { ...owed, target: { value: way === 'down' ? 0 : 6_000, way } };
      for (let day = 2; day <= 31; day += 1) {
        const on = `2027-01-${String(day).padStart(2, '0')}`;
        for (const value of [0, 700, 1_850, 2_400, 2_900, 3_000, 3_100, 3_650, 4_700, 5_990]) {
          const { kind, expected } = goalStanding(goal, [read('2027-01-01', 3_000), read(on, value)], at(on, '18:00'), TZ);
          if (kind !== 'on_track' && kind !== 'behind') continue;
          expect([on, value, expected, kind]).toEqual([on, value, expected, (way === 'down' ? value > expected! : value < expected!) ? 'behind' : 'on_track']);
        }
      }
    }
  });

  it('is reached at or past its target, and over once its date has passed without it', () => {
    const readings = [read('2027-01-01', 3_000), read('2027-01-31', 1_200)];
    expect(kindOn('2027-01-31', readings)).toBe('behind');
    expect(kindOn('2027-02-01', readings)).toBe('over');
    expect(kindOn('2027-02-01', [...readings, read('2027-02-01', 0)])).toBe('reached');
  });

  it('starts its pace again when what it is measured by changed: an older reading was of something else', () => {
    const goal = { ...owed, paced_from: at('2027-01-15', '08:00') };
    const readings = [read('2027-01-01', 3_000), read('2027-01-14', 0), read('2027-01-15', 5_000)];
    expect(goalStanding(goal, readings, at('2027-01-15', '18:00'), TZ)).toMatchObject({ kind: 'early', from: { value: 5_000 } });
    expect(kindOn('2027-01-15', readings.slice(0, 2), goal)).toBe('unread');
  });

  it('says a yes or no is open until it is a yes: there is no pace to be behind', () => {
    const goal = { ...owed, target: { value: 1, way: 'up' as const },
      number: { kind: 'owner' as const, question: 'Has a publisher said yes?', answer: 'yes_no' as const, ask_on: [1] } };
    expect(kindOn('2027-01-25', [read('2027-01-01', 0), read('2027-01-25', 0)], goal)).toBe('open');
    expect(kindOn('2027-01-25', [read('2027-01-01', 0), read('2027-01-25', 1)], goal)).toBe('reached');
  });

  it('counts the owner\'s days, not UTC\'s, on both sides of midnight and of a clock change', () => {
    const goal = { ...owed, target_on: '2027-04-10', started_at: at('2027-03-20', '08:00') };
    // 28 March 2027 has 23 hours in Madrid.
    expect(goalStanding(goal, [], Date.parse('2027-03-27T23:30:00Z'), TZ).days_left).toBe(14);
    expect(goalStanding(goal, [], Date.parse('2027-03-28T21:30:00Z'), TZ).days_left).toBe(14);
    expect(goalStanding(goal, [], Date.parse('2027-03-28T22:30:00Z'), TZ).days_left).toBe(13);
  });
});
