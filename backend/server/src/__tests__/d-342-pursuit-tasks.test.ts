/** D-342 §35 (2026-12-06; the owner: "a completed tasks contribute to the pursuit", then "yes go ahead") — a task can be for
 *  a pursuit: set when it is made or later, by the app's write or the chat's, kept by every write that does not name it (an
 *  edit, marking it done, a repeat's next one), and taken off only when asked.
 *
 *  ⛔ DRIVEN ON THE REAL STORE, DISPATCHERS AND CHAT TOOLS, as `d-342-pursuit-chat-create.test.ts` is. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, type ExecutionSource } from '@recued/contracts';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { assetTypes } from '../situations/asset-types.js';

const ownerChat: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'user-1' };
const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: ownerChat, owner_approved: true } as never;
type Result = { ok: boolean; result?: Record<string, unknown>; error?: { detail?: string } };
const NOW = Date.parse('2026-12-07T09:00:00Z');
const DAY = 86_400_000;
const clock = { at: NOW };

let db: Database.Database;
beforeEach(() => { db = new Database(':memory:'); clock.at = NOW; });
afterEach(() => db.close());

const harness = () => {
  ensureWorkEntitySchema(db); const store = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(store);
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, now: () => clock.at, assetTypes: assetTypes(db) });
  const deps = {
    getWorkEntityCrudDeps: () => ({ store, resolver, dispatchers }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }),
    getAssetTypes: () => assetTypes(db),
    now: () => clock.at,
  } as unknown as ChatToolHandlerDeps;
  const handlers = buildChatTier1Handlers(deps);
  const owner = { kind: 'owner', ref: 'owner' };
  const asset = (name: string, patch: Record<string, unknown> = {}) =>
    store.writeAsset({ source_id: 'recued.asset', source: owner, name, ...patch } as never, NOW - DAY);
  const lawyer = asset('Become a lawyer', { class_id: PURSUIT_CLASS_ID });
  const novel = asset('Write a novel', { class_id: PURSUIT_CLASS_ID, status: 'retired', attributes: { ended_as: 'let_go' } });
  const bike = asset('Road bike');
  return { store, dispatchers, lawyer, novel, bike, create: handlers['work.create']!, update: handlers['work.update']! };
};

describe('D-342 §35 — a task can be for a pursuit', () => {
  it('keeps the pursuit through an edit and marking it done, and takes it off only when asked', async () => {
    const f = harness();
    const { task } = await f.dispatchers.taskCreate({ title: 'Read about Miranda v. Arizona', pursuit_ids: [f.lawyer.id] });
    expect(task.pursuit_ids).toEqual([f.lawyer.id]);
    // An edit that does not name it keeps it: the store keeps the row's own.
    expect((await f.dispatchers.taskUpdate({ id: task.id, title: 'Read Miranda v. Arizona' })).task.pursuit_ids).toEqual([f.lawyer.id]);
    // Marking it done rewrites the row; the pursuit stays, with when it was done.
    clock.at = NOW + DAY;
    const done = (await f.dispatchers.taskMarkDone({ id: task.id })).task;
    expect(done).toMatchObject({ done: true, completed_at: NOW + DAY, pursuit_ids: [f.lawyer.id] });
    expect(f.store.listPursuitTasks([f.lawyer.id]).map(row => row.id)).toEqual([task.id]);
    // Taken off, and put back.
    expect((await f.dispatchers.taskUpdate({ id: task.id, clear_pursuits: true })).task.pursuit_ids).toBeUndefined();
    expect(f.store.listPursuitTasks([f.lawyer.id])).toEqual([]);
    expect((await f.dispatchers.taskUpdate({ id: task.id, pursuit_ids: [f.lawyer.id] })).task.pursuit_ids).toEqual([f.lawyer.id]);
  });

  it('is for a pursuit still worked toward, by its id, and never both set and taken off', async () => {
    const f = harness();
    const refused = 'pursuit_ids must name pursuits still worked toward.';
    await expect(f.dispatchers.taskCreate({ title: 'Service the bike', pursuit_ids: [f.bike.id] })).rejects.toThrow(refused);
    await expect(f.dispatchers.taskCreate({ title: 'Outline chapter 1', pursuit_ids: [f.novel.id] })).rejects.toThrow(refused);
    await expect(f.dispatchers.taskCreate({ title: 'Read a case', pursuit_ids: ['asset-missing'] })).rejects.toThrow(refused);
    const { task } = await f.dispatchers.taskCreate({ title: 'Read a case' });
    await expect(f.dispatchers.taskUpdate({ id: task.id, pursuit_ids: [f.novel.id] })).rejects.toThrow(refused);
    await expect(f.dispatchers.taskUpdate({ id: task.id, pursuit_ids: [f.lawyer.id], clear_pursuits: true })).rejects.toThrow('send pursuit_ids or clear_pursuits, not both');
    // Nothing was written by a refusal.
    expect(f.store.readTask(task.id)?.pursuit_ids).toBeUndefined();
    expect(f.store.listPursuitTasks([f.lawyer.id, f.novel.id, f.bike.id])).toEqual([]);
  });

  it('lists a pursuit\'s live tasks, done or not, and not one deleted or another pursuit\'s', async () => {
    const f = harness();
    const other = f.store.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn Spanish', class_id: PURSUIT_CLASS_ID } as never, NOW - DAY);
    const open = (await f.dispatchers.taskCreate({ title: 'Watch a public hearing', pursuit_ids: [f.lawyer.id] })).task;
    const finished = (await f.dispatchers.taskCreate({ title: 'Read a case', pursuit_ids: [f.lawyer.id] })).task;
    await f.dispatchers.taskMarkDone({ id: finished.id });
    const gone = (await f.dispatchers.taskCreate({ title: 'Old idea', pursuit_ids: [f.lawyer.id] })).task;
    await f.dispatchers.taskDelete({ id: gone.id });
    await f.dispatchers.taskCreate({ title: 'Ten minutes of Duolingo', pursuit_ids: [other.id] });
    expect(f.store.listPursuitTasks([f.lawyer.id]).map(row => row.id).sort()).toEqual([open.id, finished.id].sort());
    expect(f.store.listPursuitTasks([f.lawyer.id, other.id])).toHaveLength(3);
    expect(f.store.listPursuitTasks([])).toEqual([]);
  });

  it('gives a repeating task\'s next one the pursuit the one before it is for', async () => {
    const f = harness();
    const first = (await f.dispatchers.taskCreate({ title: 'Read a case', due_at: NOW + DAY, pursuit_ids: [f.lawyer.id],
      repeat: { frequency: 'weekly', mode: 'after_completion', time_zone: 'UTC' } })).task;
    clock.at = NOW + DAY;
    await f.dispatchers.taskMarkDone({ id: first.id });
    const tasks = f.store.listPursuitTasks([f.lawyer.id]);
    const next = tasks.find(row => row.id !== first.id);
    expect(next).toMatchObject({ title: 'Read a case', done: false, pursuit_ids: [f.lawyer.id] });
    // Taken off its pursuit, the one after it is for none.
    await f.dispatchers.taskUpdate({ id: next!.id, clear_pursuits: true });
    clock.at = NOW + 8 * DAY;
    await f.dispatchers.taskMarkDone({ id: next!.id });
    expect(f.store.listPursuitTasks([f.lawyer.id]).map(row => row.id)).toEqual([first.id]);
  });

  // 2026-12-06 (D-342 §37; the owner: "or pursuits if benefit more than one").
  it('can be for several pursuits, each once, at most five, each still worked toward, and keeps them all', async () => {
    const f = harness();
    const spanish = f.store.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn Spanish', class_id: PURSUIT_CLASS_ID } as never, NOW - DAY);
    const { task } = await f.dispatchers.taskCreate({ title: 'Read a law article in Spanish', pursuit_ids: [f.lawyer.id, spanish.id, f.lawyer.id] });
    expect(task.pursuit_ids).toEqual([f.lawyer.id, spanish.id]);
    expect(f.store.listPursuitTasks([spanish.id]).map(row => row.id)).toEqual([task.id]);
    expect(f.store.listPursuitTasks([f.lawyer.id]).map(row => row.id)).toEqual([task.id]);
    expect((await f.dispatchers.taskMarkDone({ id: task.id })).task.pursuit_ids).toEqual([f.lawyer.id, spanish.id]);
    // Replaced as a whole, and refused when one is no pursuit still worked toward, or when there are none or too many.
    expect((await f.dispatchers.taskUpdate({ id: task.id, pursuit_ids: [spanish.id] })).task.pursuit_ids).toEqual([spanish.id]);
    await expect(f.dispatchers.taskUpdate({ id: task.id, pursuit_ids: [spanish.id, f.novel.id] })).rejects.toThrow('pursuit_ids must name pursuits still worked toward.');
    await expect(f.dispatchers.taskUpdate({ id: task.id, pursuit_ids: [] })).rejects.toThrow('pursuit_ids lists 1 to 5 pursuits.');
    const many = Array.from({ length: 6 }, (_, k) => f.store.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      name: `Pursuit ${String(k)}`, class_id: PURSUIT_CLASS_ID } as never, NOW - DAY).id);
    await expect(f.dispatchers.taskCreate({ title: 'Too much', pursuit_ids: many })).rejects.toThrow('pursuit_ids lists 1 to 5 pursuits.');
    expect(f.store.readTask(task.id)?.pursuit_ids).toEqual([spanish.id]);
    // The chat names several too.
    const made = await f.create({ kind: 'task', title: 'Watch a trial in Spanish', pursuit_ids: [f.lawyer.id, spanish.id] }, approved) as Result;
    expect(made.ok).toBe(true);
    expect(f.store.listPursuitTasks([spanish.id]).find(row => row.title === 'Watch a trial in Spanish')?.pursuit_ids).toEqual([f.lawyer.id, spanish.id]);
  });

  // 2026-12-06 (D-342 §39; the owner: "yes go ahead", to milestones as dated parts).
  it('lets the chat make a milestone on a pursuit\'s path, with its date, on the owner\'s yes', async () => {
    const f = harness();
    const made = await f.create({ kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Take the LSAT', belongs_to: f.lawyer.id,
      dates: { target_on: '2028-06-10' }, milestone: true }, approved) as Result;
    expect(made, JSON.stringify(made).slice(0, 500)).toMatchObject({ ok: true });
    expect(f.store.listAssetChildren(f.lawyer.id).find(row => row.name === 'Take the LSAT'))
      .toMatchObject({ class_id: PURSUIT_CLASS_ID, settings: { milestone: true }, dates: { target_on: '2028-06-10' } });
  });

  it('lets the chat make a task for a pursuit, and take it off, and only a task', async () => {
    const f = harness();
    const made = await f.create({ kind: 'task', title: 'Watch a public hearing at the county court', pursuit_id: ` ${f.lawyer.id} ` }, approved) as Result;
    expect(made.ok).toBe(true);
    const task = f.store.listPursuitTasks([f.lawyer.id])[0]!;
    expect(task).toMatchObject({ title: 'Watch a public hearing at the county court', pursuit_ids: [f.lawyer.id] });
    const note = await f.create({ kind: 'note', body: 'Cases to read', pursuit_ids: [f.lawyer.id] }, approved) as Result;
    expect(note.ok).toBe(false);
    expect(JSON.stringify(note)).toContain('only a task is a step toward a pursuit');
    // An ended pursuit is refused by the write the chat makes, and nothing is made.
    const ended = await f.create({ kind: 'task', title: 'Outline chapter 1', pursuit_ids: [f.novel.id] }, approved) as Result;
    expect(ended.ok).toBe(false);
    expect(f.store.listPursuitTasks([f.novel.id])).toEqual([]);
    const both = await f.update({ kind: 'task', id: task.id, pursuit_ids: [f.lawyer.id], clear_pursuits: true }, approved) as Result;
    expect(JSON.stringify(both)).toContain('send `pursuit_ids` or `clear_pursuits`, not both');
    expect((await f.update({ kind: 'task', id: task.id, clear_pursuits: true }, approved) as Result).ok).toBe(true);
    expect(f.store.readTask(task.id)?.pursuit_ids).toBeUndefined();
    expect((await f.update({ kind: 'task', id: task.id, pursuit_ids: [f.lawyer.id] }, approved) as Result).ok).toBe(true);
    expect(f.store.readTask(task.id)?.pursuit_ids).toEqual([f.lawyer.id]);
  });
});
