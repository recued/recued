import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type TaskEventDeadline } from '@recued/contracts';
import { TASK_TABLE, createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createTaskDateBatches } from '../work-entity-task-date-batches.js';

const local = RECUED_BUILTIN_SOURCE_ID('task');
const now = Date.UTC(2026, 11, 5, 17);
const existing = Date.UTC(2026, 11, 6, 18, 15);
const next = Date.UTC(2026, 11, 12);
const batchId = '5f75a80b-d6af-4760-8028-f98b15d31b34';
const owner = { instance_id: 'paired', client_kind: 'webclient' } as never;

const fixture = (path = ':memory:') => {
  const db = new Database(path);
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  store.registerSource({ id: local, source_kind: 'builtin', top_tier_kind: 'task', source_label: 'Recued', write_capable: true });
  store.registerSource({ id: 'connected.task', source_kind: 'connection', top_tier_kind: 'task', source_label: 'Connected', write_capable: true });
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver });
  const publish = vi.fn(dispatchers.ownerTaskWritten);
  const taskDateBatches = createTaskDateBatches({ db, store, publish, now: () => now + 10 });
  const { handlers } = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, taskDateBatches })!;
  const create = (id: string, due_at: number | undefined, eventDeadline?: TaskEventDeadline) =>
    store.writeTask({ id, source_id: local, title: id, due_at, eventDeadline, priority: 'low', body: 'Retained notes' }, now);
  return { db, store, handlers, publish, create, batches: taskDateBatches };
};

const dateChange = (task_id: string, expected_due_at: number | null, due_at: number | null = next) =>
  ({ batch_id: batchId, task_id, task_created_at: now, expected_due_at, due_at });

it('reopens the receipt and restores only selected tasks with their confirmed deadline still current', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'recued-date-batch-'));
  const path = join(scratch, 'work.sqlite');
  let f = fixture(path);
  try {
    f.create('proposal', existing);
    f.create('call', undefined);
    f.create('schedule', existing);
    f.create('withdrawn', existing);
    f.create('already here', next);
    f.store.writeTask({ id: 'remote', title: 'Remote', source_id: 'connected.task', due_at: existing }, now);
    await expect(f.handlers['work_entity.task.date_batch.review']({}, { instance_id: 'paired-bridge', client_kind: 'bridge' } as never))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(f.handlers['work_entity.task.date_batch.write'](dateChange('remote', existing), owner))
      .rejects.toMatchObject({ code: 'resource_changed' });
    const write = (taskId: string, before: number | null) =>
      f.handlers['work_entity.task.date_batch.write'](dateChange(taskId, before), owner);
    await write('proposal', existing);
    await write('proposal', existing);
    await write('call', null);
    await write('schedule', existing);
    await write('withdrawn', existing);
    await write('already here', next);
    expect(f.publish.mock.calls.map(([task]) => task.id)).toEqual(['proposal', 'call', 'schedule', 'withdrawn']);
    f.db.close();
    f = fixture(path);
    const review = (await f.handlers['work_entity.task.date_batch.review']({}, owner))!;
    expect(review.batch_id).toBe(batchId);
    expect(review.rows.map(row => [row.task_id, row.previous_due_at, row.saved_due_at, row.status])).toEqual([
      ['proposal', existing, next, 'restorable'], ['call', null, next, 'restorable'],
      ['schedule', existing, next, 'restorable'], ['withdrawn', existing, next, 'restorable'],
    ]);
    const request = { batch_id: batchId, revision: review.revision, task_ids: ['proposal', 'call', 'schedule'] };
    const schedule = f.store.readTask('schedule')!;
    // Changing a deadline back to the batch's date does not resurrect eligibility.
    f.store.writeTask({ ...schedule, due_at: existing }, now + 20);
    f.store.writeTask(schedule, now + 21);
    f.store.writeTask({ ...f.store.readTask('proposal')!, priority: 'high', title: 'Proposal revised' }, now + 22);
    f.store.deleteTask('withdrawn');
    f.store.writeTask({ id: 'withdrawn', source_id: local, title: 'Replacement', due_at: next }, now + 23);
    await expect(f.handlers['work_entity.task.date_batch.undo'](request, owner)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(f.store.readTask('proposal')?.due_at).toBe(next);
    const refreshed = f.batches.review({ batch_id: batchId })!;
    expect(refreshed.rows).toContainEqual(expect.objectContaining({ task_id: 'schedule', status: 'changed', current_due_at: next }));
    expect(refreshed.rows).toContainEqual(expect.objectContaining({ task_id: 'withdrawn', status: 'unavailable', title: null }));
    const undo = { ...request, task_ids: ['proposal', 'call'], revision: refreshed.revision };
    expect((await f.handlers['work_entity.task.date_batch.undo'](undo, owner)).restored).toBe(2);
    expect((await f.handlers['work_entity.task.date_batch.undo'](undo, owner)).restored).toBe(2);
    expect(f.store.readTask('proposal')).toMatchObject({ due_at: existing, title: 'Proposal revised', priority: 'high', body: 'Retained notes' });
    expect(f.store.readTask('call')?.due_at).toBeUndefined();
    expect(f.store.readTask('schedule')?.due_at).toBe(next);
    // A lost forward response followed by undo cannot reapply the original change.
    expect(f.batches.write(dateChange('proposal', existing)).due_at).toBe(existing);
    expect(f.publish.mock.calls.map(([task]) => task.id)).toEqual(['proposal', 'call']);
  } finally {
    if (f.db.open) f.db.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

it('rolls back a partially failed undo and restores event tracking with the earlier due date', () => {
  const f = fixture();
  try {
    const eventDeadline: TaskEventDeadline = {
      event: { slug: 'work', source_id: 'briefing', record_id: 'cal:work:briefing', calendar_id: 'work', incarnation: 'calendar-1' },
      lead_minutes: 30, status: 'following',
    };
    f.create('briefing', existing, eventDeadline);
    f.store.writeTask({ id: 'review', title: 'Weekly review', source_id: local, due_at: existing + 1000,
      repeat: { frequency: 'weekly', mode: 'on_schedule', time_zone: 'UTC' } }, now);
    const repeat = f.store.taskRepeats.read('review');
    f.batches.write(dateChange('briefing', existing, null));
    f.batches.write(dateChange('review', existing + 1000, null));
    expect(f.store.readTask('briefing')?.event_deadline).toBeUndefined();
    f.db.exec(`CREATE TRIGGER reject_date_undo BEFORE UPDATE ON ${TASK_TABLE}
      WHEN NEW.id='review' BEGIN SELECT RAISE(ABORT, 'Review task is busy'); END;`);
    const review = f.batches.review({ batch_id: batchId })!;
    const request = { batch_id: batchId, revision: review.revision, task_ids: ['briefing', 'review'] };
    expect(() => f.batches.undo(request)).toThrow('Review task is busy');
    expect(f.batches.review({ batch_id: batchId })).toEqual(review);
    expect(f.store.readTask('briefing')?.due_at).toBeUndefined();
    expect(f.publish).toHaveBeenCalledTimes(2);
    f.db.exec('DROP TRIGGER reject_date_undo');
    expect(f.batches.undo(request).restored).toBe(2);
    expect(f.store.readTask('briefing')).toMatchObject({ due_at: existing, event_deadline: eventDeadline });
    expect(f.store.readTask('review')?.due_at).toBe(existing + 1000);
    expect(f.store.taskRepeats.read('review')).toEqual(repeat);
    expect(f.publish).toHaveBeenCalledTimes(4);
  } finally { f.db.close(); }
});
