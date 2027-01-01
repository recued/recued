/** A task that is finished in its app is finished in Recued. Until 2026-12-29 every finished one from HubSpot, Linear and
 *  Microsoft To Do was kept as open, and so was one that only disappeared from its app's list of open tasks: nobody asked what
 *  had become of it.
 *
 *  The pack and the app are made up (`helpers/made-up-tasks.ts`); the shipped ones are in `d-192-finished-tasks-shipped`. */
import { describe, expect, it } from 'vitest';

import { hashCanonical } from '../source-mirror/hash.js';
import { vendorWaits } from '../vendor-waits.js';
import { projectWorkEntitySourceRow } from '../work-entity-source-projector.js';
import { CONNECTION, HOUR, idsAsked, iso, MINUTE, NOW, pack, refused, source, task, TODO, worldOf, type Row } from './helpers/made-up-tasks.js';

describe('a finished task', () => {
  const projected = (raw: Row, canonical?: Record<string, string>) => {
    const declaration = source('todo', canonical ? { projection: { canonical } } as never : {});
    const row = projectWorkEntitySourceRow({ declaration, source_id: 'todo.acme.task', connection_name: CONNECTION, source_record_id: raw.id, raw });
    if (!row.ok) throw new Error(row.reason);
    return row.upsert.write as { done?: boolean; source_record_hash: string; source_extension_blob?: Record<string, unknown> };
  };

  it.each(['Completed', 'complete', 'DONE', 'Closed', 'finished', 'solved', 'Cancelled', 'canceled', 'archived'])('its state says so: %s', (state) => {
    expect(projected(task('1', { state })).done).toBe(true);
  });

  it.each(['open', 'In Progress', 'NOT_STARTED', 'on-hold', 'pending', 'Resolved', 'whatever they call it'])('its state does not: %s', (state) => {
    expect(projected(task('1', { state })).done).toBeUndefined();
  });

  it('its time of completion says so, whatever the state is called', () => {
    expect(projected(task('1', { state: 'Shipped', finished: iso(NOW) })).done).toBe(true);
  });

  it('an app with a mark of its own for it is believed', () => {
    const canonical = { title: 'title', state: 'state', done: 'ticked' };
    expect(projected(task('1', { state: 'closed', ticked: false }), canonical).done).toBe(false);
    expect(projected(task('1', { state: 'open', ticked: true }), canonical).done).toBe(true);
  });

  it('its times are times, in seconds too', () => {
    const at = NOW / 1000;
    const declaration = source('todo');
    for (const [finished, changed] of [[at, at + 0.2504], [String(at), NOW + 250], [iso(NOW), String(NOW + 250)]]) {
      const row = projectWorkEntitySourceRow({
        declaration, source_id: 'todo.acme.task', connection_name: CONNECTION, source_record_id: '1', raw: task('1', { finished, changed }),
      });
      expect(row).toMatchObject({ ok: true, upsert: { write: { completed_at: NOW, source_updated_at: NOW + 250 } } });
    }
  });

  it('an open task is compared by what it was before, so that no reading writes them all again', () => {
    const { source_record_hash, source_extension_blob } = projected(task('1'));
    expect(source_record_hash).toBe(hashCanonical({ canonical: { title: 'Task 1', state: 'open' }, extension: source_extension_blob ?? {} }));
  });

  it('is finished here, as of its last change in the app, also where it was kept as open', async () => {
    const w = worldOf(TODO);
    const changed = NOW - 200 * HOUR;
    w.app.list = [task('1', { state: 'Completed', changed: iso(changed) }), task('2', { state: 'Shipped', finished: iso(changed - HOUR) })];
    await w.read();
    expect(w.get('1')).toMatchObject({ done: true, completed_at: changed, state: 'Completed' });
    expect(w.get('2')).toMatchObject({ done: true, completed_at: changed - HOUR });

    // As an earlier version kept it.
    w.db.prepare("UPDATE data_task SET done = 0, completed_at = NULL, source_record_hash = 'before' WHERE source_record_id = '1'").run();
    await w.read();
    expect(w.get('1')).toMatchObject({ done: true, completed_at: changed });

    // Renamed later, it was finished when it was finished. Taken up again, it is open.
    w.app.list = [task('1', { state: 'Completed', title: 'Renamed', changed: iso(NOW) })];
    await w.read();
    expect(w.get('1')).toMatchObject({ done: true, title: 'Renamed', completed_at: changed });
    w.app.list = [task('1', { title: 'Renamed', changed: iso(NOW) })];
    await w.read();
    expect(w.get('1')).toMatchObject({ done: false });
    expect(w.get('1')!.completed_at).toBeUndefined();
  });
});

describe('a state given to a task here', () => {
  const read = async (app = TODO) => {
    const w = worldOf(app);
    w.app.list = [task('1', { ticked: false })];
    w.app.byId = new Map([['1', w.app.list[0]!]]);
    await w.read();
    return w;
  };

  it('finishes it here and in its app, and another one opens it again', async () => {
    const w = await read();
    expect(await w.change('1', { state: 'Completed' })).toMatchObject({ done: true, completed_at: NOW, state: 'Completed' });
    expect(w.app.byId.get('1')).toMatchObject({ state: 'Completed' });
    w.later(HOUR);
    expect(await w.change('1', { title: 'Renamed' })).toMatchObject({ done: true, completed_at: NOW, title: 'Renamed' });
    const open = await w.change('1', { state: 'In progress' });
    expect(open).toMatchObject({ done: false, state: 'In progress' });
    expect(open.completed_at).toBeUndefined();
  });

  it('changes nothing if it is the one it has: ticked off in Recued alone, a task stays so', async () => {
    const w = await read();
    expect(await w.change('1', { done: true })).toMatchObject({ done: true, state: 'open' });
    expect(await w.change('1', { title: 'Renamed', state: 'open' })).toMatchObject({ title: 'Renamed', done: true });
    expect(w.app.byId.get('1')).toMatchObject({ title: 'Renamed', state: 'open' });
  });

  it('is what its app has when it answers another change', async () => {
    const w = await read();
    w.app.byId.get('1')!.state = 'done';
    expect(await w.change('1', { title: 'Renamed' })).toMatchObject({ title: 'Renamed', state: 'done', done: true });
  });

  it('is kept while its app can\'t be told', async () => {
    const w = await read();
    w.app.fail = (op) => (op === 'task.update' ? refused('API_TIMEOUT', {}) : undefined);
    await expect(w.change('1', { state: 'done' })).rejects.toThrow();
    expect(w.get('1')).toMatchObject({ done: true, state: 'done', pending_write: { state: 'pending' } });
    await expect(w.change('1', { state: 'open' })).rejects.toThrow();
    expect(w.get('1')).toMatchObject({ done: false, state: 'open' });
    expect(w.get('1')!.completed_at).toBeUndefined();
  });

  it('finishes nothing where the app has a mark of its own for that', async () => {
    const w = await read(pack('todo', [source('todo', { projection: { canonical: { title: 'title', state: 'state', done: 'ticked' } } as never })]));
    expect(await w.change('1', { state: 'done' })).toMatchObject({ done: false, state: 'done' });
    w.app.fail = (op) => (op === 'task.update' ? refused('API_TIMEOUT', {}) : undefined);
    await expect(w.change('1', { state: 'closed' })).rejects.toThrow();
    expect(w.get('1')).toMatchObject({ done: false, state: 'closed' });
  });
});

describe('a task that is no longer on its app\'s list', () => {
  /** Two tasks read once; the list then shows neither. */
  const left = async (own = TODO) => {
    const w = worldOf(own);
    w.app.list = [task('1'), task('2')];
    await w.read();
    w.app.list = [];
    w.later(HOUR + MINUTE);
    return w;
  };

  it('is asked for by its ID: finished, it is finished here; gone, it goes; still open, it stays as it is now', async () => {
    const w = await left();
    w.app.list = [task('4')];
    w.app.byId = new Map([['1', task('1', { state: 'done', title: 'Renamed', changed: iso(NOW) })], ['2', task('2', { title: 'For Ana now' })]]);
    w.store.writeTask({ title: 'Deleted there', source_id: 'todo.acme.task', source_record_id: '3', connection_id: CONNECTION }, NOW - HOUR);
    await w.read();
    expect(w.asked.map(({ op, id }) => [op, id])).toEqual([['task.list', undefined], ['task.read', '3'], ['task.read', '1'], ['task.read', '2']]);
    expect(w.get('1')).toMatchObject({ done: true, title: 'Renamed', completed_at: NOW });
    expect(w.get('2')).toMatchObject({ done: false, title: 'For Ana now' });
    expect(w.get('3')!.deleted_at).toBeDefined();
    expect(w.state()).toMatchObject({ degraded: false, last_error_code: null });

    // A finished one is asked for no more, one still open an hour later, and one that is listed not at all.
    await w.read();
    expect(idsAsked(w)).toEqual([]);
    w.later(HOUR + MINUTE);
    await w.read();
    expect(idsAsked(w)).toEqual(['2']);
    await w.read();
    expect(idsAsked(w)).toEqual([]);
  });

  it('is left alone for an hour after it was written here: a list can lag behind', async () => {
    const w = await left();
    w.later(-10 * MINUTE);
    await w.read();
    expect(idsAsked(w)).toEqual([]);
  });

  it('is not asked for while a change of its owner\'s is on the way', async () => {
    const w = await left();
    w.app.byId = new Map([['1', task('1', { state: 'done' })], ['2', task('2', { state: 'done' })]]);
    w.store.stagePendingWrite('task', w.get('1')!.id, {
      staged_at: NOW, operation: 'update', dirty_fields: ['title'], base_source_updated_at: null, base_source_record_hash: null,
      base_source_version_token: null, state: 'pending', attempts: 1,
    });
    await w.read();
    expect(idsAsked(w)).toEqual(['2']);
    expect(w.get('1')!.done).toBe(false);
  });

  it('waits its turn: 25 at a time, the one not seen for longest first', async () => {
    const w = worldOf(TODO);
    const ids = Array.from({ length: 30 }, (_, i) => String(100 + i));
    ids.forEach((id, i) => w.store.writeTask({ title: id, source_id: 'todo.acme.task', source_record_id: id, connection_id: CONNECTION }, NOW - 90 * HOUR - i * MINUTE));
    w.app.byId = new Map(ids.map((id) => [id, task(id)]));
    await w.read();
    expect(idsAsked(w)).toEqual(ids.toReversed().slice(0, 25));
    await w.read();
    expect(idsAsked(w)).toEqual(ids.toReversed().slice(25));
  });

  it('that the app will not show is asked for again a day later, and holds up neither the others nor the list', async () => {
    const w = await left();
    w.app.list = [task('4')];
    w.app.byId = new Map([['2', task('2', { state: 'done' })]]);
    w.app.fail = (_op, id) => (id === '1' ? refused('API_FORBIDDEN') : undefined);
    await w.read();
    expect(idsAsked(w)).toEqual(['1', '2']);
    expect([w.get('1')!.done, w.get('2')!.done, w.get('4')!.done]).toEqual([false, true, false]);
    expect(w.get('1')!.last_seen_at).toBe(NOW);
    expect(w.state()).toMatchObject({ degraded: false, last_error_code: null });
    w.later(23 * HOUR);
    await w.read();
    expect(idsAsked(w)).toEqual([]);
    w.later(HOUR);
    await w.read();
    expect(idsAsked(w)).toEqual(['1']);
  });

  it('comes back as nothing, as something else or without a title: nothing is written, and nothing is wrong with the list', async () => {
    const w = await left();
    w.store.writeTask({ title: 'Task 0', source_id: 'todo.acme.task', source_record_id: '0', connection_id: CONNECTION }, NOW - HOUR);
    w.app.byId = new Map([['0', null as never], ['1', task('7')], ['2', task('2', { title: undefined })]]);
    await w.read();
    expect(idsAsked(w)).toEqual(['0', '1', '2']);
    expect(w.get('0')).toMatchObject({ title: 'Task 0', done: false });
    expect([w.get('1'), w.get('2')]).toMatchObject([{ title: 'Task 1', done: false }, { title: 'Task 2', done: false }]);
    expect(w.get('7')).toBeNull();
    expect(w.state()).toMatchObject({ degraded: false, last_error_code: null });
  });

  it('is asked for by a number where its pack declares one', async () => {
    const numbered = pack('todo', [source('todo')]);
    numbered.operations!['task.read']!.request_schema = { type: 'object', additionalProperties: false, properties: { id: { type: 'number' } } };
    const w = worldOf(numbered);
    w.app.list = [task('7'), task('A-8')];
    await w.read();
    w.app.list = [];
    w.later(HOUR + MINUTE);
    await w.read();
    expect(idsAsked(w)).toEqual([7, 'A-8']);
  });

  it('is asked for again next time when the app could not be reached', async () => {
    const w = await left();
    w.app.fail = (op) => (op === 'task.read' ? refused('API_TIMEOUT', {}) : undefined);
    await w.read();
    expect(idsAsked(w)).toEqual(['1']);
    await w.read();
    expect(idsAsked(w)).toEqual(['1']);
    expect(w.state()).toMatchObject({ degraded: false });
  });

  it('is gone, unasked, where the list is said to hold everything', async () => {
    const all = pack('todo', [source('todo', { sync: { mode: 'read_write', depth: 'meta', tombstones: 'missing_means_deleted', list_scope: 'complete_authoritative', stale_after_ms: 6 * HOUR } })]);
    const w = await left(all);
    await w.read();
    expect(idsAsked(w)).toEqual([]);
    expect(w.get('1')!.deleted_at).toBeDefined();
  });

  it('is read once where the list gives IDs alone', async () => {
    const w = worldOf(pack('todo', [source('todo', { sync: { mode: 'read_write', depth: 'meta', tombstones: 'none', list_scope: 'filtered', list_rows: 'reference', stale_after_ms: 6 * HOUR } })]));
    w.app.list = [{ id: '1' }];
    w.app.byId = new Map([['1', task('1')]]);
    await w.read();
    w.app.list = [];
    w.app.byId.set('1', task('1', { state: 'done' }));
    w.later(HOUR + MINUTE);
    await w.read();
    expect(idsAsked(w)).toEqual(['1']);
    expect(w.get('1')!.done).toBe(true);
  });
});

describe('an app that asks to be left alone', () => {
  const limit = (retry_after_ms?: number) => refused('API_RATE_LIMITED', { refused: true, ...(retry_after_ms !== undefined ? { retry_after_ms } : {}) });

  it('is asked nothing until then, for none of the tasks it has', async () => {
    const w = worldOf(pack('todo', [source('todo'), source('board')]));
    w.app.list = [task('1')];
    w.app.fail = () => limit(5 * MINUTE);
    expect(await w.read()).toMatchObject({ status: 'complete' });
    expect(w.state()).toMatchObject({ degraded: true, last_error_code: 'fetch_error' });
    w.app.fail = () => undefined;
    w.later(4 * MINUTE);
    for (const slug of ['todo', 'board']) {
      expect(await w.read(slug)).toEqual({ status: 'yield', reason: 'vendor_budget_suspended', cursor: { kind: 'complete' } });
      expect(w.asked).toEqual([]);
    }
    w.later(MINUTE);
    await w.read();
    expect(w.get('1')).toMatchObject({ title: 'Task 1' });
    expect(w.state()).toMatchObject({ degraded: false });
  });

  it('without a time, for a minute, then two; an answer starts that again', async () => {
    const w = worldOf(TODO);
    const waits = () => vendorWaits(w.db, () => 0).until([CONNECTION]);
    w.app.fail = () => limit();
    await w.read();
    expect(waits()).toBe(NOW + MINUTE);
    w.later(MINUTE);
    await w.read();
    expect(waits()).toBe(NOW + 3 * MINUTE);
    w.app.fail = () => undefined;
    w.later(2 * MINUTE);
    await w.read();
    expect(waits()).toBeUndefined();
    w.app.fail = () => limit();
    await w.read();
    expect(waits()).toBe(NOW + 4 * MINUTE);
  });

  it('says so at a task\'s ID: no more of them, and what the list gave is kept', async () => {
    const w = worldOf(TODO);
    w.app.list = [task('1'), task('2')];
    await w.read();
    w.app.list = [task('3')];
    w.app.fail = (op) => (op === 'task.read' ? limit(5 * MINUTE) : undefined);
    w.later(HOUR + MINUTE);
    await w.read();
    expect(idsAsked(w)).toEqual(['1']);
    expect(w.get('3')).toMatchObject({ title: 'Task 3' });
    expect(w.state()).toMatchObject({ degraded: false });
    expect(await w.read()).toMatchObject({ status: 'yield' });
  });

  it('says so halfway through a list of IDs: the rest is not asked for', async () => {
    const w = worldOf(pack('todo', [source('todo', { sync: { mode: 'read_write', depth: 'meta', tombstones: 'none', list_scope: 'filtered', list_rows: 'reference', stale_after_ms: 6 * HOUR } })]));
    w.app.list = [{ id: '1' }, { id: '2' }, { id: '3' }];
    w.app.byId = new Map([['1', task('1')], ['3', task('3')]]);
    w.app.fail = (_op, id) => (id === '2' ? limit(5 * MINUTE) : undefined);
    await w.read();
    expect(idsAsked(w)).toEqual(['1', '2']);
    expect(w.get('1')).toMatchObject({ title: 'Task 1' });
    expect(w.state()).toMatchObject({ degraded: true, last_error_code: 'hydration_error' });
    expect(await w.read()).toMatchObject({ status: 'yield' });
  });
});
