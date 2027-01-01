/** D-437 §5 — an app works on the records: it hands its own list in, a part with each run of a recipe, says yes through the
 *  pack's operation, and reads what a recipe without `save` read for it. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createImportStore } from '../import-store.js';
import { appNamed, BATCH, HANDED_IN, importWorld, OWNER, person, RECIPE, type ImportWorld, type Person } from './import-world.js';

const APP = appNamed('Front counter');
const DAY = 24 * 60;
const people = (from: number, to: number, over: Record<string, unknown> = {}): Person[] => Array.from({ length: to - from + 1 }, (_, i) => person(from + i, over));
const why = async (run: Promise<unknown>): Promise<string> => run.then(() => 'taken', (error: Error) => error.message);

let on: ImportWorld;
beforeEach(() => { on = importWorld({ recipe: HANDED_IN }); });
afterEach(async () => { await on.imports.stop(); on.close(); });

describe('a list an app hands in', () => {
  it('is kept under its name, compared after its last part, and saved after the app\'s yes, without a word to the owner', async () => {
    const first = await on.hand('contacts', people(1, 30));
    expect(first).toMatchObject({ phase: 'adding', read: 30, handed_in: true, app: 'Front counter', into: 'Front desk' });
    // The settings of its run are the records: they are not kept a second time.
    expect(on.db.prepare('SELECT request FROM imports').pluck().all()).toEqual(['{"recipe_id":"people"}']);
    await on.work();
    expect(on.see(first.import_id).phase).toBe('adding');
    const last = await on.hand('contacts', people(31, 45), true);
    expect(last).toMatchObject({ import_id: first.import_id, phase: 'comparing', read: 45 });
    await on.work();
    const seen = on.see(first.import_id);
    expect(seen).toMatchObject({ phase: 'review', review: { new: 45, changed: 0, warnings: [] } });
    expect(on.count('core_records')).toBe(0);
    expect(on.yes(seen)).toMatchObject({ phase: 'saving', to_save: 45 });
    await on.work();
    expect(on.see(first.import_id)).toMatchObject({ phase: 'finished', saved: 45 });
    expect([on.count('core_records'), on.count('import_rows'), on.news, on.recorded.length]).toEqual([45, 0, [], 1]);
  });

  it('takes a part again, the last one too: an answer can be lost', async () => {
    await on.hand('contacts', people(1, 10));
    expect(await on.hand('contacts', people(1, 10, { email: 'later@example.com' }))).toMatchObject({ phase: 'adding', read: 10 });
    const { import_id } = await on.hand('contacts', people(11, 20), true);
    expect(await on.hand('contacts', people(11, 20), true)).toMatchObject({ import_id, phase: 'comparing', read: 20 });
    await on.work();
    expect(await on.hand('contacts', people(11, 20), true)).toMatchObject({ import_id, phase: 'review' });
    on.yes(on.see(import_id));
    await on.work();
    expect(await on.hand('contacts', people(11, 20), true)).toMatchObject({ import_id, phase: 'finished', saved: 20 });
    expect((on.record('shop-3') as { email: string }).email).toBe('later@example.com');
  });

  it('⛔ takes nothing more after the last part, and its name is used once', async () => {
    const { import_id } = await on.hand('contacts', people(1, 10), true), closed = 'This list is closed: its last part has come. Hand these records in as another list, under another name.';
    expect([await why(on.hand('contacts', people(11, 20))), await why(on.hand('contacts', people(11, 20), true)), await why(on.hand('contacts', people(1, 10)))]).toEqual([closed, closed, closed]);
    await on.work();
    expect(on.see(import_id)).toMatchObject({ read: 10, review: { new: 10 } });
    // What the owner cancelled halfway does not come back as half a list.
    const half = await on.hand('history', people(1, 10));
    on.act(half.import_id, 'cancel');
    expect(await why(on.hand('history', people(11, 20), true))).toBe('This list is over. Hand these records in as another list, under another name.');
    expect((await on.hand('history 2', people(11, 20))).import_id).not.toBe(half.import_id);
    // Another app's name is its own.
    expect(await on.hand('contacts', people(1, 5), false, appNamed('Back office'))).toMatchObject({ phase: 'adding', read: 5, app: 'Back office' });
  });

  it('⛔ keeps nothing of a part it refuses', async () => {
    const { import_id } = await on.hand('contacts', people(1, 10), false, APP, { account: 'a' });
    const kept = () => [on.see(import_id).read, on.count('import_rows'), on.count('imports')];
    expect(await why(on.hand('contacts', people(11, 20), false, APP, { account: 'b' }))).toBe('This part is from another account (b) than the ones before (a).');
    expect(await why(on.hand('contacts', [...people(11, 20), { values: { name: 'Nobody' } }]))).toContain('Record 11 of this part has the id nothing');
    expect(await why(on.hand('contacts', people(11, 20), 'true'))).toBe('The recipe\'s output.import.last gave "true", neither true nor false.');
    for (const name of ['', '  ', undefined, 7, 'x'.repeat(201)]) expect(await why(on.hand(name, people(1, 2)))).toContain('not a name for the list');
    expect(await why(on.hand('contacts', people(1, 2), false, APP, { fails: { code: 'STEP_FAILED', message: 'Only a manager can do this.' } }))).toBe('Only a manager can do this.');
    expect(kept()).toEqual([10, 10, 1]);
    // The same again without the mistake.
    expect(await on.hand('contacts', people(11, 20), null, APP, { account: 'a', total: 25 })).toMatchObject({ phase: 'adding', read: 20, total: 25 });
    on.world.recipe = { ...HANDED_IN, version: 2 } as never;
    expect(await why(on.hand('contacts', people(21, 25), true))).toBe('The recipe was changed since this list was begun. Hand its records in again as another list, under another name.');
    expect(kept()).toEqual([20, 20, 1]);
  });

  it('⛔ keeps no part the pack has no room for, and none of a new list', async () => {
    const quota = on.records.getNamespace(BATCH.owner)!.quota;
    on.records.getNamespace = () => ({ quota: { ...quota, row_limit: 12 } }) as never;
    expect(await why(on.hand('big', people(1, 13)))).toBe('Front desk has no room for this list.');
    expect([on.count('imports'), on.count('import_rows')]).toEqual([0, 0]);
    await on.hand('contacts', people(1, 10));
    expect(await why(on.hand('contacts', people(11, 20), true))).toBe('Front desk has no room for this list.');
    expect(await on.hand('contacts', people(11, 12), true)).toMatchObject({ phase: 'comparing', read: 12 });
  });

  it('says when fewer came than the app said, and offers nothing that cannot be done', async () => {
    const { import_id } = await on.hand('contacts', people(1, 10), false, APP, { total: 12 });
    for (const what of ['pause', 'resume', 'start_over']) expect(() => on.act(import_id, what)).toThrow('somewhere else by now');
    await on.hand('contacts', people(11, 11), true);
    await on.work();
    expect(on.see(import_id).review!.warnings).toEqual(['There should be 12, and 11 came.']);
    expect(() => on.act(import_id, 'start_over')).toThrow('somewhere else by now');
    expect([on.act(import_id, 'cancel').phase, on.count('core_records')]).toEqual(['cancelled', 0]);
  });

  it('is finished without a question when it is empty, or when all of it is there', async () => {
    expect((await on.hand('nothing', [], true)).phase).toBe('comparing');
    on.put('shop-1', { name: 'Person 1', email: 'p1@example.com' });
    const same = await on.hand('same', people(1, 1), true);
    await on.work();
    expect(on.see(same.import_id)).toMatchObject({ phase: 'finished', same: 1 });
    expect(on.news).toEqual([]);
  });

  it('goes on after a problem when its last part comes again', async () => {
    const { import_id } = await on.hand('contacts', people(1, 10), true);
    on.world.installed = false;
    await on.work();
    expect(on.see(import_id)).toMatchObject({ halted: { by: 'problem' } });
    on.world.installed = true;
    expect((await on.hand('contacts', people(1, 10), true)).halted).toBeUndefined();
    await on.work();
    expect(on.see(import_id).phase).toBe('review');
  });

  it('stays paused where the owner paused it, though its last part comes again', async () => {
    const { import_id } = await on.hand('contacts', people(1, 10), true);
    on.act(import_id, 'pause');
    expect((await on.hand('contacts', people(1, 10), true)).halted).toEqual({ by: 'pause' });
    await on.work();
    expect(on.see(import_id).phase).toBe('comparing');
  });

  it('holds what a restart finds', async () => {
    await on.hand('contacts', people(1, 10));
    on.restart();
    const { import_id } = await on.hand('contacts', people(11, 20), true);
    on.restart();
    await on.work();
    expect(on.see(import_id)).toMatchObject({ phase: 'review', review: { new: 20 } });
  });
});

describe('the app\'s yes', () => {
  const ready = async (source = APP) => { const { import_id } = await on.hand('contacts', people(1, 10), true, source); await on.work(); return on.see(import_id); };

  it('⛔ is for its own import, with the operation that saves it, and for the list it was shown', async () => {
    const seen = await ready();
    expect(() => on.yes(seen, appNamed('Back office'))).toThrow('There is no such import.');
    expect(() => on.yes(seen, APP, 'keep', { ...BATCH, allow: [] } as never)).toThrow('This import is not saved with this action.');
    expect(() => on.yes({ ...seen, review: { ...seen.review!, review_id: 'an older one' } })).toThrow('somewhere else by now');
    on.yes(seen);
    expect(() => on.yes(seen)).toThrow('somewhere else by now');
  });

  it('is given with the key that says it, and still asks for the recipe the list came with', async () => {
    const seen = await ready(), key = { ...APP.execution_source, mcp_token_id: 'another key' } as never;
    on.imports.yes({ import_id: seen.import_id, review_id: seen.review!.review_id, on_changed: 'keep' }, BATCH, key);
    const { source } = on.db.prepare('SELECT source FROM imports').get() as { source: string };
    expect(JSON.parse(source)).toEqual({ ...APP, execution_source: { ...APP.execution_source, mcp_token_id: 'another key' } });
  });

  it('counts for a list that was read from a vendor, and then the owner, who was asked, is not told that it is finished', async () => {
    on.world.recipe = RECIPE;
    const { import_id } = await on.start(APP);
    await on.work();
    expect(on.news.map(({ kind }) => kind)).toEqual(['review']);
    on.yes(on.see(import_id));
    await on.work();
    expect([on.see(import_id).phase, on.news.length]).toEqual(['finished', 1]);
  });

  it('may be the owner\'s, who then hears how it ended, and that a saving stopped', async () => {
    const seen = await ready();
    on.save(seen);
    on.world.may = { said: 'Switched off.', for_now: false };
    await on.work();
    on.world.may = undefined;
    on.act(seen.import_id, 'resume');
    await on.work();
    expect(on.news.map(({ kind, import: one }) => [kind, one.app])).toEqual([['stopped', 'Front counter'], ['finished', 'Front counter']]);
  });

  it.each([['the owner', true, ['review']], ['the app', false, []]])('of %s leaves out what changed since, and whoever gave it is asked again', async (_who, owner, told) => {
    const seen = await ready();
    on.put('shop-3', { name: 'Came meanwhile' });
    if (owner) on.save(seen); else on.yes(seen);
    await on.work();
    expect(on.see(seen.import_id)).toMatchObject({ phase: 'review', saved: 9, review: { changed: 1, again: true } });
    expect(on.news.map(({ kind }) => kind)).toEqual(told);
  });

  it('is asked of the owner for a list of their own, from their chat', async () => {
    const seen = await ready(OWNER);
    expect(on.news.map(({ kind }) => kind)).toEqual(['review']);
    on.yes(seen, OWNER);
    await on.work();
    expect(on.news.map(({ kind }) => kind)).toEqual(['review', 'finished']);
  });

  it('tells the owner when the saving stops, whoever said yes', async () => {
    const seen = await ready();
    on.yes(seen);
    on.world.may = { said: 'Switched off.', for_now: false };
    await on.work();
    expect(on.news.map(({ kind }) => kind)).toEqual(['stopped']);
  });
});

describe('a list that was read for an app', () => {
  const read = async (over: object = {}) => {
    on.world.recipe = { ...RECIPE, output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}', ...over } } } as never;
    const { import_id } = await on.start(APP);
    return import_id;
  };
  const page = (import_id: string, after = '', limit = 20, source = APP) => on.imports.page(import_id, { after, limit }, source.execution_source);

  it('is read page by page, each record once and in the order it came', async () => {
    const import_id = await read();
    expect(() => page(import_id)).toThrow('The list is still being read.');
    await on.work();
    const got: string[] = [];
    let after: string | null = '', pages = 0;
    while (after !== null) {
      const { records, next, account }: NonNullable<ReturnType<typeof page>> = page(import_id, after)!;
      expect(account).toBe('account-1');
      got.push(...records.map(({ id }) => id));
      after = next; pages += 1;
    }
    expect([got, pages]).toEqual([on.world.people.map(({ id }) => id), 3]);
    expect(page(import_id, '', 1)!.records[0]).toEqual({ id: 'shop-1', entity: 'person', values: { name: 'Person 1', email: 'p1@example.com' } });
    expect(page(import_id, '', 45)!.next).toBeNull();
  });

  it('gives a page that an answer can hold', async () => {
    on.world.people = people(1, 5, { name: 'x'.repeat(400_000) });
    const import_id = await read();
    await on.work();
    const first = page(import_id)!;
    expect([first.records.length, page(import_id, first.next!)!.records.length, page(import_id, first.next!)!.next]).toEqual([3, 2, null]);
  });

  it('⛔ is not read by another app, nor when the recipe was taken from it, nor when it is there to be saved', async () => {
    const import_id = await read();
    await on.work();
    expect(page(import_id, '', 20, appNamed('Back office'))).toBeUndefined();
    expect(() => page(import_id, 'x')).toThrow('after takes what the page before gave');
    on.world.denied = 'contract_grant_revoked';
    expect(() => page(import_id)).toThrow('may no longer run this recipe');
    on.world.denied = undefined;
    on.imports.stopOwn({ run_id: import_id }, APP.execution_source);
    const saves = await read({ save: 'd437.desk.person.batch' });
    await on.work();
    expect(() => page(saves)).toThrow('there to be saved, not to be read');
  });

  it('is finished, not cancelled, when the app is done with it', async () => {
    const import_id = await read();
    await on.work();
    expect(on.imports.stopOwn({ run_id: import_id }, APP.execution_source)).toMatchObject({ status: 'stopped', message: 'The import is over. 45 records read.' });
    expect(on.see(import_id).phase).toBe('finished');
    expect(() => page(import_id)).toThrow('This import is over');
    await on.work();
    expect([on.count('import_rows'), on.news]).toEqual([0, []]);
  });
});

describe('lists nobody asks for', () => {
  it('end by themselves after seven days, and the page says why', async () => {
    const coming = await on.hand('coming in', people(1, 5)), waits = await on.hand('waits for a yes', people(6, 9), true);
    on.world.recipe = { ...RECIPE, output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}' } } } as never;
    const kept = await on.start(APP);
    await on.after(1);
    await on.after(7 * DAY - 2);
    expect([coming, waits, kept].map(({ import_id }) => on.see(import_id).phase)).toEqual(['adding', 'review', 'kept']);
    await on.after(3);
    expect([coming, waits, kept].map(({ import_id }) => { const { phase, ended_because } = on.see(import_id); return [phase, ended_because]; }))
      .toEqual([['cancelled', 'Nobody asked for it for 7 days.'], ['cancelled', 'Nobody asked for it for 7 days.'], ['finished', 'Nobody asked for it for 7 days.']]);
    expect([on.count('import_rows'), on.news]).toEqual([0, []]);
  });

  it('stay while the app asks how far they are, or reads them', async () => {
    const { import_id } = await on.hand('contacts', people(1, 5), true);
    await on.work();
    on.world.recipe = { ...RECIPE, output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}' } } } as never;
    const read = await on.start(APP);
    await on.work();
    for (let day = 0; day < 10; day += 1) {
      await on.after(DAY);
      on.imports.one(import_id, APP.execution_source);
      expect(on.imports.page(read.import_id, { after: '', limit: 1 }, APP.execution_source)!.records).toHaveLength(1);
    }
    expect([on.see(import_id).phase, on.see(read.import_id).phase]).toEqual(['review', 'kept']);
  });

  it('⛔ stay when they are being saved, and when they were read from a vendor to be saved', async () => {
    const { import_id } = await on.hand('contacts', people(1, 5), true);
    await on.work();
    on.yes(on.see(import_id));
    on.world.may = { said: 'Switched off.', for_now: false };
    await on.work();
    on.world.may = undefined;
    on.world.recipe = RECIPE;
    const vendor = await on.start(APP);
    await on.work();
    await on.after(30 * DAY);
    expect([on.see(import_id), on.see(vendor.import_id)].map(({ phase, halted }) => [phase, halted?.by])).toEqual([['saving', 'problem'], ['review', undefined]]);
  });
});

it('opens the table of a development database made before', () => {
  const db = new Database(':memory:');
  createImportStore(db, () => 1);
  for (const column of ['handed_in', 'last_part', 'yes_by']) db.exec(`ALTER TABLE imports DROP COLUMN ${column}`);
  expect(createImportStore(db, () => 1).untouched(5)).toEqual([]);
  db.close();
});
