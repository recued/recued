import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type TaskChecklistEdit, type TaskRepeatOptions } from '@recued/contracts';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import {
  handleTaskChecklistSetChecked, handleWorkEntityTaskMarkDone, handleWorkEntityUpsert, makeWorkEntityCrudHandlers,
} from '../work-entity-crud-handler.js';
import type { WsClient } from '../ws-server.js';

const source = RECUED_BUILTIN_SOURCE_ID('task');
const initial = Date.parse('2026-10-30T19:00:00Z');
const due = Date.parse('2026-10-31T22:30:00Z');
const steps = [{ id: 'ticket', label: 'Update the ticket' }, { id: 'files', label: 'Attach the files' }];
const boxed = (definitions = steps, checked: string[] = []) => definitions.map(step => ({ ...step, checked: checked.includes(step.id) }));

const setup = () => {
  let now = initial;
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db), bus = createWarehouseEventBus();
  store.registerSource({ id: source, top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now });
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, bus, now: () => now });
  const deps = { store, resolver, dispatchers };
  return {
    store, deps,
    async create(repeat?: TaskRepeatOptions, checklist_edit?: TaskChecklistEdit) {
      const { entity } = await handleWorkEntityUpsert(deps, { kind: 'task', source_id: source, title: 'Friday handoff', due_at: due,
        ...(repeat ? { repeat } : {}), ...(checklist_edit ? { checklist_edit } : {}) });
      if (entity._kind !== 'task') throw new Error('Expected a task.');
      return entity;
    },
    edit: (id: string, checklist_edit: TaskChecklistEdit) => handleWorkEntityUpsert(deps, { kind: 'task', id, checklist_edit }),
    check: (id: string, step_id: string, checked = true) => handleTaskChecklistSetChecked(deps, { id, step_id, checked }),
    complete: (id: string) => handleWorkEntityTaskMarkDone(deps, { id, done: true }),
    tick: (at: number) => { now = at; return dispatchers.taskRepeatTick(); },
    dispose: () => { bus.dispose(); db.close(); },
  };
};
let fixture: ReturnType<typeof setup>;
beforeEach(() => { fixture = setup(); });
afterEach(() => { fixture.dispose(); });

it('preserves completed steps through edits, ordinary task updates and retries', async () => {
  const { id } = await fixture.create();
  await fixture.edit(id, { expected_revision: 0, steps });
  const renamed = [steps[1]!, { ...steps[0]!, label: 'Update the project ticket' }];
  await Promise.all([fixture.check(id, 'ticket'), fixture.edit(id, { expected_revision: 1, steps: renamed })]);
  await handleWorkEntityUpsert(fixture.deps, { kind: 'task', id, priority: 'high' });
  const task = fixture.store.readTask(id)!;
  expect(task).toMatchObject({ done: false, priority: 'high', checklist: { revision: 2, steps: boxed(renamed, ['ticket']) } });
  expect((await fixture.check(id, 'ticket')).entity.checklist).toEqual(task.checklist);
  await expect(fixture.edit(id, { expected_revision: 1, steps })).rejects.toMatchObject({ code: 'resource_changed' });
  expect((await fixture.edit(id, { expected_revision: 1, steps: renamed })).entity).toMatchObject({ checklist: task.checklist });
  await fixture.edit(id, { expected_revision: 2, steps: [] });
  await expect(fixture.check(id, 'ticket')).rejects.toMatchObject({ code: 'not_found' });
  expect(fixture.store.readTask(id)?.checklist).toEqual({ revision: 3, steps: [] });
});

it('copies definitions into an after-completion repeat only when the task is completed', async () => {
  const first = await fixture.create({ frequency: 'weekly', mode: 'after_completion', time_zone: 'UTC' }, { expected_revision: 0, steps });
  await fixture.check(first.id, 'ticket');
  await fixture.check(first.id, 'files');
  expect(fixture.store.listTasks().map(task => [task.id, task.done])).toEqual([[first.id, false]]);
  const { entity } = await fixture.complete(first.id);
  const next = fixture.store.readTask(entity.repeat_series!.head_task_id)!;
  expect(entity).toMatchObject({ done: true, checklist: { steps: boxed(steps, ['ticket', 'files']) } });
  expect(next).toMatchObject({ done: false, checklist: { steps: boxed() } });
  expect(next.id).not.toBe(first.id);
});

it('updates the template of an existing scheduled repeat and keeps earlier occurrence progress', async () => {
  const first = await fixture.create({ frequency: 'weekly', mode: 'on_schedule', time_zone: 'UTC' });
  await fixture.edit(first.id, { expected_revision: 0, steps, apply_to_future: true });
  await fixture.check(first.id, 'ticket');
  fixture.tick(due);
  const next = fixture.store.readTask(fixture.store.taskRepeats.read(first.id)!.head_task_id)!;
  expect(next.id).not.toBe(first.id);
  expect(next).toMatchObject({ done: false, checklist: { steps: boxed() } });
  expect(fixture.store.readTask(first.id)).toMatchObject({ done: false, checklist: { steps: boxed(steps, ['ticket']) } });
  await expect(fixture.edit(first.id, { expected_revision: 1, steps: [], apply_to_future: true })).rejects.toMatchObject({ code: 'resource_changed' });
  expect(fixture.store.readTask(first.id)?.checklist?.steps).toEqual(boxed(steps, ['ticket']));
});

it('checks owner access and rejects ambiguous step identities before saving', async () => {
  const { id } = await fixture.create(undefined, { expected_revision: 0, steps });
  const handlers = makeWorkEntityCrudHandlers(fixture.deps)!.handlers;
  await expect(handlers['work_entity.task.checklist.set_checked']({ id, step_id: 'ticket', checked: true },
    { instance_id: null } as WsClient)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(fixture.edit(id, { expected_revision: 1, steps: [steps[0]!, steps[0]!] })).rejects.toMatchObject({ code: 'bad_request' });
  expect(fixture.store.readTask(id)?.checklist).toEqual({ revision: 1, steps: boxed() });
});
