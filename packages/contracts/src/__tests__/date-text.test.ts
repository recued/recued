/** Date text reads the same on every server: as JavaScript reads it on the owner's own computer.
 *
 *  JavaScript is the judge here, so the closed list of clocks in `date-text.ts` cannot drift from what it knows: with the
 *  machine's clock set to the owner's zone, `new Date(text)` IS the answer every other machine must give. */

import { afterEach, describe, expect, it } from 'vitest';
import { dateTextMs, knownTimeZone } from '../date-text.js';

const machine = process.env.TZ;
const setMachine = (zone: string | undefined): void => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
};
afterEach(() => setMachine(machine));

const onMachine = <T>(zone: string, read: () => T): T => {
  setMachine(zone);
  try { return read(); } finally { setMachine(machine); }
};
const javascript = (text: string): number | null => {
  const at = new Date(text).getTime();
  return Number.isNaN(at) ? null : at;
};

const MACHINES = ['UTC', 'America/Los_Angeles', 'Europe/Madrid', 'Asia/Kolkata', 'Asia/Tokyo'];
const OWNERS = ['America/Los_Angeles', 'America/St_Johns', 'Europe/Madrid', 'Asia/Kolkata', 'Asia/Tokyo'];

/** Names no clock, so JavaScript uses the machine's. */
const NO_CLOCK = [
  '2026-12-22T09:00', '2026-12-22 09:00', '2026-12-22 09:00:00', '2026-07-22T09:00:00.1234567', '2026-12-22 9:00', '2026-12-22T24:00',
  '2026-02-30T10:00', '12/22/2026', '7/4/2026 9:00 AM', '12-22-2026', 'Dec 22, 2026', 'July 22, 2026 9:00 PM', '22 Dec 2026',
  'Tue Dec 22 2026', '2026/12/22', '2026/07/22 09:00', '2026.12.22', 'Tue, 22 Dec 2026 09:00:00', '22 Dec 2026 09:00 (EST)', ' 2026-12-22', '2026-12-22 ',
];
/** Says which clock, or is a plain date: the machine never mattered. */
const OWN_CLOCK = [
  '2026-12-22', '2026-12', '2026', '2026-12-22T09:00Z', '2026-12-22 09:00Z', '2026-12-22T09:00:00.000Z', '2026-12-22T09:00:00+01:00',
  '2026-12-22T09:00:00-0800', '2026-12-22 09:00 +01', '2026-12-22 09:00:00 UTC', 'Tue, 22 Dec 2026 09:00:00 GMT', 'Tue, 22 Dec 2026 09:00:00 +0100',
  'Tue, 22 Dec 2026 09:00:00 +0100 (CET)', 'Tue Dec 22 2026 09:00:00 GMT+0100 (Central European Standard Time)', '12/22/2026 9:00 AM EST',
  'Dec 22, 2026 PST', 'Dec 22, 2026 UTC', '12/22/2026 9:00 AM -0500', '22 Dec 2026 09:00 UT', '22 Dec 2026 09:00 z',
];
const NO_DATE = ['', 'soon', '20261222', '22-12-2026', '2026-W52', '2026-12-22T9:00', 'not a date'];

describe('dateTextMs — a server anywhere answers as the owner\'s own computer does', () => {
  it('the lists are sorted as JavaScript sorts them', () => {
    const read = (text: string) => MACHINES.map((zone) => onMachine(zone, () => javascript(text)));
    for (const text of NO_CLOCK) expect(new Set(read(text)).size, text).toBeGreaterThan(1);
    for (const text of OWN_CLOCK) expect(new Set(read(text)).size, text).toBe(1);
    for (const text of NO_DATE) expect(read(text), text).toEqual(MACHINES.map(() => null));
  });

  it.each(OWNERS)('⛔ an owner in %s gets, on any server, what their own computer reads', (owner) => {
    for (const text of [...NO_CLOCK, ...OWN_CLOCK, ...NO_DATE]) {
      const own = onMachine(owner, () => javascript(text));
      for (const server of MACHINES) expect(onMachine(server, () => dateTextMs(text, owner)), `${text} on ${server}`).toBe(own);
    }
  });

  it('⛔ nine o\'clock typed in Los Angeles is not nine o\'clock in UTC', () => {
    expect(onMachine('UTC', () => dateTextMs('2026-12-22 09:00', 'America/Los_Angeles'))).toBe(Date.parse('2026-12-22T17:00:00Z'));
    expect(onMachine('UTC', () => dateTextMs('2026-07-22 09:00', 'America/Los_Angeles'))).toBe(Date.parse('2026-07-22T16:00:00Z'));
  });

  it('a plain date stays midnight UTC, however it is asked', () => {
    for (const server of MACHINES) {
      for (const owner of [undefined, ...OWNERS]) expect(onMachine(server, () => dateTextMs('2026-12-22', owner))).toBe(Date.parse('2026-12-22T00:00:00Z'));
    }
  });

  it('with no zone, or one there is no such place as, it reads as JavaScript does', () => {
    for (const server of MACHINES) {
      for (const text of [...NO_CLOCK, ...OWN_CLOCK, ...NO_DATE]) {
        const own = onMachine(server, () => javascript(text));
        expect(onMachine(server, () => dateTextMs(text)), text).toBe(own);
        expect(onMachine(server, () => dateTextMs(text, 'Nowhere/City')), text).toBe(own);
      }
    }
  });
});

describe('knownTimeZone', () => {
  it('keeps a zone the platform knows, and nothing else', () => {
    expect(knownTimeZone('Europe/Madrid')).toBe('Europe/Madrid');
    expect(knownTimeZone(' UTC ')).toBe('UTC');
    for (const zone of ['', '  ', 'Pacific Standard Time', 'Nowhere/City', null, undefined, 7, {}]) expect(knownTimeZone(zone)).toBeUndefined();
  });
});
