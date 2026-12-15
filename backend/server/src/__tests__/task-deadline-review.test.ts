import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskDeadlineApplyRequest, TaskDeadlineReviewRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema, TASK_TABLE, type TaskWriteInput } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { applyTaskDeadlineReview, readTaskDeadlineReview } from '../work-entity-task-deadlines.js';

const start = Date.UTC(2026, 11, 1);
const nextDay = Date.UTC(2026, 11, 2);
const later = Date.UTC(2026, 11, 3);
const proposed = Date.UTC(2026, 11, 4);
const picked = Date.UTC(2026, 11, 5);
const request: TaskDeadlineReviewRequest = {
  task_id: 'sign-off', task_created_at: start, expected_due_at: start,
  expected_project_id: 'launch', project_id: 'launch', due_at: later, time_zone: 'America/Los_Angeles',
};

let db: Database.Database;
let store: ReturnType<typeof createWorkEntityStore>;
let dispatchers: ReturnType<typeof createWorkEntityDispatchers>;
const write = (id: string, patch: Partial<TaskWriteInput> = {}) => store.writeTask({
  id, title: id, source_id: 'recued.task', parent_project_id: 'launch',
  due_at: nextDay, blocks_task_ids: ['sign-off'], ...patch,
}, start);
const apply = (args: TaskDeadlineApplyRequest) =>
  applyTaskDeadlineReview({ store, dispatchers, now: () => start + 1 }, args);

beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  store = createWorkEntityStore(db);
  store.registerSource({ id: 'recued.task', source_kind: 'builtin', top_tier_kind: 'task', source_label: 'Recued', write_capable: true });
  store.registerSource({ id: 'peer.task', source_kind: 'connection', top_tier_kind: 'task', source_label: 'Peer', write_capable: true });
  dispatchers = createWorkEntityDispatchers({ store, resolver: createWorkEntityResolver(store) });
  write('sign-off', { due_at: start, blocks_task_ids: [], body: 'Owner notes.' });
});

afterEach(() => db.close());

it('reviews direct local dependents in the project and changes only the selected deadlines', () => {
  write('publish', { body: 'Keep the release links.', blocks_task_ids: ['sign-off', 'brief'] });
  write('notify');
  write('other project', { parent_project_id: 'support' });
  write('completed', { done: true });
  write('synced', { source_id: 'peer.task' });
  write('no deadline', { due_at: undefined });
  write('transitive', { blocks_task_ids: ['publish'] });
  write('same calendar day', { due_at: Date.parse('2026-12-04T02:00:00Z') });
  const review = readTaskDeadlineReview(store, request);
  expect(review.dependents).toEqual([
    { task_id: 'notify', title: 'notify', due_at: nextDay, proposed_due_at: proposed },
    { task_id: 'publish', title: 'publish', due_at: nextDay, proposed_due_at: proposed },
  ]);
  const emit = vi.spyOn(dispatchers, 'ownerTaskWritten');
  const args = { ...request, revision: review.revision, task_patch: { title: 'Final sign-off' }, moves: [{ task_id: 'publish', due_at: picked }] };
  expect(apply(args)).toMatchObject({ task: { title: 'Final sign-off', due_at: later, body: 'Owner notes.' }, moved_count: 1 });
  expect(store.readTask('publish')).toMatchObject({ due_at: picked, body: 'Keep the release links.', blocks_task_ids: ['sign-off', 'brief'] });
  expect(store.readTask('notify')?.due_at).toBe(nextDay);
  expect(() => apply(args)).toThrow(/reopen the task/i);
  expect(emit.mock.calls.map(([task]) => task.id)).toEqual(['sign-off', 'publish']);
});

it('refuses reviews after a deadline or dependency changed, including newly affected work', () => {
  const dependent = write('publish');
  const review = readTaskDeadlineReview(store, request);
  const args = { ...request, task_patch: {}, revision: review.revision, moves: [{ task_id: dependent.id, due_at: proposed }] };
  store.writeTask({ ...dependent, due_at: nextDay - 1 }, start);
  expect(() => apply(args)).toThrow(/affected tasks changed/i);
  const refreshed = readTaskDeadlineReview(store, request);
  store.writeTask({ ...dependent, blocks_task_ids: [] }, start);
  expect(() => apply({ ...args, revision: refreshed.revision })).toThrow(/affected tasks changed/i);

  const empty = readTaskDeadlineReview(store, request);
  expect(empty.dependents).toEqual([]);
  write('new dependent');
  expect(() => apply({ ...args, revision: empty.revision, moves: [] })).toThrow(/affected tasks changed/i);
  expect(store.readTask('sign-off')?.due_at).toBe(start);
  expect(store.readTask('publish')?.due_at).toBe(nextDay);
});

it('rolls back the task and every selected deadline if a later write fails', () => {
  write('publish');
  write('notify');
  const { revision } = readTaskDeadlineReview(store, request);
  db.exec(`CREATE TRIGGER reject_publish BEFORE UPDATE ON ${TASK_TABLE}
    WHEN NEW.id = 'publish' BEGIN SELECT RAISE(ABORT, 'Could not save publish'); END;`);
  const emit = vi.spyOn(dispatchers, 'ownerTaskWritten');
  expect(() => apply({
    ...request, revision, task_patch: { title: 'New title' },
    moves: [{ task_id: 'notify', due_at: proposed }, { task_id: 'publish', due_at: picked }],
  })).toThrow(/could not save publish/i);
  expect(store.readTask('sign-off')).toMatchObject({ title: 'sign-off', due_at: start });
  expect(store.readTask('notify')?.due_at).toBe(nextDay);
  expect(store.readTask('publish')?.due_at).toBe(nextDay);
  expect(emit).not.toHaveBeenCalled();
});

it('preserves a concurrent completion instead of applying the old review', async () => {
  write('publish');
  const { revision } = readTaskDeadlineReview(store, request);
  const completion = dispatchers.taskMarkDone({ id: 'publish', done: true });
  try {
    expect(() => apply({
      ...request, revision, task_patch: {}, moves: [{ task_id: 'publish', due_at: proposed }],
    })).toThrow(/affected tasks changed/i);
  } finally {
    await completion;
  }
  expect(store.readTask('sign-off')?.due_at).toBe(start);
  expect(store.readTask('publish')).toMatchObject({ done: true, due_at: nextDay });
});
