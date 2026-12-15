import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import {
  composePlatformRecordTargetId,
  composeVendorEntityScope,
  isReservedLocalRpc,
  parseRehearsalDocument,
  type AutomationTraceStart,
  type ConnectionRow,
} from '@recued/contracts';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';
import { createEventTriggerDispatcher, type TriggerDispatchRuntime } from '../triggers/dispatcher.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { createAutomationTrace } from '../triggers/trace.js';
import { createCrmRecordMirrorStore, ensureCrmRecordMirrorSchema } from '../storage/crm-record-mirror-store.js';
import { selectTriggerEvent } from '../automation-start-decisions.js';

const scope = composeVendorEntityScope('hubspot', 'deal');
const deal = composePlatformRecordTargetId('hubspot', 'deal', 'business', '123');
const other = composePlatformRecordTargetId('hubspot', 'deal', 'business-west', '123');
const trigger_id = 'trace-rule';
const owner = 'paired-owner';
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  vi.useRealTimers();
});

const fixture = (runRecipe: TriggerDispatchRuntime['runRecipe']) => {
  const db = new Database(':memory:');
  cleanup.push(() => db.close());
  ensureCrmRecordMirrorSchema(db);
  const mirror = createCrmRecordMirrorStore(db);
  for (const target_id of [deal, other]) {
    mirror.upsert({ scope, target_id, now: 1, meta: { name: 'Acme renewal', snapshot_at: 1, snapshot_hash: 'same' } });
  }
  const connection = (name: string): ConnectionRow => ({
    pk: `api:${name}`, kind: 'api', name, config_json: '{"vendor":"hubspot"}',
    display_name: name, auth_ciphertext: '', enrolled_at: 1, updated_at: 1,
  });
  const rows = [connection('business-west'), connection('business')];
  const bus = createWarehouseEventBus();
  const triggers = createEventTriggersStore(db);
  const rule = triggers.create({
    trigger_id, recipe_id: 'deal-qualified', publisher_id: 'local',
    pattern: 'data.connection.api.hubspot.deal.business.deal.updated',
    fields: ['stage'], filter: { 'record.stage': 'qualified' }, enabled: true, created_at: 1,
  });
  let paused = false;
  const traces = createAutomationTrace({
    bus, triggers, mirror, sourceReady: () => true, isPaused: () => paused,
    connections: { list: () => rows, get: (_kind, name) => rows.find(row => row.name === name) ?? null },
  });
  const dispatcher = createEventTriggerDispatcher({ bus, store: triggers, trace: traces,
    runtime: { runRecipe }, isPaused: () => paused });
  dispatcher.rebuild();
  cleanup.push(() => {
    const view = traces.get(owner, trigger_id);
    if (view) traces.clear(owner, trigger_id, view.id);
    dispatcher.dispose();
    bus.dispose();
  });
  const emit = (value: Partial<WarehouseEvent> = {}) => bus.emit({
    platform: scope, slug: 'business', entity_type: 'deal', event_kind: 'updated',
    record_id: deal, at: Date.now(), record: { stage: 'qualified', amount: 250 },
    prev: { stage: 'lead', amount: 250 }, changed_fields: ['stage'], ...value,
  });
  return { traces, dispatcher, triggers, rule, emit,
    pause() { paused = true; dispatcher.dispose(); },
    start(request_id: string, window?: AutomationTraceStart['window']) {
      return traces.start(owner, { trigger_id, deal_id: deal, request_id, ...(window === undefined ? {} : { window }) });
    },
    view() { return traces.get(owner, trigger_id); },
  };
};

it('explains actual rule decisions for a chosen deal and links a qualifying run at its start', async () => {
  let release!: () => void;
  const pendingRun = new Promise<void>(resolve => { release = resolve; });
  const run = vi.fn<TriggerDispatchRuntime['runRecipe']>(async request => {
    request.beforeRunStart?.('run-for-acme');
    await pendingRun;
    return { run_id: 'run-for-acme' };
  });
  const f = fixture(run);
  try {
    expect(f.traces.search(trigger_id, 'acme').deals).toEqual([{ id: deal, title: 'Acme renewal', source: 'business' }]);
    expect(() => f.traces.start(owner, { trigger_id, deal_id: other, request_id: 'wrong-source' })).toThrow('synced deal');
    f.start('amount-change');
    f.dispatcher.rebuild(); // Exercise the passive listener running before the rebuilt rule.
    f.emit({ slug: 'business-west', record_id: other });
    expect(f.view()?.decision).toEqual({ state: 'waiting' });
    f.emit({ record: { stage: 'lead', amount: 250 }, prev: { stage: 'lead', amount: 200 }, changed_fields: ['amount'] });
    await Promise.resolve();
    const amount = f.view()!;
    expect(amount.decision).toEqual({ state: 'skipped', reason: 'changed_fields', fields: ['stage'] });
    expect(amount.event?.changed_fields).toEqual(['amount']);
    expect(run).not.toHaveBeenCalled();
    expect(f.traces.get('another-device', trigger_id)).toBeNull();
    expect(f.start('amount-change')).toEqual(amount); // Lost start reply recovers the original trace.
    const rehearsal = parseRehearsalDocument({ title: 'Deal routing', candidate: {
      kind: 'trigger', enabled: true, pattern: f.rule.pattern, fields: f.rule.fields, filter: f.rule.filter, watch_interval_ms: null,
    }, cases: [amount.scenario] });
    expect(rehearsal.cases[0]).toMatchObject({ expected: 'skip', input: { event: {
      record_id: deal, record: { stage: 'lead', amount: 250 }, prev: { stage: 'lead', amount: 200 }, changed_fields: ['amount'],
    } } });
    const input = rehearsal.cases[0]!.input;
    if (input.kind !== 'event') throw new Error('Expected an event scenario');
    expect(selectTriggerEvent({ ...f.rule, fields: ['amount'], filter: undefined }, input.event as WarehouseEvent)).toBe(true);

    f.start('other-stage');
    f.emit({ record: { stage: 'lost', amount: 250 } });
    expect(f.view()?.decision).toEqual({ state: 'skipped', reason: 'payload_filter', field: 'record.stage' });
    f.start('qualified-stage');
    f.emit({ record_id: '123' });
    expect(f.view()?.decision).toEqual({ state: 'started', run_id: 'run-for-acme' });
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    release();
    await f.dispatcher.drained();
  }
});

it('distinguishes a visible change during a pause from an observation window with no matching event', async () => {
  vi.useFakeTimers();
  const run = vi.fn<TriggerDispatchRuntime['runRecipe']>(async () => ({}));
  const f = fixture(run);
  f.pause();
  f.start('while-paused', '8h');
  f.emit();
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(f.view()?.decision).toEqual({ state: 'skipped', reason: 'paused' });
  const waiting = f.start('unseen', '8h');
  expect(waiting.observe_until - Date.now()).toBe(8 * 60 * 60_000);
  f.emit({ record_id: 'unrelated' });
  await vi.advanceTimersByTimeAsync(waiting.observe_until - Date.now());
  expect(f.view()).toMatchObject({ decision: { state: 'expired' } });
  expect(f.view()?.event).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
  expect(isReservedLocalRpc('automation.trace.get')).toBe(true);
});

it('keeps a captured change distinct from the run of a coalesced queue entry', async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let starts = 0;
  const f = fixture(async request => {
    starts++;
    request.beforeRunStart?.(`run-${starts}`);
    if (starts === 1) await hold;
    return { run_id: `run-${starts}` };
  });
  try {
    f.emit({ at: 1 });
    f.start('queued-change');
    f.emit({ at: 2 });
    expect(f.view()?.decision).toEqual({ state: 'queued' });
    f.emit({ at: 3 });
    expect(f.view()).toMatchObject({ event: { at: 2 }, decision: { state: 'skipped', reason: 'coalesced' } });
  } finally {
    release();
    await f.dispatcher.drained();
  }
  expect(starts).toBe(2);
  expect(f.view()?.decision).toEqual({ state: 'skipped', reason: 'coalesced' });
});
