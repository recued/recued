import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RecordsExecutionBinding, RecordsImportResult, RecordsSchemaSnapshot } from '@recued/contracts';
import { makeRecordsRpcHandlers } from '../../records-rpc-handler.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import type { WsClient } from '../../ws-server.js';
import { composeRecordsOperationExecutor } from '../import-csv-ref.js';
import { createRecordsStore, type RecordsChangeNotice, type RecordsStore } from '../store.js';

const owner = { publisher: 'recued-core', pack_slug: 'product-catalog' };
const binding = (action: RecordsExecutionBinding['action'], entity: string): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity, owner, pack_version: 1,
  storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), operation_digest: `${action}:${entity}`,
});
const B = { import: binding('import', 'product'), edit: binding('update', 'product'), link: binding('create', 'product_use') };
const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: {
  product: { kind: 'product', fields: [
    { key: 'id', slot: 'pk', kind: 'id', required: true },
    { key: 'name', slot: 's1', kind: 'string', required: true },
    { key: 'price', slot: 'n1', kind: 'number', required: false },
  ] },
  product_use: { kind: 'product_use', fields: [
    { key: 'id', slot: 'pk', kind: 'id', required: true },
    { key: 'product', slot: 'r1', kind: 'ref', required: true },
  ] },
} };
const spec = { dedup_on: ['name'], numeric_fields: ['price'], on_conflict: 'overwrite',
  columns: [{ column: 'Product', field: 'name' }, { column: 'Price', field: 'price' }] };
const paired = { instance_id: 'paired-webclient', client_kind: 'webclient' } as WsClient;
let db: Database.Database, store: RecordsStore, notices: RecordsChangeNotice[], clock: number, locked: boolean;
const openStore = () => createRecordsStore(db, {
  now: () => clock,
  importUndoCodec: createPreapprovalCodec(() => locked ? null : Buffer.alloc(32, 4)),
  onChange: notice => { notices.push(notice); },
});
const run = (runId: string, lines: string[], dry_run = false, mapping: Record<string, unknown> = spec) => composeRecordsOperationExecutor(store.execute, runId)({
  binding: B.import, principal: 'user_self',
  args: { csv: ['Product,Price', ...lines].join('\n'), spec: mapping, dry_run },
}) as Promise<RecordsImportResult>;
const byName = (name: string) => store.ownerSearch({ owner, entity: 'product', filters: { name } }).records[0]!;
const install = (bindings: Record<string, RecordsExecutionBinding> = B) => store.installNamespace({
  owner, version: 1, storage_schema_hash: B.import.storage_schema_hash,
  declaration_hash: B.import.declaration_hash, artifact_digest: 'catalog', schema, bindings,
});

beforeEach(() => {
  db = new Database(':memory:');
  notices = [];
  clock = Date.UTC(2026, 11, 2, 17);
  locked = false;
  store = openStore();
  install();
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

it('reviews only committed import rows and reverses the reviewed safe set atomically', async () => {
  await run('initial', ['Almonds,7.25', 'Berries,10']);
  const apples = byName('Almonds'), berries = byName('Berries');
  store.setQuota(owner, { row_limit: 4 });
  clock++;
  const lines = ['Almonds,100', 'Berries,200', 'Cocoa,300', 'Dates,400', 'Elderberries,500', 'Figs,600'];
  expect(await run('preview-only', lines, true)).toMatchObject({ updated: 2, written: 2, dry_run: true });
  expect(store.importUndo!.latest(owner, 'preview-only')).toBeNull();
  expect(await run('partial', lines)).toMatchObject({ updated: 2, written: 2, failed: 1, not_attempted: 1,
    halted_reason: expect.stringContaining('records_quota_exceeded') });
  const cocoa = byName('Cocoa'), dates = byName('Dates');
  store.execute({ binding: B.edit, principal: 'user_self',
    args: { id: berries.id, expected_version: 1, expected_revision: 1, set: { price: 19 } } });

  // A fresh store sees the same partial receipt. Covered through the paired
  // control plane, including the read that names the exact execution.
  store = openStore();
  const rpc = makeRecordsRpcHandlers({ store })!.handlers;
  const summary = (await rpc['records.import_undo.latest']({ owner, run_id: 'partial' }, paired))!;
  expect(summary).toMatchObject({ changed_rows: 4, status: 'ready', entity: 'product' });
  const target = { owner, receipt_id: summary.receipt_id };
  await expect(rpc['records.import_undo.review'](target, { ...paired, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  const review = await rpc['records.import_undo.review'](target, paired);
  expect(review.counts).toEqual({ restored: 1, removed: 2, kept: 1 });
  expect(review.rows.find(row => row.id === apples.id)).toMatchObject({
    action: 'restore', fields: [{ field: 'price', previous: { text: '7.25' }, current: { text: '100' } }],
  });
  expect(review.rows.find(row => row.id === berries.id)).toMatchObject({ action: 'keep', reason: 'edited' });
  expect(new Set(review.rows.map(row => row.id))).toEqual(new Set([apples.id, berries.id, cocoa.id, dates.id]));
  expect(JSON.stringify(db.prepare('SELECT sealed_before FROM core_records_import_undo_entry WHERE receipt_id=?')
    .all(summary.receipt_id))).not.toContain('"price":');

  store.setQuota(owner, { row_limit: 20 });
  store.execute({ binding: B.link, principal: 'user_self', args: { id: 'serving', values: { product: `product/${dates.id}` } } });
  await expect(rpc['records.import_undo.apply']({ ...target, revision: review.revision! }, paired))
    .rejects.toMatchObject({ code: 'resource_changed' });
  const refreshed = await rpc['records.import_undo.review'](target, paired);
  expect(refreshed.rows.find(row => row.id === dates.id)).toMatchObject({ action: 'keep', reason: 'referenced' });
  const decision = { ...target, revision: refreshed.revision! };
  const beforeNotices = notices.length;
  const pendingEvents = store.getOutboxOverview(owner).pending;

  db.exec(`CREATE TRIGGER reject_undo_receipt BEFORE UPDATE OF state ON core_records_import_undo
    WHEN NEW.state='applied' BEGIN SELECT RAISE(ABORT,'fixture failed to save undo receipt'); END;`);
  await expect(rpc['records.import_undo.apply'](decision, paired)).rejects.toThrow('fixture failed to save undo receipt');
  expect(store.ownerGet(owner, 'product', cocoa.id)).not.toBeNull();
  expect(store.ownerGet(owner, 'product', apples.id)?.price).toBe(100);
  expect(notices).toHaveLength(beforeNotices);
  db.exec('DROP TRIGGER reject_undo_receipt');

  const applied = await rpc['records.import_undo.apply'](decision, paired);
  expect(applied).toMatchObject({ status: 'applied', result: { restored: 1, removed: 1, kept: 2 } });
  expect(store.ownerGet(owner, 'product', cocoa.id)).toBeNull();
  expect(store.ownerGet(owner, 'product', apples.id)?.price).toBe(7.25);
  expect(store.ownerGet(owner, 'product', berries.id)?.price).toBe(19);
  expect(store.ownerGet(owner, 'product', dates.id)?.price).toBe(400);
  expect(store.getOutboxOverview(owner).pending).toBe(pendingEvents);
  expect(notices.slice(beforeNotices).map(notice => notice.op)).toEqual(['delete', 'update']);
  expect(store.auditAccounting(owner).coherent).toBe(true);
  expect(await openStore().importUndo!.apply(target, decision.revision)).toEqual(applied);
});

it('keeps the first value across repeated overwrites and leaves a key-locked import usable', async () => {
  store.purgeNamespace(owner, `${owner.publisher}/${owner.pack_slug}`);
  install({ ...B, create: { ...binding('create', 'product'), natural_key: ['name'] } });
  const { dedup_on: _dedup, ...keyedSpec } = spec;
  locked = true;
  expect((await run('locked', ['Almonds,'], false, keyedSpec)).written).toBe(1);
  locked = false;
  expect(store.importUndo!.latest(owner, 'locked')).toBeNull();
  expect(await run('repeated', ['Almonds,1', 'Almonds,2'], false, keyedSpec)).toMatchObject({ updated: 2 });
  const receipt = store.importUndo!.latest(owner, 'repeated')!;
  expect(receipt.changed_rows).toBe(1);
  const target = { owner, receipt_id: receipt.receipt_id };
  const review = await store.importUndo!.review(target, 0);
  expect(review.rows).toMatchObject([{ action: 'restore', fields: [{ field: 'price', previous: { text: 'Empty' }, current: { text: '2' } }] }]);
  await store.importUndo!.apply(target, review.revision!);
  expect(byName('Almonds').price).toBeNull();
});

/** Holds an import after its first 100 lines. What comes back lets it go on. */
const holdAfterFirst = (): (() => void) => {
  let go = (): void => {};
  vi.spyOn(globalThis, 'setImmediate').mockImplementation(((next: () => void) => { go = next; }) as never);
  return () => { vi.restoreAllMocks(); go(); };
};
const many = (count: number) => Array.from({ length: count }, (_, n) => `Product ${n},${n}`);

it('undoes an import only once it is over, so that nothing of it stays behind', async () => {
  const goOn = holdAfterFirst();
  const going = run('long', many(250));
  const receipt = store.importUndo!.latest(owner, 'long')!;
  expect(receipt.changed_rows).toBe(100);
  const target = { owner, receipt_id: receipt.receipt_id };
  const early = await store.importUndo!.review(target, 0);
  await expect(store.importUndo!.apply(target, early.revision!)).rejects.toMatchObject({ code: 'resource_changed' });
  goOn();
  expect(await going).toMatchObject({ written: 250 });
  const review = await store.importUndo!.review(target, 0);
  expect((await store.importUndo!.apply(target, review.revision!)).result).toEqual({ restored: 0, removed: 250, kept: 0 });
});

it('ends when Recued is locked meanwhile, instead of refusing every line that is left', async () => {
  const goOn = holdAfterFirst();
  const going = run('locked-halfway', many(250));
  locked = true;
  goOn();
  expect(await going).toMatchObject({ written: 100, failed: 1, not_attempted: 149,
    halted_reason: 'Recued was locked before the whole file was in. Unlock it, then import the file again.' });
  locked = false;
  expect(await run('again', many(250))).toMatchObject({ written: 150, replayed: 100, failed: 0 });
});
