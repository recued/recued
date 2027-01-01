/** D-419 §5.1 — a goal's own records, over a real database and the real vault envelope. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import type { Goal, GoalReading } from '@recued/contracts';

import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { createGoalStore, GOAL_FINDINGS_KEPT, GOALS_OPEN_MAX, type GoalStore } from '../goal-store.js';

const KEY = new Uint8Array(32).fill(7);
let db: Database.Database; let key: Uint8Array | null; let store: GoalStore;
/** `again`: a server that starts once more on what the last one kept. */
const open = (again = false): GoalStore => {
  if (!again) db = new Database(':memory:');
  key = KEY;
  store = createGoalStore(db, createPreapprovalCodec(() => key, 'Unlock Recued to see your goals.') as Parameters<typeof createGoalStore>[1]);
  return store;
};
afterEach(() => { db?.close(); });

const goal = (over: Partial<Goal> = {}): Goal => ({
  goal_id: 'goal_00001', words: 'Everything clients owe us, paid by 31 January', state: 'running',
  number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: { currency: 'EUR' } },
  target: { value: 0, way: 'down' }, target_on: '2027-01-31', created_at: 10, updated_at: 10, started_at: 10, revision: 1,
  automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' }, since: 10 }], ...over,
});
const read = (at: number, value: number): GoalReading => ({ at, state: 'read', value, unit: 'EUR', by: 'recipe' });
const code = (work: () => unknown): string => { try { work(); return 'none'; } catch (error) { return (error as { code?: string }).code ?? String(error); } };

describe('D-419 — the goals store', () => {
  it('⛔ writes nothing until the owner sets a goal: a restore sees an empty server as empty', () => {
    open();
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'goal%'").all() as { name: string }[]).map((row) => row.name);
    expect(tables.sort()).toEqual(['goal_acts', 'goal_counted', 'goal_entries', 'goal_findings', 'goal_readings', 'goal_results', 'goal_runs', 'goal_wakes', 'goal_work', 'goals']);
    for (const table of tables) expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  });

  it('keeps a goal, its readings and its trail sealed: nothing the owner wrote is in the file in plain', () => {
    open().save(goal(), null, { at: 10, reading: read(10, 7_200), lines: [{ kind: 'set', text: 'You set this goal.' }] });
    expect(store.get('goal_00001')).toEqual(goal());
    expect(store.readings('goal_00001')).toEqual([read(10, 7_200)]);
    expect(store.trail('goal_00001', 10)).toMatchObject([{ kind: 'set', text: 'You set this goal.', at: 10 }]);
    const rows = JSON.stringify(['goals', 'goal_readings', 'goal_entries', 'goal_runs'].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));
    for (const words of ['clients owe', 'Still owed', '7200', 'You set', 'total-owed']) expect(rows).not.toContain(words);
    key = null;
    expect(code(() => store.get('goal_00001'))).toBe('server_locked');
    expect(code(() => store.save(goal({ revision: 2 }), 1, { at: 11 }))).toBe('server_locked');
    // What is plain still counts while it is locked: a run's end is an id and a time.
    expect(store.runEnded('dish:dsh_remind', false, 12)).toEqual(['goal_00001']);
  });

  it('refuses a change made from an old page, and an id used twice', () => {
    open().save(goal(), null, { at: 10 });
    expect(code(() => store.save(goal(), null, { at: 11 }))).toBe('conflict');
    store.save(goal({ revision: 2, words: 'Paid by the end of January' }), 1, { at: 12 });
    expect(code(() => store.save(goal({ revision: 2, words: 'Something else' }), 1, { at: 13 }))).toBe('conflict');
    expect(code(() => store.save(goal({ revision: 4 }), 2, { at: 13 }))).toBe('conflict');
    expect(store.get('goal_00001')?.words).toBe('Paid by the end of January');
  });

  it('⛔ keeps nothing of a look at a goal that changed meanwhile', () => {
    open().save(goal(), null, { at: 10 });
    const seen = store.get('goal_00001')!;
    store.save(goal({ revision: 2, state: 'ended', ended_at: 20, ended_why: 'owner' }), 1, { at: 20 });
    const watch = { looked_at: 21, automations: {}, check_at: 99, turns: [] };
    expect(store.looked(seen, { at: 21, watch, reading: read(21, 5), lines: [{ kind: 'number', text: 'x' }] })).toBe(false);
    expect([store.readings('goal_00001'), store.trail('goal_00001', 5), store.watchOf('goal_00001')]).toEqual([[], [], undefined]);
    expect(store.get('goal_00001')?.state).toBe('ended');
    const now = store.get('goal_00001')!;
    expect(store.looked(now, { at: 22, watch })).toBe(true);
    expect(store.watchOf('goal_00001')).toEqual(watch);
    store.save(goal({ revision: 3 }), 2, { at: 23, watch: null });
    expect(store.watchOf('goal_00001')).toBeUndefined();
  });

  it('gives the trail newest first, page by page, and the readings since the goal was last measured another way', () => {
    open().save(goal(), null, { at: 10, lines: [1, 2, 3, 4, 5].map((n) => ({ kind: 'number' as const, text: `line ${String(n)}` })) });
    for (const at of [20, 30, 40]) store.looked(goal(), { at, reading: read(at, at) });
    const first = store.trail('goal_00001', 2);
    expect(first.map((entry) => entry.text)).toEqual(['line 5', 'line 4']);
    expect(store.trail('goal_00001', 2, first[1]!.entry_id).map((entry) => entry.text)).toEqual(['line 3', 'line 2']);
    expect(store.readings('goal_00001', 30).map((reading) => reading.at)).toEqual([30, 40]);
  });

  it('counts the ends of the runs that count, for the running goals that have the automation', () => {
    const cases = { ref: { kind: 'dish', dish_id: 'dsh_mail' }, counts: { kind: 'cases', playbook: 'getting_paid' }, since: 10 } as const;
    open().save(goal({ automations: [...goal().automations, cases] }), null, { at: 10 });
    store.save(goal({ goal_id: 'goal_00002', state: 'draft' }), null, { at: 10 });
    expect(store.runEnded('dish:dsh_remind', false, 20)).toEqual(['goal_00001']);
    expect(store.runEnded('dish:dsh_remind', true, 30)).toEqual(['goal_00001']);
    // An older end noted late never moves the last one back.
    store.runEnded('dish:dsh_remind', false, 25);
    expect(store.runEnded('dish:dsh_mail', false, 40)).toEqual([]);
    expect(store.runEnded('dish:dsh_other', false, 40)).toEqual([]);
    expect([...store.runEnds('goal_00001')]).toEqual([['dish:dsh_remind', { ended: 3, failed: 1, last_at: 30 }]]);
    // A link kept keeps its count; one taken out loses it.
    store.save(goal({ revision: 2 }), 1, { at: 50 });
    expect(store.runEnds('goal_00001').get('dish:dsh_remind')?.ended).toBe(3);
    store.save(goal({ revision: 3, automations: [] }), 2, { at: 51 });
    expect(store.runEnds('goal_00001').size).toBe(0);
  });

  it('keeps what the runs of its automations showed, sealed, until a turn has read it', () => {
    open().save(goal(), null, { at: 10 }); const KEY_ = 'dish:dsh_remind'; const read = (): void => { store.worked('goal_00001', { at: 99, heard: store.findings('goal_00001') }); };
    store.found('goal_00001', KEY_, { at: 20, text: 'The Garden Post takes guests.' }); store.found('goal_00001', KEY_, { at: 30, text: 'The Garden Post takes guests.' });
    expect(store.findings('goal_00001')).toEqual([{ finding_id: expect.any(String), automation: KEY_, at: 30, text: 'The Garden Post takes guests.' }]);
    expect(JSON.stringify(db.prepare('SELECT * FROM goal_findings').all())).not.toContain('Garden');
    read(); expect(store.findings('goal_00001')).toEqual([]);
    // The same once more is heard as of then, and is known to be no news; something else is.
    store.found('goal_00001', KEY_, { at: 40, text: 'The Garden Post takes guests.' }); expect(store.findings('goal_00001')).toMatchObject([{ at: 40, again: true }]);
    store.found('goal_00001', KEY_, { at: 50, text: 'None.' }); expect(store.findings('goal_00001').map((one) => [one.at, one.again])).toEqual([[50, undefined], [40, true]]);
    // ⛔ Shown again while the turn ran that had read it: that turn did not hear of the later one.
    const given = store.findings('goal_00001'); store.found('goal_00001', KEY_, { at: 60, text: 'None.' }); store.worked('goal_00001', { at: 99, heard: given });
    expect(store.findings('goal_00001')).toMatchObject([{ at: 60, text: 'None.' }]);
    key = null; expect(code(() => store.found('goal_00001', KEY_, { at: 91, text: 'x' }))).toBe('server_locked'); key = KEY;
    store.remove('goal_00001'); expect(db.prepare('SELECT count(*) AS n FROM goal_findings').get()).toEqual({ n: 0 });
  });

  it('⛔ keeps the newest of each, and how many went before a turn had read them', () => {
    open().save(goal(), null, { at: 10 }); const KEY_ = 'dish:dsh_remind'; const all = (): (string | number | undefined)[] => { const found = store.findings('goal_00001'); return [found[0]?.text, found.at(-1)?.text, found.at(-1)?.missing, found.length]; };
    let n = 0; const show = (more: number): void => { for (const to = n + more; n < to;) { n += 1; store.found('goal_00001', KEY_, { at: 20 + n, text: `Place ${String(n)}` }); } };
    show(GOAL_FINDINGS_KEPT); expect(all()).toEqual(['Place 20', 'Place 1', undefined, 20]);
    show(1); expect(all()).toEqual(['Place 21', 'Place 2', 1, 20]); show(7); expect(all()).toEqual(['Place 28', 'Place 9', 8, 20]);
    store.worked('goal_00001', { at: 99, heard: store.findings('goal_00001') }); expect(all()).toEqual([undefined, undefined, undefined, 0]);
    // What goes now has been read: nothing of it is missing.
    show(3); expect(all()).toEqual(['Place 31', 'Place 29', undefined, 3]); show(20); expect(all()).toEqual(['Place 51', 'Place 32', 3, 20]);
    expect(db.prepare('SELECT count(*) AS n FROM goal_findings').get()).toEqual({ n: GOAL_FINDINGS_KEPT });
  });

  it('⛔ lets go of what was found for a goal that an older release deleted', () => {
    open().save(goal(), null, { at: 10 }); store.save(goal({ goal_id: 'goal_00002' }), null, { at: 10 });
    for (const goal_id of ['goal_00001', 'goal_00002']) store.found(goal_id, 'dish:dsh_remind', { at: 20, text: 'Three owe.' });
    db.prepare("DELETE FROM goals WHERE goal_id='goal_00001'").run(); open(true);
    expect(db.prepare('SELECT goal_id FROM goal_findings').all()).toEqual([{ goal_id: 'goal_00002' }]); expect(store.findings('goal_00002')).toHaveLength(1);
  });

  it('⛔ begins anew with a goal that is started again', () => {
    open().save(goal({ started_at: 5 }), null, { at: 10 }); store.found('goal_00001', 'dish:dsh_remind', { at: 20, text: 'Three owe.' });
    store.save(goal({ revision: 2, started_at: 5, words: 'All of it paid' }), 1, { at: 21 }); expect(store.findings('goal_00001')).toHaveLength(1);
    store.save(goal({ revision: 3, started_at: 30 }), 2, { at: 30 }); expect(store.findings('goal_00001')).toEqual([]);
  });

  it('⛔ keeps nothing for a goal that does not run or has the automation no more, and lets go of it with the automation', () => {
    const other = { ref: { kind: 'dish' as const, dish_id: 'dsh_ai' }, counts: { kind: 'cases' as const, playbook: 'support' as const }, since: 10 };
    open().save(goal({ automations: [...goal().automations, other] }), null, { at: 10 }); store.save(goal({ goal_id: 'goal_00002', state: 'draft' }), null, { at: 10 });
    expect([store.countedFor('dish:dsh_remind'), store.countedFor('dish:dsh_ai'), store.countedFor('dish:dsh_none')]).toEqual([['goal_00001'], [], []]);
    for (const [goal_id, automation] of [['goal_00002', 'dish:dsh_remind'], ['goal_00001', 'dish:dsh_ai'], ['goal_00001', 'dish:dsh_none'], ['goal_00003', 'dish:dsh_remind']] as const) store.found(goal_id, automation, { at: 20, text: 'x' });
    expect(db.prepare('SELECT count(*) AS n FROM goal_findings').get()).toEqual({ n: 0 });
    store.found('goal_00001', 'dish:dsh_remind', { at: 20, text: 'Three owe.' }); store.save(goal({ revision: 2, words: 'Paid by then', automations: [...goal().automations, other] }), 1, { at: 21 });
    expect(store.findings('goal_00001')).toHaveLength(1);
    store.save(goal({ revision: 3, automations: [other] }), 2, { at: 22 }); expect(store.findings('goal_00001')).toEqual([]);
  });

  it('lets go of the readings a later one of their day replaced, and only of that goal', () => {
    open().save(goal(), null, { at: 10 });
    store.save(goal({ goal_id: 'goal_00002' }), null, { at: 10, reading: read(20, 1) });
    for (const at of [20, 30]) store.looked(goal(), { at, reading: read(at, at) });
    store.looked(goal(), { at: 40, reading: read(40, 40), drop: [20] });
    expect(store.readings('goal_00001').map((reading) => reading.at)).toEqual([30, 40]);
    expect(store.readings('goal_00002')).toHaveLength(1);
  });

  it('deletes a goal with everything it kept, and no other', () => {
    open().save(goal(), null, { at: 10, reading: read(10, 1), lines: [{ kind: 'set', text: 'a' }] });
    store.save(goal({ goal_id: 'goal_00002' }), null, { at: 11, reading: read(11, 2), lines: [{ kind: 'set', text: 'b' }] });
    expect(store.remove('goal_00001')).toBe(true);
    expect(store.remove('goal_00001')).toBe(false);
    for (const table of ['goals', 'goal_readings', 'goal_entries', 'goal_runs']) {
      expect(db.prepare(`SELECT DISTINCT goal_id FROM ${table}`).all(), table).toEqual([{ goal_id: 'goal_00002' }]);
    }
  });

  it('holds so many goals that are not over, and says so', () => {
    open();
    for (let n = 0; n < GOALS_OPEN_MAX; n += 1) store.save(goal({ goal_id: `goal_${String(n).padStart(5, '0')}` }), null, { at: n });
    expect(code(() => store.save(goal({ goal_id: 'goal_one_more' }), null, { at: 1 }))).toBe('limit_exceeded');
    store.save(goal({ goal_id: 'goal_00000', revision: 2, state: 'ended', ended_at: 5, ended_why: 'owner' }), 1, { at: 5 });
    store.save(goal({ goal_id: 'goal_one_more' }), null, { at: 6 });
    expect(code(() => store.save(goal({ goal_id: 'goal_00000', revision: 3 }), 2, { at: 7 }))).toBe('limit_exceeded');
  });
});
