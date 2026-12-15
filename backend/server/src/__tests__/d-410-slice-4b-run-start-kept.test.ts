/** D-410 slice 4b — a rule's run keeps the work record whose event started it as the run's id is made (§17.1;
 *  `keepRunStart`, `wire-event-triggers.ts`): before the run ends, whatever becomes of it, on both paths that start one
 *  (a fire from the queue; a reviewed event the pre-approval clock runs itself); never for an event about anything
 *  else, or for a record deleted outright while its fire waited (the work schema's guard); and the ledger never touches
 *  the run. Whether an AI automation made the record is read when the run's page is
 *  (`d-410-slice-4b-run-started-by.test.ts`): its turn stamps the ledger after the write that sends the event. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerRecordRef } from '@recued/contracts';
import type { WarehouseEvent, WarehouseEventBus } from '@recued/warehouse-events';

import { composeEventTriggers, type ComposeEventTriggersInput } from '../composition/bin/wire-event-triggers.js';
import { handleExecute } from '../execute-handler.js';
import { createRunRecordLedgerStore, type RunRecordLedgerStore } from '../storage/run-record-ledger-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import type { TriggerFire } from '../triggers/dispatcher.js';
import { createEventTriggersStore, type EventTriggersStore } from '../triggers/store.js';

vi.mock('../execute-handler.js', () => ({ handleExecute: vi.fn() }));

const okResult = {
  recipe_id: 'r1', recipe_hash: 'hash', success: true, output: { sidebar: [] }, errors: [], steps: [], duration_ms: 1,
  validation_issues: [],
};
const task = (id: string): LedgerRecordRef => ({ kind: 'work', entity: 'task', id });
/** A task's event, as the work store sends it (`emitWorkEntityEvent`). */
const taskEvent = (record_id: string, event_kind: WarehouseEvent['event_kind'] = 'created'): WarehouseEvent => ({
  platform: 'work', slug: 'task', entity_type: 'item', event_kind, record_id, at: 1,
});
/** Another platform's event, named as a work kind is. */
const otherEvent = (record_id: string): WarehouseEvent => ({
  platform: 'webhook', slug: 'task', entity_type: 'message', event_kind: 'created', record_id, at: 1,
});

describe('D-410 slice 4b — a rule\'s run keeps the record whose event started it, as its id is made', () => {
  let db: Database.Database;
  let store: EventTriggersStore;
  let ledger: RunRecordLedgerStore;
  let work: WorkEntityStore;
  let subscriptions: Array<{ pattern: string; handler: (event: WarehouseEvent) => void }>;
  let fires: TriggerFire[];

  beforeEach(() => {
    db = new Database(':memory:');
    store = createEventTriggersStore(db);
    ledger = createRunRecordLedgerStore(db);
    ensureWorkEntitySchema(db);
    work = createWorkEntityStore(db);
    work.registerSource({ id: 'recued.task', top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued',
      write_capable: true, registered_at: 1 });
    subscriptions = [];
    fires = [];
    vi.mocked(handleExecute).mockReset();
  });
  afterEach(() => { db.close(); });

  const compose = (runRecordLedger: unknown = ledger) => composeEventTriggers({
    db,
    warehouseBus: { subscribe: (pattern: string, handler: (event: WarehouseEvent) => void) => {
      subscriptions.push({ pattern, handler });
      return () => {};
    } } as unknown as WarehouseEventBus,
    executeDeps: { recipeStore: { listStored: () => [] }, ...(runRecordLedger !== undefined ? { runRecordLedger } : {}) } as never,
    auditLog: undefined,
    eventBus: { emit: vi.fn() } as unknown as ComposeEventTriggersInput['eventBus'],
    localManifestStore: undefined,
    onFired: (fire) => { fires.push(fire); },
  })!;
  const rule = (pattern: string) => store.create({
    trigger_id: 't-1', recipe_id: 'r1', publisher_id: 'p', pattern, enabled: true, dish_id: null, created_at: 1,
  });
  const fire = (pattern: string, event: WarehouseEvent) => subscriptions.find((entry) => entry.pattern === pattern)!.handler(event);
  /** The run: its id made, then what `then` does. */
  const runs = (run_id: string, then: () => Promise<unknown> = async () => okResult) => {
    vi.mocked(handleExecute).mockImplementation(async (_deps, _request, observe) => {
      observe?.onRunMinted?.(run_id);
      return await then() as never;
    });
  };
  const outcomes = () => fires.map((entry) => [entry.run_id, entry.outcome]);
  /** The tasks the events are about, kept as the work store keeps them. */
  const tasks = (...ids: string[]) => {
    for (const id of ids) work.writeTask({ id, source_id: 'recued.task', title: id, done: false });
  };

  it('a task\'s event: kept before the run ends, and after', async () => {
    rule('data.work.**');
    const triggers = compose();
    tasks('t-1');
    let release!: () => void;
    const running = new Promise<void>((resolve) => { release = resolve; });
    let whileRunning: unknown;
    runs('run-1', async () => {
      whileRunning = ledger.startOf('run-1');
      await running;
      return okResult;
    });
    fire('data.work.**', taskEvent('t-1'));
    await vi.waitFor(() => expect(whileRunning).toBeDefined());
    // 9d — with the rule that fired.
    expect(whileRunning).toEqual({ record: task('t-1'), at: expect.any(Number), trigger_id: 't-1' });
    // Still running: nothing has settled.
    expect(fires).toEqual([]);
    release();
    await triggers.dispatcher.drained();
    expect(outcomes()).toEqual([['run-1', 'completed']]);
    expect(ledger.startOf('run-1')?.record).toEqual(task('t-1'));
  });

  it('a run that fails once its id is made keeps it too', async () => {
    rule('data.work.**');
    const triggers = compose();
    tasks('t-2');
    runs('run-2', async () => { throw Object.assign(new Error('the step failed'), { run_id: 'run-2' }); });
    fire('data.work.**', taskEvent('t-2'));
    await triggers.dispatcher.drained();
    expect(outcomes()).toEqual([['run-2', 'failed']]);
    expect(ledger.startOf('run-2')?.record).toEqual(task('t-2'));
  });

  it('an event about anything else: its run keeps nothing', async () => {
    rule('data.webhook.**');
    const triggers = compose();
    tasks('t-3');
    runs('run-3');
    fire('data.webhook.**', otherEvent('t-3'));
    await triggers.dispatcher.drained();
    expect(outcomes()).toEqual([['run-3', 'completed']]);
    expect(ledger.startOf('run-3')).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS n FROM run_record_start').get()).toEqual({ n: 0 });
  });

  it('a task deleted outright while its fire waited: its run keeps nothing; one in the trash keeps its start', async () => {
    rule('data.work.**');
    const triggers = compose();
    tasks('t-9', 't-10');
    expect([work.deleteTask('t-9'), work.deleteTask('t-10', { tombstone: true })]).toEqual([true, true]);
    runs('run-9');
    fire('data.work.**', taskEvent('t-9'));
    await triggers.dispatcher.drained();
    runs('run-10');
    fire('data.work.**', taskEvent('t-10', 'deleted'));
    await triggers.dispatcher.drained();
    expect(outcomes()).toEqual([['run-9', 'completed'], ['run-10', 'completed']]);
    expect([ledger.startOf('run-9'), ledger.startOf('run-10')?.record]).toEqual([undefined, task('t-10')]);
  });

  it('a ledger that cannot keep it, or none, never touches the run', async () => {
    rule('data.work.**');
    const failing = compose({ keepStart: () => { throw new Error('the disk is full'); } });
    runs('run-4');
    fire('data.work.**', taskEvent('t-4'));
    await failing.dispatcher.drained();
    expect(outcomes()).toEqual([['run-4', 'completed']]);
    expect(store.get('t-1')?.last_error ?? null).toBeNull();
    failing.dispatcher.dispose();
    subscriptions = [];
    fires = [];
    const none = compose(undefined);
    runs('run-5');
    fire('data.work.**', taskEvent('t-5'));
    await none.dispatcher.drained();
    expect(outcomes()).toEqual([['run-5', 'completed']]);
  });

  it('a reviewed event the pre-approval clock runs itself: its run keeps the task too; nothing for another event or a task gone', async () => {
    rule('data.work.**');
    const triggers = compose();
    const recovered = (run_id: string) => async (observe: { onRunMinted?: (id: string) => void }) => {
      observe.onRunMinted?.(run_id);
      return okResult as never;
    };
    tasks('t-6', 't-7', 't-8');
    await triggers.settleRecovered('t-1', taskEvent('t-6'), recovered('run-6'));
    // Its rule gone since: the run it started is still the task's.
    await triggers.settleRecovered('t-gone', taskEvent('t-7'), recovered('run-7'));
    await triggers.settleRecovered('t-1', otherEvent('t-8'), recovered('run-8'));
    // A task deleted outright before the clock ran its fire.
    await triggers.settleRecovered('t-1', taskEvent('t-11'), recovered('run-11'));
    expect([ledger.startOf('run-6')?.record, ledger.startOf('run-7')?.record, ledger.startOf('run-8'), ledger.startOf('run-11')])
      .toEqual([task('t-6'), task('t-7'), undefined, undefined]);
    // 9d — each with the rule whose fire it was, a rule gone since too.
    expect([ledger.startOf('run-6')?.trigger_id, ledger.startOf('run-7')?.trigger_id]).toEqual(['t-1', 't-gone']);
  });
});
