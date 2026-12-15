import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultQuietHoursPolicy, type CommitmentLifecycleState, type TaskReadyReminderReference } from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { handleNotificationRecent } from '../history-handler.js';
import { createReminderDelivery } from '../reminders/reminder-delivery.js';
import { makeReminderHandlers } from '../reminders/reminder-rpc-handler.js';
import { createReminderDispatchers } from '../reminders/reminder-service.js';
import { createTaskReadyReminders } from '../reminders/task-ready-reminders.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createWorkEntitySourceSyncStateStore, ensureWorkEntitySourceSyncStateSchema } from '../storage/work-entity-source-mirror.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

const OWNER = { instance_id: 'paired-owner', client_kind: 'webclient' } as never;
const LOCAL = 'recued.task';
const REMOTE = 'connected.legal.task';
const NOW = Date.parse('2026-11-27T18:00:00Z');
const ref: TaskReadyReminderReference = {
  kind: 'task', id: 'proof/1', source_id: LOCAL, source_record_id: null, created_at: NOW,
};
const armRequest = { action: 'arm', record_ref: ref, expected_watch_id: null } as const;

const setup = () => {
  const db = new Database(':memory:');
  databases.push(db);
  ensureWorkEntitySchema(db);
  ensureWorkEntitySourceSyncStateSchema(db);
  const work = createWorkEntityStore(db);
  work.registerSource({ id: LOCAL, top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  work.registerSource({ id: REMOTE, top_tier_kind: 'task', source_kind: 'connection', source_label: 'Legal', write_capable: true });
  const syncState = createWorkEntitySourceSyncStateStore(db);
  syncState.upsert({ source_id: REMOTE, contract_hash: 'fixture', sync_depth: 'meta', sync_mode: 'read_write',
    field_health_blob: null, cursor_blob: null, last_sync_started_at: null, last_sync_completed_at: null,
    last_success_at: null, last_error_code: null, last_error_message: null, degraded: false, list_complete: true, stale_after_ms: 60_000 });
  const now = () => NOW;
  const resolver = createWorkEntityResolver(work, { syncState, now });
  work.writeTask({ id: ref.id, source_id: LOCAL, title: 'Send the client proof', blocks_task_ids: ['design', 'legal'] }, NOW);
  const design = (done: boolean) => work.writeTask({ id: 'design', source_id: LOCAL, title: 'Design', done }, NOW);
  const legal = (done: boolean) => work.writeTask({ id: 'legal', source_id: REMOTE, source_record_id: 'remote-1', title: 'Legal', done }, NOW);
  design(false);
  const notify = vi.fn<NotificationBlock['notify']>(async () => {});
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createSQLiteCollection<ActivityEntry>(db, 'ready_test_activities'));
  const logActivity = vi.fn(auditLog.logActivity);
  const taskReady = () => createTaskReadyReminders({ db, work, resolver, now, auditLog: { logActivity }, notifier: { notify },
    publicBaseUrl: () => 'https://owner.example/' });
  const timed = createReminderStore(db);
  const dispatchers = createReminderDispatchers({ store: timed, now, timeZone: () => 'UTC', quietHours: defaultQuietHoursPolicy });
  let quiet = false;
  const runtime = () => {
    const watches = taskReady();
    const rpc = makeReminderHandlers({ dispatchers, taskReady: watches })!.handlers;
    const delivery = createReminderDelivery({ store: timed, taskReady: watches, now, isQuiet: () => quiet, send: async () => ({ delivered_to: [] }) });
    return { watches, rpc, delivery };
  };
  return { design, legal, work, syncState, runtime, notify, logActivity, quiet: (value: boolean) => { quiet = value; },
    recent: () => handleNotificationRecent({ auditLog }, {}) };
};

it('waits for both prerequisites to be confirmed and records one notice available to a returning client', async () => {
  const h = setup();
  const { rpc, delivery } = h.runtime();
  await expect(rpc['reminder.task_ready.set'](armRequest, { instance_id: 'bridge', client_kind: 'bridge' } as never))
    .rejects.toMatchObject({ code: 'unauthorized' });
  const armed = await rpc['reminder.task_ready.set'](armRequest, OWNER);
  expect(armed.watch?.state).toBe('waiting');
  expect(await rpc['reminder.task_ready.set'](armRequest, OWNER)).toEqual(armed);

  h.design(true);
  await delivery.tick(); // Legal has never appeared in the mirror.
  h.legal(false);
  h.syncState.markCompleted(REMOTE, { ok: true, now: NOW });
  await delivery.tick(); // Legal is confirmed open.
  h.legal(true);
  h.syncState.markCompleted(REMOTE, { ok: true, now: NOW - 60_001 });
  await delivery.tick();
  h.syncState.markCompleted(REMOTE, { ok: true, now: NOW, complete: false });
  await delivery.tick();
  h.syncState.markCompleted(REMOTE, { ok: true, now: NOW });
  h.work.stagePendingWrite('task', 'legal', { staged_at: NOW, operation: 'update', dirty_fields: ['done'], state: 'awaiting_verify' });
  await delivery.tick();
  h.work.clearPendingWrite('task', 'legal');
  h.quiet(true);
  await delivery.tick();
  expect(h.notify).not.toHaveBeenCalled();
  expect(await h.recent()).toEqual({ notifications: [] });

  // Restart the worker before delivery. There is no browser connection.
  await delivery.stop();
  h.quiet(false);
  const restarted = h.runtime();
  expect(await restarted.delivery.tick()).toMatchObject({ delivered: 1 });
  expect(await restarted.delivery.tick()).toMatchObject({ delivered: 0 });
  const link = '#data/task/proof%2F1';
  expect(h.notify).toHaveBeenCalledExactlyOnceWith({
    title: 'Task ready', text: 'Send the client proof is ready to start.', link_url: `https://owner.example/${link}`,
  }, undefined, { persisted_activity_id: `task-ready:${armed.watch!.watch_id}`, ui_link_url: link });
  expect((await h.recent()).notifications).toEqual([{
    id: `task-ready:${armed.watch!.watch_id}`, title: 'Task ready', text: 'Send the client proof is ready to start.',
    link_url: link, ui_link_url: link, fired_at: NOW,
  }]);
  expect(await h.runtime().rpc['reminder.task_ready.get']({ record_ref: ref }, OWNER))
    .toEqual({ can_arm: false, watch: { ...armed.watch, state: 'delivered' } });
});

it('rechecks readiness and watch identity before sending a queued reminder', async () => {
  const h = setup();
  const { watches, delivery, rpc } = h.runtime();
  const first = (await rpc['reminder.task_ready.set'](armRequest, OWNER)).watch!;
  h.design(true);
  h.legal(true);
  h.syncState.markCompleted(REMOTE, { ok: true, now: NOW });
  const [ready] = watches.candidates(NOW, 50);
  h.design(false);
  expect(await ready!()).toBeNull();
  await rpc['reminder.task_ready.set']({ record_ref: ref, action: 'cancel', watch_id: first.watch_id }, OWNER);
  const second = await rpc['reminder.task_ready.set']({ ...armRequest, expected_watch_id: first.watch_id }, OWNER);
  await expect(rpc['reminder.task_ready.set']({ record_ref: ref, action: 'cancel', watch_id: first.watch_id }, OWNER))
    .rejects.toMatchObject({ code: 'resource_changed' });
  h.design(true);
  expect(await ready!()).toBeNull();
  expect(await delivery.tick()).toMatchObject({ delivered: 1 });
  expect(h.notify.mock.calls[0]?.[2]?.persisted_activity_id).toBe(`task-ready:${second.watch!.watch_id}`);
});

it('waits for local promises as well as tasks and rechecks newly linked commitments at delivery', async () => {
  const h = setup();
  h.work.registerSource({ id: 'recued.commitment', top_tier_kind: 'commitment', source_kind: 'builtin',
    source_label: 'Recued', write_capable: true });
  h.work.registerSource({ id: 'external.commitment', top_tier_kind: 'commitment', source_kind: 'connection',
    source_label: 'External', write_capable: false });
  h.work.writeTask({ ...h.work.readTask(ref.id)!, blocks_task_ids: ['design'] }, NOW);
  const save = (id: string, lifecycle_state: CommitmentLifecycleState, source_id = 'recued.commitment') =>
    h.work.writeCommitment({ id, source_id, lifecycle_state, direction: 'inbound',
      statement: id, derivation: 'user_declared', blocks_task_ids: [ref.id] }, NOW);
  save('Final artwork', 'pending');
  save('External promise', 'pending', 'external.commitment');

  const { watches, rpc, delivery } = h.runtime();
  const armed = await rpc['reminder.task_ready.set'](armRequest, OWNER);
  h.design(true);
  expect(await delivery.tick()).toMatchObject({ delivered: 0 });
  save('Final artwork', 'fulfilled');
  h.design(false);
  expect(await delivery.tick()).toMatchObject({ delivered: 0 });
  h.design(true);
  const [ready] = watches.candidates(NOW, 50);
  expect(ready).toBeDefined();

  for (const lifecycle of ['cancelled', 'expired'] as const) {
    save('Replacement cover', lifecycle);
    expect(await ready!()).toBeNull();
    expect(await delivery.tick()).toMatchObject({ delivered: 0 });
  }
  h.work.deleteCommitment('Replacement cover', { tombstone: true, now: NOW });
  h.work.stagePendingWrite('commitment', 'Final artwork', { staged_at: NOW, operation: 'update',
    dirty_fields: ['lifecycle_state'], state: 'awaiting_verify' });
  expect(await delivery.tick()).toMatchObject({ delivered: 0 });
  h.work.clearPendingWrite('commitment', 'Final artwork');
  expect(await delivery.tick()).toMatchObject({ delivered: 1 });
  expect(await delivery.tick()).toMatchObject({ delivered: 0 });
  expect(h.notify).toHaveBeenCalledTimes(1);
  expect(h.notify.mock.calls[0]?.[2]?.persisted_activity_id).toBe(`task-ready:${armed.watch!.watch_id}`);
});

it('retries a failed history write and keeps the notice when a push is unavailable', async () => {
  const h = setup();
  const { rpc, delivery } = h.runtime();
  await rpc['reminder.task_ready.set'](armRequest, OWNER);
  h.design(true);
  h.legal(true);
  h.syncState.markCompleted(REMOTE, { ok: true, now: NOW });
  h.logActivity.mockRejectedValueOnce(new Error('History unavailable'));
  h.notify.mockRejectedValueOnce(new Error('Push unavailable'));
  expect(await delivery.tick()).toMatchObject({ failed: 1, delivered: 0 });
  expect(h.notify).not.toHaveBeenCalled();
  expect(await delivery.tick()).toMatchObject({ delivered: 1 });
  expect(await h.runtime().delivery.tick()).toMatchObject({ delivered: 0 });
  expect((await h.recent()).notifications).toHaveLength(1);
  expect(h.notify).toHaveBeenCalledTimes(1);
});
