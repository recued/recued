import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { assetDateAt, assetInventoryHref, savedTextUrls, type Asset, type AssetInventoryCount } from '@recued/contracts';
import { createAssetInventoryStore } from '../storage/asset-inventory-store.js';
import { createAssetLoanStore } from '../storage/asset-loan-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

const NOW = Date.parse('2026-12-06T14:00:00Z');
const owner = { kind: 'owner', ref: 'paired-owner' } as const;
const borrower = { contact_id: 'saved-ana', name: 'Ana' };
const ref = ({ id, created_at }: Asset) => ({ asset_id: id, asset_created_at: created_at });
let db: Database.Database;
let work: ReturnType<typeof createWorkEntityStore>;
let loans: ReturnType<typeof createAssetLoanStore>;
let inventory: ReturnType<typeof createAssetInventoryStore>;

beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  loans = createAssetLoanStore(db, work, id => id === borrower.contact_id ? borrower : null, time => assetDateAt(time, 'UTC'));
  inventory = createAssetInventoryStore(db, work, loans.inventoryCustody);
});
afterEach(() => db.close());

const equipment = (id: string, name: string, when = NOW) =>
  work.writeAsset({ id, source_id: 'recued.asset', source: owner, name, serial_number: id.toUpperCase() }, when);
const start = (...assets: Asset[]) => ({ id: randomUUID(), title: 'Studio equipment', assets: assets.map(ref) });
const finish = (count: AssetInventoryCount, follow_up_asset_ids: string[] = [], reviewed_changes = false) =>
  ({ id: count.id, review_revision: count.review_revision, follow_up_asset_ids, reviewed_changes });

it('resumes a fixed set of equipment, rejects concurrent edits, and preserves the checked result after closing', () => {
  const camera = equipment('camera', 'Camera');
  const tripod = equipment('tripod', 'Tripod');
  const request = start(camera, tripod);
  const initial = inventory.start(request, NOW);
  expect(inventory.start(request, NOW + 1)).toEqual(initial);
  expect(inventory.list().counts).toEqual([{ id: initial.id, title: 'Studio equipment',
    started_at: NOW, finished_at: null, asset_count: 2 }]);

  equipment('new-tripod', 'New tripod', NOW + 1);
  const next = inventory.mark({ id: initial.id, expected_version: initial.version, asset_id: camera.id, finding: 'seen' }, NOW + 2);
  expect(() => inventory.mark({ id: initial.id, expected_version: initial.version, asset_id: tripod.id, finding: 'not_found' }, NOW + 3))
    .toThrow(/count or its asset records changed/);
  const resumed = createAssetInventoryStore(db, work, loans.inventoryCustody).read(request.id);
  expect(resumed).toEqual(next);
  expect(resumed.items.map(item => [item.asset_id, item.finding])).toEqual([[camera.id, 'seen'], [tripod.id, null]]);
  const closed = inventory.finish(finish(resumed), NOW + 4).count;
  work.deleteAsset(camera.id, { tombstone: false });
  expect(inventory.read(request.id)).toEqual(closed);
  expect(() => inventory.mark({ id: request.id, expected_version: closed.version, asset_id: tripod.id, finding: 'seen' }, NOW + 5)).toThrow(/changed/);
});

it('requires review of custody changes and creates the selected follow-up exactly once', () => {
  const camera = equipment('camera', 'Camera');
  const mic = equipment('mic', 'Microphone');
  const recorder = equipment('recorder', 'Recorder');
  const loanId = 'inventory-demo-loan';
  loans.lend({ action: 'asset.lend', id: mic.id, borrower_id: borrower.contact_id, request_id: loanId, due_on: '2026-12-07' }, owner, NOW);
  const request = start(camera, mic, recorder);
  const initial = inventory.start(request, NOW);
  const marked = inventory.mark({ id: request.id, expected_version: initial.version, asset_id: camera.id, finding: 'not_found' }, NOW + 1);
  loans.changeReturnDate({ action: 'asset.change_return_date', id: mic.id, loan_id: loanId,
    expected_due_on: '2026-12-07', due_on: '2026-12-08' }, NOW + 2);
  loans.reportRepair({ asset_id: recorder.id, asset_created_at: recorder.created_at, request_id: 'inventory-repair-01', description: 'Damaged input jack' }, NOW + 2);
  expect(() => inventory.finish(finish(marked, [camera.id], true), NOW + 3)).toThrow(/changed/);

  const review = inventory.read(request.id);
  expect(review.items[1]).toMatchObject({ changed: true, finding: null,
    at_start: { loan: { borrower: 'Ana', due_on: '2026-12-07' } }, current: { loan: { due_on: '2026-12-08' } } });
  expect(review.items[2]).toMatchObject({ changed: true, finding: null, current: { repair: { description: 'Damaged input jack' } } });
  expect(() => inventory.finish(finish(review, [camera.id]), NOW + 3)).toThrow(/changed/);
  expect(() => inventory.finish(finish(review, [mic.id], true), NOW + 3)).toThrow(/select follow-ups from the discrepancies/i);

  const input = finish(review, [camera.id], true);
  const saved = inventory.finish(input, NOW + 3);
  expect(saved.tasks).toHaveLength(1);
  const task = saved.tasks[0]!;
  expect(saved.count.items[0]?.task_id).toBe(task.id);
  expect(savedTextUrls(task.body ?? '').map(link => link.href)).toEqual([assetInventoryHref(request.id)]);
  expect(inventory.finish(input, NOW + 4)).toEqual({ count: saved.count, tasks: [] });
  expect(work.listTasks().map(row => row.id)).toEqual([task.id]);
  expect(work.readAsset(camera.id)?.status).toBe('active');
});

it('flags equipment lent and returned during a count and does not rebind a replaced asset', () => {
  const camera = equipment('camera', 'Original camera');
  const tripod = equipment('tripod', 'Tripod');
  const request = start(camera, tripod);
  const initial = inventory.start(request, NOW);
  const loanId = 'inventory-roundtrip';
  loans.lend({ action: 'asset.lend', id: tripod.id, borrower_id: borrower.contact_id, request_id: loanId }, owner, NOW + 1);
  loans.recordReturn({ action: 'asset.return', id: tripod.id, loan_id: loanId }, owner, NOW + 2);
  work.deleteAsset(camera.id, { tombstone: false });
  equipment(camera.id, 'Replacement camera', NOW + 3);

  const review = inventory.read(request.id);
  expect(review.review_revision).not.toEqual(initial.review_revision);
  expect(review.items).toMatchObject([
    { name: 'Original camera', changed: true, current: { status: 'unavailable' } },
    { name: 'Tripod', changed: true, at_start: { status: 'active' }, current: { status: 'active' } },
  ]);
  expect(() => inventory.mark({ id: initial.id, expected_version: initial.version, asset_id: camera.id, finding: 'seen' }, NOW + 4))
    .toThrow(/changed/);
});

it('rolls back the count and all tasks when one of the selected follow-ups cannot be created', () => {
  const assets = [equipment('lens', 'Lens'), equipment('light', 'Light')];
  let writes = 0;
  const guarded = createAssetInventoryStore(db, { ...work, writeTask(input, now) {
    if (++writes === 2) throw new Error('Simulated task write failure');
    return work.writeTask(input, now);
  } }, loans.inventoryCustody);
  let count = guarded.start(start(...assets), NOW);
  for (const asset of assets) count = guarded.mark({ id: count.id, expected_version: count.version, asset_id: asset.id, finding: 'not_found' }, NOW + 1);
  const input = finish(count, assets.map(asset => asset.id));
  expect(() => guarded.finish(input, NOW + 2)).toThrow(/simulated task write failure/i);
  expect(work.listTasks()).toEqual([]);
  expect(inventory.read(count.id)).toEqual(count);
  expect(inventory.finish(input, NOW + 3).tasks).toHaveLength(2);
});
