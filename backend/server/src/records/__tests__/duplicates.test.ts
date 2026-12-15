import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { isReservedLocalRpc, type RecordsDuplicateReviewRequest } from '@recued/contracts';
import { duplicateClient, duplicateScope, recordsDuplicateFixture } from '../../__tests__/helpers/records-duplicate-fixture.js';
import { makeRecordsRpcHandlers } from '../../records-rpc-handler.js';

const seed = (f: ReturnType<typeof recordsDuplicateFixture>) => {
  f.addProduct('a', 'AX-10', 'Camera mount');
  f.addProduct('b', 'AX-10', 'Mount from inventory', 'B12', '29.95');
  f.addReceipt('received', 'b');
  const keeper = f.productRef('a'), duplicate = f.productRef('b');
  const selection: RecordsDuplicateReviewRequest = { ...duplicateScope, match_field: 'sku',
    keeper: { id: keeper.id, incarnation: keeper.expected_incarnation },
    duplicate: { id: duplicate.id, incarnation: duplicate.expected_incarnation } };
  return { keeper, duplicate, selection };
};
const outbox = (db: Database.Database) => db.prepare('SELECT count(*) FROM core_record_outbox').pluck().get();

it('merges exactly two reviewed records, moves typed and cross-pack links, and restores the full pair', async () => {
  const db = new Database(':memory:');
  try {
    const f = recordsDuplicateFixture(db);
    const { keeper, duplicate, selection } = seed(f);
    f.addProduct('other', 'ax-10', 'Different key');
    f.addProduct('empty-one', ' ', 'Blank key');
    f.addProduct('empty-two', ' ', 'Another blank key');
    f.addVendor('primary', 'Primary vendor');
    f.addVendor('shared', 'Shared vendor');
    f.addVendor('recent', 'Recently linked vendor');
    const primary = f.store.related.link({ row: duplicate, related: f.vendorRef('primary') });
    const sharedKeeper = f.store.related.link({ row: keeper, related: f.vendorRef('shared') });
    const sharedDuplicate = f.store.related.link({ row: duplicate, related: f.vendorRef('shared') });
    const between = f.store.related.link({ row: keeper, related: duplicate });
    const { handlers: rpc } = makeRecordsRpcHandlers({ store: f.store })!;
    const list = () => rpc['records.duplicates.list']({ ...duplicateScope, match_field: 'sku' }, duplicateClient);
    const review = () => rpc['records.duplicates.review'](selection, duplicateClient);
    const merge = rpc['records.duplicates.merge'], undo = rpc['records.duplicates.undo'];

    expect(isReservedLocalRpc('records.duplicates.merge')).toBe(true);
    await expect(rpc['records.duplicates.review'](selection, { ...duplicateClient, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    const kinds = await rpc['records.kind.list']({ owner: duplicateScope.owner }, duplicateClient);
    expect(kinds.kinds.find(kind => kind.kind === duplicateScope.entity)).toHaveProperty('can_review_duplicates', true);
    expect((await list()).pairs).toMatchObject([{ match: 'AX-10', rows: [{ id: 'a' }, { id: 'b' }] }]);

    const preview = await review();
    expect(preview.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ entity: 'stock_receipt', field: 'product', disposition: 'move' }),
      expect.objectContaining({ label: 'Primary vendor', pack_slug: 'vendors', disposition: 'move' }),
      expect.objectContaining({ label: 'Shared vendor', disposition: 'combine' }),
      expect.objectContaining({ disposition: 'between_duplicates' }),
    ]));
    expect(preview.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'bin', keeper: null, duplicate: 'B12', can_take_duplicate: true }),
      expect.objectContaining({ key: 'details.unit_cost', keeper: null, duplicate: '29.9500' }),
    ]));
    const request = { ...selection, review_revision: preview.revision, request_id: randomUUID(), take_fields: ['bin', 'details.unit_cost'] };
    f.store.related.link({ row: duplicate, related: f.vendorRef('recent') });
    await expect(merge(request, duplicateClient)).rejects.toMatchObject({ code: 'records_conflict' });
    expect(f.delivery('received').product).toBe('product/b');

    const originalOutbox = outbox(db);
    const confirmed = { ...request, review_revision: (await review()).revision };
    const receipt = await merge(confirmed, duplicateClient);
    expect(await merge(confirmed, duplicateClient)).toEqual(receipt);
    expect(f.productRow('a')).toMatchObject({ name: 'Camera mount', bin: 'B12', details: { unit_cost: '29.9500' } });
    expect(f.productRow('b')).toBeNull();
    expect(f.delivery('received').product).toBe('product/a');
    expect(f.store.related.list({ row: keeper }).links.map(link => link.link_id)).toEqual(expect.arrayContaining([primary.link_id, sharedKeeper.link_id]));
    expect(f.store.related.list({ row: keeper }).links).toHaveLength(3);
    expect((await list()).pairs).toEqual([]);
    expect((await list()).history[0]).toMatchObject({ receipt_id: receipt.receipt_id, kept_label: 'Camera mount' });

    const restored = await undo({ ...duplicateScope, receipt_id: receipt.receipt_id }, duplicateClient);
    expect(restored.undone_at).toBeDefined();
    expect(await undo({ ...duplicateScope, receipt_id: receipt.receipt_id }, duplicateClient)).toEqual(restored);
    expect(f.productRow('a')?.bin).toBeNull();
    expect(f.productRow('b')).toMatchObject({ name: 'Mount from inventory', bin: 'B12', _record: { revision: 2 } });
    expect(f.productRef('b')).toEqual(duplicate);
    expect(f.delivery('received').product).toBe('product/b');
    expect(f.store.related.list({ row: duplicate }).links.map(link => link.link_id))
      .toEqual(expect.arrayContaining([primary.link_id, sharedDuplicate.link_id, between.link_id]));
    expect(outbox(db)).toBe(originalOutbox);
  } finally { db.close(); }
});

it('rolls back a failed receipt and rejects undo after a moved reference was edited', async () => {
  const db = new Database(':memory:');
  try {
    const notice = vi.fn();
    const f = recordsDuplicateFixture(db, { onChange: notice });
    const { keeper, duplicate, selection } = seed(f);
    f.addVendor('part', 'Part vendor');
    f.store.related.link({ row: duplicate, related: f.vendorRef('part') });
    const ops = f.store.duplicates!;
    const request = { ...selection, request_id: randomUUID(), review_revision: ops.review(selection).revision, take_fields: ['bin'] };
    notice.mockClear();
    db.exec(`CREATE TEMP TRIGGER refuse_merge_receipt BEFORE INSERT ON core_records_duplicate_receipts
      BEGIN SELECT RAISE(ABORT, 'Receipt storage failed'); END`);
    expect(() => ops.merge(request)).toThrow('Receipt storage failed');
    expect(f.productRow('a')?.bin).toBeNull();
    expect(f.productRow('b')?.bin).toBe('B12');
    expect(f.delivery('received').product).toBe('product/b');
    expect(f.store.related.list({ row: keeper }).links).toHaveLength(0);
    expect(f.store.related.list({ row: duplicate }).links).toHaveLength(1);
    expect(notice).not.toHaveBeenCalled();
    db.exec('DROP TRIGGER refuse_merge_receipt');
    const receipt = ops.merge(request);
    f.reviseDelivery('received', 'Corrected delivery note');
    await expect(ops.undo({ ...duplicateScope, receipt_id: receipt.receipt_id })).rejects.toMatchObject({ code: 'records_conflict' });
    expect(f.productRow('b')).toBeNull();
    expect(f.delivery('received')).toMatchObject({ name: 'Corrected delivery note', product: 'product/a' });
  } finally { db.close(); }
});

it('shows a protected inbound reference as a blocker', () => {
  const db = new Database(':memory:');
  try {
    const f = recordsDuplicateFixture(db, {}, false);
    const { selection } = seed(f);
    const ops = f.store.duplicates!;
    const review = ops.review(selection);
    expect(review.blockers).toEqual(['Stock delivery · product is a protected reference.']);
    expect(() => ops.merge({ ...selection, request_id: randomUUID(), review_revision: review.revision, take_fields: [] }))
      .toThrow('A protected reference prevents this merge.');
    expect(f.delivery('received').product).toBe('product/b');
  } finally { db.close(); }
});
