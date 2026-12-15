import Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import type { RecordsRelatedAddress } from '@recued/contracts';
import { makeRecordsRpcHandlers } from '../records-rpc-handler.js';
import { LOCAL_UPDATE_UNDO_RETENTION_MS } from '../storage/local-update-undo-store.js';
import { recordsTrashFixture, trashFixtureClient as client } from './helpers/records-trash-fixture.js';

const decisions = { publisher: 'another-publisher', pack_slug: 'decisions' };

test('stores one symmetric link by exact row identities and lets either row remove it', async () => {
  const db = new Database(':memory:');
  try {
    const jobs = recordsTrashFixture(db), notes = recordsTrashFixture(db, undefined, decisions);
    jobs.add('shared-id', 'Customer delivery');
    jobs.add('unrelated', 'Other project');
    notes.add('shared-id', 'Approve a later date');
    const row = jobs.address('shared-id'), related = notes.address('shared-id');
    const handlers = makeRecordsRpcHandlers({ store: jobs.store })!.handlers;
    const list = (ref: typeof row) => handlers['records.related.list']({ row: ref }, client);
    const link = handlers['records.related.link'], unlink = handlers['records.related.unlink'];
    const before = jobs.store.ownerGet(row.owner, row.entity, row.id);
    const events = jobs.store.listOutbox(row.owner);
    await expect(link({ row, related }, { ...client, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(link({ row, related: row }, client)).rejects.toMatchObject({ code: 'bad_request' });
    const { link_id } = await link({ row, related }, client);
    expect(await link({ row: related, related: row }, client)).toEqual({ link_id });
    expect((await list(row)).links).toMatchObject([{ link_id, record: {
      owner: decisions, id: related.id, expected_incarnation: related.expected_incarnation,
    }, label: 'Approve a later date', available: true }]);
    expect((await list(related)).links).toMatchObject([{ link_id, record: rowAddress(row), label: 'Customer delivery' }]);
    expect(jobs.store.ownerGet(row.owner, row.entity, row.id)).toEqual(before);
    expect(jobs.store.listOutbox(row.owner)).toEqual(events);
    expect(await unlink({ row: jobs.address('unrelated'), link_id }, client)).toEqual({ removed: false });
    expect(await unlink({ row: related, link_id }, client)).toEqual({ removed: true });
    expect(await list(row)).toEqual({ links: [] });
    expect(await list(related)).toEqual({ links: [] });

    const replacement = await link({ row, related }, client);
    expect(replacement.link_id).not.toBe(link_id);
    expect(await unlink({ row, link_id }, client)).toEqual({ removed: false });
    expect((await list(row)).links[0]?.link_id).toBe(replacement.link_id);
  } finally { db.close(); }
});

const rowAddress = ({ owner, entity, id, expected_incarnation }: RecordsRelatedAddress) =>
  ({ owner, entity, id, expected_incarnation });

test('retains links through restoration and retires them on permanent deletion or trash expiry', async () => {
  const db = new Database(':memory:');
  try {
    let time = 1_800_000_000_000;
    const now = () => time;
    const jobs = recordsTrashFixture(db, { now }), notes = recordsTrashFixture(db, { now }, decisions);
    jobs.add('job-1', 'Customer delivery');
    notes.add('approval/"Δ"', 'Original approval');
    const row = jobs.address('job-1'), related = notes.address('approval/"Δ"');
    const first = jobs.store.related.link({ row, related });
    const move = () => {
      const trash = notes.store.trash!;
      return { owner: related.owner, entity: related.entity, trash_id: trash.move(notes.address(related.id)).trash_id };
    };
    const moved = move();
    expect(jobs.store.related.list({ row }).links).toMatchObject([{ ...first, available: false, record: rowAddress(related) }]);
    const reopened = recordsTrashFixture(db, { now }, decisions);
    await reopened.store.trash!.restore(moved);
    expect(reopened.store.related.list({ row }).links).toMatchObject([{ ...first, available: true, label: 'Original approval' }]);

    const removed = move();
    notes.add(related.id, 'Replacement approval');
    const replacement = notes.address(related.id);
    expect(replacement.expected_incarnation).not.toBe(related.expected_incarnation);
    expect(notes.store.related.list({ row: replacement }).links).toEqual([]);
    expect(() => jobs.store.related.link({ row, related })).toThrow('removed or replaced');
    expect(notes.store.trash!.purge(removed)).toEqual({ removed: true });
    expect(jobs.store.related.list({ row }).links).toEqual([]);

    jobs.store.related.link({ row, related: replacement });
    notes.store.ownerDelete({ ...replacement, principal: 'user_self' });
    expect(jobs.store.related.list({ row }).links).toEqual([]);
    notes.add(related.id, 'Approval to expire');
    jobs.store.related.link({ row, related: notes.address(related.id) });
    move();
    time += LOCAL_UPDATE_UNDO_RETENTION_MS;
    notes.store.trash!.prune();
    expect(jobs.store.related.list({ row }).links).toEqual([]);
  } finally { db.close(); }
});

test('pages links in one order when many share a timestamp and removes links when their pack is purged', () => {
  const db = new Database(':memory:');
  try {
    const now = () => 1_800_000_000_000;
    const jobs = recordsTrashFixture(db, { now }), notes = recordsTrashFixture(db, { now }, decisions);
    jobs.add('job-1', 'Delivery');
    const row = jobs.address('job-1');
    const ids = new Set<string>();
    for (let index = 0; index < 33; index++) {
      const id = 'decision-' + index;
      notes.add(id, 'Decision ' + index);
      ids.add(jobs.store.related.link({ row, related: notes.address(id) }).link_id);
    }
    const first = jobs.store.related.list({ row });
    expect(first.links).toHaveLength(30);
    const second = jobs.store.related.list({ row, before: first.next_cursor! });
    expect(second.links).toHaveLength(3);
    expect(new Set([...first.links, ...second.links].map(link => link.link_id))).toEqual(ids);

    notes.store.orphanNamespace(decisions);
    notes.store.ownerPurgeNamespace(decisions, decisions.publisher + '/' + decisions.pack_slug);
    expect(jobs.store.related.list({ row }).links).toEqual([]);
  } finally { db.close(); }
});
