import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { defaultQuietHoursPolicy, RECUED_BUILTIN_SOURCE_ID, REMINDER_FOLLOW_UP_MAIL_KEY,
  type ReminderMailReference } from '@recued/contracts';
import { createReminderFollowUps } from '../reminders/reminder-follow-ups.js';
import { makeReminderHandlers } from '../reminders/reminder-rpc-handler.js';
import { createReminderDispatchers } from '../reminders/reminder-service.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';

it('commits a delivered reminder task and its receipt together, even when the owner retries from a new client', async () => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const reminders = createReminderStore(db), work = createWorkEntityStore(db);
    const source_id = RECUED_BUILTIN_SOURCE_ID('task');
    work.registerSource({ id: source_id, top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    const at = Date.parse('2026-11-26T15:00:00Z');
    const now = () => at;
    const publish = vi.fn();
    const rpc = () => makeReminderHandlers({
      dispatchers: createReminderDispatchers({ store: reminders, now, timeZone: () => 'UTC', quietHours: defaultQuietHoursPolicy }),
      followUps: createReminderFollowUps({ db, reminders, work, now, publish }),
    })!.handlers;
    const firstClient = { instance_id: 'one', client_kind: 'webclient' } as never;
    const secondClient = { instance_id: 'two', client_kind: 'webclient' } as never;
    const bridge = { instance_id: 'bridge', client_kind: 'bridge' } as never;
    const first = rpc();
    const text = 'Follow up about the approved quote\nUse the revised delivery window.';
    const mail_ref: ReminderMailReference = {
      slug: 'work', record_id: 'quote/A', source_id: 'provider-22', received_at: at - 123, incarnation: 'first-mailbox',
    };
    const reminder = reminders.create({ text, at, origin: {}, time_zone: 'Pacific/Auckland', mail_ref }, at);
    const { reminder_id } = reminder;
    const request = { reminder_id, title: 'Confirm delivery', due_on: '2026-12-01' };

    await expect(first['reminder.follow_up.create'](request, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(first['reminder.follow_up.create'](request, firstClient)).rejects.toMatchObject({ code: 'bad_request' });
    reminders.markDelivered(reminder_id, at, ['in_app']);
    await expect(first['reminder.get']({ reminder_id }, firstClient)).resolves.toMatchObject({ reminder: { follow_up: { status: 'available' } } });
    await expect(first['reminder.follow_up.create']({ ...request, due_on: '2026-02-30' }, firstClient))
      .rejects.toMatchObject({ code: 'bad_request' });
    expect(work.listTasks()).toHaveLength(0);

    db.exec(`CREATE TEMP TRIGGER fail_follow_up_receipt BEFORE INSERT ON reminder_follow_up_tasks
      BEGIN SELECT RAISE(ABORT, 'receipt storage failed'); END`);
    await expect(first['reminder.follow_up.create'](request, firstClient)).rejects.toThrow('receipt storage failed');
    expect(work.listTasks()).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
    db.exec('DROP TRIGGER fail_follow_up_receipt');

    const result = await first['reminder.follow_up.create'](request, firstClient);
    const reopened = rpc();
    await expect(reopened['reminder.get']({ reminder_id }, secondClient))
      .resolves.toMatchObject({ reminder: { follow_up: { status: 'linked', task: result.task } } });
    await expect(reopened['reminder.follow_up.create']({ ...request, title: 'Retry with different words' }, secondClient)).resolves.toEqual(result);
    expect(work.listTasks()).toMatchObject([{
      id: result.task.id, source_id, title: request.title, due_at: Date.parse(request.due_on),
      body: `${text}\n\nEmail: #data/mail/record/work/quote%2FA`,
      source_extension_blob: { [REMINDER_FOLLOW_UP_MAIL_KEY]: mail_ref },
    }]);
    expect(publish).toHaveBeenCalledTimes(1);

    work.deleteTask(result.task.id, { tombstone: true, now: at + 1 });
    await expect(reopened['reminder.get']({ reminder_id }, secondClient))
      .resolves.toMatchObject({ reminder: { follow_up: { status: 'removed' } } });
    await expect(reopened['reminder.follow_up.create'](request, secondClient)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(publish).toHaveBeenCalledTimes(1);
  } finally {
    db.close();
  }
});
