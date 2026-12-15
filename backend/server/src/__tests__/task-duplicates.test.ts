import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TaskDuplicateChangeRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { handleWorkEntityList, makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';

describe('cross-source task duplicates', () => {
  let db: Database.Database;
  let store: WorkEntityStore;
  const combined = { kind: 'task' as const, collapse_task_duplicates: true as const };
  const local = 'recued.task';
  const remote = 'hubspot.task';
  const due = Date.UTC(2026, 11, 1, 16);
  const open = { completion: 'open' as const, due: { kind: 'all' as const }, sort: 'due_asc' as const };
  const deps = () => {
    const resolver = createWorkEntityResolver(store);
    return { store, resolver, dispatchers: createWorkEntityDispatchers({ store, resolver }) };
  };
  const choice = (decision: 'group' | 'dismiss', taskId = 'recued-scope'): TaskDuplicateChangeRequest => {
    const pair = store.taskDuplicates.review(taskId)!;
    const address = { task_id: pair.task.id, other_task_id: pair.other.id, revision: pair.revision };
    return decision === 'group' ? { ...address, decision, primary_task_id: 'hubspot-scope' }
      : { ...address, decision };
  };

  beforeEach(() => {
    db = new Database(':memory:');
    ensureWorkEntitySchema(db);
    store = createWorkEntityStore(db);
    store.registerSource({ id: local, top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    store.registerSource({ id: remote, top_tier_kind: 'task', source_kind: 'connection', source_label: 'HubSpot', write_capable: false });
    store.writeTask({ id: 'recued-scope', source_id: local, title: 'Send Acme scope with attachment', due_at: due }, due - 100);
    store.writeTask({ id: 'hubspot-scope', source_id: remote, source_record_id: 'deal-follow-up', title: 'Send Acme scope', due_at: due + 1000 }, due - 100);
  });

  afterEach(() => db.close());

  it('uses the chosen record before count, sort and paging, and follows its latest source status', async () => {
    const change = choice('group');
    const first = store.taskDuplicates.change(change)!;
    expect(first.primary_task_id).toBe('hubspot-scope');
    expect(store.taskDuplicates.change(change)).toEqual(first);
    // A new store reader sees the saved decision and a later mirror write.
    store = createWorkEntityStore(db);
    store.writeTask({ id: 'rest', source_id: local, title: 'Sign contract', due_at: due + 2000 }, due + 1);
    const list = () => handleWorkEntityList(deps(), { ...combined, limit: 1, task_filter: open });
    expect((await list()).entities.map(row => row.id)).toEqual(['hubspot-scope']);
    expect((await list()).total).toBe(2);
    expect((await handleWorkEntityList(deps(), { ...combined, limit: 1, offset: 1, task_filter: open }))
      .entities.map(row => row.id)).toEqual(['rest']);
    const search = await handleWorkEntityList(deps(), { ...combined, search: 'with attachment' });
    expect(search.entities.map(row => row.id)).toEqual(['hubspot-scope']);
    expect((await handleWorkEntityList(deps(), { kind: 'task', source_id: local })).entities.map(row => row.id))
      .toContain('recued-scope');

    store.writeTask({ id: 'hubspot-scope', source_id: remote, source_record_id: 'deal-follow-up',
      title: 'Send Acme scope', done: true, due_at: due + 1500 }, due + 5);
    expect((await list()).entities.map(row => row.id)).toEqual(['rest']);
    expect(store.readTask('recued-scope')?.done).toBe(false);
    const saved = store.taskDuplicates.review('hubspot-scope')!;
    const undo = { task_id: saved.task.id, other_task_id: saved.other.id, revision: saved.revision, decision: 'separate' as const };
    expect(store.taskDuplicates.change(undo)).toBeNull();
    expect(store.taskDuplicates.change(undo)).toBeNull();
    expect((await list()).entities.map(row => row.id)).toEqual(['recued-scope']);
  });

  it('rejects a changed review, persists dismissal on both sides and rejects a non-owner browser call', async () => {
    const stale = choice('group');
    store.writeTask({ id: 'hubspot-scope', source_id: remote, source_record_id: 'deal-follow-up',
      title: 'Send Acme scope', due_at: due + 1200 }, due + 2);
    expect(() => store.taskDuplicates.change(stale)).toThrow('Review them again.');
    const dismiss = choice('dismiss');
    expect(store.taskDuplicates.change(dismiss)).toBeNull();
    expect(store.taskDuplicates.review('recued-scope')).toBeNull();
    expect(store.taskDuplicates.review('hubspot-scope')).toBeNull();
    expect((await handleWorkEntityList(deps(), combined)).total).toBe(2);
    const { handlers } = makeWorkEntityCrudHandlers(deps())!;
    await expect(handlers['work_entity.task.duplicates.change'](dismiss, {
      instance_id: 'editor-app', client_kind: 'vscode',
    } as never)).rejects.toHaveProperty('code', 'unauthorized');
  });

  it('keeps the remaining task visible when the chosen source record is removed', async () => {
    store.taskDuplicates.change(choice('group'));
    store.deleteTask('hubspot-scope', { tombstone: true, now: due + 4 });
    const list = await handleWorkEntityList(deps(), combined);
    expect(list.entities.map(row => row.id)).toEqual(['recued-scope']);
    const saved = store.taskDuplicates.review('recued-scope')!;
    expect(saved.other.status).toBe('unavailable');
    expect(store.taskDuplicates.change({
      task_id: saved.task.id, other_task_id: saved.other.id, revision: saved.revision, decision: 'separate',
    })).toBeNull();
  });

  it('retires the decision if a stored task id is rebound to another upstream record', async () => {
    store.taskDuplicates.change(choice('group'));
    store.writeTask({ id: 'hubspot-scope', source_id: remote, source_record_id: 'different-deal',
      title: 'Draft a new estimate', due_at: due }, due + 6);
    expect((await handleWorkEntityList(deps(), combined)).total).toBe(2);
    expect(store.taskDuplicates.review('recued-scope')).toBeNull();
  });
});
