/** D-410 ruling 23, step 23b — the entry on the workflow, the record a workflow is the life of, and the workflow's id
 *  carried forward (spec §20.1, §20.7).
 *
 *  The chain is the server's own: the trigger wiring (`composeEventTriggers`), the run (`handleExecute`, real), the
 *  run-outcome event it publishes on the warehouse bus, and the trigger that event fires. A task's event starts
 *  "Record the bill"; its end starts "File the bill", which joins its workflow. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RUN_DECISION_KEEP_MS, type Checkpoint, type Commit, type Dish, type RecipeDefinition, type WorkflowKnot,
} from '@recued/contracts';
import {
  createAuditLogStore, createCommitStore, createInMemoryCollection, type ActivityEntry, type AuditEntry,
  type AuditLogStore, type CheckpointStore,
} from '@recued/storage';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { composeEventTriggers } from '../composition/bin/wire-event-triggers.js';
import { createDishGroupStore } from '../dish-group-store.js';
import { changeDishGroupInEditor, readDishGroupEditor } from '../dish-group-editor.js';
import { updateDish, updateDishGroup, type DishHandlerDeps } from '../dish-handler.js';
import { createDishStore } from '../dish-store.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { endHeldRun } from '../knot-exits.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createWorkflowStore } from '../storage/workflow-store.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { joinWorkflow, workflowContainerOf, workflowOfRun } from '../workflow-knots.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const HOUR = 3_600_000;

const recipe = (recipe_id: string, event: string): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, chat_exposed: false,
  metadata: { name: recipe_id, description: recipe_id, author: 'local', supported_platforms: [] },
  variables: {}, prefetch_steps: [],
  event_triggers: [{ event }],
  steps: [{ id: 'noted', transform: 'default', value: '{{context.event.payload.record_id}}', fallback: 'none' }],
  output: { render: [] },
}) as unknown as RecipeDefinition;
const RECORD_BILL = recipe('record-bill', 'data.work.task.**');
const FILE_BILL = recipe('file-bill', 'run.record-bill.*.completed');
/** A note's event starts it; its one step names an ingredient no manifest has, so the gate refuses it before it runs. */
const REFUSED = { ...recipe('note-refused', 'data.work.note.**'),
  steps: [{ id: 'pay', ingredient: 'unregistered-pay', input: {} }] } as unknown as RecipeDefinition;

const checkpointStore = (): CheckpointStore => {
  const written = new Map<string, Checkpoint>();
  return {
    write: vi.fn(async (c: Checkpoint) => { written.set(c.checkpoint_id, c); }),
    get: vi.fn(async (id: string) => written.get(id) ?? null),
    delete: vi.fn(async (id: string) => { written.delete(id); }),
    listByRun: vi.fn(async (r: string) => [...written.values()].filter((c) => c.run_id === r)),
    list: vi.fn(async () => [...written.values()]),
    size: vi.fn(async () => written.size),
  } as unknown as CheckpointStore;
};

const dish = (dish_id: string, recipe_id: string, over: Partial<Dish> = {}): Dish => ({
  dish_id, recipe_id, publisher_id: 'local', name: '', is_default: true, config_overlay: {}, enabled: true,
  created_at: 1, ...over,
});

/** A server's worth of the chain: stores on one database, the bus, the trigger wiring, and the runs it starts. */
const server = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const bus = createWarehouseEventBus();
  const outcomes: WarehouseEvent[] = [];
  bus.subscribe('run.**', (event) => { outcomes.push(event); });
  const dishes = createDishStore(db);
  const groups = createDishGroupStore(db);
  const workflows = createWorkflowStore(db);
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(RECORD_BILL);
  recipeStore.register(FILE_BILL);
  recipeStore.register(REFUSED);
  const executeDeps = {
    recipeStore,
    executorConfig: { manifests: createManifestRegistry(), kernelDispatchers: {} },
    baseVault: {},
    instanceId: 'd-410-23b',
    auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()) as AuditLogStore,
    checkpointStore: checkpointStore(),
    commitStore: createCommitStore(createInMemoryCollection<Commit>()),
    warehouseBus: bus,
    dishStore: dishes,
    dishGroupStore: groups,
    workflows,
  } as unknown as ExecuteHandlerDeps;
  // The pipeline: one group, its two automations, each started by its own rule.
  groups.set({ group_id: 'dgrp_bills', name: 'Bills', config_overlay: {}, created_at: 1 });
  dishes.set(dish('dsh_record', 'record-bill', { group_id: 'dgrp_bills' }));
  dishes.set(dish('dsh_file', 'file-bill', { group_id: 'dgrp_bills' }));
  dishes.set(dish('dsh_refused', 'note-refused', { group_id: 'dgrp_bills' }));
  const rules = createEventTriggersStore(db);
  rules.create({ trigger_id: 't-record', recipe_id: 'record-bill', publisher_id: 'local', pattern: 'data.work.task.**',
    enabled: true, dish_id: 'dsh_record', created_at: 1 });
  rules.create({ trigger_id: 't-file', recipe_id: 'file-bill', publisher_id: 'local', pattern: 'run.record-bill.*.completed',
    enabled: true, dish_id: 'dsh_file', created_at: 1 });
  rules.create({ trigger_id: 't-refused', recipe_id: 'note-refused', publisher_id: 'local', pattern: 'data.work.note.**',
    enabled: true, dish_id: 'dsh_refused', created_at: 1 });
  const triggers = composeEventTriggers({ db, warehouseBus: bus, executeDeps, auditLog: undefined,
    eventBus: { emit: vi.fn() } as never, localManifestStore: undefined })!;
  const runsOf = (recipe_id: string) => outcomes.filter((event) => event.slug === recipe_id).map((event) => event.record_id);
  /** A task's event, as the work store sends it; resolves once both automations ran for it. */
  const taskEvent = async (record_id: string, event_kind: WarehouseEvent['event_kind'] = 'created') => {
    const filed = runsOf('file-bill').length;
    bus.emit({ platform: 'work', slug: 'task', entity_type: 'item', event_kind, record_id, at: Date.now() });
    await vi.waitFor(() => expect(runsOf('file-bill')).toHaveLength(filed + 1));
    await triggers.dispatcher.drained();
    return { recorded: runsOf('record-bill').at(-1)!, filed: runsOf('file-bill').at(-1)! };
  };
  const outcomeOf = (run_id: string) => outcomes.find((event) => event.record_id === run_id)?.record;
  /** A note's event; resolves with the run it started, once its outcome is out. */
  const noteEvent = async (record_id: string) => {
    bus.emit({ platform: 'work', slug: 'note', entity_type: 'item', event_kind: 'created', record_id, at: Date.now() });
    await vi.waitFor(() => expect(runsOf('note-refused')).toHaveLength(1));
    await triggers.dispatcher.drained();
    return runsOf('note-refused')[0]!;
  };
  return { db, bus, dishes, groups, workflows, triggers, taskEvent, noteEvent, outcomeOf,
    dishDeps: { store: dishes, groupStore: groups } as unknown as DishHandlerDeps };
};

describe('D-410 ruling 23, step 23b — a knot joins its workflow, through the server\'s own chain', () => {
  it('a task\'s event: the task\'s workflow; the run its end starts joins it, on its branch, naming the knot that started it', async () => {
    const s = server();
    try {
      const first = await s.taskEvent('t-1');
      const recorded = s.workflows.knotOf(first.recorded)!;
      const workflow = s.workflows.get(recorded.workflow_id)!;
      expect(workflow).toMatchObject({ entry: 'record', container: 'group:dgrp_bills',
        record: { kind: 'work', entity: 'task', id: 't-1' } });
      expect(workflow.workflow_id).toMatch(/^wf_/);
      expect(recorded).toMatchObject({ branch_id: first.recorded, recipe_id: 'record-bill', dish_id: 'dsh_record' });
      expect(recorded.started_by).toBeUndefined();
      expect(s.workflows.knotOf(first.filed)).toMatchObject({ workflow_id: workflow.workflow_id, branch_id: first.recorded,
        started_by: first.recorded, recipe_id: 'file-bill', dish_id: 'dsh_file' });
      // Each run's outcome names the workflow, so whatever its end starts joins it too.
      for (const run_id of [first.recorded, first.filed]) {
        expect(s.outcomeOf(run_id)).toMatchObject({ workflow_id: workflow.workflow_id, branch_id: first.recorded });
      }

      // The task again: the same workflow, a new branch; another task, another workflow.
      const again = await s.taskEvent('t-1', 'updated');
      expect(s.workflows.knotOf(again.recorded)).toMatchObject({ workflow_id: workflow.workflow_id, branch_id: again.recorded });
      expect(s.workflows.knotOf(again.filed)).toMatchObject({ workflow_id: workflow.workflow_id, branch_id: again.recorded,
        started_by: again.recorded });
      expect(s.workflows.knotsOf(workflow.workflow_id).map((knot) => knot.chain_id))
        .toEqual([first.recorded, first.filed, again.recorded, again.filed]);
      const other = await s.taskEvent('t-2');
      const otherWorkflow = s.workflows.knotOf(other.recorded)!.workflow_id;
      expect(otherWorkflow).not.toBe(workflow.workflow_id);
      expect(s.workflows.get(otherWorkflow)?.record).toEqual({ kind: 'work', entity: 'task', id: 't-2' });
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('a group whose workflow is each start: the task\'s event starts one of its own, kept once its second knot joins', async () => {
    const s = server();
    try {
      updateDishGroup(s.dishDeps, 'dgrp_bills', { workflow_entry: 'occurrence' });
      const { recorded, filed } = await s.taskEvent('t-1');
      // Its own id: what its end starts joins it, and the store keeps both from there.
      expect(s.outcomeOf(recorded)).toMatchObject({ workflow_id: recorded, branch_id: recorded });
      expect(s.workflows.get(recorded)).toMatchObject({ entry: 'occurrence', container: 'group:dgrp_bills' });
      expect(s.workflows.get(recorded)?.record).toBeUndefined();
      expect(s.workflows.knotsOf(recorded)).toEqual([
        expect.objectContaining({ chain_id: recorded, branch_id: recorded, recipe_id: 'record-bill', dish_id: 'dsh_record' }),
        expect.objectContaining({ chain_id: filed, branch_id: recorded, started_by: recorded }),
      ]);
      expect(s.workflows.knotsOf(recorded)[0]!.started_by).toBeUndefined();
      expect(s.outcomeOf(filed)).toMatchObject({ workflow_id: recorded, branch_id: recorded });
      // The same task again is another occurrence.
      const again = await s.taskEvent('t-1', 'updated');
      expect(s.workflows.knotOf(again.filed)?.workflow_id).toBe(again.recorded);
      // Back to what the triggers make it: the task's workflow.
      updateDishGroup(s.dishDeps, 'dgrp_bills', { workflow_entry: null });
      const third = await s.taskEvent('t-1', 'updated');
      expect(s.workflows.get(s.workflows.knotOf(third.recorded)!.workflow_id)?.record)
        .toEqual({ kind: 'work', entity: 'task', id: 't-1' });
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });
});

describe('D-410 ruling 23, step 23b — a run the gate refuses before it runs is a knot too', () => {
  it('its outcome, `failed` by the contract\'s policy, names the workflow it joined as its id was made', async () => {
    const s = server();
    try {
      const refused = await s.noteEvent('n-1');
      const knot = s.workflows.knotOf(refused)!;
      expect(s.workflows.get(knot.workflow_id)?.record).toEqual({ kind: 'work', entity: 'note', id: 'n-1' });
      expect(s.outcomeOf(refused)).toMatchObject({ outcome: 'failed', reason: 'failed',
        workflow_id: knot.workflow_id, branch_id: refused });
      expect(String(s.outcomeOf(refused)?.error)).toContain('policy gate denied');
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });
});

describe('D-410 ruling 23, step 23b — the start record of every kind', () => {
  const join = (s: ReturnType<typeof server>, run_id: string, event: unknown, dish_id: string | null = 'dsh_record') =>
    joinWorkflow({ workflows: s.workflows, dishes: s.dishes, groups: s.groups },
      { run_id, recipe_id: 'record-bill', dish_id, event });

  it('a vendor\'s record, a mail fact\'s thing and a pack\'s Records row each have one workflow; mail and files none', () => {
    const s = server();
    try {
      const deal = { platform: 'connection.api.hubspot.deal', slug: 'acme', entity_type: 'deal', event_kind: 'updated',
        record_id: 'hubspot_deal_acme_42', at: 1 };
      const order = { platform: 'mail_fact', slug: 'order', entity_type: 'thing', event_kind: 'created', record_id: 'thing-7', at: 1 };
      const row = { type: 'record.updated', event_id: 'e-1', pack_ref: 'publisher-a/jobs', kind: 'job', id: 'job-3', revision: 2 };
      const records = [
        [deal, { kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: 'hubspot_deal_acme_42' }],
        [order, { kind: 'mail_fact', type: 'order', id: 'thing-7' }],
        [row, { kind: 'records', publisher: 'publisher-a', pack_slug: 'jobs', entity: 'job', id: 'job-3' }],
      ] as const;
      for (const [index, [event, record]] of records.entries()) {
        const firstKnot = join(s, `run-${index}-a`, event)!;
        expect(s.workflows.get(firstKnot.workflow_id)?.record).toEqual(record);
        expect(join(s, `run-${index}-b`, { ...event, event_kind: 'deleted', type: 'record.deleted' })?.workflow_id)
          .toBe(firstKnot.workflow_id);
      }
      for (const event of [
        { platform: 'mail', slug: 'work', entity_type: 'message', event_kind: 'created', record_id: 'm-1', at: 1 },
        { platform: 'file', slug: 'inbox', entity_type: 'file', event_kind: 'created', record_id: 'f-1', at: 1 },
        { platform: 'mail_fact', slug: 'order', entity_type: 'templates', event_kind: 'created', record_id: 'x', at: 1 },
      ]) {
        expect(join(s, `run-${event.platform}`, event)).toBeUndefined();
      }
      expect(s.db.prepare('SELECT COUNT(*) AS n FROM workflows').get()).toEqual({ n: 3 });
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('where a workflow lives: its dish\'s group, a dish on its own, a run of no dish its recipe\'s main dish, else the recipe', () => {
    const s = server();
    try {
      expect(workflowContainerOf(s, { dish_id: 'dsh_file', recipe_id: 'file-bill' })).toEqual({ key: 'group:dgrp_bills' });
      s.dishes.set(dish('dsh_alone', 'alone', { workflow_entry: 'occurrence' }));
      expect(workflowContainerOf(s, { dish_id: 'dsh_alone', recipe_id: 'alone' }))
        .toEqual({ key: 'dish:dsh_alone', entry: 'occurrence' });
      // A Records watcher's run, or one by hand: its recipe's main dish.
      expect(workflowContainerOf(s, { dish_id: 'dsh:eph:run-9', recipe_id: 'alone' })).toEqual({ key: 'dish:dsh_alone', entry: 'occurrence' });
      expect(workflowContainerOf(s, { recipe_id: 'record-bill' })).toEqual({ key: 'group:dgrp_bills' });
      expect(workflowContainerOf(s, { dish_id: 'dsh_gone', recipe_id: 'no-dish' })).toEqual({ key: 'recipe:no-dish' });
      // A dish in a group takes the group's entry, never its own.
      s.dishes.set(dish('dsh_file', 'file-bill', { group_id: 'dgrp_bills', workflow_entry: 'occurrence' }));
      s.groups.set({ ...s.groups.get('dgrp_bills')!, workflow_entry: 'record' });
      expect(workflowContainerOf(s, { dish_id: 'dsh_file', recipe_id: 'file-bill' }))
        .toEqual({ key: 'group:dgrp_bills', entry: 'record' });
      // The dish on its own chose each start: a task's event starts nothing kept.
      const task = { platform: 'work', slug: 'task', entity_type: 'item', event_kind: 'created', record_id: 't-1', at: 1 };
      expect(joinWorkflow(s, { run_id: 'run-alone', recipe_id: 'alone', dish_id: 'dsh_alone', event: task })).toBeUndefined();
      expect(workflowOfRun(s.workflows, 'run-alone')).toEqual({ workflow_id: 'run-alone', branch_id: 'run-alone' });
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });
});

describe('D-410 ruling 23, step 23b — the workflow store', () => {
  it('one workflow per record in each place; a knot kept once; kept until a quiet past the keep, then pruned', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const clock = { now: 1_000 * HOUR };
    const store = createWorkflowStore(db, { now: () => clock.now });
    const bill = { kind: 'work', entity: 'task', id: 'b-1' } as const;
    const pay = store.recordWorkflow({ container: 'group:pay', record: bill });
    expect(store.recordWorkflow({ container: 'group:pay', record: bill })).toEqual(pay);
    // The same bill in Bookkeeping has a workflow of its own there.
    const books = store.recordWorkflow({ container: 'group:books', record: bill });
    expect(books.workflow_id).not.toBe(pay.workflow_id);
    const knot: WorkflowKnot = { chain_id: 'run-1', workflow_id: pay.workflow_id, branch_id: 'run-1', at: clock.now };
    expect(store.join(knot)).toEqual(knot);
    // A second join of the same chain changes nothing.
    expect(store.join({ ...knot, workflow_id: books.workflow_id, at: clock.now + 5 })).toEqual(knot);
    clock.now += HOUR;
    store.join({ chain_id: 'run-2', workflow_id: pay.workflow_id, branch_id: 'run-1', started_by: 'run-1' });
    expect(store.get(pay.workflow_id)).toMatchObject({ opened_at: 1_000 * HOUR, last_at: 1_001 * HOUR });
    expect(store.knotsOf(pay.workflow_id).map((k) => k.chain_id)).toEqual(['run-1', 'run-2']);
    // Quiet past the keep: the next write prunes Pay's workflow and its knots; Bookkeeping's opened since stays.
    clock.now += RUN_DECISION_KEEP_MS + 2 * HOUR;
    const fresh = store.recordWorkflow({ container: 'group:books', record: { ...bill, id: 'b-2' } });
    expect(store.get(pay.workflow_id)).toBeUndefined();
    expect(store.knotOf('run-1')).toBeUndefined();
    expect(store.get(fresh.workflow_id)).toBeDefined();
    // The bill's next event opens a new workflow for it.
    expect(store.recordWorkflow({ container: 'group:pay', record: bill }).workflow_id).not.toBe(pay.workflow_id);
  });
});

describe('D-410 ruling 23, step 23b — the ends that say nothing else name the workflow too', () => {
  it('a held run the owner denied: its outcome names the workflow it was a knot of', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const workflows = createWorkflowStore(db);
    const events: WarehouseEvent[] = [];
    const wf = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: { kind: 'work', entity: 'task', id: 'b-1' } });
    workflows.join({ chain_id: 'run-held', workflow_id: wf.workflow_id, branch_id: 'run-first', started_by: 'run-first' });
    endHeldRun({ warehouseBus: { emit: (event) => { events.push(event); } }, workflows },
      { run_id: 'run-held', recipe_id: 'pay-bills', dish_id: 'dsh_pay', reason: 'refused_by_owner' });
    expect(events[0]?.record).toMatchObject({ reason: 'refused_by_owner', workflow_id: wf.workflow_id, branch_id: 'run-first' });
  });
});

describe('D-410 ruling 23, step 23b — the owner sets the entry', () => {
  it('a group: the editor shows the choice and what holds without one, and saves it; a dish on its own: its update', () => {
    const s = server();
    try {
      const deps = { ...s.dishDeps, groupRecipeOf: (id: string) => (id === 'record-bill' ? RECORD_BILL : id === 'file-bill' ? FILE_BILL : null) };
      const before = readDishGroupEditor(deps, 'dgrp_bills');
      // "Record the bill" starts on a task's event: a record's workflow without a choice.
      expect(before.workflow).toEqual({ default_entry: 'record' });
      const write = {
        group: () => { throw new Error('not this'); }, dish: () => { throw new Error('not this'); },
        workflow: (id: string, workflow_entry: 'record' | 'occurrence' | null) => { updateDishGroup(deps, id, { workflow_entry }); },
      };
      const after = changeDishGroupInEditor(deps, { group_id: 'dgrp_bills', expected_revision: before.revision,
        change: { kind: 'workflow', entry: 'occurrence' } }, write as never);
      expect(after.workflow).toEqual({ entry: 'occurrence', default_entry: 'record' });
      expect(s.groups.get('dgrp_bills')?.workflow_entry).toBe('occurrence');
      // A stale page is told the group changed.
      expect(() => changeDishGroupInEditor(deps, { group_id: 'dgrp_bills', expected_revision: before.revision,
        change: { kind: 'workflow', entry: null } }, write as never)).toThrow(/changed/);
      expect(() => changeDishGroupInEditor(deps, { group_id: 'dgrp_bills', expected_revision: after.revision,
        change: { kind: 'workflow', entry: 'sometimes' as never } }, write as never)).toThrow(/where the group/);
      const cleared = changeDishGroupInEditor(deps, { group_id: 'dgrp_bills', expected_revision: after.revision,
        change: { kind: 'workflow', entry: null } }, write as never);
      expect(cleared.workflow).toEqual({ default_entry: 'record' });
      // A group whose recipes start on no record's event: each start.
      s.dishes.set(dish('dsh_record', 'record-bill', { group_id: undefined }));
      expect(readDishGroupEditor(deps, 'dgrp_bills').workflow).toEqual({ default_entry: 'occurrence' });

      expect(updateDish(s.dishDeps, 'dsh_record', { workflow_entry: 'occurrence' }).dish.workflow_entry).toBe('occurrence');
      expect(s.dishes.get('dsh_record')?.workflow_entry).toBe('occurrence');
      expect(updateDish(s.dishDeps, 'dsh_record', { workflow_entry: null }).dish).not.toHaveProperty('workflow_entry');
      expect(() => updateDish(s.dishDeps, 'dsh_record', { workflow_entry: 'each' })).toThrow(/workflow_entry/);
      expect(() => updateDishGroup(s.dishDeps, 'dgrp_bills', { workflow_entry: 7 })).toThrow(/workflow_entry/);
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });
});
