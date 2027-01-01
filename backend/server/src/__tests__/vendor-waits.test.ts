/** D-437 §4.7 — one wait for a connection, whoever was told, and the rest of a vendor's day for the owner's other programs. */
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';

import { vendorWaits } from '../vendor-waits.js';

const MINUTE = 60_000;
let clock: number, db: Database.Database;
const waits = () => vendorWaits(db, () => clock);
beforeEach(() => { clock = 1_000_000; db = new Database(':memory:'); });

describe('until when a vendor asked not to be called', () => {
  it('is kept for the connection, and over at the minute it named', () => {
    waits().put(['shop'], 5 * MINUTE);
    expect([waits().until(['shop']), waits().until(['other']), waits().until(['other', 'shop']), waits().until([])])
      .toEqual([clock + 5 * MINUTE, undefined, clock + 5 * MINUTE, undefined]);
    clock += 5 * MINUTE;
    expect(waits().until(['shop'])).toBeUndefined();
  });

  it('is the later one of two', () => {
    const until = clock + 60 * MINUTE;
    waits().put(['shop'], 60 * MINUTE);
    waits().put(['shop'], 1_000);
    expect(waits().until(['shop'])).toBe(until);
  });

  it('is a minute, then two, up to an hour where the vendor does not say, and a minute again once it has answered', () => {
    const guess = (): number => { waits().put(['shop'], undefined); const until = waits().until(['shop'])!, wait = until - clock; clock = until; return wait / MINUTE; };
    expect(Array.from({ length: 8 }, guess)).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    waits().answered(['shop']);
    expect(guess()).toBe(1);
  });

  it('stays when another call was answered meanwhile, and goes when the owner says so', () => {
    waits().put(['shop'], 5 * MINUTE);
    waits().answered(['shop']);
    expect(waits().until(['shop'])).toBe(clock + 5 * MINUTE);
    waits().clear(['shop']);
    expect(waits().until(['shop'])).toBeUndefined();
  });
});

describe("the rest of a vendor's day", () => {
  it.each([
    [200, 1_000, false], [199, 1_000, true], [0, 1_000, true],
    [1_000, 5_000, false], [999, 5_000, true],
    // Of a larger day no more than 1,000 stay.
    [1_000, 100_000, false], [999, 100_000, true],
  ])('%i left of %i: the rest is for others: %s', (left, of, full) => {
    waits().noteCalls('shop', { left, of });
    expect(waits().nearlyUsedUp(['other', 'shop'])).toBe(full ? 'shop' : undefined);
  });

  it('goes by the last answer, and by none where the vendor does not say', () => {
    expect(waits().nearlyUsedUp(['shop'])).toBeUndefined();
    waits().noteCalls('shop', { left: 10, of: 1_000 });
    waits().noteCalls('shop', { left: 990, of: 1_000 });
    expect(waits().nearlyUsedUp(['shop'])).toBeUndefined();
  });
});
