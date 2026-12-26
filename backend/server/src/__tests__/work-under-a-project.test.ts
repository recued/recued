/** A task, a note or a commitment goes under a project from the chat (`project_id` of `work.create` and `work.update`). The
 *  project's page listed all three and the app could link each, but the chat's tools had no argument for it: an AI that had
 *  added three promises for "Summer fair" said they "can't be linked to a project". Real store, dispatchers and tools. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, tier1CallDetails, type ExecutionSource } from '@recued/contracts';

import { buildChatTier1Handlers, workAskLabels, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'c1', user_id: 'u1' };
const ctx = { execution_source: owner, session_id: 's1' } as never;

let db: Database.Database;
let store: WorkEntityStore;
let deps: ChatToolHandlerDeps;
let hidden: string[];
beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  store = createWorkEntityStore(db);
  for (const kind of ['task', 'note', 'project', 'commitment'] as const) {
    store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin',
      source_label: 'Recued built-in', write_capable: true, registered_at: 1 });
  }
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, now: () => 1_000 });
  hidden = [];
  deps = {
    getWorkEntityCrudDeps: () => ({ store, resolver, dispatchers }),
    getWorkEntityResolver: () => resolver,
    getContactStore: () => undefined,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }),
    getReadGrantResolver: () => ({ resolveForSource: () => ({ isCollectionReadGranted: (collection: string) => !hidden.includes(collection) }) }),
  } as unknown as ChatToolHandlerDeps;
});
afterEach(() => { db.close(); });

const call = async (tool: 'work.create' | 'work.update' | 'work.search' | 'work.read', args: Record<string, unknown>) =>
  await buildChatTier1Handlers(deps)[tool]!(args, ctx) as { ok: boolean; result: Record<string, any>; detail?: string };
const create = async (args: Record<string, unknown>): Promise<string> => {
  const made = await call('work.create', args);
  expect(made).toMatchObject({ ok: true });
  return made.result.id as string;
};
/** A project's id as the AI holds it: from a search. */
const found = async (title: string): Promise<string> =>
  (await call('work.search', { kind: 'project', query: title })).result.entities[0].id as string;
const SAID: Record<string, Record<string, unknown>> = {
  task: { kind: 'task', title: 'Book the bouncy castle' },
  note: { kind: 'note', body: 'The hall holds 80 people.' },
  commitment: { kind: 'commitment', title: 'Ask the baker about the cakes', direction: 'inbound' },
};
/** What the project's page lists. */
const under = (project: string) => ({
  task: store.listTasks({ parent_project_id: project }).map(({ id }) => id),
  note: store.listByKind('note', {} as never).filter((row) => row._kind === 'note' && row.related_project_ids.includes(project)).map(({ id }) => id),
  commitment: store.listByKind('commitment', {} as never).filter((row) => row._kind === 'commitment' && row.blocks_project_ids.includes(project)).map(({ id }) => id),
});

describe('a task, a note and a commitment under a project, from the chat', () => {
  for (const kind of ['task', 'note', 'commitment'] as const) {
    it(`${kind}: is added under it, and put under one later`, async () => {
      const fair = await create({ kind: 'project', title: 'Summer fair' });
      const added = await create({ ...SAID[kind], project_id: await found('fair') });
      expect(under(fair)[kind]).toEqual([added]);

      const loose = await create(SAID[kind]!);
      const said = await call('work.update', { kind, id: loose, project_id: fair });
      expect(said).toMatchObject({ ok: true, result: { updated: true } });
      expect(under(fair)[kind].sort()).toEqual([added, loose].sort());
    });
  }

  it('a task moves from its project, a note and a commitment keep the ones they have', async () => {
    const [fair, school] = [await create({ kind: 'project', title: 'Summer fair' }), await create({ kind: 'project', title: 'School' })];
    for (const kind of ['task', 'note', 'commitment'] as const) {
      const id = await create({ ...SAID[kind], project_id: fair });
      await call('work.update', { kind, id, project_id: school });
      expect([kind, under(fair)[kind], under(school)[kind]]).toEqual([kind, kind === 'task' ? [] : [id], [id]]);
    }
  });

  // 2026-12-25 — what was put under a project by mistake stayed there.
  it('each comes off its project again, and a note or a commitment changes one project for another in one go', async () => {
    const [fair, school] = [await create({ kind: 'project', title: 'Summer fair' }), await create({ kind: 'project', title: 'School' })];
    for (const kind of ['task', 'note', 'commitment'] as const) {
      const id = await create({ ...SAID[kind], project_id: fair });
      expect(await call('work.update', { kind, id, off_project_id: await found('fair') })).toMatchObject({ ok: true, result: { fields: ['off_project_id'] } });
      expect([kind, under(fair)[kind]]).toEqual([kind, []]);
      expect((await call('work.update', { kind, id, off_project_id: fair })).detail).toMatch(/is not under the project `off_project_id` names, nor under any other/);
      await call('work.update', { kind, id, project_id: fair });
      const moved = await call('work.update', { kind, id, project_id: school, off_project_id: fair });
      if (kind === 'task') expect(moved.detail).toMatch(/send `project_id` alone: a task moves there/);
      else expect([kind, under(fair)[kind], under(school)[kind]]).toEqual([kind, [], [id]]);
    }
  });

  it('a project goes under a project, and off it again; never under itself, one below it, or as a fourth level', async () => {
    const [house, garden, shed, shelf] = [await create({ kind: 'project', title: 'House' }), await create({ kind: 'project', title: 'Garden' }),
      await create({ kind: 'project', title: 'Shed' }), await create({ kind: 'project', title: 'Shelf' })];
    const put = (id: string, project_id: string) => call('work.update', { kind: 'project', id, project_id });
    expect(await put(garden, house)).toMatchObject({ ok: true });
    expect(store.readProject(garden)!.parent_project_id).toBe(house);
    expect((await call('work.read', { kind: 'project', id: garden })).result.entity).toMatchObject({ projects: [{ title: 'House' }] });
    expect(await put(shed, garden)).toMatchObject({ ok: true });
    expect((await put(house, house)).detail).toMatch(/cannot go under itself/);
    expect((await put(house, shed)).detail).toMatch(/cannot go under one that is under it/);
    expect((await put(shelf, shed)).detail).toMatch(/projects go 3 deep, and that one is at the bottom already/);
    expect(await call('work.update', { kind: 'project', id: garden, off_project_id: house })).toMatchObject({ ok: true });
    expect(store.readProject(garden)!.parent_project_id).toBeUndefined();
    expect(store.readProject(shed)!.parent_project_id).toBe(garden);
    const stalls = await create({ kind: 'project', title: 'Stalls', project_id: house });
    expect(store.readProject(stalls)!.parent_project_id).toBe(house);
  });

  it('refuses before the owner is asked: a project that is not there, and one it is under already', async () => {
    const fair = await create({ kind: 'project', title: 'Summer fair' });
    const promise = await create({ ...SAID.commitment, project_id: fair });
    const detail = async (tool: 'work.create' | 'work.update', args: Record<string, unknown>) => (await call(tool, args)).detail;
    expect(await detail('work.create', { ...SAID.commitment, project_id: 'Summer fair' })).toMatch(/no project has this `project_id`: find it with `work.search`/);
    expect(await detail('work.update', { kind: 'commitment', id: promise, project_id: fair })).toMatch(/is under that project already/);
    expect(store.listByKind('commitment', {} as never)).toHaveLength(1);
  });

  it('the question names the project by its title', async () => {
    const fair = await create({ kind: 'project', title: 'Summer fair' });
    const promise = await create(SAID.commitment!);
    const args = { kind: 'commitment', id: promise, project_id: await found('fair') };
    const asked = tier1CallDetails('work.update', args, await workAskLabels(deps, args));
    expect(asked.args).toHaveProperty('Project');
    expect(asked.labels?.Project).toEqual({ [args.project_id]: 'Summer fair' });
    const off = { kind: 'commitment', id: promise, off_project_id: args.project_id };
    expect(tier1CallDetails('work.update', off, await workAskLabels(deps, off))).toMatchObject({
      args: { 'No longer under': args.project_id }, labels: { 'No longer under': { [args.project_id]: 'Summer fair' } } });
    expect(fair).toBeTruthy();
  });

  it('a search and a read say which project each is under, by the id a search gives the project', async () => {
    const fair = await create({ kind: 'project', title: 'Summer fair' });
    const id = await found('fair');
    for (const kind of ['task', 'note', 'commitment'] as const) {
      const made = await create({ ...SAID[kind], project_id: fair });
      expect((await call('work.search', { kind })).result.entities).toMatchObject([{ projects: [{ id, title: 'Summer fair' }] }]);
      expect((await call('work.read', { kind, id: made })).result.entity).toMatchObject({ projects: [{ id, title: 'Summer fair' }] });
    }
    await create({ kind: 'task', title: 'Water the plants' });
    expect((await call('work.search', { kind: 'task', query: 'plants' })).result.entities[0]).not.toHaveProperty('projects');
  });

  it('⛔ a contract that may not read projects is told of none', async () => {
    const fair = await create({ kind: 'project', title: 'Summer fair' });
    await create({ ...SAID.commitment, project_id: fair });
    hidden = ['project'];
    expect((await call('work.search', { kind: 'commitment' })).result.entities[0]).not.toHaveProperty('projects');
  });
});
