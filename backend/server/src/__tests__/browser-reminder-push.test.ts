import { createECDH } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { wireReminderDelivery } from '../composition/bin/wire-reminders.js';
import { encryptBrowserPush } from '../reminders/browser-push-protocol.js';
import { createBrowserReminderPush, type BrowserReminderPush } from '../reminders/browser-reminder-push.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createProjectWorkHold } from '../work-entity-project-work-hold.js';

const minute = 60_000;
const start = Date.UTC(2026, 10, 28, 18);
const subscribe = (push: BrowserReminderPush, instance: string) => {
  const receiver = createECDH('prime256v1');
  const input = {
    endpoint: `https://fcm.googleapis.com/wp/fixture-${instance}`,
    p256dh: receiver.generateKeys().toString('base64url'),
    auth: Buffer.alloc(16, 7).toString('base64url'),
    application_server_key: push.key(instance).application_server_key,
  };
  expect(push.enable(instance, input)).toEqual({ enabled: true });
  return input;
};

it.each(['completed', 'rescheduled', 'put on project hold'] as const)('retires a delayed browser push when its task was %s', async changed => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const tasks = createWorkEntityStore(db);
    tasks.registerSource({ id: 'recued.task', source_kind: 'builtin', top_tier_kind: 'task',
      source_label: 'Recued', write_capable: true, registered_at: start });
    tasks.registerSource({ id: 'recued.project', source_kind: 'builtin', top_tier_kind: 'project',
      source_label: 'Recued', write_capable: true, registered_at: start });
    tasks.writeProject({ id: 'project', source_id: 'recued.project', title: 'Follow-up project' }, start);
    const task = tasks.writeTask({ id: 'local-task', source_id: 'recued.task', title: 'Follow up', done: false,
      due_at: start + 120 * minute, parent_project_id: 'project' }, start);
    const store = createReminderStore(db);
    const reminder = store.create({ text: 'Follow up', at: start, time_zone: 'UTC', origin: {}, only_if_task_open: true,
      ...(changed === 'completed' ? {} : { task_deadline_lead_minutes: 120 }),
      record_ref: { kind: 'task', id: task.id, source_id: task.source_id, source_record_id: null, created_at: task.created_at },
    }, start - minute);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 201 }));
    const push = createBrowserReminderPush({ db, deviceIsPaired: () => true, fetchImpl });
    subscribe(push, 'phone');
    push.enqueue(reminder, start);
    store.markDelivered(reminder.reminder_id, start, ['in_app']);
    const projectWork = createProjectWorkHold({ db, work: tasks, reminders: store,
      now: () => start + minute, retireQueued: push.retireQueued });
    const changeHold = (action: 'hold' | 'resume') => {
      const input = { action, project_id: 'project', project_created_at: start };
      projectWork.apply({ ...input, request_id: action, revision: projectWork.review(input).revision }, () => {});
    };
    if (changed === 'put on project hold') changeHold('hold');
    else tasks.writeTask({ ...task, ...(changed === 'completed' ? { done: true } : { due_at: start + 240 * minute }), updated_at: start + minute }, start + minute);
    const flush = () => push.flush({ store, readTask: id => tasks.readTask(id), now: () => start + 2 * minute,
      maySend: () => true, signal: new AbortController().signal });
    if (changed !== 'put on project hold') await flush();
    if (changed === 'put on project hold') changeHold('resume');
    else tasks.writeTask({ ...task, done: false, updated_at: start + 2 * minute }, start + 2 * minute);
    await flush();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.get(reminder.reminder_id)?.state).toBe('delivered');
  } finally { db.close(); }
});

it('encrypts the RFC 8291 example as a complete aes128gcm record', () => {
  // https://www.rfc-editor.org/rfc/rfc8291.html#section-5
  const decode = (value: string) => Buffer.from(value, 'base64url');
  const sender = createECDH('prime256v1');
  sender.setPrivateKey(decode('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const encrypted = encryptBrowserPush(
    decode('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
    decode('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
    decode('BTBZMqHH6r4Tts7J_aSIgg'),
    decode('DGv6ra1nlYgDCS1FRnbzlw'),
    sender,
  );
  expect(encrypted.toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml'
      + 'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT'
      + 'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

it('catches up after quiet hours and retries browser delivery independently of the in-app reminder', async () => {
  const db = new Database(':memory:');
  try {
    let clock = start;
    let paused = false;
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 201 }));
    const push = createBrowserReminderPush({ db, deviceIsPaired: id => id === 'phone', fetchImpl });
    const store = createReminderStore(db);
    const { endpoint } = subscribe(push, 'phone');
    const reminder = store.create({ text: 'Private details', at: start, time_zone: 'UTC', origin: {} }, start - minute);
    const inApp = vi.fn(async () => ({ ok: true }));
    let tick = async () => {};
    await wireReminderDelivery({
      db, now: () => clock, browserReminders: push, isPaused: () => paused,
      quietHoursStore: { read: () => ({
        enabled: true, from_minute: 17 * 60, to_minute: 18 * 60 + 1, applies_to: ['notification'], updated_at: start,
      }) },
      serverTimeZoneStore: { read: () => ({ mode: 'fixed', zone: 'UTC', updated_at: start }) },
      notification: { dispatchers: { in_app: inApp } },
      registry: { register: () => {}, registerInterval: spec => { tick = async () => { await spec.tick(); }; return () => {}; } },
    });

    await tick();
    expect(store.get(reminder.reminder_id)?.state).toBe('pending');
    expect(fetchImpl).not.toHaveBeenCalled();

    clock += minute;
    await tick();
    expect(fetchImpl).toHaveBeenCalledWith(new URL(endpoint), expect.objectContaining({ method: 'POST', redirect: 'error' }));
    expect(store.get(reminder.reminder_id)).toMatchObject({ state: 'delivered', delivered_to: ['in_app'] });

    clock += minute;
    paused = true;
    await tick();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    paused = false;
    await tick();
    clock += minute;
    await tick();
    expect(inApp).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  } finally { db.close(); }
});

it('ignores a cancelled reminder and retires expired or revoked browser subscriptions', async () => {
  const db = new Database(':memory:');
  try {
    const paired = new Set(['phone', 'tablet']);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 410 }));
    const push = createBrowserReminderPush({ db, deviceIsPaired: id => paired.has(id), fetchImpl });
    const store = createReminderStore(db);
    const tablet = subscribe(push, 'tablet');
    const phone = subscribe(push, 'phone');
    expect(() => push.enable('phone', tablet)).toThrow('belongs to another paired browser');
    expect(() => push.enable('phone', { ...phone, endpoint: 'https://example.invalid/wp/fixture' })).toThrow('supported Chrome');
    const schedule = (text: string) => store.create({ text, at: start, time_zone: 'UTC', origin: {} }, start - minute);
    const cancelled = schedule('Cancelled');
    push.enqueue(cancelled, start);
    store.cancel(cancelled.reminder_id, start);
    push.enqueue(schedule('Due'), start);
    paired.delete('tablet');
    await push.flush({ store, now: () => start, maySend: () => true, signal: new AbortController().signal });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(push.status('phone').enabled).toBe(false);
    paired.add('tablet');
    expect(push.status('tablet').enabled).toBe(false);
  } finally { db.close(); }
});

it('retires a queued browser retry when its linked event moves after the in-app delivery', async () => {
  const db = new Database(':memory:');
  try {
    let clock = start;
    let startAt = start + 60 * minute;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const push = createBrowserReminderPush({ db, deviceIsPaired: () => true, fetchImpl });
    const store = createReminderStore(db);
    subscribe(push, 'phone');
    const reminder = store.create({ text: 'Review the proposal', at: start, time_zone: 'UTC', origin: {},
      event_anchor: { slug: 'work', source_id: 'planning', record_id: 'cal:work:planning',
        calendar_id: 'team', incarnation: 'enrollment-1', lead_minutes: 60 },
    }, start - minute);
    let tick = async () => {};
    await wireReminderDelivery({
      db, now: () => clock, browserReminders: push,
      calendar: { saved: () => ({ startAt }), verify: async () => ({ startAt }) },
      notification: { dispatchers: { in_app: async () => ({ ok: true }) } },
      registry: { register: () => {}, registerInterval: spec => { tick = async () => { await spec.tick(); }; return () => {}; } },
    });
    await tick();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    expect(store.get(reminder.reminder_id)).toMatchObject({ state: 'delivered', at: start });

    startAt += 30 * minute;
    clock += minute;
    await tick();
    clock += 30 * minute;
    await tick();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(store.get(reminder.reminder_id)).toMatchObject({ state: 'delivered', at: start });
  } finally { db.close(); }
});
