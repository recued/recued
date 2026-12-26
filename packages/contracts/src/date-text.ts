/** Date text → instant, on the clock of the person who wrote it.
 *
 *  ⛔ JAVASCRIPT READS TEXT THAT NAMES NO CLOCK ON THE MACHINE'S. `new Date('2026-12-22 09:00')` is nine o'clock where the
 *  process runs, and a rented server runs in UTC: a time its owner typed was read hours off, and printed back the same way it
 *  told an owner in Los Angeles tomorrow's date every evening (31 shipped recipes, found 2026-12-22). On the owner's own
 *  computer the two clocks are one, so nobody saw it there.
 *
 *  🔑 THE RULE: text is read as JavaScript reads it on the OWNER's computer. `timeZone` stands in for the machine's clock, so
 *  a recipe gets the same answer on every server. Three kinds of text never depended on the machine and are untouched:
 *  - a day, `2026-12-22`: midnight UTC, which is how a plain date is kept (`due-day.ts`);
 *  - text with an offset, `…Z` or `…+01:00`;
 *  - text that names its clock, `Tue, 22 Dec 2026 09:00:00 GMT`. */

import { zonedWallClockToEpochMs } from './zoned-wall-clock.js';

/** A day, a month or a year alone: JavaScript reads these as UTC on every machine. */
const UTC_DAY = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u;

/** Text that says which clock it is on, in every form JavaScript knows: `Z`, `UT`, `UTC`, `GMT`, the American zones, or an
 *  offset after a time. A closed list, because JavaScript's is; `date-text.test.ts` checks it against JavaScript itself. */
const OWN_CLOCK = /(?:^|[^a-z])(?:z|utc?|gmt|[ecmp][sd]t)(?![a-z])|:\d{2}[\d:.]*\s*(?:[ap]m\s*)?[+-]\s*\d/iu;

/** What JavaScript skips in date text: `09:00 (EST)` names no clock. */
const BRACKETED = /\([^)]*\)/gu;

/** The instant `text` names, or `null` when it is no date. With no `timeZone`, the machine's clock, as `new Date` has it. */
export const dateTextMs = (text: string, timeZone?: string): number | null => {
  const onMachine = new Date(text).getTime();
  if (Number.isNaN(onMachine)) return null;
  if (timeZone === undefined || UTC_DAY.test(text) || OWN_CLOCK.test(text.replace(BRACKETED, ' '))) return onMachine;
  // What the text says, read as if it were UTC. ISO text takes the `Z`; `Dec 22, 2026 9:00 PM` takes the ` GMT`.
  const written = text.trim();
  const iso = Date.parse(`${written}Z`);
  const wall = Number.isNaN(iso) ? Date.parse(`${written} GMT`) : iso;
  if (Number.isNaN(wall)) return onMachine;
  const second = Math.floor(wall / 1_000) * 1_000;
  const at = zonedWallClockToEpochMs(new Date(second).toISOString().slice(0, 19), timeZone);
  return at === null ? onMachine : at + (wall - second);
};

/** `zone` when the platform knows it, else undefined: for a zone that arrives as data, where a bad name must not throw. */
export const knownTimeZone = (zone: unknown): string | undefined => {
  const name = typeof zone === 'string' ? zone.trim() : '';
  return name === '' || zonedWallClockToEpochMs('2000-01-01', name) === null ? undefined : name;
};
