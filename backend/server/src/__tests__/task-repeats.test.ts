import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type TaskRepeatOptions } from '@recued/contracts';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import {
  handleTaskRepeatChange, handleWorkEntityGet, handleWorkEntityList, handleWorkEntityTaskMarkDone, handleWorkEntityUpsert,
} from '../work-entity-crud-handler.js';

const source = RECUED_BUILTIN_SOURCE_ID('task');
const zone = 'America/Los_Angeles';
const at = Date.parse;
const setup = () => {
  let now = at('2026-10-30T19:00:00Z');
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  store.registerSource({ id: source, top_tier_kind: 'task', source_kind: 'builtin',
    source_label: 'Recued', write_capable: true, registered_at: now });
  const resolver = createWorkEntityResolver(store);
  const bus = createWarehouseEventBus();
  const dispatchers = createWorkEntityDispatchers({ store, resolver, bus, now: () => now });
  const deps = { store, resolver, dispatchers };
  const put = async (title: string, due_at: number, repeat: TaskRepeatOptions, idempotency_key = `repeat-test:${'x'.repeat(168)}`) => {
    const { entity } = await handleWorkEntityUpsert(deps, { kind: 'task', source_id: source, title, due_at, repeat, idempotency_key });
    if (entity._kind !== 'task' || !entity.repeat_series) throw new Error('Repeat was not saved with the task.');
    return entity;
  };
  const change = (id: string, action: 'pause' | 'resume' | 'skip', revision = store.taskRepeats.read(id)!.revision) =>
    handleTaskRepeatChange(deps, { id, action, expected_revision: revision });
  return { store, deps, put, change, setTime: (value: number) => { now = value; },
    tick: () => dispatchers.taskRepeatTick(), close: () => { bus.dispose(); db.close(); } };
};

describe('task repeats through the owner Task handlers and scheduler', () => {
  let f: ReturnType<typeof setup>;
  beforeEach(() => { f = setup(); });
  afterEach(() => { f.close(); });

  it('advances an on-schedule weekly task across DST independently of completion or rescheduling', async () => {
    const due = at('2026-10-31T22:30:00Z');
    const repeat = { mode: 'on_schedule', frequency: 'weekly', time_zone: zone } as const;
    const first = await f.put('Pick up Carol', due, repeat);
    expect((await f.put('Pick up Carol', due, repeat)).id).toBe(first.id);
    await handleWorkEntityUpsert(f.deps, { kind: 'task', id: first.id, due_at: at('2026-11-02T23:30:00Z') });
    f.tick();
    expect(f.store.listTasks()).toHaveLength(1);
    f.setTime(due);
    f.tick();
    f.tick();
    const tasks = f.store.listTasks();
    const next = tasks.find(task => task.id !== first.id)!;
    expect(tasks).toHaveLength(2);
    expect(next).toMatchObject({ title: 'Pick up Carol', due_at: at('2026-11-07T23:30:00Z'), done: false, source_id: source });
    expect(f.store.readTask(first.id)).toMatchObject({ done: false, due_at: at('2026-11-02T23:30:00Z') });
    expect(f.store.taskRepeats.read(first.id)?.occurrence).toMatchObject({ status: 'open', scheduled_due_at: due });
    const { entity } = await handleWorkEntityTaskMarkDone(f.deps, { id: first.id, done: true });
    expect(entity.repeat_series?.head_task_id).toBe(next.id);
    expect(f.store.listTasks()).toHaveLength(2);
  });

  it('keeps one open task until done or skipped, preserving the cadence and completion time on retries', async () => {
    const settings = { frequency: 'weekly', mode: 'after_completion', time_zone: zone } as const;
    const first = await f.put('Review customer follow-ups', at('2026-10-30T00:00:00Z'), settings);
    const completed = at('2026-11-10T21:00:00Z');
    f.setTime(completed);
    f.tick();
    expect(f.store.listTasks().map(task => task.id)).toEqual([first.id]);
    const [done, retry] = await Promise.all([
      handleWorkEntityTaskMarkDone(f.deps, { id: first.id, done: true }),
      handleWorkEntityTaskMarkDone(f.deps, { id: first.id, done: true }),
    ]);
    const nextId = done.entity.repeat_series!.head_task_id;
    expect(retry.entity.completed_at).toBe(completed);
    expect(retry.entity.repeat_series?.head_task_id).toBe(nextId);
    expect(f.store.listTasks().filter(task => !task.done).map(task => task.id)).toEqual([nextId]);
    expect(f.store.readTask(nextId)?.due_at).toBe(at('2026-11-13T00:00:00Z'));
    await expect(handleWorkEntityTaskMarkDone(f.deps, { id: first.id, done: false })).rejects.toMatchObject({ code: 'resource_changed' });
    const { entity: skipped } = await f.change(nextId, 'skip');
    expect(skipped.repeat_series?.occurrence.status).toBe('skipped');
    expect(skipped.completed_at).toBeUndefined();
    const thirdId = skipped.repeat_series!.head_task_id;
    expect(f.store.listTasks().filter(task => !task.done).map(task => task.id)).toEqual([thirdId]);
    expect(f.store.readTask(thirdId)?.due_at).toBe(at('2026-11-20T00:00:00Z'));
    const { entity } = await handleWorkEntityGet(f.deps, { kind: 'task', id: thirdId });
    expect(entity?._kind === 'task' && entity.repeat_series?.occurrences.map(task => task.status)).toEqual(['open', 'skipped', 'completed']);
  });

  it('advances past a missed date when completion falls in the repeated DST hour', async () => {
    const first = await f.put('Sunday check', at('2026-10-25T08:30:00Z'),
      { frequency: 'weekly', mode: 'after_completion', time_zone: zone });
    f.setTime(at('2026-11-01T09:15:00Z'));
    const { entity } = await handleWorkEntityTaskMarkDone(f.deps, { id: first.id, done: true });
    expect(f.store.readTask(entity.repeat_series!.head_task_id)?.due_at).toBe(at('2026-11-08T09:30:00Z'));
  });

  it('pauses and resumes on the original date-only monthly cadence without backfilling a pause', async () => {
    const first = await f.put('Month end review', at('2026-10-31T00:00:00Z'),
      { frequency: 'monthly', mode: 'on_schedule', time_zone: zone });
    const { entity: paused } = await f.change(first.id, 'pause');
    await expect(f.change(first.id, 'resume', first.repeat_series!.revision)).rejects.toMatchObject({ code: 'resource_changed' });
    f.setTime(at('2027-02-15T19:00:00Z'));
    f.tick();
    expect(f.store.listTasks()).toHaveLength(1);
    const { entity } = await f.change(first.id, 'resume', paused.repeat_series!.revision);
    expect(entity.repeat_series).toMatchObject({ paused: false });
    expect(f.store.readTask(entity.repeat_series!.head_task_id)).toMatchObject({ due_at: at('2027-03-31T00:00:00Z'), done: false });
    f.tick();
    expect(f.store.listTasks()).toHaveLength(2);
  });

  it('keeps a paused series reachable after its only occurrence was skipped', async () => {
    const first = await f.put('Review inventory', at('2026-10-31T00:00:00Z'),
      { frequency: 'weekly', mode: 'after_completion', time_zone: zone });
    await f.change(first.id, 'pause');
    await f.change(first.id, 'skip');
    expect(f.store.listTasks()).toEqual([]);
    expect((await handleWorkEntityGet(f.deps, { kind: 'task', id: first.id })).entity).toBeNull();
    const paused = await handleWorkEntityList(f.deps, { kind: 'task', task_filter: {
      completion: 'paused_repeats', sort: 'default', due: { kind: 'all' },
    } });
    expect(paused.entities.map(row => row.id)).toEqual([first.id]);
    const { entity } = await handleWorkEntityGet(f.deps, { kind: 'task', id: first.id, include_task_repeat_history: true });
    expect(entity?._kind === 'task' && entity.repeat_series?.occurrence.status).toBe('skipped');
    const resumed = await f.change(first.id, 'resume');
    expect(f.store.listTasks().map(row => row.id)).toEqual([resumed.entity.repeat_series!.head_task_id]);
    expect(f.store.listTasks()[0]).toMatchObject({ done: false, due_at: at('2026-11-07T00:00:00Z') });
  });
});
