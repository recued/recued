import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import {
  composePlatformRecordTargetId, composeVendorEntityScope, isReservedLocalRpc, type ConnectionRow,
} from '@recued/contracts';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';
import { createCrmRecordMirrorStore, ensureCrmRecordMirrorSchema } from '../storage/crm-record-mirror-store.js';
import { createDealTriggerPauses } from '../triggers/deal-pauses.js';
import { createEventTriggerDispatcher, type TriggerDispatchRuntime } from '../triggers/dispatcher.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { createAutomationTrace } from '../triggers/trace.js';

const platform = composeVendorEntityScope('hubspot', 'deal');
const deal = composePlatformRecordTargetId('hubspot', 'deal', 'business', '123');
const trigger_id = 'follow-up';
const owner = 'paired-owner';
const source = (name: string): ConnectionRow => ({
  pk: `api:${name}`, kind: 'api', name, display_name: name, config_json: '{"vendor":"hubspot"}',
  auth_ciphertext: '', enrolled_at: 100, updated_at: 100,
});
const boot = (path: string, now: () => number, runRecipe: TriggerDispatchRuntime['runRecipe']) => {
  const db = new Database(path);
  const bus = createWarehouseEventBus();
  const triggers = createEventTriggersStore(db);
  if (!triggers.get(trigger_id)) triggers.create({
    trigger_id, recipe_id: 'renewal', publisher_id: 'local', pattern: 'data.connection.api.hubspot.deal.*.deal.updated',
    enabled: true, created_at: now(), fields: ['stage'],
  });
  ensureCrmRecordMirrorSchema(db);
  const mirror = createCrmRecordMirrorStore(db);
  if (!mirror.list(platform, { target_id: deal, limit: 1 }).length) mirror.upsert({
    scope: platform, target_id: deal, now: now(), meta: { name: 'Acme renewal', snapshot_at: now(), snapshot_hash: 'fixture' },
  });
  const connections = [source('business'), source('business-west')];
  const isDealPaused = (id: string, event: WarehouseEvent) => pauses.blocks(id, event);
  const traces = createAutomationTrace({
    bus, triggers, mirror, now, isDealPaused, sourceReady: () => true, isPaused: () => false,
    connections: { list: () => connections, get: (_kind, name) => connections.find(row => row.name === name) ?? null },
  });
  const pauses = createDealTriggerPauses(db, triggers, traces, now);
  const dispatcher = createEventTriggerDispatcher({ bus, store: triggers, runtime: { runRecipe },
    trace: traces, isDealPaused, now });
  dispatcher.rebuild();
  return {
    connections, pauses, traces, dispatcher, triggers,
    emit(input: Partial<WarehouseEvent> = {}) {
      bus.emit({ platform, slug: 'business', entity_type: 'deal', event_kind: 'updated', at: now(),
        record_id: deal, record: { stage: 'qualified' }, changed_fields: ['stage'], ...input });
    },
    close() {
      const trace = traces.get(owner, trigger_id);
      if (trace) traces.clear(owner, trigger_id, trace.id);
      dispatcher.dispose();
      bus.dispose();
      db.close();
    },
  };
};

it('keeps a rule and deal pause across SQLite reopen and accepts the next fresh change after expiry', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'deal-pause-test-'));
  const path = join(folder, 'realm.sqlite');
  let time = 1000;
  const run = vi.fn<TriggerDispatchRuntime['runRecipe']>();
  let realm = boot(path, () => time, run);
  try {
    const request = { trigger_id, deal_id: deal, request_id: 'pause-acme', resume_at: 2000 };
    expect(realm.pauses.start(request).pauses[0]?.deal.title).toBe('Acme renewal');
    realm.close();
    realm = boot(path, () => time, run);
    expect(realm.pauses.list(trigger_id).pauses).toHaveLength(1);
    expect(realm.triggers.get(trigger_id)?.enabled).toBe(true);
    time = 1500;
    realm.traces.start(owner, { trigger_id, deal_id: deal, request_id: 'trace-pause' });
    realm.emit({ record_id: '123' });
    realm.emit({ record_id: 'other-deal' });
    realm.emit({ slug: 'business-west', record_id: '123' });
    await realm.dispatcher.drained();
    expect(run).toHaveBeenCalledTimes(2);
    expect(realm.traces.get(owner, trigger_id)?.decision).toEqual({ state: 'skipped', reason: 'deal_paused' });
    expect(realm.triggers.get(trigger_id)?.last_error).toBeNull();
    time = 2000;
    expect(realm.pauses.list(trigger_id).pauses).toEqual([]);
    realm.emit({ at: 1500 });
    realm.emit();
    await realm.dispatcher.drained();
    expect(run).toHaveBeenCalledTimes(3);
    realm.pauses.start({ ...request, request_id: 'pause-before-replacement', resume_at: 3000 });
    realm.connections[0]!.enrolled_at = 2100;
    time = 2200;
    realm.emit();
    await realm.dispatcher.drained();
    expect(realm.pauses.list(trigger_id).pauses).toEqual([]);
    expect(run).toHaveBeenCalledTimes(4);
    expect(isReservedLocalRpc('automation.deal_pauses.start')).toBe(true);
  } finally {
    realm.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it('skips a queued deal change after pausing and keeps Resume now idempotent', async () => {
  let time = 1000;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const run = vi.fn<TriggerDispatchRuntime['runRecipe']>().mockImplementationOnce(async () => gate);
  const realm = boot(':memory:', () => time, run);
  try {
    realm.emit();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    time = 1100;
    realm.traces.start(owner, { trigger_id, deal_id: deal, request_id: 'trace-queued' });
    realm.emit();
    expect(realm.traces.get(owner, trigger_id)?.decision.state).toBe('queued');
    const request = { trigger_id, deal_id: deal, request_id: 'pause-acme', resume_at: 3000 };
    realm.pauses.start(request);
    release();
    await realm.dispatcher.drained();
    expect(run).toHaveBeenCalledTimes(1);
    expect(realm.traces.get(owner, trigger_id)?.decision).toEqual({ state: 'skipped', reason: 'deal_paused' });

    time = 1500;
    expect(realm.pauses.resume(trigger_id, request.request_id).pauses).toEqual([]);
    expect(realm.pauses.start(request).pauses).toEqual([]);
    realm.emit({ at: 1150 });
    realm.emit();
    await realm.dispatcher.drained();
    expect(run).toHaveBeenCalledTimes(2);
  } finally {
    release();
    await realm.dispatcher.drained();
    realm.close();
  }
});
