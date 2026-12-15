import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { makeRecordsRpcHandlers } from '../records-rpc-handler.js';
import { LOCAL_UPDATE_UNDO_RETENTION_MS } from '../storage/local-update-undo-store.js';
import {
  recordsTrashFixture, trashFixtureClient as client, trashFixtureOwner as owner, trashFixtureScope as scope,
} from './helpers/records-trash-fixture.js';

it('recovers encrypted row values and the original identity after a store restart', async () => {
  const db = new Database(':memory:');
  try {
    const now = () => 1_800_000_000_000;
    const first = recordsTrashFixture(db, { now });
    first.add('job-1', 'Private inspection');
    const original = first.address('job-1');
    const rpc = makeRecordsRpcHandlers({ store: first.store })!.handlers;
    expect((await rpc['records.namespace.list'](undefined, client)).recently_deleted).toBe(true);
    await expect(rpc['records.trash.move'](original, { ...client, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    const events = first.store.listOutbox(owner);
    const entry = await rpc['records.trash.move'](original, client);
    expect(await rpc['records.trash.move'](original, client)).toEqual(entry);
    expect(first.store.ownerGet(owner, 'job', 'job-1')).toBeNull();
    expect(db.prepare('SELECT sealed_row FROM core_records_trash').pluck().get()).not.toContain('Private inspection');
    expect(entry.expires_at - entry.deleted_at).toBe(LOCAL_UPDATE_UNDO_RETENTION_MS);

    const onChange = vi.fn();
    const reopened = recordsTrashFixture(db, { now, onChange });
    const next = makeRecordsRpcHandlers({ store: reopened.store })!.handlers;
    expect((await next['records.trash.list'](scope, client)).entries).toEqual([{ ...entry, label: 'Private inspection' }]);
    const target = { ...scope, trash_id: entry.trash_id };
    const restored = { id: 'job-1', incarnation: original.expected_incarnation };
    await expect(next['records.trash.restore']({ ...target, entity: 'other' }, client)).rejects.toMatchObject({ code: 'not_found' });
    expect(await Promise.all([next['records.trash.restore'](target, client), next['records.trash.restore'](target, client)]))
      .toEqual([restored, restored]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...scope, id: 'job-1', op: 'insert' });
    expect(reopened.store.reviewSnapshot(owner, 'job', 'job-1')).toMatchObject({
      incarnation: original.expected_incarnation,
      record: { title: 'Private inspection', amount: '12.3456', flags: { sent: false }, _record: { created_at: now(), revision: 2 } },
    });
    expect(reopened.store.listOutbox(owner)).toEqual(events);
    expect((await next['records.changes.history'](original, client)).changes).toEqual(events);
    expect((await next['records.trash.list'](scope, client)).entries).toEqual([]);
    await expect(next['records.delete'](original, client)).rejects.toMatchObject({ code: 'records_conflict' });
  } finally { db.close(); }
});

it('keeps the saved deletion available when an ID or linked record is reused', async () => {
  const db = new Database(':memory:');
  try {
    const f = recordsTrashFixture(db);
    const trash = f.store.trash!;
    f.add('parent', 'Original parent');
    f.add('child', 'Original child', 'job/parent');
    const original = f.address('child');
    expect(() => trash.move(f.address('parent'))).toThrow('inbound references');
    expect((await trash.list(scope)).entries).toHaveLength(0);
    const removed = trash.move(original);
    const target = { ...scope, trash_id: removed.trash_id };
    f.add('child', 'Replacement child');
    await expect(trash.restore(target)).rejects.toThrow('already exists');
    expect(f.store.ownerGet(owner, 'job', 'child')?.title).toBe('Replacement child');
    const replacement = f.address('child');
    f.store.ownerDelete({ ...replacement, principal: 'owner' });
    f.store.ownerDelete({ ...f.address('parent'), principal: 'owner' });
    f.add('parent', 'Replacement parent');
    await expect(trash.restore(target)).rejects.toThrow('removed or replaced');
    expect(f.store.ownerGet(owner, 'job', 'child')).toBeNull();
    expect((await trash.list(scope)).entries.map(row => row.id)).toEqual(['child']);
  } finally { db.close(); }
});

it('never revives purged or expired snapshots, or a permanently deleted live record', async () => {
  const db = new Database(':memory:');
  try {
    let now = 1_800_000_000_000;
    const f = recordsTrashFixture(db, { now: () => now });
    const trash = f.store.trash!;
    f.add('job-live', 'Permanent');
    f.store.ownerDelete({ ...f.address('job-live'), principal: 'owner' });
    expect((await trash.list(scope)).entries).toEqual([]);
    f.add('job-1', 'Purge this');
    const purged = { ...scope, trash_id: trash.move(f.address('job-1')).trash_id };
    expect(trash.purge(purged)).toEqual({ removed: true });
    await expect(trash.restore(purged)).rejects.toMatchObject({ code: 'not_found' });
    f.add('job-2', 'Expire this');
    const expired = { ...scope, trash_id: trash.move(f.address('job-2')).trash_id };
    now += LOCAL_UPDATE_UNDO_RETENTION_MS;
    expect((await trash.list(scope)).entries).toEqual([]);
    await expect(trash.restore(expired)).rejects.toMatchObject({ code: 'not_found' });
    trash.prune();
    expect(db.prepare('SELECT COUNT(*) FROM core_records_trash').pluck().get()).toBe(0);
  } finally { db.close(); }
});
