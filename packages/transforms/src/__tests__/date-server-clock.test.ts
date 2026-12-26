/** A date step that names no zone uses the owner's, never the server's (2026-12-22).
 *
 *  ⛔ WHY. A rented server runs in UTC. 31 shipped recipes that name no zone told an owner in Los Angeles tomorrow's date
 *  every evening, and read a time they typed as UTC. On the owner's own computer all of them were right.
 *
 *  So that computer is the judge: with the machine's clock in the owner's zone and no zone given, each step answers as it
 *  always has there. On a server anywhere else, told whose clock it is, it must answer the same. */

import { afterEach, describe, expect, it } from 'vitest';

import { getTransform } from '../index.js';
import { ctx } from './helpers.js';

const LA = 'America/Los_Angeles';
const MADRID = 'Europe/Madrid';
const TOKYO = 'Asia/Tokyo';

const machine = process.env.TZ;
const setMachine = (zone: string | undefined): void => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
};
afterEach(() => setMachine(machine));

/** One step, run on a machine in `server`'s zone for an owner in `owner`'s (undefined: the host does not say). */
const run = (transform: string, params: Record<string, unknown>, server: string, owner: string | undefined, now = '2026-12-22T03:30:00Z'): unknown => {
  setMachine(server);
  try {
    return getTransform(transform)!(params, ctx({ now: () => new Date(now), getTransform, ...(owner === undefined ? {} : { timeZone: owner }) }));
  } finally { setMachine(machine); }
};

const EVENING = '2026-12-22T03:30:00Z'; // 19:30 on the 21st in Los Angeles
const FULL = 'dddd YYYY-MM-DD HH:mm';
const event = { start_at: Date.parse(EVENING), end_at: Date.parse('2026-12-22T04:30:00Z') };
const allDay = { start_at: Date.parse('2026-12-24T00:00:00Z'), end_at: Date.parse('2026-12-25T00:00:00Z'), is_all_day: true };

/** Every step that prints or reads a clock, naming no zone. */
const STEPS: readonly (readonly [name: string, transform: string, params: Record<string, unknown>])[] = [
  ['prints a moment kept as a number', 'date_format', { date: Date.parse(EVENING), format: FULL }],
  ['prints a moment written with its offset', 'date_format', { date: '2026-12-22T12:30:00+09:00', format: FULL }],
  ['prints a time as it was typed', 'date_format', { date: '2026-12-22 09:00', format: FULL }],
  ['prints a plain date', 'date_format', { date: '2026-12-22', format: FULL }],
  ['prints a date from Xero', 'date_format', { date: `/Date(${Date.parse(EVENING)}+0000)/`, format: FULL }],
  ['reads a time typed', 'date_parse', { input: '2026-12-22 09:00' }],
  ['reads a time typed the American way', 'date_parse', { input: '12/22/2026 9:00 PM' }],
  ['reads a day typed the American way', 'date_parse', { input: 'Dec 22, 2026' }],
  ['reads a plain date', 'date_parse', { input: '2026-12-22' }],
  ['reads the date of an email', 'date_parse', { input: 'Tue, 22 Dec 2026 09:00:00 GMT' }],
  ['adds to a time typed', 'date_add', { date: '2026-12-22 09:00', amount: 2, unit: 'hours' }],
  ['counts to a time typed', 'date_diff', { from: 'now', to: '2026-12-22 09:00', unit: 'minutes' }],
  ['is a time typed past', 'is_past', { date: '2026-12-21 19:00' }],
  ['is a time typed still to come', 'is_future', { date: '2026-12-21 20:00' }],
  ['a week from a time typed', 'date_period', { period: 'this_week', date: '2026-12-20 18:00' }],
  ['when a meeting is', 'event_when', { event }],
  ['when a meeting read from a service with no offset is', 'event_when', { event: { start_at: '2026-12-22T19:00:00', end_at: '2026-12-22T20:00:00' } }],
  ['when an all-day event is', 'event_when', { event: allDay }],
  ['a time in words', 'date_from_text', { input: 'Call the dentist tomorrow at 9am' }],
  ['a time in words, from a day', 'date_from_text', { input: 'on friday', reference_date: '2026-12-22' }],
  ['is it office hours', 'time_within_window', { now: Date.parse(EVENING), weekdays: [1], start_hour: 19, end_hour: 20 }],
  ['a row\'s date, made a number', 'map', { array: [{ at: '2026-12-22 09:00' }, { at: '2026-12-22' }], expression: '{{item.at | date_ms}}' }],
  ['a row\'s date, in a line of text', 'map', { array: [{ at: Date.parse(EVENING) }, { at: '2026-12-22' }], expression: 'Sent {{item.at:date}} by post' }],
  ['a date step run on each row', 'map', { array: [{ at: Date.parse(EVENING) }], apply: 'date_format', field: 'at', format: FULL, output_field: 'day' }],
  ['one record\'s date, made a number', 'project', { object: { at: '2026-12-22 09:00' }, expression: { at: '{{item.at | date_ms}}' } }],
];

describe('a date step that names no zone', () => {
  it.each(STEPS)('⛔ %s: on every server as on the owner\'s own computer', (_name, transform, params) => {
    for (const owner of [LA, MADRID, TOKYO]) {
      const own = run(transform, params, owner, undefined);
      expect(own).not.toBeNull();
      for (const server of ['UTC', LA, MADRID, TOKYO]) expect(run(transform, params, server, owner), `${owner} on ${server}`).toEqual(own);
    }
  });

  it('written out: an owner in Los Angeles, on a server in UTC, at half past seven in the evening of the 21st', () => {
    const at = (transform: string, params: Record<string, unknown>) => run(transform, params, 'UTC', LA);
    expect(at('date_format', { date: EVENING, format: FULL })).toBe('Monday 2026-12-21 19:30');
    expect(at('date_parse', { input: '2026-12-22 09:00' })).toBe(Date.parse('2026-12-22T17:00:00Z'));
    expect(at('date_parse', { input: '2026-12-22' })).toBe(Date.parse('2026-12-22T00:00:00Z'));
    expect(at('is_past', { date: '2026-12-21 19:00' })).toBe(true);
    expect(at('is_past', { date: '2026-12-21 20:00' })).toBe(false);
    expect(at('event_when', { event, part: 'text' })).toBe('2026-12-21 19:30–20:30');
    expect(at('time_within_window', { now: Date.parse(EVENING), weekdays: [1], start_hour: 19, end_hour: 20 })).toBe(true);
    expect((at('date_from_text', { input: 'Call the dentist tomorrow at 9am' }) as { at: number }).at).toBe(Date.parse('2026-12-22T17:00:00Z'));
    expect(at('map', { array: [{ at: Date.parse(EVENING) }], expression: 'Sent {{item.at:date}} by post' })).toEqual(['Sent Dec 21, 2026 by post']);
  });

  it('a zone the step names wins, for what it prints and what it reads', () => {
    expect(run('date_format', { date: EVENING, format: FULL, time_zone: 'UTC' }, LA, TOKYO)).toBe('Tuesday 2026-12-22 03:30');
    expect(run('date_parse', { input: '2026-12-22 09:00', time_zone: 'UTC' }, LA, TOKYO)).toBe(Date.parse('2026-12-22T09:00:00Z'));
    expect(run('event_when', { event, part: 'time', time_zone: MADRID }, LA, TOKYO)).toBe('04:30');
    // Printing in a zone does not move where a typed time was: nine o'clock in Los Angeles is six in the evening in Madrid.
    expect(run('date_format', { date: '2026-12-22 09:00', format: FULL, time_zone: MADRID }, 'UTC', LA)).toBe('Tuesday 2026-12-22 18:00');
  });

  it('a zone there is no such place as is still refused when the step names it, and not when the host does', () => {
    for (const time_zone of ['Pacific Standard Time', 'Nowhere/City']) {
      expect(run('date_format', { date: EVENING, format: FULL, time_zone }, 'UTC', LA)).toBeNull();
      expect(run('event_when', { event, time_zone }, 'UTC', LA)).toBeNull();
      expect(run('date_from_text', { input: 'tomorrow', time_zone }, 'UTC', LA)).toBeNull();
      expect(run('date_parse', { input: '2026-12-22 09:00', time_zone }, 'UTC', LA)).toBeNull();
      expect(run('date_format', { date: EVENING, format: FULL }, 'UTC', time_zone)).toBe('Tuesday 2026-12-22 03:30');
    }
  });

  it('⚠ `date_period` keeps UTC days when it names none, on every server and for every owner', () => {
    for (const owner of [undefined, LA, TOKYO]) {
      for (const server of ['UTC', LA, TOKYO]) {
        expect(run('date_period', { period: 'today' }, server, owner)).toEqual({ start: '2026-12-22T00:00:00.000Z', end: '2026-12-22T23:59:59.999Z' });
      }
    }
  });
});
