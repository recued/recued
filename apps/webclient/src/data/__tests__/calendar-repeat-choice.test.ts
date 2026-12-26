import { describe, expect, it } from 'vitest';
import { calendarRepeatChosen, calendarRepeatFrom, calendarRepeatOptions } from '../calendar-repeat-choice.js';

const offered = (start: string, repeat?: Parameters<typeof calendarRepeatOptions>[0], monthly = true) =>
  calendarRepeatOptions(repeat, start, monthly).map(({ label, selected }) => selected ? `[${label}]` : label);
const chosen = (choice: string, start: string, until?: string) => calendarRepeatChosen(choice, start, until)!;

describe('how often a new event repeats', () => {
  it.each([
    ['2027-01-18T09:00', ['[Does not repeat]', 'Every week on Monday', 'Every month on the 18th', 'Every month on the third Monday']],
    // The fourth Monday of January is the last one too.
    ['2027-01-25', ['[Does not repeat]', 'Every week on Monday', 'Every month on the 25th', 'Every month on the fourth Monday', 'Every month on the last Monday']],
    ['2027-01-24', ['[Does not repeat]', 'Every week on Sunday', 'Every month on the 24th', 'Every month on the fourth Sunday']],
    // A fifth Sunday, which not every month has.
    ['2027-01-31T09:00', ['[Does not repeat]', 'Every week on Sunday', 'Every month on the 31st', 'Every month on the last Sunday', 'Every month on the last day']],
    ['2027-02-28T09:00', ['[Does not repeat]', 'Every week on Sunday', 'Every month on the 28th', 'Every month on the fourth Sunday', 'Every month on the last Sunday', 'Every month on the last day']],
    ['', ['[Does not repeat]', 'Every week']],
  ])('is offered in the words of its first day, %s', (start, options) => expect(offered(start)).toEqual(options));

  it('makes the repeat that is saved, and keeps its end from one choice to the next', () => {
    expect(chosen('weekly', '2027-01-18T09:00', '2027-06-30')).toEqual({ frequency: 'weekly', until_date: '2027-06-30' });
    expect(chosen('date', '2027-01-18T09:00')).toEqual({ frequency: 'monthly', on: [{ day: 18 }] });
    expect(chosen('weekday', '2027-01-18T09:00', '2027-06-30')).toEqual({ frequency: 'monthly', until_date: '2027-06-30', on: [{ nth: 3, weekday: 'mon' }] });
    expect(chosen('last_weekday', '2027-01-25')).toEqual({ frequency: 'monthly', on: [{ nth: -1, weekday: 'mon' }] });
    expect(chosen('last_day', '2027-02-28')).toEqual({ frequency: 'monthly', on: [{ day: -1 }] });
    for (const [choice, start] of [['none', '2027-01-18'], ['last_day', '2027-01-18'], ['date', ''], ['toString', '2027-01-18']] as const) {
      expect(calendarRepeatChosen(choice, start), choice).toBeUndefined();
    }
  });

  it('follows its first day', () => {
    const third = chosen('weekday', '2027-01-18');
    expect(calendarRepeatFrom(third, '2027-01-20T09:00')).toEqual({ frequency: 'monthly', on: [{ nth: 3, weekday: 'wed' }] });
    expect(offered('2027-01-20T09:00', third)).toEqual(['Does not repeat', 'Every week on Wednesday', 'Every month on the 20th', '[Every month on the third Wednesday]']);
    expect(calendarRepeatFrom(chosen('date', '2027-01-18'), '2027-01-20')).toMatchObject({ on: [{ day: 20 }] });
    const weekly = chosen('weekly', '2027-01-18');
    expect(calendarRepeatFrom(weekly, '2027-01-20')).toBe(weekly);
  });

  it('takes the nearest choice where the first day has no such one, and the chosen one again once it has', () => {
    const lastDay = chosen('last_day', '2027-01-31');
    // Typing "31" passes the 3rd.
    expect(calendarRepeatFrom(lastDay, '2027-03-03')).toMatchObject({ on: [{ day: 3 }] });
    expect(calendarRepeatFrom(lastDay, '2027-03-31')).toMatchObject({ on: [{ day: -1 }] });
    expect(calendarRepeatFrom(chosen('last_weekday', '2027-01-25'), '2027-02-01')).toMatchObject({ on: [{ nth: 1, weekday: 'mon' }] });
    expect(calendarRepeatFrom(chosen('weekday', '2027-01-18'), '2027-03-29')).toMatchObject({ on: [{ nth: -1, weekday: 'mon' }] });
  });

  it('keeps what was chosen while the start has no day', () => {
    const third = chosen('weekday', '2027-01-18');
    expect(calendarRepeatFrom(third, '')).toBe(third);
    expect(offered('', third)).toEqual(['Does not repeat', 'Every week', '[Every month on the third Monday]']);
  });

  it('offers no month on a server that cannot repeat one, and still shows the one a draft has', () => {
    expect(offered('2027-01-18T09:00', undefined, false)).toEqual(['[Does not repeat]', 'Every week on Monday']);
    expect(offered('2027-01-18T09:00', chosen('date', '2027-01-18'), false)).toEqual(['Does not repeat', 'Every week on Monday', '[Every month on the 18th]']);
  });
});
