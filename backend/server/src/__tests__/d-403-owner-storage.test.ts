/** D-403 slices 1 and 2 (D-403) — what takes space, by kind, and the purge the owner
 *  runs, over the real stores: a Records namespace, the run log with its counter and indexes, the
 *  provenance links and the asset reading history, all in one SQLite database as on a server. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SERVER_RPC_METHODS, RpcError, type RecordsExecutionBinding } from '@recued/contracts';
import { createAuditLogStore, type ActivityEntry, type AuditEntry, type AuditLogStore } from '@recued/storage';
import { createRecordsStore, type RecordsStore } from '../records/store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { ensureAuditIndexes } from '../audit-indexes.js';
import { ensureAuditUsageCounter, readAuditUsageBytes } from '../audit-usage-counter.js';
import { ensureCommitSchema, ensureMemorySchema, getOrCreateRecipeInsight } from '../memory-schema.js';
import { createKeptRuns } from '../storage/kept-runs.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { PAUSE_LOCAL_METHODS } from '../pause-rpc-local-methods.js';
import { PAUSE_REFUSED_METHODS } from '../pause-rpc-gate.js';
import { MCP_RESERVED_RPC_PREFIXES } from '@recued/contracts';
import { createGoalStore } from '../goals/goal-store.js';
import { createImportStore } from '../imports/import-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createOwnerStorage, dayIn, dayStartIn, type OwnerStorage } from '../owner-storage.js';
import { KeepFromError } from '../storage/copies-purge.js';
import { createChatStore } from '../storage/chat-store.js';
import { createConversationsPurge } from '../storage/conversations-purge.js';
import { createVisitsPurge } from '../storage/visits-purge.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { deleteChatSession } from '../chat-handler.js';
import { collectionTableName, createCollectionTable } from '../collections/table.js';
import { createCalendarTable } from '../collections/calendar/calendar-table.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { makeOwnerStorageRpcHandlers } from '../owner-storage-rpc.js';
import type { WsClient } from '../ws-server.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection, type FileOrigin } from '../collections/file/inbound-file-collection.js';
import { createBlobStore, createEncryptedBlobStore } from '../storage/blob-store.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createReceivedFilesPurge } from '../storage/received-files-purge.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createFileUsage, linkFileUses } from '../storage/file-usage.js';
import { ATTACH_FILE_AUTHOR_ID, ATTACHMENT_LINK_ROLE } from '../collections/file/attach-file.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const BODY = { publisher: 'recued-core', pack_slug: 'body-signals' } as const;
const METRICS = 'records:recued-core/body-signals/daily_metric';

const bindingFor = (action: RecordsExecutionBinding['action']): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity: 'daily_metric', owner: BODY, pack_version: 1,
  storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), operation_digest: `body:${action}`,
});

interface World {
  db: Database.Database; records: RecordsStore; auditLog: AuditLogStore; storage: OwnerStorage;
  work: ReturnType<typeof createWorkEntityStore>; setClock(at: number): void;
  saveRow(id: string, at: number): void; run(id: string, at: number, status?: AuditEntry['commit_status']): Promise<void>;
  link(run: string, at: number): void;
  activity(action: string, at: number): Promise<void>;
}

const world = (): World => {
  let clock = NOW;
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const records = createRecordsStore(db, { now: () => clock });
  records.installNamespace({ owner: BODY, version: 1, storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64),
    artifact_digest: 'artifact:body', schema: { decimal_scale: 4, entities: { daily_metric: { kind: 'daily_metric', fields: [
      { key: 'id', slot: 'pk', kind: 'id', required: true }, { key: 'metric', slot: 's1', kind: 'string', required: true },
      { key: 'value', slot: 'n1', kind: 'number', required: true }] } } },
    bindings: { create: bindingFor('create'), delete: bindingFor('delete') } });
  const auditLog = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'audit_entries'), createSQLiteCollection<ActivityEntry>(db, 'audit_activities'));
  ensureAuditIndexes(db);
  ensureAuditUsageCounter(db);
  ensureMemorySchema(db);
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const insight = getOrCreateRecipeInsight(db, { hash: 'h', slug: 'sync-mail', version: 1, flattened: '{}' });
  const storage = createOwnerStorage({ db, records, auditLog, now: () => clock,
    packName: (owner) => (owner.pack_slug === 'body-signals' ? 'Body signals' : null),
    gates: () => [{ surface: 'collection:mail:gmail', used: 5_000 }, { surface: 'shared_store', used: 700 }, { surface: 'vault', used: 90 }] });
  return {
    db, records, auditLog, storage, work, setClock: (at) => { clock = at; },
    saveRow: (id, at) => {
      clock = at;
      records.execute({ binding: bindingFor('create'), args: { id, values: { metric: 'sleep_minutes', value: 420 } }, principal: 'owner' });
    },
    run: (id, at, status = 'succeeded') => auditLog.append({ run_id: id, recipe_id: 'sync-mail', recipe_hash: 'h', started_at: at,
      finished_at: at + 10, duration_ms: 10, commit_status: status, config_snapshot: {}, errors: [], trigger_url: null, trigger_source: null, instance_id: null }),
    link: (run, at) => {
      db.prepare('INSERT INTO links (memory_id, entity_id, recipe_insight_id, kind, ts, origin_actor) VALUES (?,?,?,?,?,?)')
        .run(run, `mail:${run}`, insight, 'execution.action', at, 'system');
    },
    activity: (action, at) => auditLog.logActivity({ activity_id: '', timestamp: at, action: action as ActivityEntry['action'], target: 'x', detail: '' }),
  };
};

describe('D-403 slice 1 — what takes space, by kind', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  it('D-419 — lists the owner\'s goals, never deleted here: a goal goes from its own page, with all it kept', () => {
    const goals = createGoalStore(w.db, createPreapprovalCodec(() => new Uint8Array(32).fill(3), 'Unlock Recued to see your goals.'));
    expect(w.storage.read().kinds.some((kind) => kind.kind === 'goals')).toBe(false);
    goals.save({ goal_id: 'goal_00001', state: 'draft', created_at: NOW, updated_at: NOW, revision: 1, words: 'Sign ten clients', automations: [],
      number: { kind: 'owner', question: 'How many have signed?', answer: 'number', ask_on: [1] }, target: { value: 10, way: 'up' }, target_on: '2027-01-31' },
    null, { at: NOW, lines: [{ kind: 'set', text: 'You set this goal.' }] });
    w.setClock(NOW + 60_001);
    const row = w.storage.read().kinds.find((kind) => kind.kind === 'goals');
    expect(row).toEqual({ kind: 'goals', group: 'yours', label: 'Your goals', items: 1, item_words: 'goals', hold: 'yours' });
  });

  it('D-437 — lists what imports hold while they are under way, with its size', () => {
    const imports = createImportStore(w.db, () => NOW), now = () => w.storage.read().kinds.find((kind) => kind.kind === 'imports');
    expect(now()).toBeUndefined();
    imports.keep(1, [{ entity: 'client', id: 'c-1', body: '{"name":"Zoë"}' }, { entity: 'client', id: 'c-2', body: '{"name":"Bo"}' }]);
    w.setClock(NOW + 60_001);
    expect(now()).toEqual({ kind: 'imports', group: 'activity', label: 'Imports under way', items: 2, item_words: 'records', bytes: 28, hold: 'import' });
  });

  it('lists each kind in the owner\'s words, with its items, size, oldest item and growth over 30 days', async () => {
    w.saveRow('a', NOW - 90 * DAY); w.saveRow('b', NOW - 10 * DAY);
    await w.run('old', NOW - 60 * DAY); await w.run('new', NOW - 2 * DAY);
    w.setClock(NOW);
    const { kinds, database } = w.storage.read();
    const byKind = Object.fromEntries(kinds.map((kind) => [kind.kind, kind]));
    expect(byKind[METRICS]).toMatchObject({ group: 'records', label: 'Body signals · Daily metric', items: 2, item_words: 'rows',
      oldest_at: NOW - 90 * DAY, added_30d: 1, purge: { by: 'saved', export: 'records' } });
    expect(byKind[METRICS]!.bytes).toBe(w.records.getNamespace(BODY)!.quota.payload_bytes);
    expect(byKind.runs).toMatchObject({ label: 'Run history', items: 2, oldest_at: NOW - 60 * DAY, added_30d: 1,
      bytes: readAuditUsageBytes(w.db), purge: { by: 'started', export: 'runs' } });
    expect(byKind.reading_history).toMatchObject({ items: 0, purge: { by: 'taken' } });
    // The copies from their gates: a size, no count, and why they can't go yet. The vault is not data to purge.
    expect(byKind['mail:gmail']).toMatchObject({ group: 'copies', label: 'Mail copies · gmail', bytes: 5_000, hold: 'resyncs' });
    expect(byKind['mail:gmail']!.items).toBeUndefined();
    expect(byKind.shared).toMatchObject({ group: 'yours', bytes: 700, hold: 'yours' });
    expect(byKind.knowledge).toBeUndefined(); // no knowledge store on this database
    expect(byKind.goals).toBeUndefined(); // nor one goal
    expect(kinds.some((kind) => kind.kind === 'vault')).toBe(false);
    // 2026-11-28 — what changed in each record, every pack's: one entry per save, shown and never purged (each
    // record's history, which payments and refunds are checked against). Only its delivery receipts go.
    expect(byKind.records_history).toMatchObject({ group: 'records', label: 'Records change history', items: 2,
      item_words: 'changes', oldest_at: NOW - 90 * DAY, added_30d: 1, hold: 'history' });
    expect(byKind.records_history!.purge).toBeUndefined();
    await expect(w.storage.preview('records_history', NOW - 30 * DAY)).rejects.toMatchObject({ code: 'not_purgeable' });
    // Grouped as the view shows them: records (the kinds, then their history), then activity, assets, the copies,
    // and the owner's own (shared data; slice 5: the records kept so nothing happens twice, which the work
    // store's boot repairs start).
    expect(kinds.map((kind) => kind.group)).toEqual(['records', 'records', 'activity', 'assets', 'copies', 'yours', 'yours']);
    expect(kinds.slice(0, 2).map((kind) => kind.kind)).toEqual([METRICS, 'records_history']);
    expect(byKind.kept_once).toMatchObject({ hold: 'once' });
    expect(database.file_bytes).toBeGreaterThan(0);
    expect(database.free_bytes).toBeGreaterThanOrEqual(0);
  });

  it('reads once a minute: a second read within it is the first', () => {
    w.saveRow('a', NOW - 90 * DAY);
    w.setClock(NOW);
    const first = w.storage.read();
    w.saveRow('b', NOW - 89 * DAY);
    w.setClock(NOW + 30_000);
    expect(w.storage.read()).toBe(first);
    w.setClock(NOW + 61_000);
    expect(w.storage.read().kinds.find((kind) => kind.kind === METRICS)?.items).toBe(2);
  });
});

describe('D-403 slice 2 — deleting a kind\'s items older than a date', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  it('deletes the Records rows saved before the cutoff, as previewed, and records the purge where no prune reaches it', async () => {
    w.saveRow('a', NOW - 90 * DAY); w.saveRow('b', NOW - 80 * DAY); w.saveRow('c', NOW - 10 * DAY);
    w.setClock(NOW);
    const before = NOW - 30 * DAY;
    const preview = await w.storage.preview(METRICS, before);
    expect(preview).toMatchObject({ kind: METRICS, before, items: 2, oldest_at: NOW - 90 * DAY, newest_at: NOW - 80 * DAY });
    expect(w.storage.read().kinds.find((kind) => kind.kind === METRICS)?.items).toBe(3); // a preview deletes nothing
    const result = await w.storage.run(METRICS, before, preview.token);
    expect(result).toMatchObject({ kind: METRICS, deleted: 2, blocked: 0, bytes_freed: preview.bytes });
    expect(['a', 'b', 'c'].map((id) => w.records.ownerGet(BODY, 'daily_metric', id) !== null)).toEqual([false, false, true]);
    // The view shows it at once, not a minute later.
    expect(w.storage.read().kinds.find((kind) => kind.kind === METRICS)?.items).toBe(1);
    const recorded = await w.auditLog.listActivities(10);
    const purge = recorded.find((activity) => activity.action === 'source_data_purged');
    expect(purge).toMatchObject({ target: `storage:${METRICS}` });
    expect(JSON.parse(purge!.detail!)).toMatchObject({ by: 'owner', kind: METRICS, before, deleted: 2, blocked: 0 });
    expect(w.db.prepare(`SELECT json_extract(data, '$.reserve') AS reserve FROM audit_activities
      WHERE json_extract(data, '$.action') = 'source_data_purged'`).get()).toEqual({ reserve: 1 });
  });

  it('takes runs and activities from before the cutoff with each run\'s links, never a reserve row or a run awaiting the owner', async () => {
    await w.run('old', NOW - 60 * DAY); w.link('old', NOW - 60 * DAY);
    await w.run('held', NOW - 60 * DAY, 'awaiting_approval');
    await w.run('new', NOW - 2 * DAY); w.link('new', NOW - 2 * DAY);
    await w.activity('notification_fired', NOW - 60 * DAY);
    await w.activity('audit_retention_prune', NOW - 60 * DAY);
    await w.activity('notification_fired', NOW - 2 * DAY);
    w.setClock(NOW);
    const before = NOW - 30 * DAY;
    const used = readAuditUsageBytes(w.db);
    const preview = await w.storage.preview('runs', before);
    expect(preview).toMatchObject({ items: 1, oldest_at: NOW - 60 * DAY, newest_at: NOW - 60 * DAY });
    const result = await w.storage.run('runs', before, preview.token);
    expect(result).toMatchObject({ deleted: 1, blocked: 0 });
    expect(await w.auditLog.get('old')).toBeNull();
    expect(await w.auditLog.get('held')).not.toBeNull();
    expect(await w.auditLog.get('new')).not.toBeNull();
    expect(w.db.prepare('SELECT memory_id FROM links ORDER BY memory_id').all()).toEqual([{ memory_id: 'new' }]);
    const actions = (w.db.prepare(`SELECT json_extract(data, '$.action') AS action, json_extract(data, '$.timestamp') AS at
      FROM audit_activities ORDER BY at, action`).all() as Array<{ action: string; at: number }>).map((row) => `${row.action}@${String((NOW - row.at) / DAY)}`);
    expect(actions).toEqual(['audit_retention_prune@60', 'notification_fired@2', 'source_data_purged@0']);
    // The counter the run log's gate reads: what went, less the purge's own record.
    expect(result.bytes_freed).toBeGreaterThan(0);
    expect(readAuditUsageBytes(w.db)).toBeLessThan(used);
  });

  it('deletes readings taken before the cutoff; the asset keeps its current reading', async () => {
    const asset = w.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Bulb' }, NOW - 50 * DAY);
    for (const days of [50, 40, 5]) {
      w.work.writeAsset({ id: asset.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
        readings: { watts: { value: days, unit: 'W', as_of: NOW - days * DAY, evidence: [] } } }, NOW - days * DAY);
    }
    w.setClock(NOW);
    expect(w.work.assetReadingHistory(asset.id, 'watts')).toHaveLength(3);
    const preview = await w.storage.preview('reading_history', NOW - 30 * DAY);
    expect(preview).toMatchObject({ items: 2, oldest_at: NOW - 50 * DAY, newest_at: NOW - 40 * DAY });
    return w.storage.run('reading_history', NOW - 30 * DAY, preview.token).then((result) => {
      expect(result).toMatchObject({ deleted: 2, blocked: 0 });
      expect(w.work.assetReadingHistory(asset.id, 'watts').map((reading) => reading.value)).toEqual([5]);
      expect(w.work.readAsset(asset.id)!.readings.watts).toMatchObject({ value: 5 });
    });
  });

  it('binds a run to its preview: the same kind and cutoff, within its minute, and the same count', async () => {
    await w.run('old', NOW - 60 * DAY);
    w.setClock(NOW);
    const before = NOW - 30 * DAY;
    const expired = await w.storage.preview('runs', before);
    w.setClock(NOW + 61_000);
    await expect(w.storage.run('runs', before, expired.token)).rejects.toThrow(/expired/);
    const other = await w.storage.preview('runs', before);
    await expect(w.storage.run('runs', before - DAY, other.token)).rejects.toThrow(/expired/);
    // A token is spent once, whatever happened to it.
    await expect(w.storage.run('runs', before, other.token)).rejects.toThrow(/expired/);
    const moved = await w.storage.preview('runs', before);
    await w.run('older', NOW - 70 * DAY);
    await expect(w.storage.run('runs', before, moved.token)).rejects.toThrow(/changed since the preview \(1, now 2\)/);
    expect(await w.auditLog.get('old')).not.toBeNull();
  });

  it('keeps the last day, and refuses a kind it does not hold or cannot purge yet', async () => {
    w.setClock(NOW);
    await expect(w.storage.preview('runs', NOW - DAY + 1)).rejects.toThrow(/keeps the last day/);
    await expect(w.storage.preview('runs', 0)).rejects.toThrow(/epoch ms/);
    await expect(w.storage.preview('nonsense', NOW - 30 * DAY)).rejects.toThrow(/not a kind this server holds/);
    await expect(w.storage.preview('mail:gmail', NOW - 30 * DAY)).rejects.toThrow(/can't be purged here yet/);
    await expect(w.storage.preview('shared', NOW - 30 * DAY)).rejects.toThrow(/can't be purged here yet/);
  });
});

describe('D-403 — the methods: the owner\'s app only', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());
  const paired = { instance_id: 'owner-phone' } as unknown as WsClient;
  const stranger = {} as unknown as WsClient;

  it('answers a registered paired client, refuses anything else, and maps each refusal to its code', async () => {
    const slice = makeOwnerStorageRpcHandlers({ storage: w.storage })!;
    expect(slice.methods).toEqual(['storage.kinds.read', 'storage.purge.preview', 'storage.purge.run', 'storage.copies.keep_from']);
    await expect(slice.handlers['storage.kinds.read']({} as never, stranger)).rejects.toMatchObject({ code: 'unauthorized' });
    expect((await slice.handlers['storage.kinds.read']({} as never, paired)).kinds.length).toBeGreaterThan(0);
    const refused = async (method: 'storage.purge.preview' | 'storage.purge.run', args: unknown) => {
      try { await slice.handlers[method](args as never, paired); return undefined; } catch (error) { return error instanceof RpcError ? error.code : String(error); }
    };
    expect(await refused('storage.purge.preview', { kind: 'runs' })).toBe('bad_request');
    expect(await refused('storage.purge.preview', { kind: 'runs', before: NOW - 1 })).toBe('bad_request');
    expect(await refused('storage.purge.preview', { kind: 'nonsense', before: NOW - 30 * DAY })).toBe('not_found');
    expect(await refused('storage.purge.run', { kind: 'runs', before: NOW - 30 * DAY })).toBe('bad_request');
    expect(await refused('storage.purge.run', { kind: 'runs', before: NOW - 30 * DAY, token: 'never-issued' })).toBe('conflict');
  });

  it('is a server method, left open by the pause, and out of reach of every AI app', () => {
    for (const method of ['storage.kinds.read', 'storage.purge.preview', 'storage.purge.run']) {
      expect(SERVER_RPC_METHODS, method).toContain(method);
      expect(PAUSE_LOCAL_METHODS.has(method), method).toBe(true);
      expect(MCP_RESERVED_RPC_PREFIXES.some((prefix) => method.startsWith(prefix)), method).toBe(true);
    }
  });

  it('⛔ moving a start date back restarts a sync, so the pause refuses it; no AI app reaches it either', () => {
    expect(SERVER_RPC_METHODS).toContain('storage.copies.keep_from');
    expect(PAUSE_LOCAL_METHODS.has('storage.copies.keep_from')).toBe(false);
    expect(PAUSE_REFUSED_METHODS.has('storage.copies.keep_from')).toBe(true);
    expect(MCP_RESERVED_RPC_PREFIXES.some((prefix) => 'storage.copies.keep_from'.startsWith(prefix))).toBe(true);
  });
});

// D-403 slice 6 (2026-11-27) — which kind is growing: each kind's bytes added in 30 days, the disk's
// room, and the kind that added the most. The owner's copies have no quota of their own now.
describe('D-403 slice 6 — which kind is growing', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  const mailRow = (id: string, at: number, bytes: number) => ({ record_id: id, source_id: `gmail:${id}`, received_at: at,
    modified_at: at, hot_fields: {}, size_bytes: bytes, body_inline: 'x' });

  it('counts each kind\'s bytes added in 30 days, a copy\'s from its own table, and names the kind that added the most', async () => {
    w.saveRow('a', NOW - 90 * DAY); w.saveRow('b', NOW - 10 * DAY);
    await w.run('old', NOW - 60 * DAY); await w.run('new', NOW - 2 * DAY);
    const table = createCollectionTable({ db: w.db, platform: 'mail', slug: 'gmail', ftsTextFor: () => '' } as never);
    table.upsert(mailRow('m1', NOW - 200 * DAY, 4_000) as never);
    table.upsert(mailRow('m2', NOW - 5 * DAY, 900_000) as never);
    table.upsert(mailRow('m3', NOW - 1 * DAY, 100_000) as never);
    w.setClock(NOW);
    const storage = createOwnerStorage({ db: w.db, records: w.records, now: () => NOW,
      gates: () => [{ surface: 'collection:mail:gmail', used: 1_004_000 }],
      disk: () => ({ level: 'low', headroom: 1024 ** 3, free_bytes: 3 * 1024 ** 3, floor_bytes: 2 * 1024 ** 3, measured_at: NOW }) });
    const read = storage.read();
    const byKind = Object.fromEntries(read.kinds.map((kind) => [kind.kind, kind]));
    expect(byKind['mail:gmail']).toMatchObject({ items: 3, item_words: 'messages', oldest_at: NOW - 200 * DAY,
      added_30d: 2, added_bytes_30d: 1_000_000, bytes: 1_004_000, hold: 'resyncs' });
    const rowBytes = w.records.getNamespace(BODY)!.quota.payload_bytes - w.records.ownerCountOlderThan(BODY, 'daily_metric', NOW - 30 * DAY).payload_bytes;
    expect(byKind[METRICS]!.added_bytes_30d).toBe(rowBytes);
    expect(byKind.runs!.added_bytes_30d).toBeGreaterThan(0);
    expect(read.growing).toEqual({ kind: 'mail:gmail', label: 'Mail copies · gmail', added_bytes_30d: 1_000_000 });
    expect(read.disk).toEqual({ level: 'low', free_bytes: 3 * 1024 ** 3, floor_bytes: 2 * 1024 ** 3 });
  });

  it('holds its minute\'s cache unless the disk changes level', () => {
    let room = { level: 'ok' as 'ok' | 'low' | 'full', headroom: 40 * 1024 ** 3, free_bytes: 42 * 1024 ** 3, floor_bytes: 2 * 1024 ** 3, measured_at: NOW };
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, disk: () => room });
    const first = storage.read();
    room = { ...room, free_bytes: 41 * 1024 ** 3 };
    expect(storage.read()).toBe(first); // the same level: the cache holds
    room = { ...room, level: 'full', headroom: 0, free_bytes: 2 * 1024 ** 3 };
    expect(storage.read().disk).toEqual({ level: 'full', free_bytes: 2 * 1024 ** 3, floor_bytes: 2 * 1024 ** 3 });
  });

  it('an unmeasured disk shows no free figure, and no growth names nothing', () => {
    const storage = createOwnerStorage({ db: w.db, now: () => NOW,
      disk: () => ({ level: 'ok', headroom: null, free_bytes: null, floor_bytes: 2 * 1024 ** 3, measured_at: NOW }) });
    const read = storage.read();
    expect(read.disk).toEqual({ level: 'ok', floor_bytes: 2 * 1024 ** 3 });
    expect(read.growing).toBeUndefined();
  });
});

// D-403 slice 4 (2026-11-27) — a mailbox's copies from before a date; the purge moves its sync start
// date ("yes confirm with moving the start date"), which the mailbox's row then shows.
describe('D-403 slice 4 — a mailbox\'s copies', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  const mailRow = (id: string, at: number, bytes: number) => ({ record_id: id, source_id: `gmail:${id}`, received_at: at,
    modified_at: at, hot_fields: {}, size_bytes: bytes, body_inline: 'x' });

  const withMailbox = () => {
    const table = createCollectionTable({ db: w.db, platform: 'mail', slug: 'gmail', ftsTextFor: () => '' } as never);
    table.upsert(mailRow('m1', NOW - 300 * DAY, 4_000) as never);
    table.upsert(mailRow('m2', NOW - 200 * DAY, 6_000) as never);
    table.upsert(mailRow('m3', NOW - 5 * DAY, 1_000) as never);
    const instances = createInstanceStore({ db: w.db });
    instances.upsert({ platform: 'mail', slug: 'gmail', adapter_type: 'gmail', config: {},
      caps: { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' },
      auth_state: 'healthy', last_synced_at: null });
    const purges: Array<{ slug: string; before: number }> = [];
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog,
      gates: () => [{ surface: 'collection:mail:gmail', used: 11_000 }],
      copies: {
        state: (platform, slug) => (platform === 'mail' && slug === 'gmail' ? 'live' : 'not_live'),
        purge: async (_platform, slug, before) => {
          purges.push({ slug, before });
          instances.updateSyncFrom!('mail', slug, before);
          const gone = w.db.prepare(`DELETE FROM ${collectionTableName('mail', slug)} WHERE received_at < ?`).run(before).changes;
          return { deleted: gone, bytes_freed: 10_000 };
        },
      } });
    return { storage, purges };
  };

  it('offers a live mailbox\'s copies by when they were received, and deletes them as previewed', async () => {
    const { storage, purges } = withMailbox();
    const row = storage.read().kinds.find((kind) => kind.kind === 'mail:gmail')!;
    expect(row).toMatchObject({ purge: { by: 'received' }, items: 3, item_words: 'messages' });
    expect(row.hold).toBeUndefined();
    expect(row.kept_from).toBeUndefined();
    const before = NOW - 100 * DAY;
    const preview = await storage.preview('mail:gmail', before);
    expect(preview).toMatchObject({ items: 2, bytes: 10_000, oldest_at: NOW - 300 * DAY, newest_at: NOW - 200 * DAY });
    const result = await storage.run('mail:gmail', before, preview.token);
    expect(result).toMatchObject({ kind: 'mail:gmail', deleted: 2, blocked: 0, bytes_freed: 10_000 });
    expect(purges).toEqual([{ slug: 'gmail', before }]);
    // The row says from when the mailbox keeps its copies now.
    expect(storage.read().kinds.find((kind) => kind.kind === 'mail:gmail')).toMatchObject({ items: 1, kept_from: before });
    const recorded = await w.auditLog.listActivities(10);
    expect(recorded.find((activity) => activity.action === 'source_data_purged')).toMatchObject({ target: 'storage:mail:gmail' });
  });

  it('D-413 slice 3 — a mailbox can move its start date back as far as its year setting: its date, or any for all mail', () => {
    const caps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' } as const;
    const refetchFor = (slug: string, history_from: number | 'all') => {
      const instances = createInstanceStore({ db: w.db });
      instances.upsert({ platform: 'mail', slug, adapter_type: 'gmail', config: { backfill_days: 400, history_from }, caps,
        auth_state: 'healthy', last_synced_at: null });
      instances.updateSyncFrom!('mail', slug, NOW - 100 * DAY);
      const storage = createOwnerStorage({ db: w.db, now: () => NOW, gates: () => [{ surface: `collection:mail:${slug}`, used: 1_000 }],
        copies: { state: () => 'live', purge: async () => ({ deleted: 0, bytes_freed: 0 }), canKeepFrom: () => true,
          keepFrom: async () => { throw new Error('not moved here'); } } });
      return storage.read().kinds.find((kind) => kind.kind === `mail:${slug}`)?.refetch;
    };
    // Its year setting, not the 400 days its window used to count back.
    expect(refetchFor('ten', NOW - 3650 * DAY)).toEqual({ earliest_at: NOW - 3650 * DAY });
    expect(refetchFor('everything', 'all')).toEqual({});
  });

  it('a mailbox kept from a date can move it back: the row says how far, and the move goes through the collection', async () => {
    withMailbox();
    const instances = createInstanceStore({ db: w.db });
    instances.upsert({ platform: 'mail', slug: 'gmail', adapter_type: 'gmail', config: { backfill_days: 400 },
      caps: { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' },
      auth_state: 'healthy', last_synced_at: null });
    instances.updateSyncFrom!('mail', 'gmail', NOW - 100 * DAY);
    const moves: Array<{ slug: string; from: number }> = [];
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, gates: () => [{ surface: 'collection:mail:gmail', used: 11_000 }],
      copies: { state: () => 'live', purge: async () => ({ deleted: 0, bytes_freed: 0 }), canKeepFrom: () => true,
        keepFrom: async (_platform, slug, from) => {
          if (from >= NOW - 100 * DAY) throw new KeepFromError('not_earlier', 'Choose a date before the one the copies are kept from.');
          moves.push({ slug, from }); instances.updateSyncFrom!('mail', slug, from); return { from, until: NOW - 100 * DAY };
        } } });
    expect(storage.read().kinds.find((kind) => kind.kind === 'mail:gmail')).toMatchObject({ kept_from: NOW - 100 * DAY,
      refetch: { earliest_at: NOW - 400 * DAY } });
    expect(await storage.keepFrom('mail:gmail', NOW - 300 * DAY)).toEqual({ kind: 'mail:gmail', from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    expect(moves).toEqual([{ slug: 'gmail', from: NOW - 300 * DAY }]);
    // The view shows the new date at once.
    expect(storage.read().kinds.find((kind) => kind.kind === 'mail:gmail')?.kept_from).toBe(NOW - 300 * DAY);
    await expect(storage.keepFrom('mail:gmail', NOW - 50 * DAY)).rejects.toMatchObject({ code: 'bad_cutoff' });
    await expect(storage.keepFrom('mail:gmail', NOW + DAY)).rejects.toMatchObject({ code: 'bad_cutoff' });
    await expect(storage.keepFrom('runs', NOW - 300 * DAY)).rejects.toMatchObject({ code: 'not_purgeable' });
    // A server that cannot restart its collections offers no move back.
    const without = createOwnerStorage({ db: w.db, now: () => NOW, gates: () => [{ surface: 'collection:mail:gmail', used: 11_000 }],
      copies: { state: () => 'live', purge: async () => ({ deleted: 0, bytes_freed: 0 }) } });
    expect(without.read().kinds.find((kind) => kind.kind === 'mail:gmail')?.refetch).toBeUndefined();
    await expect(without.keepFrom('mail:gmail', NOW - 300 * DAY)).rejects.toMatchObject({ code: 'not_purgeable' });
  });

  it('holds a mailbox that is not live: shown, with why, never purged', async () => {
    const { storage } = withMailbox();
    const offline = createOwnerStorage({ db: w.db, now: () => NOW, gates: () => [{ surface: 'collection:mail:gmail', used: 11_000 }],
      copies: { state: () => 'not_live', purge: async () => { throw new Error('must not run'); } } });
    expect(offline.read().kinds.find((kind) => kind.kind === 'mail:gmail')).toMatchObject({ hold: 'resyncs' });
    await expect(offline.preview('mail:gmail', NOW - 100 * DAY)).rejects.toThrow(/can't be purged here yet/u);
    expect(storage.read().kinds.find((kind) => kind.kind === 'mail:gmail')?.purge).toEqual({ by: 'received' });
  });
});

// D-403 slice 4 (2026-11-27) — a calendar's copies from before a date, by when each event ended. The
// owner: "do the purging calendar and file copies", and for what has no other copy, "Leave them out".
describe("D-403 slice 4 — a calendar's copies", () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  const ended = (source_id: string, daysAgo: number, extra: Record<string, unknown> = {}) => ({
    event: { source_id, ical_uid: `uid-${source_id}`, calendar_id: 'primary', summary: source_id, timezone: 'UTC',
      start_at: NOW - daysAgo * DAY - 3_600_000, end_at: NOW - daysAgo * DAY, is_all_day: false, status: 'confirmed',
      created_at: NOW - 500 * DAY, updated_at: NOW - 500 * DAY, ...extra },
    size_bytes: 1_000, now: NOW - daysAgo * DAY,
  });

  const withCalendars = () => {
    const team = createCalendarTable({ db: w.db, slug: 'team' });
    team.upsert(ended('review', 300) as never);
    team.upsert(ended('weekly-1', 200, { ical_uid: 'uid-weekly', recurring_event_id: 'weekly' }) as never);
    // The only row CalDAV keeps of a rule it cannot expand: it stands for a series still running.
    team.upsert(ended('monthly', 400, { recurrence_rule: 'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1' }) as never);
    team.upsert(ended('lunch', 5) as never);
    createCalendarTable({ db: w.db, slug: 'local' }).upsert(ended('dentist', 300) as never);
    const instances = createInstanceStore({ db: w.db });
    const caps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' } as never;
    instances.upsert({ platform: 'calendar', slug: 'team', adapter_type: 'gcal', config: {}, caps, auth_state: 'healthy', last_synced_at: null });
    instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {}, caps, auth_state: 'healthy', last_synced_at: null });
    const purges: Array<{ platform: string; slug: string; before: number }> = [];
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog,
      gates: () => [{ surface: 'collection:calendar:team', used: 4_000 }, { surface: 'collection:calendar:local', used: 1_000 }],
      copies: {
        state: (platform, slug) => (platform === 'calendar' && slug === 'local' ? 'only_copy' : 'live'),
        purge: async (platform, slug, before) => {
          purges.push({ platform, slug, before });
          instances.updateSyncFrom!(platform, slug, before);
          return { deleted: team.pruneEndedBefore(before).pruned_count, bytes_freed: 2_000 };
        },
      } });
    return { storage, purges };
  };

  it("offers a provider's calendar by when its events ended; Recued's own local calendar holds the only copy", async () => {
    const { storage } = withCalendars();
    const byKind = Object.fromEntries(storage.read().kinds.map((kind) => [kind.kind, kind]));
    expect(byKind['calendar:team']).toMatchObject({ purge: { by: 'ended' }, items: 4, item_words: 'events', oldest_at: NOW - 400 * DAY });
    expect(byKind['calendar:team']!.hold).toBeUndefined();
    expect(byKind['calendar:local']).toMatchObject({ hold: 'only_copy', items: 1 });
    expect(byKind['calendar:local']!.purge).toBeUndefined();
    await expect(storage.preview('calendar:local', NOW - 100 * DAY)).rejects.toThrow(/only copy/u);
  });

  it("a watched folder's copies are its own files, read again by its next scan; received files wait without the check of their uses", () => {
    const storage = createOwnerStorage({ db: w.db, now: () => NOW,
      gates: () => [{ surface: 'collection:file:photos', used: 9_000 }, { surface: 'collection:file:received', used: 7_000 }] });
    const byKind = Object.fromEntries(storage.read().kinds.map((kind) => [kind.kind, kind]));
    expect(byKind['files:photos']).toMatchObject({ hold: 'from_folder', bytes: 9_000 });
    expect(byKind['files:received']).toMatchObject({ hold: 'not_yet', bytes: 7_000 });
  });

  it('previews the events that ended before the date, keeps the row standing for its series, and runs as previewed', async () => {
    const { storage, purges } = withCalendars();
    const before = NOW - 100 * DAY;
    const preview = await storage.preview('calendar:team', before);
    expect(preview).toMatchObject({ items: 2, bytes: 2_000, kept: 1, oldest_at: NOW - 300 * DAY, newest_at: NOW - 200 * DAY });
    const result = await storage.run('calendar:team', before, preview.token);
    expect(result).toMatchObject({ kind: 'calendar:team', deleted: 2, blocked: 0 });
    expect(purges).toEqual([{ platform: 'calendar', slug: 'team', before }]);
    // The row says from when the calendar keeps its copies now.
    expect(storage.read().kinds.find((kind) => kind.kind === 'calendar:team')).toMatchObject({ items: 2, kept_from: before });
  });
});

describe('D-403 slice 4 — received files', () => {
  let w: World;
  let dir: string;
  beforeEach(() => { w = world(); ensureChatSchema(w.db); dir = mkdtempSync(join(tmpdir(), 'd403-storage-files-')); });
  afterEach(() => { w.db.close(); rmSync(dir, { recursive: true, force: true }); });

  const withFiles = () => {
    const bus = createWarehouseEventBus();
    const gate = createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' });
    const files = createInboundFileCollection({ db: w.db, blobs: createEncryptedBlobStore(join(dir, 'cas'), () => new Uint8Array(32).fill(3)),
      slug: 'received', bus, gate, now: () => NOW });
    const used = new Set<string>();
    let unreadable = false;
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog,
      gates: () => [{ surface: 'collection:file:received', used: gate.info().used }],
      receivedFiles: createReceivedFilesPurge({ db: w.db, files: () => files,
        usage: () => ({ usedFileIds: async () => { if (unreadable) throw new Error('Could not check mail drafts'); return new Set(used); } }) }) });
    const ingest = async (origin: FileOrigin, name: string, daysAgo: number) => (await files.ingest({ bytes: Buffer.from(`bytes of ${name}`),
      filename: `${name}.pdf`, mime_type: 'application/pdf', origin, source_id: name, scan_status: 'clean', now: NOW - daysAgo * DAY })).record_id;
    return { storage, files, used, ingest, unreadable: () => { unreadable = true; }, close: () => bus.dispose() };
  };

  it('offers them by when Recued received them; the preview says what goes and what stays, and the run deletes exactly that', async () => {
    const f = withFiles();
    const media = await f.ingest('messenger_media', 'voice-note', 200);
    const used = await f.ingest('mail_attachment', 'invoice', 150);
    f.used.add(used);
    const upload = await f.ingest('webclient_upload', 'passport-scan', 120);
    const recent = await f.ingest('http_download', 'brochure', 5);
    const row = f.storage.read().kinds.find((kind) => kind.kind === 'files:received');
    expect(row).toMatchObject({ purge: { by: 'received' }, items: 4, item_words: 'files', oldest_at: NOW - 200 * DAY });
    expect(row!.hold).toBeUndefined();
    const before = NOW - 100 * DAY;
    const preview = await f.storage.preview('files:received', before);
    expect(preview).toMatchObject({ kind: 'files:received', items: 1, bytes: Buffer.byteLength('bytes of voice-note'),
      oldest_at: NOW - 200 * DAY, newest_at: NOW - 200 * DAY, kept: 1, only_copy: 1 });
    // The preview counts; the files it found stay on the server, for the run.
    expect(preview).not.toHaveProperty('ids');
    const result = await f.storage.run('files:received', before, preview.token);
    expect(result).toMatchObject({ kind: 'files:received', deleted: 1, blocked: 0 });
    expect(f.files.get(media)).toBeNull();
    for (const kept of [used, upload, recent]) expect(f.files.get(kept)).not.toBeNull();
    const recorded = (await w.auditLog.listActivities(10)).find((activity) => activity.action === 'source_data_purged');
    expect(recorded).toMatchObject({ target: 'storage:files:received' });
    expect(JSON.parse(recorded!.detail!)).toMatchObject({ by: 'owner', kind: 'files:received', before, deleted: 1 });
    f.close();
  });

  it('⛔ refuses a run whose files changed since the preview, and a preview whose uses could not all be read', async () => {
    const f = withFiles();
    const first = await f.ingest('messenger_media', 'photo-1', 200);
    await f.ingest('messenger_media', 'photo-2', 200);
    const before = NOW - 100 * DAY;
    const preview = await f.storage.preview('files:received', before);
    expect(preview.items).toBe(2);
    // A dish takes one up after the preview: the run counts again and stops.
    f.used.add(first);
    await expect(f.storage.run('files:received', before, preview.token)).rejects.toThrow(/changed since the preview \(2, now 1\)/u);
    expect(f.files.get(first)).not.toBeNull();
    f.unreadable();
    await expect(f.storage.preview('files:received', before)).rejects.toMatchObject({ code: 'unavailable',
      message: 'Could not check mail drafts, so no file was deleted. Try again in a moment.' });
    const slice = makeOwnerStorageRpcHandlers({ storage: f.storage })!;
    await expect(slice.handlers['storage.purge.preview']({ kind: 'files:received', before } as never, { instance_id: 'owner-phone' } as unknown as WsClient))
      .rejects.toMatchObject({ code: 'unavailable', status: 503 });
    f.close();
  });

  it("⛔ a mailbox's purge takes the attachments only its old messages link to, read before any message goes", async () => {
    const bus = createWarehouseEventBus();
    const gate = createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' });
    const files = createInboundFileCollection({ db: w.db, blobs: createEncryptedBlobStore(join(dir, 'cas'), () => new Uint8Array(32).fill(3)),
      slug: 'received', bus, gate, now: () => NOW });
    const mail = createCollectionTable({ db: w.db, platform: 'mail', slug: 'gmail', ftsTextFor: () => '' } as never);
    for (const [id, days] of [['m1', 300], ['m2', 200], ['m3', 5]] as const) {
      mail.upsert({ record_id: id, source_id: `gmail:${id}`, received_at: NOW - days * DAY, modified_at: NOW, hot_fields: {}, size_bytes: 1_000 } as never);
    }
    const instances = createInstanceStore({ db: w.db });
    instances.upsert({ platform: 'mail', slug: 'gmail', adapter_type: 'gmail', config: {},
      caps: { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' },
      auth_state: 'healthy', last_synced_at: null });
    const attach = async (name: string, ...emails: string[]) => {
      const id = (await files.ingest({ bytes: Buffer.from(`bytes of ${name}`), filename: `${name}.pdf`, mime_type: 'application/pdf',
        origin: 'mail_attachment', source_id: name, scan_status: 'clean', now: NOW - 300 * DAY })).record_id;
      const annotations = createAnnotationStore({ db: w.db, blobs: createBlobStore(join(dir, 'annotation-blobs')), now: () => NOW });
      for (const email of emails) await annotations.link({ from_collection: 'mail', from_id: email, to_collection: 'file', to_id: id,
        role: ATTACHMENT_LINK_ROLE, authored_by_recipe_id: ATTACH_FILE_AUTHOR_ID });
      return id;
    };
    const invoice = await attach('invoice', 'm1');
    const thread = await attach('thread-logo', 'm2', 'm3');
    let unreadable = false;
    const usage = createFileUsage({ sources: [linkFileUses({ db: w.db }), { what: 'mail drafts', kind: 'mail_draft',
      scan: () => { if (unreadable) throw new Error('locked'); return []; } }] });
    const pruned: number[] = [];
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog,
      gates: () => [{ surface: 'collection:mail:gmail', used: 3_000 }],
      copies: {
        state: () => 'live',
        purge: async (_platform, slug, before) => {
          pruned.push(before);
          return { deleted: w.db.prepare(`DELETE FROM ${collectionTableName('mail', slug)} WHERE received_at < ?`).run(before).changes, bytes_freed: 2_000 };
        },
      },
      receivedFiles: createReceivedFilesPurge({ db: w.db, files: () => files, usage: () => usage }) });
    const before = NOW - 100 * DAY;

    // A check that cannot run refuses the purge before any message goes.
    unreadable = true;
    await expect(storage.preview('mail:gmail', before)).rejects.toMatchObject({ code: 'unavailable' });
    unreadable = false;
    const preview = await storage.preview('mail:gmail', before);
    expect(preview).toMatchObject({ items: 2, attachments: { items: 1, bytes: Buffer.byteLength('bytes of invoice'), kept: 1 } });
    expect(preview).not.toHaveProperty('attachmentIds');
    unreadable = true;
    await expect(storage.run('mail:gmail', before, preview.token)).rejects.toMatchObject({ code: 'unavailable' });
    expect(pruned).toEqual([]);
    expect(mail.get('m1')).not.toBeNull();
    unreadable = false;

    const again = await storage.preview('mail:gmail', before);
    const result = await storage.run('mail:gmail', before, again.token);
    expect(result).toMatchObject({ deleted: 2, attachments: { deleted: 1, blocked: 0 } });
    expect(pruned).toEqual([before]);
    expect(files.get(invoice)).toBeNull();
    // The newer message still links the other: it stays.
    expect(files.get(thread)).not.toBeNull();
    const recorded = (await w.auditLog.listActivities(10)).find((activity) => activity.target === 'storage:mail:gmail');
    expect(JSON.parse(recorded!.detail!)).toMatchObject({ deleted: 2, attachments: { deleted: 1 } });
    bus.dispose();
  });
});

// D-403 §7 Q5 (2026-11-27, "take on the still open items") — a Records kind by its own date: a backfill
// saves months of readings on one day, so "saved before" keeps them all.
describe('D-403 — a Records kind by its own date', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());
  const READINGS = { publisher: 'recued-core', pack_slug: 'readings' } as const;
  const KIND = 'records:recued-core/readings/reading';
  const bind = (action: RecordsExecutionBinding['action']): RecordsExecutionBinding => ({
    kind: 'core.records', action, entity: 'reading', owner: READINGS, pack_version: 1,
    storage_schema_hash: 'c'.repeat(64), declaration_hash: 'd'.repeat(64), operation_digest: `readings:${action}`,
  });
  const withReadings = (timeZone = 'UTC') => {
    w.records.installNamespace({ owner: READINGS, version: 1, storage_schema_hash: 'c'.repeat(64), declaration_hash: 'd'.repeat(64),
      artifact_digest: 'artifact:readings', schema: { decimal_scale: 4, entities: { reading: { kind: 'reading', fields: [
        { key: 'id', slot: 'pk', kind: 'id', required: true },
        { key: 'day', slot: 'd1', kind: 'date', required: true, label: 'Day' },
        { key: 'taken_at', slot: 'dt1', kind: 'datetime', required: true },
        { key: 'value', slot: 'n1', kind: 'number', required: true },
        { key: 'noted_on', slot: 'd2', kind: 'date', required: false }] } } },
      bindings: { create: bind('create'), delete: bind('delete') } });
    const save = (id: string, daysAgo: number, savedDaysAgo: number) => {
      w.setClock(NOW - savedDaysAgo * DAY);
      const at = NOW - daysAgo * DAY;
      w.records.execute({ binding: bind('create'), principal: 'owner',
        args: { id, values: { day: dayIn(at, 'UTC'), taken_at: new Date(at).toISOString(), value: daysAgo } } });
    };
    const storage = createOwnerStorage({ db: w.db, records: w.records, auditLog: w.auditLog, now: () => NOW, timeZone: () => timeZone });
    return { storage, save };
  };

  it("offers each date every row has, and deletes by the day each reading was for, not when the backfill saved it", async () => {
    const { storage, save } = withReadings();
    // One backfill two days ago: a year of readings saved on one day.
    save('r-200', 200, 2); save('r-150', 150, 2); save('r-10', 10, 2);
    const row = storage.read().kinds.find((kind) => kind.kind === KIND);
    expect(row?.purge).toEqual({ by: 'saved', export: 'records',
      dates: [{ field: 'day', label: 'Day', kind: 'date' }, { field: 'taken_at', label: 'Taken at', kind: 'datetime' }] });
    const before = NOW - 100 * DAY;
    // By when each row was saved, nothing is older.
    expect((await storage.preview(KIND, before)).items).toBe(0);
    const preview = await storage.preview(KIND, before, 'day');
    expect(preview).toMatchObject({ by: 'day', items: 2, oldest_at: Date.parse(`${dayIn(NOW - 200 * DAY, 'UTC')}T00:00:00Z`),
      newest_at: Date.parse(`${dayIn(NOW - 150 * DAY, 'UTC')}T00:00:00Z`) });
    // A run binds to the date its preview went by.
    await expect(storage.run(KIND, before, preview.token)).rejects.toThrow(/expired/u);
    const again = await storage.preview(KIND, before, 'day');
    expect(await storage.run(KIND, before, again.token, 'day')).toMatchObject({ by: 'day', deleted: 2, blocked: 0 });
    expect(w.records.ownerCountOlderThan(READINGS, 'reading', NOW).rows).toBe(1);
    const recorded = (await w.auditLog.listActivities(10)).find((activity) => activity.target === `storage:${KIND}`);
    expect(JSON.parse(recorded!.detail!)).toMatchObject({ dated_by: 'day', deleted: 2 });
  });

  it('goes by a datetime as the instant it is, and refuses a date not every row has, or a field that is no date', async () => {
    const { storage, save } = withReadings();
    save('r-200', 200, 2); save('r-10', 10, 2);
    const preview = await storage.preview(KIND, NOW - 100 * DAY, 'taken_at');
    expect(preview).toMatchObject({ items: 1, oldest_at: NOW - 200 * DAY, newest_at: NOW - 200 * DAY });
    await expect(storage.preview(KIND, NOW - 100 * DAY, 'noted_on')).rejects.toMatchObject({ code: 'bad_cutoff' });
    await expect(storage.preview(KIND, NOW - 100 * DAY, 'value')).rejects.toMatchObject({ code: 'bad_cutoff' });
    await expect(storage.preview('runs', NOW - 100 * DAY, 'day')).rejects.toMatchObject({ code: 'bad_cutoff' });
  });

  it("⛔ a row saved once the run began stays, and each batch starts after the last row the one before read", () => {
    withReadings();
    const save = (id: string, daysAgo: number, savedAt: number) => {
      w.setClock(savedAt);
      w.records.execute({ binding: bind('create'), principal: 'owner', args: { id, values: { day: dayIn(NOW - daysAgo * DAY, 'UTC'),
        taken_at: new Date(NOW - daysAgo * DAY).toISOString(), value: 1 } } });
    };
    for (const days of [300, 250, 200]) save(`old-${String(days)}`, days, NOW - 5 * DAY);
    save('late', 400, NOW);
    const cutoff = dayIn(NOW - 100 * DAY, 'UTC');
    const first = w.records.ownerDeleteDatedBefore(READINGS, 'reading', 'day', cutoff, NOW - DAY, 1);
    expect(first).toMatchObject({ deleted: 1, last: { value: dayIn(NOW - 300 * DAY, 'UTC'), pk: 'old-300' } });
    // A batch starts strictly after the position it is given: here past the 250-day row, which stays.
    const rest = w.records.ownerDeleteDatedBefore(READINGS, 'reading', 'day', cutoff, NOW - DAY, 10,
      { value: dayIn(NOW - 250 * DAY, 'UTC'), pk: 'old-250' });
    expect(rest).toMatchObject({ deleted: 1, last: { pk: 'old-200' } });
    // The 250-day row, and the one saved after the bound: not one the owner was shown.
    expect(w.records.ownerCountDatedBefore(READINGS, 'reading', 'day', cutoff)).toMatchObject({ rows: 2, oldest: dayIn(NOW - 400 * DAY, 'UTC') });
    expect(() => w.records.ownerCountDatedBefore(READINGS, 'reading', 'day', NOW)).toThrow(/YYYY-MM-DD/u);
    expect(() => w.records.ownerCountDatedBefore(READINGS, 'reading', 'taken_at', cutoff)).toThrow(/epoch ms/u);
  });

  it("a date goes by the owner's calendar day: the day an instant falls on, and when that day starts, in the owner's zone", () => {
    const noonUtc = Date.UTC(2026, 5, 15, 12);
    expect(dayIn(noonUtc, 'UTC')).toBe('2026-06-15');
    expect(dayIn(noonUtc, 'Pacific/Auckland')).toBe('2026-06-16');
    expect(dayIn(noonUtc, 'America/Los_Angeles')).toBe('2026-06-15');
    expect(dayStartIn('2026-06-16', 'Pacific/Auckland')).toBe(Date.UTC(2026, 5, 15, 12));
    // The night clocks change: New York goes to summer time on 2026-03-08 at 02:00.
    expect(dayStartIn('2026-03-08', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 5));
    expect(dayStartIn('2026-03-09', 'America/New_York')).toBe(Date.UTC(2026, 2, 9, 4));
    // Auckland leaves summer time on 2026-04-05 at 03:00: that day starts at +13, its midnight UTC is at +12.
    expect(dayStartIn('2026-04-05', 'Pacific/Auckland')).toBe(Date.UTC(2026, 3, 4, 11));
  });
});

// D-403 slice 5 (2026-11-28, "do slice 5") — conversations last active before a date.
describe('D-403 slice 5 — conversations', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  it('offers them by when each was last active, previews their size, deletes them through the owner\'s delete, and records the purge', async () => {
    ensureChatSchema(w.db);
    const store = createChatStore(w.db);
    const signature = { server_kind: 'recued' as const, version: '1.0.0', instance_id: 'inst' };
    for (const [id, days] of [['trip-planning', 200], ['tax-questions', 150], ['this-week', 3]] as const) {
      store.createSession({ id, title: id, now: NOW - days * DAY });
      await store.appendMessage({ id: `${id}-1`, session_id: id, role: 'user', content: `about ${id}`, ts: NOW - days * DAY, target_server: 'self',
        picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'local', model_id: 'fixture' } });
      w.db.prepare('UPDATE chat_sessions SET last_active_at = ? WHERE session_id = ?').run(NOW - days * DAY, id);
    }
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog,
      conversations: createConversationsPurge({ db: w.db, deleteConversation: () => (id) =>
        deleteChatSession({ store, orchestrator: {} as never, auditLog: w.auditLog }, id, { audit: false }) }) });
    const row = storage.read().kinds.find((kind) => kind.kind === 'conversations');
    expect(row).toMatchObject({ purge: { by: 'active' }, items: 3, item_words: 'conversations', oldest_at: NOW - 200 * DAY });
    expect(row!.hold).toBeUndefined();
    const before = NOW - 100 * DAY;
    const preview = await storage.preview('conversations', before);
    expect(preview).toMatchObject({ items: 2, oldest_at: NOW - 200 * DAY, newest_at: NOW - 150 * DAY });
    expect(preview.bytes).toBeGreaterThan(0);
    expect(await storage.run('conversations', before, preview.token)).toMatchObject({ deleted: 2, blocked: 0, bytes_freed: preview.bytes });
    expect(store.listSessions().map((session) => session.id)).toEqual(['this-week']);
    const recorded = (await w.auditLog.listActivities(10)).find((activity) => activity.action === 'source_data_purged');
    expect(recorded).toMatchObject({ target: 'storage:conversations' });
    // One record of the purge, not one a conversation.
    expect((await w.auditLog.listActivities(10)).filter((activity) => activity.action === 'chat_session_deleted')).toEqual([]);
  });

  it('without the owner\'s delete composed, conversations are shown and held', () => {
    ensureChatSchema(w.db);
    const storage = createOwnerStorage({ db: w.db, now: () => NOW });
    expect(storage.read().kinds.find((kind) => kind.kind === 'conversations')).toMatchObject({ hold: 'not_yet' });
  });
});

// D-403 slice 5 — run history takes each run's commits with it, and a run held for a peer's answer is held.
describe('D-403 slice 5 — a run\'s commits go with it', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  it('requires a new preview when the same number of runs is kept but the protected run changes', async () => {
    const before = NOW - 30 * DAY;
    await w.run('customer-update', before - 1);
    await w.run('routine-sync', before - 2);
    const keeps = createKeptRuns(w.db, () => NOW);
    keeps.change('customer-update', true);
    const first = await w.storage.preview('runs', before);
    expect(first).toMatchObject({ items: 1, kept: 1 });
    keeps.change('routine-sync', true);
    keeps.change('customer-update', false);
    await expect(w.storage.run('runs', before, first.token)).rejects.toMatchObject({ code: 'stale_preview' });
    expect(await w.auditLog.get('customer-update')).not.toBeNull();
    expect(await w.auditLog.get('routine-sync')).not.toBeNull();
    const updated = await w.storage.preview('runs', before);
    expect(await w.storage.run('runs', before, updated.token)).toMatchObject({ deleted: 1, kept: 1 });
    expect(await w.auditLog.get('customer-update')).toBeNull();
    expect(await w.auditLog.get('routine-sync')).not.toBeNull();
  });

  it('the purge counts and takes a run\'s finished commits; one in doubt, a failed run\'s and a run held for a peer stay', async () => {
    createSQLiteCollection(w.db, 'commits');
    ensureCommitSchema(w.db);
    await w.run('done', NOW - 60 * DAY);
    await w.run('broke', NOW - 60 * DAY, 'failed');
    await w.run('asks-peer', NOW - 60 * DAY, 'awaiting_peer' as never);
    const commit = (key: string, request_id: string, status: string) => w.db.prepare('INSERT INTO commits (key, data) VALUES (?, ?)')
      .run(key, JSON.stringify({ commit_id: key, request_id, status, dispatched_at: NOW - 60 * DAY, args: { body: 'x'.repeat(500) } }));
    commit('c-ok', 'done', 'succeeded'); commit('c-doubt', 'done', 'in_doubt'); commit('c-broke', 'broke', 'succeeded'); commit('c-peer', 'asks-peer', 'succeeded');
    w.setClock(NOW);
    const before = NOW - 30 * DAY;
    const preview = await w.storage.preview('runs', before);
    expect(preview.items).toBe(2);
    const commitBytes = (w.db.prepare("SELECT length(data) AS n FROM commits WHERE key = 'c-ok'").get() as { n: number }).n;
    const runOnly = (w.db.prepare(`SELECT coalesce(sum(length(data)),0) AS n FROM audit_entries WHERE key IN ('done', 'broke')`).get() as { n: number }).n;
    expect(preview.bytes).toBeGreaterThanOrEqual(runOnly + commitBytes);
    const result = await w.storage.run('runs', before, preview.token);
    expect(result).toMatchObject({ deleted: 2 });
    expect(await w.auditLog.get('asks-peer')).not.toBeNull();
    expect((w.db.prepare('SELECT key FROM commits ORDER BY key').all() as Array<{ key: string }>).map((r) => r.key)).toEqual(['c-broke', 'c-doubt', 'c-peer']);
  });
});

// D-403 slice 5 — the visits to the public pages, webhook deliveries, form posts, and what keeps things from
// happening twice.
describe('D-403 slice 5 — visits, webhook deliveries, form posts, records kept once', () => {
  let w: World;
  beforeEach(() => { w = world(); });
  afterEach(() => w.db.close());

  const visit = (id: string, daysAgo: number) => w.db.prepare(`INSERT INTO public_endpoint_access_log
    (id, endpoint_id, accessed_at, action_taken, outcome, url_path_redacted) VALUES (?, 'ep-1', ?, 'page_view', 'served', '/p/x')`)
    .run(id, NOW - daysAgo * DAY);

  it('takes visits by when each came, through its own index; ⛔ the last 7 days always stay', async () => {
    ensureReceptionSchema(w.db);
    visit('v-100', 100); visit('v-50', 50); visit('v-3', 3);
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog, visits: createVisitsPurge(w.db) });
    expect(storage.read().kinds.find((kind) => kind.kind === 'page_visits')).toMatchObject({ purge: { by: 'visited' }, items: 3,
      item_words: 'visits', oldest_at: NOW - 100 * DAY, added_30d: 1 });
    await expect(storage.preview('page_visits', NOW - 5 * DAY)).rejects.toMatchObject({ code: 'bad_cutoff' });
    const preview = await storage.preview('page_visits', NOW - 30 * DAY);
    expect(preview).toMatchObject({ items: 2, oldest_at: NOW - 100 * DAY, newest_at: NOW - 50 * DAY });
    expect(preview.bytes).toBeGreaterThan(0);
    expect(await storage.run('page_visits', NOW - 30 * DAY, preview.token)).toMatchObject({ deleted: 2, blocked: 0 });
    expect((w.db.prepare('SELECT id FROM public_endpoint_access_log').all() as Array<{ id: string }>).map((r) => r.id)).toEqual(['v-3']);
    const plan = (w.db.prepare('EXPLAIN QUERY PLAN SELECT count(*) FROM public_endpoint_access_log WHERE accessed_at < ?').all(NOW) as Array<{ detail: string }>)
      .map((row) => row.detail).join(' ');
    expect(plan).toMatch(/idx_access_accessed_at/u);
  });

  it('webhook deliveries are offered when their store can take them, and the purge goes through it', async () => {
    w.db.exec(`CREATE TABLE webhook_accepted_deliveries (delivery_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL)`);
    w.db.prepare('INSERT INTO webhook_accepted_deliveries VALUES (?, ?)').run('d1', NOW - 90 * DAY);
    const calls: Array<[string, number, number]> = [];
    const store = {
      countReceivedBefore: (before: number, at = NOW) => { calls.push(['count', before, at]); return { deliveries: 1, bytes: 512, oldest: NOW - 90 * DAY, newest: NOW - 90 * DAY, kept: 2 }; },
      pruneReceivedBefore: (before: number, at = NOW) => { calls.push(['prune', before, at]); return { payloads_deleted: 1, outbox_rows_deleted: 1, events_deleted: 1, deliveries_deleted: 1, rejected_summaries_deleted: 0 }; },
    };
    const storage = createOwnerStorage({ db: w.db, now: () => NOW, auditLog: w.auditLog, webhooks: () => store });
    expect(storage.read().kinds.find((kind) => kind.kind === 'webhook_deliveries')).toMatchObject({ purge: { by: 'received' }, items: 1, item_words: 'deliveries' });
    const preview = await storage.preview('webhook_deliveries', NOW - 30 * DAY);
    expect(preview).toMatchObject({ items: 1, bytes: 512, kept: 2 });
    expect(await storage.run('webhook_deliveries', NOW - 30 * DAY, preview.token)).toMatchObject({ deleted: 1, bytes_freed: 512 });
    // The store decides what it can take, at the server's own time.
    expect(calls).toEqual([['count', NOW - 30 * DAY, NOW], ['count', NOW - 30 * DAY, NOW], ['prune', NOW - 30 * DAY, NOW]]);
    // Without a store that can take them, they are shown and held.
    const without = createOwnerStorage({ db: w.db, now: () => NOW });
    expect(without.read().kinds.find((kind) => kind.kind === 'webhook_deliveries')).toMatchObject({ hold: 'not_yet' });
  });

  it('form posts are shown and held; the records that keep things from happening twice are shown, never purged', async () => {
    ensureReceptionSchema(w.db);
    w.db.prepare(`INSERT INTO reception_form_submission (submission_id, endpoint_id, submitted_at, submission_blob_encrypted, schema_version, processing_outcome)
      VALUES ('s1', 'ep-1', ?, x'00', 1, 'processed')`).run(NOW - 40 * DAY);
    // The work store's boot repairs are kept once already; two mail sends claimed once join them.
    const before = (w.db.prepare('SELECT count(*) AS n FROM data_repairs').get() as { n: number }).n;
    w.db.exec(`CREATE TABLE mail_send_claims (id TEXT PRIMARY KEY); INSERT INTO mail_send_claims VALUES ('a'), ('b');`);
    const storage = createOwnerStorage({ db: w.db, now: () => NOW });
    const byKind = Object.fromEntries(storage.read().kinds.map((kind) => [kind.kind, kind]));
    expect(byKind['form_posts']).toMatchObject({ hold: 'visitor_record', items: 1, item_words: 'posts' });
    expect(byKind['form_posts']!.purge).toBeUndefined();
    expect(byKind['kept_once']).toMatchObject({ hold: 'once', items: before + 2, group: 'yours' });
    await expect(storage.preview('kept_once', NOW - 30 * DAY)).rejects.toMatchObject({ code: 'not_purgeable' });
    await expect(storage.preview('form_posts', NOW - 30 * DAY)).rejects.toMatchObject({ code: 'not_purgeable' });
  });
});
