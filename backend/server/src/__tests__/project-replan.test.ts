import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectReplanTarget } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema, type TaskWriteInput } from '../storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { applyProjectReplan, reviewProjectReplan } from '../work-entity-project-replan.js';
import { readProjectDatePlan, saveProjectDatePlan } from '../work-entity-project-date-plan.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const now = Date.parse('2026-03-01T12:00:00Z');
const currentTarget = Date.parse('2026-03-06T15:30:00Z');
const newTarget = Date.parse('2026-03-13T14:30:00Z');
const tuesday = Date.parse('2026-03-03T17:00:00Z');
const nextTuesday = Date.parse('2026-03-10T16:00:00Z');
const target: ProjectReplanTarget = {
  project_id: 'launch', project_created_at: now, target_date: '2026-03-13', time_zone: 'America/Los_Angeles',
};
let db: Database.Database;
let deps: NonNullable<Parameters<typeof makeWorkEntityCrudHandlers>[0]>;
const write = (id: string, patch: Partial<TaskWriteInput> = {}) => deps.store.writeTask({
  id, title: id, source_id: 'recued.task', due_at: tuesday, parent_project_id: 'launch', ...patch,
}, now);

beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  const resolver = createWorkEntityResolver(store);
  deps = { store, resolver, dispatchers: createWorkEntityDispatchers({ store, resolver }), now: () => now + 1 };
  for (const kind of ['project', 'task'] as const) {
    store.registerSource({ id: `recued.${kind}`, top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  }
  store.writeProject({ id: 'launch', title: 'Launch', source_id: 'recued.project', target_completion_at: currentTarget }, now);
});

afterEach(() => db.close());

it('shifts selected manual deadlines across a clock change and replays the same receipt', async () => {
  const { store, dispatchers } = deps;
  write('brief', { body: 'Keep the design notes.', blocks_task_ids: ['review'] });
  write('review', { due_at: Date.UTC(2026, 2, 4) });
  write('complete', { done: true });
  write('unlinked', { parent_project_id: undefined });
  write('no date', { due_at: undefined });
  write('repeat', { repeat: { frequency: 'weekly', mode: 'on_schedule', time_zone: 'America/Los_Angeles' } });
  write('event', {
    eventDeadline: { event: { slug: 'work', source_id: 'demo', record_id: 'cal:work:demo', calendar_id: 'calendar', incarnation: 'fixture-calendar' },
      lead_minutes: 60, status: 'following' },
  });
  const review = reviewProjectReplan(store, target);
  expect(review.target_completion_at).toBe(newTarget);
  expect(review.tasks.map(row => [row.task_id, row.proposed_due_at]).sort()).toEqual([
    ['brief', nextTuesday], ['review', Date.UTC(2026, 2, 11)],
  ]);

  const emitted = vi.spyOn(dispatchers, 'ownerTaskWritten');
  const args = { ...target, request_id: randomUUID(), revision: review.revision, move_task_ids: ['brief'] };
  const { handlers } = makeWorkEntityCrudHandlers(deps)!;
  await expect(handlers['work_entity.project.replan.apply'](args, { instance_id: 'bridge', client_kind: 'bridge' } as never))
    .rejects.toMatchObject({ code: 'unauthorized' });
  const saved = await handlers['work_entity.project.replan.apply'](args, { instance_id: 'owner', client_kind: 'webclient' } as never);
  expect(saved).toEqual({ project_id: 'launch', target_completion_at: newTarget, task_count: 1 });
  expect(store.readProject('launch')?.target_completion_at).toBe(newTarget);
  expect(store.readTask('brief')).toMatchObject({ due_at: nextTuesday, body: 'Keep the design notes.', blocks_task_ids: ['review'] });
  expect(store.readTask('review')?.due_at).toBe(Date.UTC(2026, 2, 4));

  expect(applyProjectReplan({ ...deps, store: createWorkEntityStore(db) }, args)).toEqual(saved);
  expect(emitted).toHaveBeenCalledTimes(1);
  expect(() => applyProjectReplan(deps, { ...args, move_task_ids: ['review'] })).toThrow('already used');
});

it('rolls back the project and every selected task when a later deadline write fails', () => {
  const { store, dispatchers } = deps;
  write('first');
  write('second');
  const args = { ...target, request_id: randomUUID(), revision: reviewProjectReplan(store, target).revision, move_task_ids: ['first', 'second'] };
  const projectWritten = vi.spyOn(dispatchers, 'ownerProjectWritten');
  const taskWritten = vi.spyOn(dispatchers, 'ownerTaskWritten');
  db.exec(`CREATE TEMP TRIGGER fail_replan BEFORE UPDATE OF due_at ON data_task
    WHEN OLD.id='second' BEGIN SELECT RAISE(ABORT, 'test deadline write failure'); END`);
  expect(() => applyProjectReplan(deps, args)).toThrow('test deadline write failure');
  expect(store.readProject('launch')?.target_completion_at).toBe(currentTarget);
  expect(store.readTask('first')?.due_at).toBe(tuesday);
  expect(store.readTask('second')?.due_at).toBe(tuesday);
  expect(projectWritten).not.toHaveBeenCalled();
  expect(taskWritten).not.toHaveBeenCalled();

  db.exec('DROP TRIGGER fail_replan');
  expect(applyProjectReplan(deps, args).task_count).toBe(2);
});

const planAddress = { project_id: target.project_id, project_created_at: target.project_created_at };
const planRequest = (revision: string) => ({ ...planAddress, revision, request_id: randomUUID() });

it('keeps the agreed dates through replanning, completion and changes in project membership', () => {
  const { store } = deps;
  write('brief');
  const finished = write('finished');
  const transferred = write('transferred');
  write('deleted');
  write('unlinked', { parent_project_id: undefined });
  const comparison = readProjectDatePlan(store, planAddress);
  expect(comparison).toMatchObject({ task_count: 4, changes: [], target_completion_at: currentTarget });
  expect(comparison.plan).toBeUndefined();
  const agreed = saveProjectDatePlan(store, planRequest(comparison.revision), now + 2);

  const replan = reviewProjectReplan(store, target);
  applyProjectReplan(deps, { ...target, request_id: randomUUID(), revision: replan.revision, move_task_ids: ['brief'] });
  write('new task', { due_at: undefined });
  store.writeTask({ ...finished, done: true }, now + 2);
  store.writeProject({ id: 'other', title: 'Other project', source_id: 'recued.project' }, now + 2);
  store.writeTask({ ...transferred, parent_project_id: 'other' }, now + 2);
  store.deleteTask('deleted');

  const reopened = createWorkEntityStore(db);
  const changed = readProjectDatePlan(reopened, planAddress);
  expect(changed.plan).toEqual(agreed);
  expect(changed.plan?.target_completion_at).toBe(currentTarget);
  expect(changed.target_completion_at).toBe(newTarget);
  expect(changed.change_count).toBe(4);
  expect(changed.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ task_id: 'brief', change: 'deadline_changed', saved_due_at: tuesday, current_due_at: nextTuesday, can_open: true }),
    expect.objectContaining({ task_id: 'new task', change: 'added', current_due_at: undefined }),
    expect.objectContaining({ task_id: 'transferred', change: 'removed', saved_due_at: tuesday, can_open: true }),
    expect.objectContaining({ task_id: 'deleted', change: 'removed', saved_due_at: tuesday, can_open: false }),
  ]));
  saveProjectDatePlan(reopened, planRequest(changed.revision), now + 3);
  expect(readProjectDatePlan(reopened, planAddress)).toMatchObject({
    plan: { saved_at: now + 3, target_completion_at: newTarget }, changes: [],
  });
  expect(store.readTask('brief')?.due_at).toBe(nextTuesday);
});

it('rejects stale and unauthorized plan saves and replays the same confirmed save', async () => {
  const { store } = deps;
  const task = write('brief');
  const client = { instance_id: 'browser', client_kind: 'webclient' } as never;
  const bridge = { instance_id: 'bridge', client_kind: 'bridge' } as never;
  const { handlers } = makeWorkEntityCrudHandlers(deps)!;
  const read = handlers['work_entity.project.date_plan.read'];
  const save = handlers['work_entity.project.date_plan.save'];
  const request = planRequest((await read(planAddress, client)).revision);
  await expect(read(planAddress, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(save(request, bridge)).rejects.toMatchObject({ code: 'unauthorized' });

  store.writeTask({ ...task, due_at: nextTuesday }, now + 2);
  await expect(save(request, client)).rejects.toMatchObject({ code: 'resource_changed' });
  expect((await read(planAddress, client)).plan).toBeUndefined();

  const refreshed = planRequest((await read(planAddress, client)).revision);
  const competing = planRequest(refreshed.revision);
  const initial = await save(refreshed, client);
  await expect(save(refreshed, client)).resolves.toEqual(initial);
  await expect(save(competing, client)).rejects.toMatchObject({ code: 'resource_changed' });
  const replacement = planRequest((await read(planAddress, client)).revision);
  await save(replacement, client);
  await expect(save(refreshed, client)).rejects.toMatchObject({ code: 'resource_changed' });

  store.deleteProject(planAddress.project_id);
  store.writeProject({ id: planAddress.project_id, title: 'Another launch', source_id: 'recued.project' }, now + 3);
  await expect(read(planAddress, client)).rejects.toMatchObject({ code: 'not_found' });
  expect((await read({ ...planAddress, project_created_at: now + 3 }, client)).plan).toBeUndefined();
});

it('compares tasks past the store batch and returns the remaining comparison page', () => {
  const { store } = deps;
  db.transaction(() => {
    for (let index = 0; index <= 500; index++) write(`task-${String(index).padStart(3, '0')}`);
  })();
  const before = readProjectDatePlan(store, planAddress);
  expect(saveProjectDatePlan(store, planRequest(before.revision), now).task_count).toBe(501);

  db.transaction(() => {
    for (let index = 450; index <= 500; index++) write(`task-${index}`, { due_at: nextTuesday });
  })();
  const first = readProjectDatePlan(store, planAddress);
  const last = readProjectDatePlan(store, { ...planAddress, offset: first.next_offset });
  expect(first).toMatchObject({ change_count: 51, next_offset: 50 });
  expect(first.changes).toHaveLength(50);
  expect(last.revision).toBe(first.revision);
  expect(last.changes).toMatchObject([{ task_id: 'task-500', saved_due_at: tuesday, current_due_at: nextTuesday }]);
  expect(last.next_offset).toBeUndefined();
});
