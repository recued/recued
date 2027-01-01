/** D-437 §4.1 — the names the server gives to places in vendors' lists. What a name stands for can be an address that is
 *  called with the owner's sign-in, so a name opens only for the list it came from, and nobody can make one up. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listPositions, type ListPositions } from '../list-positions.js';

const HOUR = 3_600_000;
const LIST = { slug: 'shop', operation: 'customer.list', connection_name: 'shop-a', args_hash: 'h1' };
const PLACE = 'https://api.shop.example/customers?page=7&signature=s3cret';

describe('places in lists', () => {
  let db: Database.Database;
  let clock: number;
  let places: ListPositions;
  const names = () => (db.prepare('SELECT name FROM list_positions').all() as Array<{ name: string }>).map(({ name }) => name);
  beforeEach(() => {
    db = new Database(':memory:');
    clock = 1_000_000_000;
    places = listPositions(db, () => clock);
  });
  afterEach(() => { db.close(); });

  it('gives a name that says nothing of the place, another each time, and opens it again', () => {
    const [a, b] = [places.keep(PLACE, LIST), places.keep(PLACE, LIST)];
    expect(a).toMatch(/^list_[\w-]{24}$/);
    expect(b).not.toBe(a);
    expect(places.open(a, { ...LIST })).toBe(PLACE);
    expect([places.placeOf(a), places.placeOf('list_none')]).toEqual([PLACE, undefined]);
  });

  it.each([
    ['another pack', { slug: 'other' }],
    ['another operation', { operation: 'order.list' }],
    ['another connection', { connection_name: 'shop-b' }],
    ['other arguments', { args_hash: 'h2' }],
    ['no arguments', { args_hash: undefined }],
  ])('does not open it for %s', (_name, other) => {
    const name = places.keep(PLACE, LIST);
    expect(() => places.open(name, { ...LIST, ...other } as typeof LIST)).toThrow('belongs to another list');
  });

  it.each(['', PLACE, '7', 'list_AAAAAAAAAAAAAAAAAAAAAAAA'])('knows no place that someone wrote (%j)', (name) => {
    places.keep(PLACE, LIST);
    expect(() => places.open(name, LIST)).toThrowError(expect.objectContaining({ code: 'BAD_INPUT', message: expect.stringContaining('unknown') }));
  });

  it('keeps a name for a day, and removes the old ones with the next', () => {
    const old = places.keep(PLACE, LIST);
    clock += 24 * HOUR - 1;
    expect(places.open(old, LIST)).toBe(PLACE);
    clock += 1;
    expect(() => places.open(old, LIST)).toThrow('older than a day');
    const next = places.keep(PLACE, LIST);
    expect(names()).toEqual([next]);
  });

  it('keeps the one an import holds for as long as it holds it, and no other of that import', () => {
    const [first, second, someone] = [places.keep('1', LIST), places.keep('2', LIST), places.keep('3', LIST)];
    places.hold(first, 'import-1');
    places.hold(someone, 'import-2');
    places.hold(second, 'import-1');
    expect(names().sort()).toEqual([second, someone].sort());
    clock += 40 * 24 * HOUR;
    places.keep('4', LIST);
    expect(places.open(second, LIST)).toBe('2');
    places.release('import-1');
    expect(() => places.open(second, LIST)).toThrow('unknown');
    expect(places.open(someone, LIST)).toBe('3');
  });

  it('is one keeper for each database', () => {
    expect(listPositions(db)).toBe(places);
  });
});
