/** D-437 §4 — an import from its first part to the last record saved: what it reads, what it asks, and what it does when
 *  something goes wrong. The vendor, the clock and the runs are made up; the records store and the database are real. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_MESSAGES } from '@recued/contracts';

import { vendorWaits } from '../../vendor-waits.js';
import { appNamed, importWorld, OWNER, person, RECIPE, type ImportWorld } from './import-world.js';

const LIMIT = { code: 'API_RATE_LIMITED', message: 'The Shop asks to wait.' };
const DOWN = { code: 'NETWORK_ERROR', message: 'The Shop does not answer.' };
let on: ImportWorld;
beforeEach(() => { on = importWorld(); });
afterEach(() => { on.close(); });

/** Read to the review. */
const read = async () => { const { import_id } = await on.start(); await on.work(); return on.see(import_id); };

describe('from the first part to the last record saved', () => {
  it('reads every part, asks once, saves after the yes, and leaves nothing behind', async () => {
    on.world.given = 45;
    const begun = await on.start();
    expect(begun).toMatchObject({ phase: 'reading', from: 'The Shop', into: 'Front desk', recipe_name: 'People from the shop', read: 10, total: 45 });
    await on.work();
    const seen = on.see(begun.import_id);
    expect(seen).toMatchObject({ phase: 'review', read: 45, to_save: 45, saved: 0,
      review: { new: 45, changed: 0, same: 0, refused: 0, can_take: true, warnings: [] } });
    expect(seen.review!.examples).toHaveLength(5);
    expect(seen.review!.examples[0]).toEqual({ id: 'shop-1', entity: 'person', label: 'Person 1', state: 'new' });
    expect(on.asked.map(({ from }) => from)).toEqual([0, 10, 20, 30, 40]);
    // Nothing is saved before the yes, however long it takes.
    await on.after(600);
    expect(on.record('shop-1')).toBeNull();

    on.save(seen);
    await on.work();
    expect(on.see(begun.import_id)).toMatchObject({ phase: 'finished', saved: 45, updated: 0, refused: 0, done: 45, ended_at: expect.any(Number) });
    expect(on.record('shop-45')).toMatchObject({ name: 'Person 45', email: 'p45@example.com' });
    expect(on.count('import_rows')).toBe(0);
    expect(on.count('list_positions WHERE holder IS NOT NULL')).toBe(0);
    // No recipe hears of the saved records, as one does of a record typed by hand. Their history has them.
    const told = `core_record_outbox WHERE status = 'pending'`;
    expect([on.count(told), on.count(`core_record_outbox WHERE cause = 'import'`)]).toEqual([0, 45]);
    on.put('by-hand', { name: 'Typed' });
    expect(on.count(told)).toBe(1);
    expect(on.news.map(({ kind }) => kind)).toEqual(['review', 'finished']);
    expect(on.recorded).toHaveLength(1);
  });

  it.each([3, 4, 7])('comes to the same when the server ends after every step or two (%i)', async (most) => {
    on.put('shop-3', { name: 'Person 3', email: 'p3@example.com' });
    on.put('shop-4', { name: 'Old name' });
    const { import_id } = await on.start();
    for (let turns = 0; on.see(import_id).phase !== 'review'; turns += 1) { expect(turns).toBeLessThan(60); on.restart(); await on.work(most); }
    expect(on.see(import_id).review).toMatchObject({ new: 43, changed: 1, same: 1 });
    on.restart();
    on.save(on.see(import_id), 'take');
    for (let turns = 0; on.see(import_id).phase !== 'finished'; turns += 1) { expect(turns).toBeLessThan(60); on.restart(); await on.work(most); }
    expect(on.see(import_id)).toMatchObject({ saved: 43, updated: 1, same: 1, refused: 0 });
    expect(on.record('shop-4')).toMatchObject({ name: 'Person 4' });
    expect(on.count(`core_records WHERE kind = 'person'`)).toBe(45);
  });

  it('reads a part again that was on its way when the server ended', async () => {
    const { import_id } = await on.start();
    on.answers((from, usual) => { if (from === 20) { on.answers(undefined); void on.imports.stop(); } return usual(); });
    await on.work();
    expect(on.see(import_id).read).toBe(20);
    on.restart();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
    expect(on.asked.map(({ from }) => from)).toEqual([0, 10, 20, 20, 30, 40]);
  });

  it('saves a batch whole or not at all, together with how far it is', async () => {
    const seen = await read(), { execute } = on.records;
    on.save(seen);
    let broken = true;
    on.records.execute = (call) => { const done = execute(call); if (broken && call.cause === 'import') { broken = false; throw new Error('The disk is gone.'); } return done; };
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'saving', saved: 0, done: 0, waiting: { reason: 'The disk is gone.' } });
    expect([on.record('shop-1'), on.count('import_rows')]).toEqual([null, 45]);
    await on.after(1);
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'finished', saved: 45 });
  });

  it('keeps a record that comes twice once, with its last values', async () => {
    on.world.people.push(person(7, { name: 'Person 7 again' }));
    const seen = await read();
    expect(seen).toMatchObject({ read: 45, review: { new: 45 } });
    on.save(seen);
    await on.work();
    expect(on.record('shop-7')).toMatchObject({ name: 'Person 7 again' });
  });

  it('has nothing to ask when every record is there already', async () => {
    on.world.people = [person(1), person(2)];
    on.put('shop-1', person(1).values); on.put('shop-2', person(2).values);
    const { import_id } = await on.start();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'finished', same: 2, saved: 0 });
    expect(on.news.map(({ kind }) => kind)).toEqual(['finished']);
  });

  it('runs every later part with the settings and the connection of the first', async () => {
    const { import_id } = await on.start(OWNER, { config: { only: 'active' } });
    on.world.connection = 'other-shop';
    await on.work();
    expect(on.see(import_id).phase).toBe('review');
    expect(on.asked.slice(1).every(({ connections, config }) => connections!.shop === 'shop' && config!.only === 'active' && config!.shape === 'full')).toBe(true);
  });

  it('keeps the list for an app that saves by itself', async () => {
    on.world.recipe = { ...RECIPE, output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}' } } } as never;
    const { import_id } = await on.start();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'kept', read: 45 });
    expect(on.count('import_rows')).toBe(45);
    on.act(import_id, 'cancel');
    await on.work();
    expect(on.count('import_rows')).toBe(0);
  });
});

describe('the review', () => {
  it('shows what would change, and keeps or takes it as the owner says', async () => {
    for (const [said, name, numbers] of [['keep', 'By hand', { saved: 44, updated: 0, left: 1 }], ['take', 'Person 2', { saved: 44, updated: 1, left: 0 }]] as const) {
      on.close(); on = importWorld();
      on.put('shop-2', { name: 'By hand', email: 'p2@example.com', age: 40 });
      const seen = await read();
      expect(seen.review!.examples.find(({ state }) => state === 'changed')).toEqual({ id: 'shop-2', entity: 'person', label: 'Person 2', state: 'changed',
        changes: [{ field: 'name', from: 'By hand', to: 'Person 2' }] });
      on.save(seen, said);
      await on.work();
      expect(on.see(seen.import_id)).toMatchObject({ phase: 'finished', ...numbers });
      // What the vendor does not have stays.
      expect(on.record('shop-2')).toMatchObject({ name, age: 40 });
    }
  });

  it('leaves out what the pack cannot take, and says why', async () => {
    on.world.people[4] = person(5, { name: 12 }); on.world.people[5] = person(6, { colour: 'red' }); on.world.people[6] = person(7, { name: null });
    const seen = await read();
    expect(seen).toMatchObject({ review: { new: 42, refused: 3 }, refused: 3 });
    expect(seen.problems.map(({ id, reason }) => [id, reason])).toEqual([
      ['shop-5', expect.stringContaining('name')], ['shop-6', expect.stringContaining('colour')], ['shop-7', expect.stringContaining('name')]]);
    on.save(seen);
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'finished', saved: 42, refused: 3 });
  });

  it('asks again about a record that changed, came or went after the review, and touches none of them before', async () => {
    on.put('shop-1', { name: 'One' }); on.put('shop-2', { name: 'Two' }); on.put('shop-3', { name: 'Three' });
    const seen = await read();
    on.edit('shop-1', { name: 'Edited since' });
    on.put('shop-9', { name: 'Typed since' });
    // Deleted and typed again: its revision is what it was, and still it is another record.
    on.remove('shop-2'); on.put('shop-2', { name: 'Two' });
    on.save(seen, 'take');
    await on.work();
    const again = on.see(seen.import_id);
    expect(again).toMatchObject({ phase: 'review', saved: 41, updated: 1, review: { again: true, new: 0, changed: 3 } });
    expect(['shop-1', 'shop-2', 'shop-9'].map((id) => on.record(id)!.name)).toEqual(['Edited since', 'Two', 'Typed since']);
    on.save(again, 'keep');
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'finished', saved: 41, updated: 1, left: 3 });
    expect(on.record('shop-1')!.name).toBe('Edited since');
  });

  it('takes the yes only for the list it showed', async () => {
    const seen = await read();
    on.act(seen.import_id, 'start_over');
    await on.work();
    expect(() => on.save(seen)).toThrow('somewhere else by now');
    expect(on.record('shop-1')).toBeNull();
    on.save(on.see(seen.import_id));
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'finished', saved: 45 });
  });

  it('says when fewer came than the vendor has', async () => {
    on.world.given = 50;
    expect((await read()).review!.warnings).toEqual([expect.stringContaining('says there are 50, and 45 came')]);
  });
});

describe('the vendor asks to wait', () => {
  it('waits exactly as long as it was told, asks nobody meanwhile, and calls it no failure', async () => {
    let refusals = 0;
    on.answers((from, usual) => (from === 20 && refusals++ < 8 ? { ...LIMIT, details: { retry_after_ms: 90_000 } } : usual()));
    const { import_id } = await on.start();
    await on.work();
    const at = on.world.now;
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', waiting: { until: at + 90_000, reason: 'The Shop asks to wait.' } });
    await on.after(1);
    expect(on.asked).toHaveLength(3);
    on.restart();
    for (let i = 0; i < 8; i += 1) await on.after(1.5);
    expect(on.see(import_id).phase).toBe('review');
    expect(on.asked.filter(({ from }) => from === 20).map((one) => one.at - at)).toEqual(Array.from({ length: 9 }, (_, i) => expect.closeTo((i === 0 ? 0 : i * 1.5 + 1) * 60_000, -5)));
    expect(on.news.map(({ kind }) => kind)).toEqual(['review']);
  });

  it('waits a minute, then two, up to an hour, when it does not say how long', async () => {
    on.answers((from, usual) => (from === 20 ? LIMIT : usual()));
    const { import_id } = await on.start();
    const waited: number[] = [];
    for (let i = 0; i < 8; i += 1) { await on.work(); const { until } = on.see(import_id).waiting!; waited.push((until - on.world.now) / 60_000); on.world.now = until; }
    expect(waited).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
  });

  it('makes every import on that connection wait, and no other', async () => {
    const first = await on.start();
    on.world.connection = 'other-shop';
    const other = await on.start(OWNER, { config: { shop: 2 } });
    on.world.connection = 'shop';
    const same = await on.start(OWNER, { config: { shop: 3 } });
    on.answers((from, usual) => (on.asked.at(-1)!.connections!.shop === 'shop' ? { ...LIMIT, details: { retry_after_ms: 60_000 } } : usual()));
    await on.work();
    expect(on.see(other.import_id).phase).toBe('review');
    expect([first, same].map(({ import_id }) => on.see(import_id).waiting?.until)).toEqual([on.world.now + 60_000, on.world.now + 60_000]);
    expect(on.asked.filter(({ connections, from }) => connections!.shop === 'shop' && from > 0)).toHaveLength(1);
  });

  it('begins and waits when the very first part is put off, and "Try now" asks at once', async () => {
    let busy = true;
    on.answers((_from, usual) => (busy ? { ...LIMIT, details: { retry_after_ms: 3_600_000 } } : usual()));
    const begun = await on.start();
    expect(begun).toMatchObject({ phase: 'reading', read: 0, waiting: { until: on.world.now + 3_600_000 } });
    busy = false;
    await on.work();
    expect(on.asked).toHaveLength(1);
    on.act(begun.import_id, 'try_now');
    await on.work();
    expect(on.see(begun.import_id).phase).toBe('review');
  });
});

describe('most of the vendor\u2019s day is used', () => {
  const HOUR = 60;
  /** Each part takes 25 of the vendor's 1,000 calls. */
  const vendor = (calls: { left: number }) => on.answers((_from, usual) => {
    calls.left -= 25;
    vendorWaits(on.db).noteCalls('shop', { left: calls.left, of: 1_000 });
    return usual();
  });

  it('leaves the rest to others, and goes on a day after it began, when its own calls count no longer', async () => {
    const calls = { left: 270 }, at = on.world.now;
    vendor(calls);
    const { import_id } = await on.start();
    await on.after(10);
    expect(on.asked).toHaveLength(3);
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', read: 30, waiting: { until: at + 24 * HOUR * 60_000,
      reason: 'Most of the calls that The Shop allows in a day are used. The rest is left to your other programs.' } });
    await on.after(23 * HOUR);
    expect(on.asked).toHaveLength(3);
    // Its own copy of a CRM reads on: that takes one call now and then.
    expect(vendorWaits(on.db).until(['shop'])).toBeUndefined();
    calls.left = 1_000;
    await on.after(HOUR);
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
    expect(on.news.map(({ kind }) => kind)).toEqual(['review']);
  });

  it('reads one part more with "Try now", and waits no longer for that', async () => {
    const calls = { left: 200 }, at = on.world.now;
    vendor(calls);
    const { import_id } = await on.start();
    await on.after(8 * HOUR);
    expect(on.see(import_id).read).toBe(10);
    on.act(import_id, 'try_now');
    await on.work();
    expect(on.see(import_id)).toMatchObject({ read: 20, waiting: { until: at + 24 * HOUR * 60_000 } });
    // The next day is as full, by what others do. That one begins when it is read in.
    await on.after(17 * HOUR);
    expect(on.see(import_id)).toMatchObject({ read: 30, waiting: { until: on.world.now + 24 * HOUR * 60_000 } });
  });

  it('is nothing to wait for once the list has ended', async () => {
    vendor({ left: 100 });
    on.world.people = on.world.people.slice(0, 8);
    expect((await read()).phase).toBe('review');
  });
});

describe('something goes wrong', () => {
  it('tries five more times in half an hour, then stops, says why, and goes on from there after Resume', async () => {
    let down = true;
    on.answers((from, usual) => (from === 30 && down ? DOWN : usual()));
    const { import_id } = await on.start();
    await on.work();
    for (const minutes of [1, 2, 4, 8, 15]) { expect(on.see(import_id).waiting?.reason).toBe(DOWN.message); await on.after(minutes); }
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', read: 30, halted: { by: 'problem', reason: DOWN.message } });
    expect(on.news.map(({ kind }) => kind)).toEqual(['stopped']);
    await on.after(600);
    expect(on.asked.filter(({ from }) => from === 30)).toHaveLength(6);
    down = false; on.asked.length = 0;
    on.act(import_id, 'resume');
    await on.work();
    expect([on.see(import_id).phase, on.asked.map(({ from }) => from)]).toEqual(['review', [30, 40]]);
  });

  it.each([
    ['the sign-in ran out', { code: 'OAUTH_EXPIRED', message: 'Sign in again.' }, 'Sign in again.'],
    ['reading asks for approval each time', { code: 'IMPORT_READ_ASKS', message: ERROR_MESSAGES.IMPORT_READ_ASKS }, 'asks for your approval each time'],
    ['a record has no ID', { rows: [{ values: { name: 'No id' } }], next: null }, 'has the id'],
    ['a record has no values', { rows: [{ id: '1' }], next: null }, 'has no values'],
    ['the rows are no list', { rows: 'none', next: null }, 'not a list'],
    ['a record is of a kind the pack cannot save', { rows: [{ id: '1', entity: 'invoice', values: {} }], next: null }, 'takes person and note'],
    ['a record names no kind and there are two', { rows: [{ id: '1', values: {} }], next: null }, 'names no kind'],
    ['there is no word on how the list goes on', { rows: [], next: undefined as never }, 'not where the list goes on'],
  ])('stops at once when %s', async (_name, instead, said) => {
    on.answers((from, usual) => (from === 20 ? instead : usual()));
    const { import_id } = await on.start();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ read: 20, halted: { by: 'problem', reason: expect.stringContaining(said) } });
    expect(on.asked).toHaveLength(3);
  });

  it('creates nothing when the first part fails, and says why at once', async () => {
    on.answers(() => ({ code: 'OAUTH_EXPIRED', message: 'Sign in again.' }));
    await expect(on.start()).rejects.toThrow('Sign in again.');
    expect(on.count('imports')).toBe(0);
  });

  it('reads from the start once when its place is refused three times, and stops the next time', async () => {
    on.answers((from, usual) => (from === 30 ? { ...DOWN, message: 'Unknown cursor.', details: { status: 400, refused: true } } : usual()));
    const { import_id } = await on.start();
    for (let i = 0; i < 12; i += 1) await on.after(1);
    expect(on.asked.map(({ from }) => from)).toEqual([0, 10, 20, 30, 30, 30, 0, 10, 20, 30, 30, 30]);
    expect(on.see(import_id)).toMatchObject({ read: 30, halted: { by: 'problem', reason: expect.stringContaining('Unknown cursor.') } });
  });

  it('reads from the start at once when Recued no longer knows the place', async () => {
    const { import_id } = await on.start();
    on.db.prepare('DELETE FROM list_positions').run();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
    expect(on.asked.map(({ from }) => from)).toEqual([0, 0, 10, 20, 30, 40]);
  });

  it('stops a list that stays where it is, and one that never brings anything new', async () => {
    on.answers((from, usual) => (from === 20 ? { rows: [], next: '20' } : usual()));
    const stuck = await on.start();
    await on.work();
    expect(on.see(stuck.import_id).halted?.reason).toContain('the same place twice');

    on.answers((from) => ({ rows: [person(1)], next: String(from + 1) }));
    const endless = await on.start(OWNER, { config: { other: 1 } });
    await on.work();
    expect(on.see(endless.import_id).halted?.reason).toContain('does not end');
    expect(on.asked.length).toBeLessThan(35);
  });

  it('stops when a part comes from another account', async () => {
    on.answers((from, usual) => { on.world.account = from < 20 ? 'account-1' : 'account-2'; return usual(); });
    const { import_id } = await on.start();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ read: 20, halted: { reason: expect.stringContaining('another account') } });
  });

  it('stops while it reads when the pack has no room for the list', async () => {
    on.records.setQuota({ publisher: 'd437', pack_slug: 'desk' }, { row_limit: 25 });
    const { import_id } = await on.start();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', halted: { reason: 'Front desk has no room for this list.' } });
    expect(on.asked).toHaveLength(3);
  });

  it('stops before the next part, and before the next batch, when whoever started it may no longer', async () => {
    const { import_id } = await on.start();
    on.world.denied = 'bearer_missing';
    await on.work();
    expect([on.see(import_id).halted?.reason, on.asked.length]).toEqual(['The browser it was begun in is signed out.', 1]);
    on.world.denied = undefined;
    on.act(import_id, 'resume');
    await on.work();
    on.save(on.see(import_id));
    on.world.may = { said: 'Saving is switched off.', for_now: false };
    await on.work();
    expect([on.see(import_id).halted?.reason, on.record('shop-1')]).toEqual(['Saving is switched off.', null]);
  });

  it('waits while the pack is being updated, and stops when it is gone', async () => {
    const seen = await read();
    on.save(seen);
    on.world.may = { said: 'Front desk is being updated.', for_now: true };
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'saving', saved: 0, waiting: { reason: 'Front desk is being updated.' } });
    on.world.may = undefined; on.world.installed = false;
    await on.after(1);
    expect(on.see(seen.import_id).halted?.reason).toContain('not installed');
    on.world.installed = true;
    on.act(seen.import_id, 'resume');
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'finished', saved: 45 });
  });

  it('does nothing while the server is paused, and nothing went wrong', async () => {
    const { import_id } = await on.start();
    on.world.ready = false;
    await on.after(60);
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', read: 10 });
    expect(on.see(import_id)).not.toHaveProperty('halted');
    on.world.ready = true;
    await on.work();
    expect(on.see(import_id).phase).toBe('review');
  });
});

describe('what changes meanwhile', () => {
  it('stops when the recipe was changed, and Resume reads the list from the start', async () => {
    const { import_id } = await on.start();
    on.world.recipe = { ...RECIPE, version: 2 } as never;
    await on.work();
    expect(on.see(import_id).halted?.reason).toContain('The recipe was changed');
    on.asked.length = 0;
    on.act(import_id, 'resume');
    await on.work();
    expect([on.see(import_id).phase, on.asked.map(({ from }) => from)]).toEqual(['review', [0, 10, 20, 30, 40]]);
  });

  it.each([
    ['goes on from its place when the account says who it is', 'account-1', [10, 20, 30, 40]],
    ['reads from the start when nothing says whose account it is', undefined, [0, 10, 20, 30, 40]],
  ])('after a new sign-in, %s', async (_name, account, from) => {
    on.world.account = account;
    const { import_id } = await on.start();
    on.world.signedIn = 'b';
    await on.work();
    expect(on.see(import_id).halted?.reason).toContain('signed in again');
    on.asked.length = 0;
    on.act(import_id, 'resume');
    await on.work();
    expect([on.see(import_id).phase, on.asked.map((one) => one.from)]).toEqual(['review', from]);
  });
});

describe('what the owner does while a part is on its way', () => {
  const during = async (what: string) => {
    const { import_id } = await on.start();
    on.answers((from, usual) => { if (from === 20) { on.answers(undefined); on.act(import_id, what); } return usual(); });
    await on.work();
    return import_id;
  };
  it('Pause keeps the part, and nothing more is read until Resume', async () => {
    const import_id = await during('pause');
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', read: 30, halted: { by: 'pause' } });
    await on.after(600);
    expect(on.asked).toHaveLength(3);
    on.act(import_id, 'resume');
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
    expect(on.news.map(({ kind }) => kind)).toEqual(['review']);
  });
  it('Cancel drops the part and the list, with one entry in the history', async () => {
    const import_id = await during('cancel');
    expect(on.see(import_id)).toMatchObject({ phase: 'cancelled', saved: 0 });
    expect([on.count('import_rows'), on.asked.length, on.recorded.length]).toEqual([0, 3, 1]);
    expect(() => on.act(import_id, 'resume')).toThrow('somewhere else by now');
  });
  it('Start over drops the part and reads all of it again', async () => {
    const import_id = await during('start_over');
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
    expect(on.asked.map(({ from }) => from)).toEqual([0, 10, 20, 0, 10, 20, 30, 40]);
    expect(on.count('import_rows')).toBe(45);
  });
  it('is paused when one of its runs is stopped by hand, and not tried again', async () => {
    on.answers((from, usual) => (from === 20 ? { stopped_by_hand: true } : usual()));
    const { import_id } = await on.start();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'reading', read: 20, halted: { by: 'pause' } });
    await on.after(600);
    expect([on.asked.length, on.news]).toEqual([3, []]);
    on.answers(undefined);
    on.act(import_id, 'resume');
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
  });
});

describe('what an app began', () => {
  const APP = appNamed('Front counter');

  it('is named to the owner, who says yes to it, and is told of it as of their own', async () => {
    const { import_id } = await on.start(APP);
    await on.work();
    expect(on.see(import_id).app).toBe('Front counter');
    on.save(on.see(import_id));
    await on.work();
    expect(on.news.map(({ kind, import: one }) => [kind, one.app])).toEqual([['review', 'Front counter'], ['finished', 'Front counter']]);
    // Its records are the app's work, not the owner's.
    expect(on.db.prepare("SELECT DISTINCT created_by FROM core_records").pluck().all()).toEqual(['Front counter']);
    expect((await on.start()).app).toBeUndefined();
  });

  it('tells the owner nothing when there was nothing to ask', async () => {
    for (const { id, values } of on.world.people) on.put(id, values);
    const { import_id } = await on.start(APP);
    await on.work();
    expect([on.see(import_id).phase, on.news]).toEqual(['finished', []]);
  });

  it('goes on when the app runs the recipe again after a problem, and stays paused when the owner paused it', async () => {
    const { import_id } = await on.start(APP);
    on.world.denied = 'bearer_grant_revoked';
    await on.work();
    expect(on.see(import_id).halted).toEqual({ by: 'problem', reason: 'The app that began it may no longer run this recipe.' });
    on.world.denied = undefined;
    expect(await on.start({ ...APP, entry_tool_name: 'another door' })).toMatchObject({ import_id, phase: 'reading' });
    expect(on.see(import_id).halted).toBeUndefined();
    on.act(import_id, 'pause');
    expect(await on.start(APP)).toMatchObject({ import_id, halted: { by: 'pause' } });
    await on.work();
    expect(on.asked).toHaveLength(1);
    on.act(import_id, 'resume');
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
  });

  it('stops when the app may no longer do it, without the names of keys, and tries again when that could not be checked', async () => {
    const { import_id } = await on.start(APP);
    const said: Array<[string, string | undefined]> = [];
    for (const denied of ['bearer_missing', 'contract_unavailable', 'contract_read_scope_changed', 'bearer_binding_changed'] as const) {
      on.world.denied = denied;
      await on.work();
      const { halted } = on.see(import_id);
      said.push([halted!.by, halted!.reason]);
      on.act(import_id, 'resume');
    }
    const ended = 'The access of the app that began it has ended.';
    expect(said).toEqual([['problem', ended], ['problem', ended], ['problem', 'What the app that began it may read was changed.'], ['problem', ended]]);
    on.world.denied = 'authority_resolution_failed';
    await on.work();
    expect(on.see(import_id)).toMatchObject({ waiting: { reason: 'Recued could not check that whoever began it still may.' } });
    on.world.denied = undefined;
    await on.after(1);
    expect(on.see(import_id)).toMatchObject({ phase: 'review', read: 45 });
  });

  it('begins nothing for a customer, for someone Recued cannot ask about later, and for a turn that is nobody\'s', async () => {
    const refused = { code: 'forbidden', status: 403, message: 'Only the owner or one of their apps can start an import.' };
    on.world.customers = ['Front counter'];
    await expect(on.start(APP)).rejects.toMatchObject(refused);
    on.world.customers = [];
    on.world.denied = 'unsupported_source';
    await expect(on.start(APP)).rejects.toMatchObject(refused);
    on.world.denied = undefined;
    const robot = { ...OWNER, execution_source: { ...OWNER.execution_source, channel: 'chat', chat_session_id: 's', ai_automation: { automation_id: 'a' } } } as never;
    await expect(on.start(robot)).rejects.toMatchObject(refused);
    expect(on.asked).toEqual([]);
  });

  it('is ended by the app that began it or by the owner, by its ID or by its recipe', async () => {
    const other = appNamed('Back office').execution_source, app = APP.execution_source;
    const { import_id } = await on.start(APP);
    await on.work();
    on.save(on.see(import_id));
    await on.work(2);   // it saves the 45 at once, and is not over yet
    const second = await on.start(APP, { config: { only: 'active' } });
    expect(on.imports.stopOwn({ run_id: second.import_id }, other)).toBeUndefined();
    expect(on.imports.stopOwn({ recipe_id: 'people' }, other)).toBeUndefined();
    expect(on.imports.stopOwn({ run_id: 'nothing' }, app)).toBeUndefined();
    expect(on.imports.stopOwn({ recipe_id: 'people' }, app)).toMatchObject({ status: 'ambiguous', candidates: [{ run_id: import_id, recipe_id: 'people' }, { run_id: second.import_id }] });
    expect(on.imports.stopOwn({ run_id: second.import_id }, app)).toMatchObject({ status: 'stopped', run_id: second.import_id, message: 'The import is over. Nothing was saved.' });
    expect(on.imports.stopOwn({ run_id: second.import_id }, app)).toEqual({ status: 'already_terminal', run_id: second.import_id });
    expect(on.imports.stopOwn({ recipe_id: 'people' }, OWNER.execution_source)).toMatchObject({ status: 'stopped', run_id: import_id, message: 'The import is over. 45 saved.' });
    expect([on.see(import_id).phase, on.see(import_id).saved, on.imports.stopOwn({ recipe_id: 'people' }, app)]).toEqual(['cancelled', 45, undefined]);
  });

  it('is found by the app that began it and by the owner, by nobody else', async () => {
    const { import_id } = await on.start(APP);
    expect(on.imports.one(import_id, APP.execution_source)?.import_id).toBe(import_id);
    expect(on.imports.one(import_id, OWNER.execution_source)?.app).toBe('Front counter');
    expect(on.imports.one(import_id, appNamed('Back office').execution_source)).toBeUndefined();
    expect(on.imports.one('nothing', APP.execution_source)).toBeUndefined();
  });

  it('is in the app\'s list however many the owner began since', async () => {
    const { import_id } = await on.start(APP);
    for (let i = 0; i < 25; i += 1) { on.world.now += 1; await on.start(OWNER, { config: { i } }); }
    expect(on.imports.list({}, OWNER)).toHaveLength(20);
    expect(on.imports.list({ recipe_id: 'people' }, APP).map((one) => one.import_id)).toEqual([import_id]);
  });
});

describe('who sees it', () => {
  it('gives back the one under way instead of a second', async () => {
    const [one, two] = await Promise.all([on.start(), on.start()]);
    expect(two.import_id).toBe(one.import_id);
    expect((await on.start()).import_id).toBe(one.import_id);
    expect(on.imports.list({ recipe_id: 'people' }, OWNER)).toHaveLength(1);
    expect((await on.start(OWNER, { config: { only: 'active' } })).import_id).not.toBe(one.import_id);
  });

  it('shows an app its own only, and the owner every one', async () => {
    const mine = await on.start(), theirs = await on.start(appNamed('app-1'));
    expect(on.imports.list({}, OWNER)).toHaveLength(2);
    expect(on.imports.list({}, appNamed('app-1')).map(({ import_id }) => import_id)).toEqual([theirs.import_id]);
    expect(on.imports.list({}, appNamed('app-2'))).toEqual([]);
    expect(() => on.act(mine.import_id, 'cancel', {}, appNamed('app-1'))).toThrow('There is no such import');
    expect(on.act(theirs.import_id, 'cancel').phase).toBe('cancelled');
  });

  it('refuses a recipe that does more than read, and one that reads no list', async () => {
    on.world.recipe = { ...RECIPE, steps: [{ id: 'more' }] } as never;
    await expect(on.start()).rejects.toMatchObject({ code: 'import_does_more' });
    on.world.recipe = { ...RECIPE, output: { render: [] } } as never;
    await expect(on.start()).rejects.toThrow('does not read a list');
    expect(on.asked).toEqual([]);
  });

  it('tells open pages at most once a second, and of the last change', async () => {
    on.world.people = Array.from({ length: 2_000 }, (_, i) => person(i + 1));
    const { import_id } = await on.start();
    const before = on.changed();
    await on.work();
    expect(on.see(import_id).phase).toBe('review');
    expect(on.changed() - before).toBeLessThanOrEqual(2);
  });
});
