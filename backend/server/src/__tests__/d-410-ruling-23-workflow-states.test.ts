/** D-410 ruling 23, step 23c — a workflow's state (moving, waiting, stalled, ended), what ends a record's workflow (its
 *  kind's final states, its going, the owner's Close), and Needs you's stalled workflows (spec §20.2, §20.8).
 *
 *  The chain is the server's own, as in step 23b's test: the trigger wiring, real runs, the run-outcome events they
 *  publish on the warehouse bus, and the trigger those fire; the work store holds the tasks the workflows are the life
 *  of, and the bus carries their changes to the workflows, as `compose-execution-context.ts` subscribes them. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Checkpoint, type Commit, type Dish, type RecipeDefinition, type WorkflowRecordRef,
} from '@recued/contracts';
import {
  createAuditLogStore, createCommitStore, createInMemoryCollection, type ActivityEntry, type AuditEntry,
  type AuditLogStore, type CheckpointStore,
} from '@recued/storage';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { composeEventTriggers } from '../composition/bin/wire-event-triggers.js';
import { createDishGroupStore } from '../dish-group-store.js';
import { createDishStore } from '../dish-store.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { makeExecutionFeedHandlers } from '../execution-feed-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { createWorkflowStore, type WorkflowStore } from '../storage/workflow-store.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { handleExecute } from '../execute-handler.js';
import { joinWorkflow } from '../workflow-knots.js';
import { replayBranch } from '../workflow-replay.js';
import { createRunDecisionStore } from '../storage/run-decision-store.js';
import { WORKFLOW_LIST_LIMIT, createWorkflowViews } from '../workflow-views.js';
import { readWorkflowRecord, standingOfEvent, vendorFinalState } from '../workflow-records.js';
import { KNOT_GONE_AFTER_MS, KNOT_REPLACED_NOTE, createWorkflowStates } from '../workflow-states.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const HOUR = 3_600_000;

const recipe = (recipe_id: string, event: string): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, chat_exposed: false,
  metadata: { name: recipe_id, description: recipe_id, author: 'local', supported_platforms: [] },
  variables: {}, prefetch_steps: [], event_triggers: [{ event }],
  steps: [{ id: 'noted', transform: 'default', value: '{{context.event.payload.record_id}}', fallback: 'none' }],
  output: { render: [] },
}) as unknown as RecipeDefinition;
/** Fails with no record named, so a run handed no event shows it. */
const RECORD_BILL = { ...recipe('record-bill', 'data.work.task.**'),
  steps: [{ id: 'noted', transform: 'default', value: '{{context.event.payload.record_id}}', fallback: 'none',
    fail_on: '{{step.noted}} equal none' }] } as unknown as RecipeDefinition;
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
const workStore = (db: Database.Database): WorkEntityStore => {
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  work.registerSource({ id: 'recued.task', top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued',
    write_capable: true, registered_at: 1 });
  work.registerSource({ id: 'recued.note', top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Recued',
    write_capable: true, registered_at: 1 });
  return work;
};

/** The chain on one database, with each workflow's state kept as the server keeps it. */
const server = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const bus = createWarehouseEventBus();
  const outcomes: WarehouseEvent[] = [];
  bus.subscribe('run.**', (event) => { outcomes.push(event); });
  const dishes = createDishStore(db);
  const groups = createDishGroupStore(db);
  const workflows = createWorkflowStore(db);
  const work = workStore(db);
  const quiet = { hours: 24 };
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()) as AuditLogStore;
  const states = createWorkflowStates({ workflows, records: { work }, auditLog, quietAfterHours: () => quiet.hours });
  // Step 23d — each knot a triggered run joins is announced, for a newer version's replacement.
  const joined: string[] = [];
  const knotJoined = states.knotJoined;
  states.knotJoined = (knot) => { joined.push(knot.chain_id); return knotJoined(knot); };
  bus.subscribe('data.**', (event) => { void states.recordChanged(event); });
  const recipeStore = createRecipeStore('/nonexistent');
  for (const r of [RECORD_BILL, FILE_BILL, REFUSED]) recipeStore.register(r);
  const executeDeps = {
    recipeStore, executorConfig: { manifests: createManifestRegistry(), kernelDispatchers: {} }, baseVault: {},
    instanceId: 'd-410-23c', auditLog, checkpointStore: checkpointStore(),
    commitStore: createCommitStore(createInMemoryCollection<Commit>()), warehouseBus: bus,
    dishStore: dishes, dishGroupStore: groups, workflows, workflowStates: states,
  } as unknown as ExecuteHandlerDeps;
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
  const workflowOfRun = (run_id: string) => workflows.get(workflows.knotOf(run_id)!.workflow_id)!;
  /** A task's event, as the work store sends it; resolves once both automations ran for it and its state is checked. */
  const taskEvent = async (record_id: string, event_kind: WarehouseEvent['event_kind'] = 'created') => {
    const filed = runsOf('file-bill').length;
    bus.emit({ platform: 'work', slug: 'task', entity_type: 'item', event_kind, record_id, at: Date.now() });
    await vi.waitFor(() => expect(runsOf('file-bill')).toHaveLength(filed + 1));
    await triggers.dispatcher.drained();
    const ran = { recorded: runsOf('record-bill').at(-1)!, filed: runsOf('file-bill').at(-1)! };
    await vi.waitFor(() => expect(workflows.knotOf(ran.filed)?.ended_at).toBeDefined());
    return ran;
  };
  const task = (id: string, done = false) => work.writeTask({ id, source_id: 'recued.task', title: `Pay ${id}`, done } as never);
  return { db, bus, outcomes, dishes, groups, workflows, work, quiet, states, triggers, runsOf, workflowOfRun, taskEvent,
    task, auditLog, joined, executeDeps };
};

describe('D-410 ruling 23, step 23c — a record\'s workflow, through the server\'s own chain', () => {
  it('its steps all went through, the task still open: stalled, in Needs you once quiet a day; done ends it', async () => {
    const s = server();
    try {
      s.task('t-1');
      const { recorded, filed } = await s.taskEvent('t-1');
      const workflow = s.workflowOfRun(recorded);
      await vi.waitFor(() => expect(s.workflows.get(workflow.workflow_id)?.state).toBe('stalled'));
      const knots = s.workflows.knotsOf(workflow.workflow_id);
      expect(knots.map((knot) => [knot.chain_id, knot.reason])).toEqual([[recorded, 'done'], [filed, 'done']]);
      // Step 23d — each join announced, as a newer version's replacement needs it.
      expect(s.joined).toEqual([recorded, filed]);
      const stalled = s.workflows.get(workflow.workflow_id)!;
      expect(stalled.stall).toEqual({ at: knots[1]!.ended_at, reason: 'done', chain_id: filed, recipe_id: 'file-bill',
        dish_id: 'dsh_file' });
      // Quiet less than a day: not in Needs you yet; the owner's own setting brings it at once.
      expect(s.states.stalled()).toEqual([]);
      s.quiet.hours = 0;
      expect(s.states.stalled()).toEqual([{ workflow_id: workflow.workflow_id, record: { kind: 'work', entity: 'task', id: 't-1' },
        title: 'Pay t-1', stall: stalled.stall }]);
      // The task done, outside any workflow: its event ends it, by its record, before its run even starts.
      s.task('t-1', true);
      await s.taskEvent('t-1', 'completed');
      await vi.waitFor(() => expect(s.workflows.get(workflow.workflow_id)).toMatchObject({ state: 'ended',
        end: { by: 'record', state: 'done' } }));
      expect(s.states.stalled()).toEqual([]);
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('a run the gate refused: stalled at once, with its failure; the owner\'s Close ends it', async () => {
    const s = server();
    try {
      s.quiet.hours = 24;
      s.work.writeNote({ id: 'n-1', source_id: 'recued.note', title: 'Check the bill', body: 'Before Friday' } as never);
      s.bus.emit({ platform: 'work', slug: 'note', entity_type: 'item', event_kind: 'created', record_id: 'n-1', at: Date.now() });
      await vi.waitFor(() => expect(s.runsOf('note-refused')).toHaveLength(1));
      await s.triggers.dispatcher.drained();
      const refused = s.runsOf('note-refused')[0]!;
      const workflow_id = s.workflows.knotOf(refused)!.workflow_id;
      await vi.waitFor(() => expect(s.workflows.get(workflow_id)?.state).toBe('stalled'));
      // A failure shows at once, quiet or not.
      expect(s.states.stalled().map((w) => [w.workflow_id, w.stall.reason, w.stall.chain_id])).toEqual([[workflow_id, 'failed', refused]]);
      // The owner's Close, through the server's own rpc.
      const rpc = makeExecutionFeedHandlers({ db: s.db, workflowStates: s.states } as never)!;
      const client = { instance_id: 'i-1', client_kind: 'webclient' } as never;
      const listed = await rpc.handlers['execution.workflows.stalled']({} as never, client);
      expect(listed).toEqual({ workflows: [expect.objectContaining({ workflow_id })], quiet_after_hours: 24 });
      const closed = await rpc.handlers['execution.workflows.close']({ workflow_id } as never, client);
      expect(closed.workflow).toMatchObject({ state: 'ended', end: { by: 'owner' } });
      expect(s.states.stalled()).toEqual([]);
      await expect(rpc.handlers['execution.workflows.close']({ workflow_id } as never, client)).rejects.toMatchObject({ code: 'conflict' });
      await expect(rpc.handlers['execution.workflows.close']({ workflow_id: 'wf_gone' } as never, client)).rejects.toMatchObject({ code: 'not_found' });
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('closed, its record\'s next event opens it again as a new branch, which stalls on its own', async () => {
    const s = server();
    try {
      s.quiet.hours = 0;
      s.task('t-1');
      const first = await s.taskEvent('t-1');
      const workflow_id = s.workflows.knotOf(first.recorded)!.workflow_id;
      await vi.waitFor(() => expect(s.workflows.get(workflow_id)?.state).toBe('stalled'));
      expect(s.states.close(workflow_id)).toMatchObject({ closed: { state: 'ended', end: { by: 'owner' } } });
      // A step that ends on an old branch leaves it closed.
      await s.states.check(workflow_id);
      expect(s.workflows.get(workflow_id)?.state).toBe('ended');
      const again = await s.taskEvent('t-1', 'updated');
      expect(s.workflows.knotOf(again.recorded)).toMatchObject({ workflow_id, branch_id: again.recorded });
      await vi.waitFor(() => expect(s.workflows.get(workflow_id)).toMatchObject({ state: 'stalled',
        stall: { reason: 'done', chain_id: again.filed } }));
      expect(s.workflows.get(workflow_id)?.end).toBeUndefined();
      expect(s.states.stalled().map((w) => w.workflow_id)).toEqual([workflow_id]);
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('a workflow with no record ends when its last knot ends with nothing after it', async () => {
    const s = server();
    try {
      s.groups.set({ ...s.groups.get('dgrp_bills')!, workflow_entry: 'occurrence' });
      s.task('t-1');
      const { recorded, filed } = await s.taskEvent('t-1');
      await vi.waitFor(() => expect(s.workflows.get(recorded)).toMatchObject({ state: 'ended', end: { by: 'knots' } }));
      expect(s.workflows.knotsOf(recorded).map((knot) => [knot.chain_id, knot.reason])).toEqual([[recorded, 'done'], [filed, 'done']]);
      s.quiet.hours = 0;
      expect(s.states.stalled()).toEqual([]);
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });
});

describe('D-410 ruling 23, step 23d — replaying a branch from what it was given', () => {
  it('its automation runs again on its own event, a new branch of the same workflow; what follows joins that branch', async () => {
    const s = server();
    try {
      s.task('t-1');
      const first = await s.taskEvent('t-1');
      const kept = s.workflows.knotOf(first.recorded)!;
      // What it was given: the event as its run was handed it.
      expect(kept.given?.event).toMatchObject({ payload: { platform: 'work', slug: 'task', record_id: 't-1' } });
      expect(s.workflows.knotOf(first.filed)?.given).toBeUndefined();
      const replay = (branch_id: string, workflow_id = kept.workflow_id) => replayBranch({ workflows: s.workflows,
        states: s.states, run: (request, internal) => handleExecute(s.executeDeps, request, internal) }, { workflow_id, branch_id });
      const filed = s.runsOf('file-bill').length;
      const replayed = await replay(first.recorded);
      expect(replayed).toEqual({ run_id: expect.any(String) });
      const run_id = (replayed as { run_id: string }).run_id;
      expect(s.workflows.knotOf(run_id)).toMatchObject({ workflow_id: kept.workflow_id, branch_id: run_id,
        replay_of: first.recorded, recipe_id: 'record-bill', dish_id: 'dsh_record', given: kept.given });
      // Announced as a join, so it replaces what still waits at its step.
      expect(s.joined).toContain(run_id);
      await vi.waitFor(() => expect(s.runsOf('file-bill')).toHaveLength(filed + 1));
      await s.triggers.dispatcher.drained();
      const refiled = s.runsOf('file-bill').at(-1)!;
      expect(s.workflows.knotOf(refiled)).toMatchObject({ workflow_id: kept.workflow_id, branch_id: run_id, started_by: run_id });
      // What cannot be replayed: a branch no workflow has, a knot that starts no branch, nothing kept, a record gone.
      expect(await replay('run-none')).toEqual({ refused: 'not_found' });
      expect(await replay(first.filed)).toEqual({ refused: 'not_found' });
      expect(await replay(first.recorded, 'wf_other')).toEqual({ refused: 'not_found' });
      s.workflows.join({ chain_id: 'bare', workflow_id: kept.workflow_id, branch_id: 'bare', recipe_id: 'record-bill' });
      expect(await replay('bare')).toEqual({ refused: 'nothing_kept' });
      s.work.deleteTask('t-1');
      expect(await replay(first.recorded)).toEqual({ refused: 'record_gone' });
      const occurrence = s.workflows.occurrenceWorkflow({ workflow_id: 'occ', container: 'dish:d' });
      s.workflows.join({ chain_id: 'occ', workflow_id: occurrence.workflow_id, branch_id: 'occ', recipe_id: 'r', given: { event: {} } });
      expect(await replay('occ', 'occ')).toEqual({ refused: 'no_record' });
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('the call: a run\'s id, or why not in the owner\'s words', async () => {
    const refusals = ['not_found', 'no_record', 'nothing_kept', 'record_gone'] as const;
    let answer: { run_id: string } | { refused: typeof refusals[number] } = { run_id: 'run-9' };
    const asked: unknown[] = [];
    const rpc = makeExecutionFeedHandlers({ db: new Database(':memory:'),
      replayWorkflowBranch: async (input: unknown) => { asked.push(input); return answer; } } as never)!;
    const client = { instance_id: 'i-1', client_kind: 'webclient' } as never;
    expect(await rpc.handlers['execution.workflows.replay']({ workflow_id: 'wf_1', branch_id: 'run-1' } as never, client))
      .toEqual({ run_id: 'run-9' });
    expect(asked).toEqual([{ workflow_id: 'wf_1', branch_id: 'run-1' }]);
    const codes: string[] = [];
    for (const refused of refusals) {
      answer = { refused };
      await rpc.handlers['execution.workflows.replay']({ workflow_id: 'wf_1', branch_id: 'run-1' } as never, client)
        .catch((error: { code: string }) => { codes.push(error.code); });
    }
    expect(codes).toEqual(['not_found', 'conflict', 'conflict', 'conflict']);
    await expect(rpc.handlers['execution.workflows.replay']({ workflow_id: 'wf_1' } as never, client)).rejects.toMatchObject({ code: 'bad_request' });
    const none = makeExecutionFeedHandlers({ db: new Database(':memory:') } as never)!;
    await expect(none.handlers['execution.workflows.replay']({ workflow_id: 'wf_1', branch_id: 'run-1' } as never, client))
      .rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('D-410 ruling 23, step 23e — what the workflow pages read', () => {
  it('a workflow\'s page: its record\'s name, its branches in order, each knot with its exit and who decided', async () => {
    const s = server();
    try {
      const decisions = createRunDecisionStore(s.db);
      const views = createWorkflowViews({ workflows: s.workflows, states: s.states, runDecisions: decisions, auditLog: s.auditLog });
      s.task('t-1');
      const first = await s.taskEvent('t-1');
      const workflow_id = s.workflows.knotOf(first.recorded)!.workflow_id;
      decisions.record({ chain_id: first.filed, by: 'owner', verdict: 'let_through' });
      const page = (await views.get(workflow_id))!;
      expect(page).toMatchObject({ workflow: { workflow_id, entry: 'record', state: 'stalled' }, title: 'Pay t-1' });
      expect(page.branches.map((branch) => [branch.branch_id, branch.replay_of, branch.replayable]))
        .toEqual([[first.recorded, undefined, true]]);
      expect(page.branches[0]!.knots.map((knot) => [knot.chain_id, knot.recipe_id, knot.reason, knot.started_by, knot.held]))
        .toEqual([[first.recorded, 'record-bill', 'done', undefined, undefined], [first.filed, 'file-bill', 'done', first.recorded, undefined]]);
      expect(page.branches[0]!.knots.map((knot) => knot.decisions.map((d) => [d.by, d.verdict])))
        .toEqual([[], [['owner', 'let_through']]]);
      // What a branch was given stays on the server.
      expect(JSON.stringify(page)).not.toContain('given');
      expect(s.workflows.knotOf(first.recorded)?.given).toBeDefined();
      // A replay is a branch of its own, after the one it replays and naming it.
      const replayed = await replayBranch({ workflows: s.workflows, states: s.states,
        run: (request, internal) => handleExecute(s.executeDeps, request, internal) }, { workflow_id, branch_id: first.recorded });
      const run_id = (replayed as { run_id: string }).run_id;
      await vi.waitFor(async () => expect((await views.get(workflow_id))!.branches[1]?.knots.map((knot) => knot.reason))
        .toEqual(['done', 'done']));
      await s.triggers.dispatcher.drained();
      const again = (await views.get(workflow_id))!;
      expect(again.branches.map((branch) => [branch.branch_id, branch.replay_of, branch.replayable]))
        .toEqual([[first.recorded, undefined, true], [run_id, first.recorded, true]]);
      expect(again.branches[1]!.knots.map((knot) => knot.recipe_id)).toEqual(['record-bill', 'file-bill']);
      // Its record gone: no branch can be replayed. A workflow not kept: none.
      s.work.deleteTask('t-1');
      expect((await views.get(workflow_id))!.branches.map((branch) => branch.replayable)).toEqual([false, false]);
      expect(await views.get('wf_none')).toBeNull();
    } finally {
      s.triggers.dispatcher.dispose();
    }
  });

  it('held for the owner or a colleague by its run\'s anchor; the overview lists the records\' open ones, newest first', async () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const workflows = createWorkflowStore(db);
    const work = workStore(db);
    const now = 1_000 * HOUR;
    for (const [id, title, done] of [['b-1', 'Rent', false], ['b-2', 'Power', false], ['b-3', 'Water', true], ['b-4', 'Gas', false]] as const) {
      work.writeTask({ id, source_id: 'recued.task', title, done } as never);
    }
    const anchors = new Map<string, string>([['run-1', 'awaiting_approval'], ['run-2', 'awaiting_peer'], ['run-3', 'awaiting_approval']]);
    const auditLog = { get: async (id: string) => (anchors.has(id) ? { commit_status: anchors.get(id) } : null) };
    const states = createWorkflowStates({ workflows, records: { work }, auditLog, now: () => now + 10 });
    const views = createWorkflowViews({ workflows, states, auditLog,
      personWaits: { waitingFor: (run_id: string) => (run_id === 'run-2' ? { name: 'Ask the boss' } : undefined) } });
    const task = (id: string): WorkflowRecordRef => ({ kind: 'work', entity: 'task', id });
    // Rent: recorded (its anchor stale: it ended, so it is held for nobody), paying it waits for a colleague, and a
    // newer branch of it runs.
    const rent = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: task('b-1'), at: now });
    workflows.join({ chain_id: 'run-1', workflow_id: rent.workflow_id, branch_id: 'run-1', recipe_id: 'record-bill', at: now,
      ended_at: now, reason: 'done' });
    workflows.join({ chain_id: 'run-2', workflow_id: rent.workflow_id, branch_id: 'run-1', recipe_id: 'pay-bill',
      started_by: 'run-1', at: now + 1 });
    workflows.join({ chain_id: 'run-4', workflow_id: rent.workflow_id, branch_id: 'run-4', recipe_id: 'record-bill', at: now + 1 });
    // Power: its payment waits for the owner.
    const power = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: task('b-2'), at: now + 2 });
    workflows.join({ chain_id: 'run-3', workflow_id: power.workflow_id, branch_id: 'run-3', recipe_id: 'pay-bill', at: now + 3 });
    // Water: paid, so ended. Gas: refused, so stalled.
    const water = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: task('b-3'), at: now + 5 });
    workflows.join({ chain_id: 'run-5', workflow_id: water.workflow_id, branch_id: 'run-5', recipe_id: 'pay-bill', at: now + 5 });
    const gas = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: task('b-4'), at: now + 6 });
    workflows.join({ chain_id: 'run-6', workflow_id: gas.workflow_id, branch_id: 'run-6', recipe_id: 'pay-bill', at: now + 6,
      ended_at: now + 6, reason: 'refused_by_owner' });
    // An occurrence's workflow, moving: never listed.
    workflows.occurrenceWorkflow({ workflow_id: 'run-9', container: 'dish:dsh_daily', at: now + 7 });
    workflows.join({ chain_id: 'run-9', workflow_id: 'run-9', branch_id: 'run-9', recipe_id: 'daily', at: now + 7 });
    expect(await Promise.all([rent, power, water, gas].map((w) => states.check(w.workflow_id))))
      .toEqual(['waiting', 'waiting', 'ended', 'stalled']);
    const listed = await views.list();
    expect(listed.map((w) => [w.workflow.workflow_id, w.workflow.state, w.title, w.last?.chain_id, w.last?.recipe_id, w.last?.held]))
      .toEqual([
        [gas.workflow_id, 'stalled', 'Gas', 'run-6', 'pay-bill', undefined],
        [power.workflow_id, 'waiting', 'Power', 'run-3', 'pay-bill', 'owner'],
        // Where it is: the knot that waits, over its newest, which runs.
        [rent.workflow_id, 'waiting', 'Rent', 'run-2', 'pay-bill', 'colleague'],
      ]);
    expect(JSON.stringify(listed)).not.toContain('decisions');
    // The colleague's ask it waits on, by its check's name; the owner's, none.
    expect(listed.map((w) => w.last?.waiting_on)).toEqual([undefined, undefined, 'Ask the boss']);
    const page = (await views.get(rent.workflow_id))!;
    expect(page.branches.map((branch) => [branch.branch_id, branch.knots.map((knot) => [knot.chain_id, knot.held])])).toEqual([
      ['run-1', [['run-1', undefined], ['run-2', 'colleague']]], ['run-4', [['run-4', undefined]]]]);
    // A branch that kept nothing it was given cannot be replayed; an occurrence's never can.
    expect(page.branches.map((branch) => branch.replayable)).toEqual([false, false]);
    expect((await views.get('run-9'))!.branches).toMatchObject([{ branch_id: 'run-9', replayable: false }]);
    // Power, its approval answered and its run going on: moving, its newest knot held for nobody.
    anchors.delete('run-3');
    expect(await states.check(power.workflow_id)).toBe('moving');
    expect((await views.list()).find((w) => w.workflow.workflow_id === power.workflow_id)?.last)
      .toEqual(expect.objectContaining({ chain_id: 'run-3' }));
    expect((await views.list()).find((w) => w.workflow.workflow_id === power.workflow_id)?.last?.held).toBeUndefined();
    expect(WORKFLOW_LIST_LIMIT).toBe(100);
    // Done's names for its chains: each chain's workflow, read once each; a chain of none, absent.
    const named = views.chainWorkflows(['run-1', 'run-2', 'run-9', 'run-none']);
    expect([...named.keys()]).toEqual(['run-1', 'run-2', 'run-9']);
    expect(named.get('run-1')).toEqual({ workflow_id: rent.workflow_id, entry: 'record', record: task('b-1'), title: 'Rent',
      opened_at: now, first_recipe_id: 'record-bill' });
    expect(named.get('run-2')).toBe(named.get('run-1'));
    expect(named.get('run-9')).toEqual({ workflow_id: 'run-9', entry: 'occurrence', opened_at: now + 7, first_recipe_id: 'daily' });
  });

  it('the calls: a page or null, the open ones or none, as the server keeps them', async () => {
    const asked: string[] = [];
    const rpc = makeExecutionFeedHandlers({ db: new Database(':memory:'), workflowViews: {
      get: async (id: string) => { asked.push(id); return id === 'wf_1' ? { workflow: { workflow_id: 'wf_1' }, branches: [] } : null; },
      list: async () => [{ workflow: { workflow_id: 'wf_1' } }],
    } } as never)!;
    const client = { instance_id: 'i-1', client_kind: 'webclient' } as never;
    expect(await rpc.handlers['execution.workflows.get']({ workflow_id: 'wf_1' } as never, client))
      .toEqual({ workflow: { workflow: { workflow_id: 'wf_1' }, branches: [] } });
    expect(await rpc.handlers['execution.workflows.get']({ workflow_id: 'wf_2' } as never, client)).toEqual({ workflow: null });
    expect(asked).toEqual(['wf_1', 'wf_2']);
    expect(await rpc.handlers['execution.workflows.list']({} as never, client)).toEqual({ workflows: [{ workflow: { workflow_id: 'wf_1' } }] });
    await expect(rpc.handlers['execution.workflows.get']({} as never, client)).rejects.toMatchObject({ code: 'bad_request' });
    const none = makeExecutionFeedHandlers({ db: new Database(':memory:') } as never)!;
    expect(await none.handlers['execution.workflows.get']({ workflow_id: 'wf_1' } as never, client)).toEqual({ workflow: null });
    expect(await none.handlers['execution.workflows.list']({} as never, client)).toEqual({ workflows: [] });
    // Done: each chain with its workflow, as the pages read it, so a workflow's chains are one entry.
    const db = new Database(':memory:');
    dbs.push(db);
    const decisions = createRunDecisionStore(db);
    decisions.recordExit({ chain_id: 'hold-1', kind: 'call', reason: 'nobody_answered' });
    decisions.recordExit({ chain_id: 'hold-2', kind: 'call', reason: 'done' });
    const wf = { workflow_id: 'wf_1', entry: 'record' as const, opened_at: 1 };
    const done = makeExecutionFeedHandlers({ db, runDecisions: decisions, workflowViews: {
      chainWorkflows: (ids: readonly string[]) => new Map(ids.filter((id) => id === 'hold-1').map((id) => [id, wf])),
    } } as never)!;
    const listed = await done.handlers['execution.done.list']({ before: Date.now() + 1_000 } as never, client) as { chains: Array<{ chain_id: string; workflow?: unknown }> };
    expect(listed.chains.map((chain) => [chain.chain_id, chain.workflow])).toEqual(expect.arrayContaining([['hold-1', wf], ['hold-2', undefined]]));
  });
});

describe('D-410 ruling 23, step 23c — the checks', () => {
  const store = () => {
    const db = new Database(':memory:');
    dbs.push(db);
    return { db, workflows: createWorkflowStore(db), work: workStore(db) };
  };
  const bill: WorkflowRecordRef = { kind: 'work', entity: 'task', id: 'b-1' };

  it('a knot still going is moving; held by its run\'s anchor, waiting; one that never came back, ended failed', async () => {
    const { workflows, work } = store();
    work.writeTask({ id: 'b-1', source_id: 'recued.task', title: 'Rent', done: false } as never);
    const anchors = new Map<string, string>();
    let now = 1_000 * HOUR;
    const states = createWorkflowStates({ workflows, records: { work }, now: () => now,
      auditLog: { get: async (id: string) => (anchors.has(id) ? { commit_status: anchors.get(id) } : null) } });
    const wf = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: bill, at: now });
    workflows.join({ chain_id: 'run-1', workflow_id: wf.workflow_id, branch_id: 'run-1', at: now });
    expect(workflows.get(wf.workflow_id)?.state).toBe('moving');
    expect(await states.check(wf.workflow_id)).toBe('moving');
    anchors.set('run-1', 'awaiting_approval');
    expect(await states.check(wf.workflow_id)).toBe('waiting');
    anchors.set('run-1', 'awaiting_peer');
    expect(await states.check(wf.workflow_id)).toBe('waiting');
    // Its anchor says it ended: so it did, unseen.
    anchors.set('run-1', 'succeeded');
    expect(await states.check(wf.workflow_id)).toBe('stalled');
    expect(workflows.knotOf('run-1')).toMatchObject({ reason: 'done', ended_at: now });
    // A knot that never came back, its run with no anchor, past a day: failed.
    workflows.join({ chain_id: 'run-2', workflow_id: wf.workflow_id, branch_id: 'run-2', at: now });
    expect(await states.check(wf.workflow_id)).toBe('moving');
    // An hour on, its run still going: moving still.
    now += HOUR;
    expect(await states.check(wf.workflow_id)).toBe('moving');
    now += KNOT_GONE_AFTER_MS;
    expect(await states.check(wf.workflow_id)).toBe('stalled');
    expect(workflows.get(wf.workflow_id)?.stall).toMatchObject({ reason: 'failed', chain_id: 'run-2' });
  });

  it('the stall names the last refusal on the branch that ended last, over a later step that went through', async () => {
    const { workflows } = store();
    const states = createWorkflowStates({ workflows, records: {} });
    const wf = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: bill });
    // Pay denied, then the failure notifier on the same branch; an older branch's failure is not this one's.
    workflows.join({ chain_id: 'old', workflow_id: wf.workflow_id, branch_id: 'old' });
    await states.knotEnded('old', 'failed');
    workflows.join({ chain_id: 'pay', workflow_id: wf.workflow_id, branch_id: 'pay' });
    await states.knotEnded('pay', 'refused_by_owner');
    workflows.join({ chain_id: 'notify', workflow_id: wf.workflow_id, branch_id: 'pay', started_by: 'pay' });
    expect(await states.check(wf.workflow_id)).toBe('moving');
    await states.knotEnded('notify', 'done');
    expect(workflows.get(wf.workflow_id)).toMatchObject({ state: 'stalled', stall: { reason: 'refused_by_owner', chain_id: 'pay' } });
    // A second end of a knot changes nothing.
    await states.knotEnded('pay', 'done');
    expect(workflows.knotOf('pay')?.reason).toBe('refused_by_owner');
    // A refusal is due at once; a stall whose steps went through only after the quiet.
    expect(states.stalled().map((w) => w.stall.reason)).toEqual(['refused_by_owner']);
  });

  it('what a colleague\'s answer started is over once it went through; a refusal or a failure still says so', async () => {
    const { workflows } = store();
    let now = 1_000 * HOUR;
    const states = createWorkflowStates({ workflows, now: () => now, records: {
      mailFacts: { read: () => ({ title: 'Answer', closed: false }) },
      mailFactThings: { getThing: () => ({ variables: {} }), getCustomType: (id) => (id === 'custom_answer' ? { states: [] } : null) },
    } });
    const started = (id: string, type = 'custom_answer') => {
      const wf = workflows.recordWorkflow({ container: 'dish:dsh_order', record: { kind: 'mail_fact', type, id }, at: now });
      const join = (chain_id: string) => workflows.join({ chain_id, workflow_id: wf.workflow_id, branch_id: chain_id, at: now });
      return { join, now: () => workflows.get(wf.workflow_id)! };
    };
    const answer = started('OR-1');
    answer.join('order-1');
    expect(answer.now().state).toBe('moving');
    await states.knotEnded('order-1', 'done');
    expect(answer.now()).toMatchObject({ state: 'ended', end: { by: 'knots', at: now } });
    // The next email about it starts a new branch, and a refusal there is not passed over.
    now += HOUR;
    answer.join('order-1b');
    expect(answer.now().state).toBe('moving');
    await states.knotEnded('order-1b', 'refused_by_owner');
    expect(answer.now()).toMatchObject({ state: 'stalled', stall: { reason: 'refused_by_owner' } });
    const failed = started('OR-2');
    failed.join('order-2');
    await states.knotEnded('order-2', 'failed');
    expect(states.stalled().map(({ stall }) => stall.reason)).toEqual(['refused_by_owner', 'failed']);
    // A lead has a state, so it stays open as any record does.
    const lead = started('L-1', 'lead');
    lead.join('lead-1');
    await states.knotEnded('lead-1', 'done');
    expect(lead.now().state).toBe('stalled');
    // One kept as stalled before this rule ends as the sweep comes by; the lead and the two that went wrong stay.
    const before = started('OR-3');
    before.join('order-3');
    await states.knotEnded('order-3', 'done');
    workflows.setState(before.now().workflow_id, { state: 'stalled', at: now, stall: { at: now, reason: 'done', chain_id: 'order-3' } });
    now += 25 * HOUR;
    expect(states.stalled()).toHaveLength(4);
    await states.sweep();
    expect(before.now().state).toBe('ended');
    expect(states.stalled().map(({ record }) => (record as { id: string }).id).sort()).toEqual(['L-1', 'OR-1', 'OR-2']);
  });

  it('the sweep ends a stalled workflow whose record ended with no event seen; Close refuses one not stalled', async () => {
    const { workflows, work } = store();
    work.writeTask({ id: 'b-1', source_id: 'recued.task', title: 'Rent', done: false } as never);
    const states = createWorkflowStates({ workflows, records: { work } });
    const wf = workflows.recordWorkflow({ container: 'dish:dsh_pay', record: bill });
    workflows.join({ chain_id: 'run-1', workflow_id: wf.workflow_id, branch_id: 'run-1' });
    expect(states.close(wf.workflow_id)).toEqual({ refused: 'not_stalled' });
    await states.knotEnded('run-1', 'failed');
    expect(workflows.get(wf.workflow_id)?.state).toBe('stalled');
    work.writeTask({ id: 'b-1', source_id: 'recued.task', title: 'Rent', done: true } as never);
    expect(await states.sweep()).toBe(1);
    expect(workflows.get(wf.workflow_id)).toMatchObject({ state: 'ended', end: { by: 'record', state: 'done' } });
    expect(await states.sweep()).toBe(0);
    expect(states.close('wf_gone')).toEqual({ refused: 'not_found' });
  });

  it('a vendor\'s record changed outside: won or deleted ends its workflows in every place; an open one does not', async () => {
    const { workflows } = store();
    const states = createWorkflowStates({ workflows, records: {} });
    const deal = (event_kind: WarehouseEvent['event_kind'], record?: Record<string, unknown>) => ({
      platform: 'connection.api.hubspot.deal', slug: 'acme', entity_type: 'deal', event_kind,
      record_id: 'hubspot_deal_acme_42', at: 1, ...(record !== undefined ? { record } : {}) });
    const ends: string[] = [];
    for (const container of ['group:sales', 'dish:dsh_notify']) {
      const wf = workflows.recordWorkflow({ container, record: { kind: 'vendor', vendor: 'hubspot', entity: 'deal',
        connection: 'acme', id: 'hubspot_deal_acme_42' } });
      workflows.join({ chain_id: `run-${container}`, workflow_id: wf.workflow_id, branch_id: `run-${container}` });
      await states.knotEnded(`run-${container}`, 'done');
      ends.push(wf.workflow_id);
    }
    await states.recordChanged(deal('updated', { close_state: 'open', name: 'Acme' }));
    expect(ends.map((id) => workflows.get(id)?.state)).toEqual(['stalled', 'stalled']);
    await states.recordChanged(deal('updated', { close_state: 'won', name: 'Acme' }));
    expect(ends.map((id) => workflows.get(id)?.end)).toEqual([
      expect.objectContaining({ by: 'record', state: 'won' }), expect.objectContaining({ by: 'record', state: 'won' })]);
    // Deleted, its mirror row gone: the event says so.
    expect(standingOfEvent(deal('deleted'))).toEqual({ status: 'gone' });
  });
});

describe('D-410 ruling 23, step 23d — what a newer version withdraws, and what it leaves', () => {
  /** A record's workflow with knots on their own branches, each run's anchor as given, and a binding that records. */
  const setup = (opts: { cancel?: 'cancelled' | 'not_open'; batch?: boolean } = {}) => {
    const db = new Database(':memory:');
    dbs.push(db);
    const workflows = createWorkflowStore(db);
    const anchors = new Map<string, Record<string, unknown>>();
    const states = createWorkflowStates({ workflows, records: {}, auditLog: { get: async (id: string) => anchors.get(id) ?? null } });
    const cancelled: Array<[string, string, true | undefined]> = [];
    const withdrawn: Array<[string, string]> = [];
    const deleted: string[] = [];
    states.bindReplacement({
      getAsk: async (ask_id) => (opts.batch === true
        ? { handler_kind: 'gateway.preflight.gathered', handler_payload: { members: [{ run_id: 'a' }, { run_id: 'b' }] } }
        : { handler_kind: 'gateway.preflight', handler_payload: { run_id: ask_id } }),
      cancelAsk: async (ask_id, { note, tell }) => { cancelled.push([ask_id, note, tell]); return opts.cancel ?? 'cancelled'; },
      checkpoints: { get: async (id) => ({ checkpoint_id: id, run_id: id.replace('cp-', '') }) as never, delete: async (id) => { deleted.push(id); } },
      // Withdrawn, its run ends failed, as the resumer's withdrawal leaves its anchor.
      withdrawHeldRun: async (checkpoint, by) => {
        withdrawn.push([checkpoint.run_id, by.replaced_by]);
        anchors.set(checkpoint.run_id, { commit_status: 'failed' });
        return 'withdrawn';
      },
    });
    const wf = workflows.recordWorkflow({ container: 'dish:d', record: { kind: 'work', entity: 'task', id: 't' } });
    const knot = (chain_id: string, over: Record<string, unknown> = {}) =>
      workflows.join({ chain_id, workflow_id: wf.workflow_id, branch_id: chain_id, dish_id: 'dsh_pay', recipe_id: 'pay', ...over });
    const held = (run_id: string, status = 'awaiting_approval') =>
      anchors.set(run_id, { commit_status: status, checkpoint_id: `cp-${run_id}`, ask_id: `ask-${run_id}` });
    return { workflows, states, anchors, cancelled, withdrawn, deleted, knot, held, wf };
  };

  it('the held run of the same automation on an older branch: its ask closed with why, then it, then its checkpoint', async () => {
    const s = setup();
    s.knot('old');
    s.held('old');
    s.knot('peer');
    s.held('peer', 'awaiting_peer');
    const newer = s.knot('new');
    expect(await s.states.knotJoined(newer)).toEqual(['old', 'peer']);
    // The owner's ask only, told why wherever it went (step 23f): a colleague's closes with its run.
    expect(s.cancelled).toEqual([['ask-old', KNOT_REPLACED_NOTE, true]]);
    expect(s.withdrawn).toEqual([['old', 'new'], ['peer', 'new']]);
    expect(s.deleted).toEqual(['cp-old', 'cp-peer']);
    expect(s.workflows.knotOf('old')?.replaced_by).toBe('new');
    expect(await s.states.replacedBy('new')).toEqual({ at: s.workflows.knotOf('old')!.at });
    expect(await s.states.replacedBy('old')).toBeUndefined();
  });

  it('never another automation\'s, its own branch\'s, one acting on an approval given, or one with no record', async () => {
    const s = setup();
    s.knot('other-dish', { dish_id: 'dsh_books' });
    s.held('other-dish');
    s.knot('acting');
    s.anchors.set('acting', { commit_status: 'running', checkpoint_id: 'cp-acting' });
    s.knot('no-anchor');
    // One a newer version already replaced, whose run is still being withdrawn.
    s.knot('replaced-already');
    s.held('replaced-already');
    s.workflows.setReplacedBy('replaced-already', 'someone-else');
    // After the others, so its branch is the newest and they are each left by their own guard.
    s.knot('same-branch', { branch_id: 'new' });
    s.held('same-branch');
    expect(await s.states.knotJoined(s.knot('new'))).toEqual([]);
    expect([s.cancelled, s.withdrawn]).toEqual([[], []]);
    // A workflow with no record: each start is its own; nothing to replace.
    const occurrence = s.workflows.occurrenceWorkflow({ workflow_id: 'first', container: 'dish:d' });
    s.workflows.join({ chain_id: 'first', workflow_id: occurrence.workflow_id, branch_id: 'first', dish_id: 'dsh_pay' });
    s.held('first');
    expect(await s.states.knotJoined(s.workflows.join({ chain_id: 'later', workflow_id: 'first', branch_id: 'later',
      dish_id: 'dsh_pay' }))).toEqual([]);
  });

  it('an answer that got there first wins; a batch\'s ask is never withdrawn for one; unbound, nothing is', async () => {
    const raced = setup({ cancel: 'not_open' });
    raced.knot('old');
    raced.held('old');
    expect(await raced.states.knotJoined(raced.knot('new'))).toEqual([]);
    expect(raced.withdrawn).toEqual([]);
    const batch = setup({ batch: true });
    batch.knot('old');
    batch.held('old');
    expect(await batch.states.knotJoined(batch.knot('new'))).toEqual([]);
    expect([batch.cancelled, batch.withdrawn]).toEqual([[], []]);
    const db = new Database(':memory:');
    dbs.push(db);
    const workflows = createWorkflowStore(db);
    const unbound = createWorkflowStates({ workflows, records: {}, auditLog: { get: async () => ({ commit_status: 'awaiting_approval' }) } });
    const wf = workflows.recordWorkflow({ container: 'dish:d', record: { kind: 'work', entity: 'task', id: 't' } });
    workflows.join({ chain_id: 'old', workflow_id: wf.workflow_id, branch_id: 'old', dish_id: 'd' });
    expect(await unbound.knotJoined(workflows.join({ chain_id: 'new', workflow_id: wf.workflow_id, branch_id: 'new', dish_id: 'd' })))
      .toEqual([]);
  });

  /** The owner, 2026-12-06 ("start it with 4"): a newer version also withdraws what an older one holds further along. */
  it('further along: what an older branch reached from the step the newer version starts at, never a path it took around it', async () => {
    const s = setup();
    // The older version: taken in, reviewed, then held to pay; taken in, it also waits on a note of its own.
    s.knot('o-intake', { dish_id: 'dsh_intake', at: 1, ended_at: 2, reason: 'done' });
    s.knot('o-review', { dish_id: 'dsh_review', branch_id: 'o-intake', started_by: 'o-intake', at: 2, ended_at: 3, reason: 'done' });
    s.knot('o-pay', { branch_id: 'o-intake', started_by: 'o-review', at: 3 });
    s.held('o-pay', 'awaiting_peer');
    s.knot('o-note', { dish_id: 'dsh_note', branch_id: 'o-intake', started_by: 'o-intake', at: 3 });
    s.held('o-note');
    // Another event's branch, which never came through review (a note starting Bookkeeping).
    s.knot('books', { dish_id: 'dsh_books', at: 4 });
    s.held('books');
    // The newer version comes in at review: the payment the older one holds is withdrawn now, not once it gets there.
    expect(await s.states.knotJoined(s.knot('n-review', { dish_id: 'dsh_review', at: 5 }))).toEqual(['o-pay']);
    expect(s.withdrawn).toEqual([['o-pay', 'n-review']]);
    expect(s.workflows.knotOf('o-pay')?.replaced_by).toBe('n-review');
    // Its review's own ask replaced nothing of review's; its payment's, when it gets there, says it replaces the older one.
    expect(await s.states.replacedBy('n-review')).toBeUndefined();
    const pay = s.knot('n-pay', { branch_id: 'n-review', started_by: 'n-review', at: 6 });
    expect(await s.states.knotJoined(pay)).toEqual([]);
    expect(await s.states.replacedBy('n-pay')).toEqual({ at: 3 });
    expect(s.withdrawn).toEqual([['o-pay', 'n-review']]);
  });

  it('an older version reaching a step late never withdraws what a newer one holds there', async () => {
    const s = setup();
    // The older version waits at review for the boss; meanwhile a newer one came in at pay, where it is held.
    s.knot('o-review', { dish_id: 'dsh_review', at: 1 });
    s.knot('n-pay', { at: 2 });
    s.held('n-pay');
    // The boss's yes: the older version's payment starts after the newer one's.
    expect(await s.states.knotJoined(s.knot('o-pay', { branch_id: 'o-review', started_by: 'o-review', at: 3 }))).toEqual([]);
    expect([s.cancelled, s.withdrawn]).toEqual([[], []]);
    // Two versions started in the same millisecond: the one that joined first is the older.
    const tie = setup();
    tie.knot('first', { at: 7 });
    tie.held('first');
    expect(await tie.states.knotJoined(tie.knot('second', { at: 7 }))).toEqual(['first']);
  });
});

describe('D-410 ruling 23, step 23c — a workflow\'s first knot, kept as a second joins it', () => {
  it('is kept ended, with its exit as its outcome says it; one from before 23a, by its outcome', async () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const workflows = createWorkflowStore(db);
    const states = createWorkflowStates({ workflows, records: {} });
    const outcome = (run_id: string, record: Record<string, unknown>) => ({ platform: 'run', slug: 'record-bill',
      entity_type: 'dsh_record', event_kind: 'failed', record_id: run_id, at: Date.now(),
      record: { recipe_id: 'record-bill', run_id, outcome: 'failed', ...record } });
    joinWorkflow({ workflows }, { run_id: 'second', recipe_id: 'notify', event: outcome('first', { reason: 'refused_by_owner' }) });
    expect(workflows.knotOf('first')).toMatchObject({ workflow_id: 'first', reason: 'refused_by_owner', ended_at: expect.any(Number) });
    await states.knotEnded('second', 'done');
    // No record: its last knot ended with nothing after it.
    expect(workflows.get('first')).toMatchObject({ state: 'ended', end: { by: 'knots' } });
    joinWorkflow({ workflows }, { run_id: 'b', recipe_id: 'notify', event: outcome('a', { outcome: 'completed' }) });
    expect(workflows.knotOf('a')?.reason).toBe('done');
  });
});

describe('D-410 ruling 23, step 23c — each kind\'s final states', () => {
  it('a work record by its kind\'s own field; tombstoned or gone, gone; a note only by going', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const rows = new Map<string, object | null>([
      ['task:open', { title: 'Rent', done: false }], ['task:done', { title: 'Rent', done: true }],
      ['commitment:c', { lifecycle_state: 'fulfilled' }], ['commitment:p', { lifecycle_state: 'pending' }],
      ['project:p', { state: 'archived' }], ['booking:b', { lifecycle_state: 'no_show' }], ['asset:a', { status: 'sold' }],
      ['note:n', { title: 'Idea' }], ['task:tomb', { title: 'Old', done: false, deleted_at: 5 }],
    ]);
    const work = { readByKind: (kind: string, id: string) => rows.get(`${kind}:${id}`) ?? null };
    const read = (entity: string, id: string) => readWorkflowRecord({ work }, { kind: 'work', entity, id } as WorkflowRecordRef);
    expect(read('task', 'open')).toEqual({ status: 'open', title: 'Rent' });
    expect(read('task', 'done')).toEqual({ status: 'final', state: 'done', title: 'Rent' });
    expect(read('commitment', 'c')).toEqual({ status: 'final', state: 'fulfilled' });
    expect(read('commitment', 'p')).toEqual({ status: 'open' });
    expect(read('project', 'p')).toMatchObject({ status: 'final', state: 'archived' });
    expect(read('booking', 'b')).toMatchObject({ status: 'final', state: 'no_show' });
    expect(read('asset', 'a')).toMatchObject({ status: 'final', state: 'sold' });
    expect(read('note', 'n')).toEqual({ status: 'open', title: 'Idea' });
    expect(read('task', 'tomb')).toEqual({ status: 'gone', title: 'Old' });
    expect(read('task', 'never')).toEqual({ status: 'gone' });
    expect(readWorkflowRecord({}, { kind: 'work', entity: 'task', id: 'x' })).toEqual({ status: 'unknown' });
  });

  it('a Records row only by going, and a migration says nothing; a vendor\'s by its copy, which may be missing', () => {
    const row = { kind: 'records', publisher: 'p', pack_slug: 'jobs', entity: 'job', id: 'j-1' } as const;
    expect(readWorkflowRecord({ records: { ownerGet: () => ({ name: 'Paint' }) } }, row)).toEqual({ status: 'open', title: 'Paint' });
    expect(readWorkflowRecord({ records: { ownerGet: () => null } }, row)).toEqual({ status: 'gone' });
    expect(readWorkflowRecord({ records: { ownerGet: () => { throw new Error('records_not_ready'); } } }, row)).toEqual({ status: 'unknown' });
    const deal = { kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: 'hubspot_deal_acme_42' } as const;
    const scopes: string[] = [];
    const mirror = (meta: unknown) => ({ list: (scope: never, opts: { target_id: string }) => {
      scopes.push(`${scope as string}#${opts.target_id}`);
      return meta === undefined ? [] : [{ meta }];
    } });
    expect(readWorkflowRecord({ vendorMirror: mirror({ close_state: 'lost', name: 'Acme' }) }, deal))
      .toEqual({ status: 'final', state: 'lost', title: 'Acme' });
    expect(scopes).toEqual(['connection.api.hubspot.deal#hubspot_deal_acme_42']);
    expect(readWorkflowRecord({ vendorMirror: mirror({ close_state: 'open' }) }, deal)).toEqual({ status: 'open' });
    // An invoice a watch polls has no copy here: not known until its event says.
    expect(readWorkflowRecord({ vendorMirror: mirror(undefined) }, deal)).toEqual({ status: 'unknown' });
    expect([vendorFinalState({ status: 'PAID' }), vendorFinalState({ status: 'VOIDED' }), vendorFinalState({ status: 'won' }),
      vendorFinalState({ status: 'AUTHORISED' }), vendorFinalState({ close_state: 'won', status: 'open' })])
      .toEqual(['paid', 'void', 'won', undefined, 'won']);
  });

  it('a mail fact\'s thing: closed by its state, or from the owner\'s chat; gone when it went', () => {
    const thing = { kind: 'mail_fact', type: 'order', id: 'th-1' } as const;
    const reads = (answer: { title?: string; closed: boolean; record?: unknown } | null, state?: string) =>
      readWorkflowRecord({ mailFacts: { read: () => answer },
        mailFactThings: { getThing: () => ({ variables: state !== undefined ? { state } : {} }) } }, thing);
    expect(reads({ title: 'Lamp from Acme', closed: true }, 'delivered'))
      .toEqual({ status: 'final', state: 'delivered', title: 'Lamp from Acme' });
    expect(reads({ title: 'Lamp', closed: false, record: { kind: 'task', id: 't' } })).toEqual({ status: 'final', state: 'done', title: 'Lamp' });
    expect(reads({ title: 'Lamp', closed: false, record: null })).toEqual({ status: 'open', title: 'Lamp' });
    expect(reads(null)).toEqual({ status: 'gone' });
  });

  it('an email of a kind the owner made with no states never says it is over; with states, or built in, it may', () => {
    const states: Record<string, string[]> = { custom_answer: [], custom_repair: ['received', 'repaired'] };
    const reads = (type: string) => readWorkflowRecord({
      mailFacts: { read: () => ({ title: 'Answer', closed: false }) },
      mailFactThings: { getThing: () => ({ variables: {} }), getCustomType: (id) => (id in states ? { states: states[id]! } : null) },
    }, { kind: 'mail_fact', type, id: 'th-1' });
    expect(reads('custom_answer')).toEqual({ status: 'open', title: 'Answer', one_off: true });
    expect(reads('custom_repair')).toEqual({ status: 'open', title: 'Answer' });
    expect(reads('lead')).toEqual({ status: 'open', title: 'Answer' });
  });
});

describe('D-410 ruling 23, step 23c — the store keeps each knot\'s end and its workflow\'s state', () => {
  it('a knot joining sets its workflow moving; an end by its record stays until a new branch, one by its knots does not', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const workflows: WorkflowStore = createWorkflowStore(db);
    const record = workflows.recordWorkflow({ container: 'dish:d', record: { kind: 'work', entity: 'task', id: 't' } });
    workflows.setState(record.workflow_id, { state: 'ended', end: { at: 1, by: 'record', state: 'done' } });
    // A follower on an old branch: still ended.
    workflows.join({ chain_id: 'follower', workflow_id: record.workflow_id, branch_id: 'first', started_by: 'first' });
    expect(workflows.get(record.workflow_id)?.state).toBe('ended');
    // The record's next event: a new branch, open again.
    workflows.join({ chain_id: 'next', workflow_id: record.workflow_id, branch_id: 'next' });
    expect(workflows.get(record.workflow_id)).toMatchObject({ state: 'moving' });
    expect(workflows.get(record.workflow_id)?.end).toBeUndefined();
    // A workflow with no record, ended by its knots: a late knot moves it.
    const occurrence = workflows.occurrenceWorkflow({ workflow_id: 'run-a', container: 'dish:d' });
    workflows.setState(occurrence.workflow_id, { state: 'ended', end: { at: 1, by: 'knots' } });
    workflows.join({ chain_id: 'late', workflow_id: 'run-a', branch_id: 'run-a', started_by: 'run-a' });
    expect(workflows.get('run-a')?.state).toBe('moving');
    // A knot kept already ended (a workflow's lazily kept first knot) moves nothing.
    workflows.setState('run-a', { state: 'ended', end: { at: 2, by: 'knots' } });
    workflows.join({ chain_id: 'kept', workflow_id: 'run-a', branch_id: 'run-a', ended_at: 3, reason: 'done' });
    expect(workflows.get('run-a')?.state).toBe('ended');
    expect(workflows.inState('ended').map((w) => w.workflow_id)).toEqual(['run-a']);
    expect(workflows.unended(10).map((w) => w.workflow_id)).toEqual([record.workflow_id]);
    expect(workflows.forRecord({ kind: 'work', entity: 'task', id: 't' }).map((w) => w.workflow_id)).toEqual([record.workflow_id]);
  });
});
