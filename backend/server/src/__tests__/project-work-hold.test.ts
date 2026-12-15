import { expect, it, vi } from 'vitest';
import { createReminderDelivery, type ReminderMessage } from '../reminders/reminder-delivery.js';
import { MINUTE, START, newProjectWorkHoldFixture, projectAddress } from './helpers/project-work-hold-fixture.js';

const hold = { ...projectAddress, action: 'hold' } as const;
const resume = { ...projectAddress, action: 'resume' } as const;

it('holds linked deadline reminders through delivery, resumes future ones, and records the ones that elapsed', async () => {
  const f = newProjectWorkHoldFixture();
  try {
    const due = f.task('approval', 'Review client sign-off', START + 90 * MINUTE);
    const later = f.task('install', 'Schedule installation', START + 300 * MINUTE);
    const separate = f.task('billing', 'Send billing instructions', START + 90 * MINUTE, null);
    f.task('no-date', 'Plan materials');
    const elapsed = f.addReminder(due, 'Sign-off deadline', START + 60 * MINUTE, 30);
    const future = f.addReminder(later, 'Installation deadline', START + 270 * MINUTE, 30);
    const unaffected = f.addReminder(separate, 'Billing deadline', START + 60 * MINUTE, 30);
    const manual = f.addReminder(due, 'Manual check-in', START + 60 * MINUTE);
    const { handlers, client } = f;
    const read = handlers['work_entity.project.work_hold.review'];
    const apply = handlers['work_entity.project.work_hold.apply'];
    await expect(read(hold, { ...client, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
    const preview = await read(hold, client);
    expect(preview.task_count).toBe(3);
    expect(preview.tasks.flatMap(task => task.reminders.map(reminder => reminder.text)).sort()).toEqual(['Installation deadline', 'Sign-off deadline']);
    const request = { ...hold, revision: preview.revision, request_id: 'hold-one' };
    const saved = await apply(request, client);
    expect(f.store.readProject('launch')).toMatchObject({ state: 'paused', work_hold_at: START });
    expect(f.store.listTasks().find(task => task.id === due.id)?.project_work_hold?.project_id).toBe('launch');
    expect(f.store.readTask(separate.id)?.project_work_hold).toBeUndefined();
    expect(await apply(request, client)).toEqual(saved);

    const newReminder = await f.reminderRpc.reminderCreateForTaskDeadline!({ creation_id: 'after-hold-start', text: 'Second sign-off notice',
      record_ref: { kind: 'task', id: due.id, source_id: due.source_id, source_record_id: null, created_at: due.created_at }, lead_minutes: 15 });
    expect(newReminder.reminder.task_deadline_issue).toBe('project_on_hold');
    const send = vi.fn(async (_message: ReminderMessage) => ({ delivered_to: ['in_app'] }));
    const delivery = createReminderDelivery({ store: f.reminders, readTask: f.store.readTask, now: f.now, send, isQuiet: () => false });
    f.advance(110 * MINUTE);
    await delivery.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(f.reminders.get(elapsed.reminder_id)).toMatchObject({ state: 'pending', task_deadline_issue: 'project_on_hold', attempts: 0 });
    expect(f.reminders.get(manual.reminder_id)?.state).toBe('delivered');
    expect(f.reminders.get(unaffected.reminder_id)?.state).toBe('delivered');

    const restore = await read(resume, client);
    expect(restore.elapsed_count).toBe(2);
    expect(restore.tasks.flatMap(task => task.reminders).find(reminder => reminder.id === future.reminder_id)?.outcome).toBe('resumed');
    await apply({ ...resume, revision: restore.revision, request_id: 'resume-one' }, client);
    expect(f.store.readProject('launch')).toMatchObject({ state: 'active' });
    expect(f.store.readTask(due.id)?.project_work_hold).toBeUndefined();
    expect(f.store.readTask(due.id)?.due_at).toBe(due.due_at);
    expect(f.reminders.get(elapsed.reminder_id)).toMatchObject({ state: 'skipped', skip_reason: 'project_hold_elapsed' });
    expect(f.reminders.get(newReminder.reminder.reminder_id)).toMatchObject({ state: 'skipped', skip_reason: 'project_hold_elapsed' });
    expect(f.reminders.get(future.reminder_id)?.task_deadline_issue).toBeUndefined();
    await delivery.tick();
    expect(send).toHaveBeenCalledTimes(2);
    f.advance(160 * MINUTE);
    await delivery.tick();
    expect(send).toHaveBeenCalledTimes(3);
    expect(f.reminders.get(future.reminder_id)?.state).toBe('delivered');
  } finally { f.db.close(); }
});

it('requires a fresh review and rolls back the hold when a reminder update fails', () => {
  const f = newProjectWorkHoldFixture();
  try {
    const task = f.task('approval', 'Review client sign-off', START + 90 * MINUTE);
    const first = f.addReminder(task, 'First reminder', START + 60 * MINUTE, 30);
    const old = f.projectWorkHold.review(hold);
    const second = f.addReminder(task, 'Second reminder', START + 75 * MINUTE, 15);
    const emit = vi.fn();
    expect(() => f.projectWorkHold.apply({ ...hold, revision: old.revision, request_id: 'old' }, emit))
      .toThrow('Review the current work again');
    const reviewed = f.projectWorkHold.review(hold);
    const request = { ...hold, revision: reviewed.revision, request_id: 'reviewed' };
    f.db.exec(`CREATE TEMP TRIGGER fail_hold BEFORE UPDATE OF task_deadline_issue ON reminders
      WHEN NEW.text='Second reminder' BEGIN SELECT RAISE(ABORT, 'test hold failure'); END`);
    expect(() => f.projectWorkHold.apply(request, emit)).toThrow('test hold failure');
    expect(f.store.readProject('launch')?.state).toBe('active');
    expect(f.reminders.get(first.reminder_id)?.task_deadline_issue).toBeUndefined();
    expect(f.reminders.get(second.reminder_id)?.task_deadline_issue).toBeUndefined();
    expect(emit).not.toHaveBeenCalled();
    f.db.exec('DROP TRIGGER fail_hold');
    expect(f.projectWorkHold.apply(request, emit).reminder_count).toBe(2);
    expect(emit).toHaveBeenCalledTimes(1);
  } finally { f.db.close(); }
});
