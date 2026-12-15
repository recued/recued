import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import type { FileCollectionCaps } from '@recued/contracts';
import { createInstanceStore } from '../collections/instance-store.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createSchedule, listSchedules, updateSchedule } from '../schedule-handler.js';
import { createScheduleMailboxSyncReader } from '../schedule-mailbox-sync.js';
import { createScheduleStore } from '../schedule-store.js';
import { createScheduler } from '../scheduler.js';

const minute = 60_000;
const day = 24 * 60 * minute;
const due = Date.parse('2030-01-04T09:00:00Z');
const caps: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'keys', path_style: 'uri' };
const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

const fixture = () => {
  const db = new Database(':memory:');
  databases.push(db);
  const clock = { now: due - minute };
  const now = () => clock.now;
  const mail = createInstanceStore({ db, now });
  const add = (slug: string, adapter = 'imap') => {
    mail.upsert({ platform: 'mail', slug, adapter_type: adapter, caps, config: {}, auth_state: 'healthy', last_synced_at: null });
    return { slug, incarnation: mail.getIncarnation!('mail', slug)!, max_age_minutes: 30 };
  };
  const synced = (at: number) => mail.updateAuthState('mail', 'support', { auth_state: 'healthy', last_synced_at: at });
  const mailboxSync = createScheduleMailboxSyncReader(mail);
  const store = createScheduleStore(db);
  const deps = { store, now, instanceId: 'server', mailboxSync, serverTimeZone: () => 'UTC' };
  const schedule = (mailbox_sync = add('support')) => createSchedule(deps, {
    recipe_id: 'support-follow-up', cron_expression: '0 9 * * *', missed_policy: 'catch_up', mailbox_sync,
  }).schedule;
  const execute = vi.fn(async () => ({
    recipe_id: 'support-follow-up', recipe_hash: 'fixture', success: true, output: { render: [], sidebar: [] },
    steps: [], errors: [], duration_ms: 0,
  }));
  const scheduler = (scheduleStore = store) => createScheduler({
    store: scheduleStore, now, execute,
    executeDeps: { recipeStore: createRecipeStore('/no-bundled-recipes', db),
      executorConfig: { manifests: createManifestRegistry('/no-bundled-manifests'), vault: {} },
      baseVault: {}, instanceId: 'server', scheduleMailboxSync: mailboxSync },
  });
  const view = () => listSchedules(deps, {}).schedules[0]!;
  return { db, clock, mail, add, synced, scheduler, execute, store, deps, schedule, view };
};

it('stores a skip without inventing a run, and never catches up the skipped occurrence after recovery', async () => {
  const f = fixture();
  const id = f.schedule().schedule_id;
  f.store.updateRun(id, { last_run_at: due - day, last_status: 'success', consecutive_failures: 1 });
  f.synced(due - 31 * minute);
  f.mail.markBackfillComplete('mail', 'support');
  f.clock.now = due;
  expect(await f.scheduler().tick()).toEqual([]);
  expect(f.view()).toMatchObject({ last_run_at: due - day, enabled: true, next_run_at: due + day,
    last_status: 'skipped', consecutive_failures: 1,
    mailbox_sync_skip: { at: due, slug: 'support', reason: 'sync_too_old', last_synced_at: due - 31 * minute } });

  f.synced(due);
  const reopened = f.scheduler(createScheduleStore(f.db));
  expect(await reopened.tick()).toEqual([]);
  f.clock.now = due + 5 * minute;
  expect(await reopened.tick()).toEqual([]);
  expect(f.execute).not.toHaveBeenCalled();

  f.clock.now = due + day;
  f.synced(f.clock.now - 30 * minute);
  expect(await reopened.tick()).toEqual([id]);
  expect(await reopened.tick()).toEqual([]);
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(f.view()).toMatchObject({ last_run_at: due + day, last_status: 'success', prev_run_at: due - day });
});

it('requires the first sync and healthy status from the chosen mailbox incarnation', async () => {
  const f = fixture();
  const schedule = f.schedule();
  f.synced(due - minute);
  f.clock.now = due;
  const clock = f.scheduler();
  expect(await clock.tick()).toEqual([]);
  expect(f.view().mailbox_sync_skip?.reason).toBe('initial_sync');

  f.clock.now += day;
  f.mail.markBackfillComplete('mail', 'support');
  f.synced(f.clock.now);
  f.mail.updateAuthState('mail', 'support', { auth_state: 'degraded' });
  expect(await clock.tick()).toEqual([]);
  expect(f.view().mailbox_sync_skip?.reason).toBe('sync_unhealthy');

  f.clock.now += day;
  f.mail.delete('mail', 'support');
  const replacement = f.add('support');
  f.synced(f.clock.now);
  f.mail.markBackfillComplete('mail', 'support');
  expect(await clock.tick()).toEqual([]);
  expect(f.view().mailbox_sync_skip?.reason).toBe('mailbox_unavailable');
  expect(f.execute).not.toHaveBeenCalled();

  expect(() => updateSchedule(f.deps, schedule.schedule_id, { mailbox_sync: schedule.mailbox_sync })).toThrow(/mailbox changed/);
  updateSchedule(f.deps, schedule.schedule_id, { mailbox_sync: replacement });
  expect(f.view().mailbox_sync).toEqual(replacement);
  updateSchedule(f.deps, schedule.schedule_id, { mailbox_sync: null });
  expect(f.view().mailbox_sync).toBeUndefined();
  expect(await clock.tick()).toEqual([]);
});

it('refuses an invalid age, a send-only mailbox or a one-off rule at configuration time', () => {
  const f = fixture();
  const receiver = f.add('support');
  expect(() => f.schedule({ ...receiver, max_age_minutes: 1.5 })).toThrow(/whole number of minutes/);
  expect(() => f.schedule(f.add('outbound', 'smtp'))).toThrow(/mailbox changed/);
  expect(() => createSchedule(f.deps, {
    recipe_id: 'support-follow-up', mode: 'one_shot', run_at: due, mailbox_sync: receiver,
  })).toThrow(/Only recurring schedules/);
  expect(f.store.list()).toEqual([]);
});
