import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectCloseoutApplyRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { applyProjectCloseout, readProjectCloseoutHistory, readProjectCloseoutReview } from '../work-entity-project-closeout.js';

const first = 1_800_000_000_000;
const address = { project_id: 'launch/二', project_created_at: first };
const target = { id: 'support', title: 'Support handoff', created_at: first };
let db: Database.Database;
let store: ReturnType<typeof createWorkEntityStore>;
let deps: Parameters<typeof applyProjectCloseout>[0];
let now: number;

beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  store = createWorkEntityStore(db);
  const resolver = createWorkEntityResolver(store);
  deps = { store, resolver, dispatchers: createWorkEntityDispatchers({ store, resolver }), now: () => now };
  now = first + 100;
  for (const kind of ['project', 'task', 'commitment'] as const) {
    store.registerSource({ id: `recued.${kind}`, top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  }
  store.writeProject({ id: address.project_id, title: 'Launch', source_id: 'recued.project', description: 'Project detail.' }, first);
  store.writeProject({ id: target.id, title: target.title, source_id: 'recued.project' }, first);
});

afterEach(() => db.close());

const writeTask = (id: string, details: Partial<Parameters<typeof store.writeTask>[0]> = {}) =>
  store.writeTask({ id, title: id, source_id: 'recued.task', parent_project_id: address.project_id, ...details }, first);
const request = (moves: string[] = []): ProjectCloseoutApplyRequest => ({
  ...address,
  request_id: randomUUID(),
  revision: readProjectCloseoutReview(deps, address).revision,
  move_task_ids: moves,
  ...(moves.length ? { destination: target } : {}),
});

it('moves selected tasks, preserves remaining work and reads the same durable receipt after a retry', async () => {
  const due = first + 60_000;
  writeTask('moved', { body: 'Carry these details.', due_at: due, blocks_task_ids: ['kept'] });
  writeTask('kept');
  writeTask('done', { done: true });
  store.writeCommitment({ id: 'customer acceptance', source_id: 'recued.commitment', statement: 'Confirm delivery',
    direction: 'inbound', derivation: 'user_declared', promised_at: first, blocks_project_ids: [address.project_id] }, first);
  const publish = vi.spyOn(deps.dispatchers, 'ownerTaskWritten');
  const args = request(['moved']);
  const handlers = makeWorkEntityCrudHandlers(deps)!.handlers;
  await expect(handlers['work_entity.project.closeout.apply'](args, { instance_id: 'bridge', client_kind: 'bridge' } as never))
    .rejects.toMatchObject({ code: 'unauthorized' });
  const receipt = await handlers['work_entity.project.closeout.apply'](args, { instance_id: 'browser', client_kind: 'webclient' } as never);
  expect(receipt).toMatchObject({ project: { id: address.project_id, state: 'completed' }, destination: target, moved_count: 1, remaining_count: 2 });
  expect(store.readProject(address.project_id)).toMatchObject({ state: 'completed', description: 'Project detail.' });
  expect(store.readTask('moved')).toMatchObject({ parent_project_id: target.id, due_at: due, body: 'Carry these details.', blocks_task_ids: ['kept'], done: false });
  expect(store.readTask('kept')?.parent_project_id).toBe(address.project_id);
  expect(store.readCommitment('customer acceptance')?.lifecycle_state).toBe('pending');
  expect(applyProjectCloseout(deps, args)).toEqual(receipt);
  expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ parent_project_id: target.id }),
    expect.objectContaining({ parent_project_id: address.project_id }));
  const history = readProjectCloseoutHistory(createWorkEntityStore(db), address);
  expect(history.receipt).toEqual(receipt);
  expect(history.items.map(item => [item.kind, item.id, item.moved]).sort()).toEqual(
    [['task', 'moved', true], ['task', 'kept', false], ['commitment', 'customer acceptance', false]].sort(),
  );
  expect(() => applyProjectCloseout(deps, { ...args, move_task_ids: ['kept'] })).toThrow('already used');

  now += 100;
  store.writeProject({ ...store.readProject(address.project_id)!, state: 'active', updated_at: now }, now);
  const second = applyProjectCloseout(deps, request());
  expect(readProjectCloseoutHistory(store, address)).toMatchObject({ receipt: { id: second.id }, previous_id: receipt.id });
  expect(readProjectCloseoutHistory(store, { ...address, id: receipt.id }).receipt).toEqual(receipt);
  store.deleteProject(address.project_id, { tombstone: true });
  expect(store.hasProjectCloseout(address)).toBe(true);
  store.deleteProject(address.project_id);
  expect(store.hasProjectCloseout(address)).toBe(false);
});

it('binds completion to the entire reviewed open list, including later pages', () => {
  for (let index = 0; index < 51; index++) writeTask(String(index).padStart(2, '0'));
  const reviewed = readProjectCloseoutReview(deps, address);
  expect(reviewed.next_offset).toBe(50);
  const unseen = readProjectCloseoutReview(deps, { ...address, offset: 50 }).items[0]!;
  const args = { ...request(), revision: reviewed.revision };
  writeTask(unseen.id, { done: true });
  expect(() => applyProjectCloseout(deps, args)).toThrow('open work changed');
  expect(store.readProject(address.project_id)?.state).toBe('active');
  expect(readProjectCloseoutHistory(store, address).receipt).toBeNull();
});

it('rolls project completion, task moves and the receipt back together after a write failure', () => {
  writeTask('first');
  writeTask('second');
  const args = request(['first', 'second']);
  db.exec(`CREATE TEMP TRIGGER fail_move BEFORE UPDATE OF parent_project_id ON data_task
    WHEN OLD.id = 'second' BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
  expect(() => applyProjectCloseout(deps, args)).toThrow('test write failure');
  expect(store.readProject(address.project_id)?.state).toBe('active');
  expect(store.readTask('first')?.parent_project_id).toBe(address.project_id);
  expect(store.readTask('second')?.parent_project_id).toBe(address.project_id);
  expect(readProjectCloseoutHistory(store, address).receipt).toBeNull();
  db.exec('DROP TRIGGER fail_move');
  expect(applyProjectCloseout(deps, args).moved_count).toBe(2);
});
