import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type ExecutionSource, type TaskEventDeadlineInput } from '@recued/contracts';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { CalendarReminderReader } from '../reminders/calendar-event-reminders.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { handleWorkEntityUpsert } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createTaskEventDeadlineReconciler } from '../work-entity-task-event-deadlines.js';

const local = RECUED_BUILTIN_SOURCE_ID('task');
const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' };
const meeting = (value: string) => Date.parse(`2027-01-${value}Z`);
const initial = meeting('07T10:00:00');
const eventDeadline: TaskEventDeadlineInput = { event: { slug: 'work', source_id: 'demo', record_id: 'cal:work:demo',
  calendar_id: 'planning', incarnation: 'connection-1' }, lead_minutes: 120 };

const fixture = () => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  for (const id of [local, 'example.task']) work.registerSource({ id, top_tier_kind: 'task', source_kind: 'builtin',
    source_label: id, write_capable: true });
  const resolver = createWorkEntityResolver(work);
  const bus = createWarehouseEventBus();
  const saved = vi.fn<CalendarReminderReader['saved']>().mockReturnValue({ startAt: initial });
  const verify = vi.fn<CalendarReminderReader['verify']>().mockResolvedValue({ issue: 'unconfirmed' });
  const calendar = { saved, verify };
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver, bus, calendarTaskTiming: calendar });
  const deps = { store: work, resolver, dispatchers };
  const makeReconciler = () => createTaskEventDeadlineReconciler({ work, calendar, apply: dispatchers.reconcileTaskEventDeadline });
  const tick = makeReconciler();
  const create = async () => (await handleWorkEntityUpsert(deps, { kind: 'task', source_id: local,
    title: 'Prepare demo slides', event_deadline: eventDeadline }, owner)).entity;
  return { work, deps, saved, verify, makeReconciler, create, tick: () => tick(() => true),
    close: () => { bus.dispose(); db.close(); } };
};

describe('event deadlines on Recued tasks', () => {
  let f: ReturnType<typeof fixture>;
  beforeEach(() => { f = fixture(); });
  afterEach(() => f.close());

  it('moves the existing open task from its persisted event and stops following on a manual deadline edit', async () => {
    const task = await f.create();
    expect(task).toMatchObject({ due_at: meeting('07T08:00:00'), event_deadline: { ...eventDeadline, status: 'following' }, done: false });
    f.saved.mockReturnValue({ startAt: meeting('08T14:00:00') });
    const tickAfterRestart = f.makeReconciler();
    await tickAfterRestart(() => true);
    const moved = f.work.readTask(task.id)!;
    expect(moved.due_at).toBe(meeting('08T12:00:00'));
    await tickAfterRestart(() => true);
    expect(f.work.readTask(task.id)).toEqual(moved);
    expect(f.verify).not.toHaveBeenCalled();

    await handleWorkEntityUpsert(f.deps, { kind: 'task', id: task.id, due_at: moved.due_at }, owner);
    f.saved.mockReturnValue({ startAt: meeting('09T14:00:00') });
    await f.tick();
    expect(f.work.listTasks()).toMatchObject([{ id: task.id, due_at: moved.due_at }]);
    expect(f.work.readTask(task.id)?.event_deadline).toBeUndefined();
  });

  it('keeps the date during a calendar outage and flags a verified cancellation for review', async () => {
    const task = await f.create();
    f.saved.mockReturnValue({ issue: 'unconfirmed' });
    await f.tick();
    expect(f.work.readTask(task.id)).toMatchObject({ event_deadline: { status: 'following' }, due_at: meeting('07T08:00:00') });
    f.verify.mockResolvedValue({ issue: 'event_cancelled' });
    await f.tick();
    expect(f.verify).toHaveBeenCalledWith(eventDeadline.event, expect.any(Function));
    expect(f.work.readTask(task.id)).toMatchObject({ done: false, event_deadline: { status: 'event_cancelled' }, due_at: meeting('07T08:00:00') });
  });

  it('keeps a manual deadline when source verification finishes after the edit', async () => {
    const task = await f.create();
    f.saved.mockReturnValue({ issue: 'unconfirmed' });
    let finish!: (value: { startAt: number }) => void;
    f.verify.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const checking = f.tick();
    const due = meeting('10T09:30:00');
    await handleWorkEntityUpsert(f.deps, { kind: 'task', id: task.id, due_at: due }, owner);
    finish({ startAt: meeting('09T10:00:00') });
    await checking;
    expect(f.work.readTask(task.id)?.due_at).toBe(due);
    expect(f.work.readTask(task.id)?.event_deadline).toBeUndefined();
  });

  it('requires an owner, a supported event, and one deadline on a local task', async () => {
    const input = { kind: 'task', title: 'Prep', source_id: local, event_deadline: eventDeadline } as const;
    await expect(handleWorkEntityUpsert(f.deps, input)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(handleWorkEntityUpsert(f.deps, { ...input, source_id: 'example.task' }, owner)).rejects.toThrow('Recued task');
    await expect(handleWorkEntityUpsert(f.deps, { ...input, due_at: initial }, owner)).rejects.toThrow('event-relative deadline');
    f.saved.mockReturnValue({ issue: 'event_changed' });
    await expect(f.create()).rejects.toThrow('all-day or repeating');
    expect(f.work.listTasks()).toEqual([]);
  });
});
