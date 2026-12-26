import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { assetDateAt, assetInventoryHref, inventoryIdentity, savedTextUrls, type Asset, type AssetInventoryCount } from '@recued/contracts';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createYoursService } from '../situations/yours-service.js';
import { createAssetInventoryStore } from '../storage/asset-inventory-store.js';
import { createAssetLoanStore } from '../storage/asset-loan-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

const NOW = Date.parse('2026-12-06T14:00:00Z');
const owner = { kind: 'owner', ref: 'paired-owner' } as const;
const borrower = { contact_id: 'saved-ana', name: 'Ana' };
const ref = (asset: Asset) => ({ asset_id: asset.id, asset_created_at: asset.created_at, ...inventoryIdentity(asset) });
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
  ({ id: count.id, review_revision: count.review_revision, follow_up_asset_ids, reviewed_changes, accept_unchecked: true });

it('resumes a fixed set of equipment, rejects concurrent edits, and preserves the checked result after closing', () => {
  const camera = equipment('camera', 'Camera');
  const tripod = equipment('tripod', 'Tripod');
  const request = start(camera, tripod);
  const initial = inventory.start(request, NOW);
  expect(inventory.start(request, NOW + 1)).toEqual(initial);
  expect(inventory.list().counts).toEqual([{ id: initial.id, title: 'Studio equipment',
    started_at: NOW, finished_at: null, asset_count: 2 }]);

  equipment('new-tripod', 'New tripod', NOW + 1);
  const next = inventory.mark({ id: initial.id, expected_version: initial.version, asset_id: camera.id, expected_identity: ref(camera), finding: 'seen' }, NOW + 2);
  expect(() => inventory.mark({ id: initial.id, expected_version: initial.version, asset_id: tripod.id, expected_identity: ref(tripod), finding: 'not_found' }, NOW + 3))
    .toThrow(/count or its asset records changed/);
  const resumed = createAssetInventoryStore(db, work, loans.inventoryCustody).read(request.id);
  expect(resumed).toEqual(next);
  expect(resumed.items.map(item => [item.asset_id, item.finding])).toEqual([[camera.id, 'seen'], [tripod.id, null]]);
  expect(() => inventory.finish({ ...finish(resumed), accept_unchecked: false }, NOW + 4)).toThrow(/partial count/);
  const closed = inventory.finish(finish(resumed), NOW + 4).count;
  work.deleteAsset(camera.id, { tombstone: false });
  expect(inventory.read(request.id)).toEqual(closed);
  expect(() => inventory.mark({ id: request.id, expected_version: closed.version, asset_id: tripod.id, expected_identity: ref(tripod), finding: 'seen' }, NOW + 5)).toThrow(/changed/);
});

it('requires review of custody changes and creates the selected follow-up exactly once', () => {
  const camera = equipment('camera', 'Camera');
  const mic = equipment('mic', 'Microphone');
  const recorder = equipment('recorder', 'Recorder');
  const loanId = 'inventory-demo-loan';
  loans.lend({ action: 'asset.lend', id: mic.id, borrower_id: borrower.contact_id, request_id: loanId, due_on: '2026-12-07' }, owner, NOW);
  const request = start(camera, mic, recorder);
  const initial = inventory.start(request, NOW);
  const marked = inventory.mark({ id: request.id, expected_version: initial.version, asset_id: camera.id, expected_identity: ref(camera), finding: 'not_found' }, NOW + 1);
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
  expect(inventory.choices({ selected: request.assets }).selected).toEqual([ref(tripod)]);
  expect(review.items[0]?.current_identity).toBeUndefined();
  expect(review.review_revision).not.toEqual(initial.review_revision);
  expect(review.items).toMatchObject([
    { name: 'Original camera', changed: true, current: { status: 'unavailable' } },
    { name: 'Tripod', changed: true, at_start: { status: 'active' }, current: { status: 'active' } },
  ]);
  expect(() => inventory.mark({ id: initial.id, expected_version: initial.version, asset_id: camera.id, expected_identity: ref(camera), finding: 'seen' }, NOW + 4))
    .toThrow(/changed/);
});

it('checks the displayed identity at start, mark and finish, then keeps the reviewed serial on the task', () => {
  const old = equipment('cam-220', 'Camera');
  const request = start(old);
  const initial = inventory.start(request, NOW);
  const mark = { id: initial.id, asset_id: old.id, expected_version: initial.version, expected_identity: inventoryIdentity(old),
    finding: 'not_found' as const };
  const marked = inventory.mark(mark, NOW + 1);
  const serial = 'WO_752%';
  const corrected = work.writeAsset({ id: old.id, source_id: old.source_id, source: owner, serial_number: serial }, NOW + 2);
  expect(corrected.created_at).toBe(old.created_at);
  expect(inventory.choices({ search: 'wo_752%', selected: request.assets })).toEqual({
    assets: [ref(corrected)], selected: [ref(corrected)],
  });
  expect(inventory.choices({ search: 'wo_752_' }).assets).toEqual([]);
  expect(() => inventory.start(start(old), NOW + 3)).toThrow(/changed/);
  expect(() => inventory.start({ ...request, assets: [ref(corrected)] }, NOW + 3)).toThrow(/changed/);
  expect(inventory.start(request, NOW + 3).id).toBe(initial.id);
  expect(() => inventory.mark({ ...mark, expected_version: marked.version }, NOW + 3)).toThrow(/changed/);
  expect(() => inventory.finish(finish(marked, [old.id], true), NOW + 3)).toThrow(/changed/);
  const review = inventory.read(initial.id);
  expect(review.items[0]).toMatchObject({ changed: true, serial_number: 'CAM-220', recheck_required: true,
    current_identity: { serial_number: serial } });
  expect(() => inventory.finish(finish(review, [old.id], true), NOW + 3)).toThrow(/recheck/i);
  const confirm = (asset: Asset, count: AssetInventoryCount, at: number) => inventory.mark({
    ...mark, expected_version: count.version, expected_identity: inventoryIdentity(asset),
  }, at);
  const checked = confirm(corrected, review, NOW + 4);
  const renamed = work.writeAsset({ id: old.id, source_id: old.source_id, source: owner, name: 'Loaner camera' }, NOW + 5);
  expect(() => inventory.finish(finish(checked, [old.id], true), NOW + 6)).toThrow(/changed/);
  expect(work.listTasks()).toHaveLength(0);
  const final = confirm(renamed, inventory.read(initial.id), NOW + 6);
  const input = finish(final, [old.id], true);
  const { count, tasks } = inventory.finish(input, NOW + 7);
  expect(tasks[0]?.title).toBe('Follow up on Loaner camera');
  expect(tasks[0]?.body).toContain('Serial WO_752%');
  expect(tasks[0]?.body).toContain('Serial at count start · CAM-220');
  expect(count.items[0]).toMatchObject({ name: 'Camera', current_identity: { name: 'Loaner camera', serial_number: serial } });
  expect(inventory.finish(input, NOW + 8)).toEqual({ count, tasks: [] });
});

it('rolls back the count and all tasks when one of the selected follow-ups cannot be created', () => {
  const assets = [equipment('lens', 'Lens'), equipment('light', 'Light')];
  let writes = 0;
  const guarded = createAssetInventoryStore(db, { ...work, writeTask(input, now) {
    if (++writes === 2) throw new Error('Simulated task write failure');
    return work.writeTask(input, now);
  } }, loans.inventoryCustody);
  let count = guarded.start(start(...assets), NOW);
  for (const asset of assets) count = guarded.mark({ id: count.id, expected_version: count.version, asset_id: asset.id, expected_identity: ref(asset), finding: 'not_found' }, NOW + 1);
  const input = finish(count, assets.map(asset => asset.id));
  expect(() => guarded.finish(input, NOW + 2)).toThrow(/simulated task write failure/i);
  expect(work.listTasks()).toEqual([]);
  expect(inventory.read(count.id)).toEqual(count);
  expect(inventory.finish(input, NOW + 3).tasks).toHaveLength(2);
});

// 2026-12-25 — a count said "Due back 7 Dec" on 9 December. Its page reads these days to say "Overdue".
it("says which day its states are of, on the owner's clock: the start's, and today's or the finish's", async () => {
  let time = Date.parse('2026-12-07T03:00:00Z'); // 6 December in Los Angeles
  const clock = { now: () => time, timeZone: () => 'America/Los_Angeles' };
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: clock.now });
  const service = createYoursService({ db, work, dispatchers, situations: createSituationStore(db), ...clock,
    occurrences: createAssetOccurrenceService({ db, work, dispatchers, ...clock }) });
  const request = start(equipment('camera', 'Camera'));
  expect(service.startInventory(request).days).toEqual({ at_start: '2026-12-06', current: '2026-12-06' });
  time += 3 * 86_400_000;
  const open = service.readInventory(request.id);
  expect(open.days).toEqual({ at_start: '2026-12-06', current: '2026-12-09' });
  const closed = service.finishInventory(finish(open));
  time += 5 * 86_400_000;
  expect(closed.days).toEqual({ at_start: '2026-12-06', current: '2026-12-09' });
  expect(service.readInventory(request.id)).toEqual(closed);
  await service.stop();
});
