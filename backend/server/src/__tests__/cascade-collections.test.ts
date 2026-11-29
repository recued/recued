import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import {
  createRuntimeConfigStore,
  runtimeDefaults,
} from '@recued/config';
import {
  createAuditLogStore,
  type AuditEntry,
  type ActivityEntry,
  type AuditLogStore,
} from '@recued/storage';
import type {
  CollectionHealth,
  CollectionPlatform,
  CollectionRecord,
  CollectionSearchMatch,
} from '@recued/contracts';
import type { DiskRoom, StorageGate } from '@recued/storage-gate';

import { createSQLiteCollection } from '../sqlite-collection.js';
import { createGateRegistry, type GateRegistry } from '../storage-gates.js';
import { createPressureStateStore, type PressureStateStore } from '../pressure-state.js';
import {
  createEvictionCascade,
  DEFAULT_CASCADE_CONFIG,
  type EvictionCascade,
} from '../eviction-cascade.js';
import {
  createCollectionRegistry,
  type CollectionRegistry,
} from '../collections/registry.js';
import type {
  Collection,
  CollectionPruneResult,
  CollectionSyncAdapter,
} from '../collections/types.js';

const mkConfig = () => createRuntimeConfigStore(runtimeDefaults());

let db: Database.Database;
let registry: GateRegistry;
let auditLog: AuditLogStore;
let collectionRegistry: CollectionRegistry;
let pressureState: PressureStateStore;
let cascade: EvictionCascade;

beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS server_vault (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account_store (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shared_store (key TEXT PRIMARY KEY, value_inline TEXT, blob_hash TEXT, size_bytes INTEGER NOT NULL, author_id TEXT NOT NULL, recipe_id TEXT, written_at INTEGER NOT NULL, last_read_at INTEGER);
    CREATE TABLE IF NOT EXISTS cache_entries (key TEXT PRIMARY KEY, inline_value TEXT, blob_hash TEXT, expires_at INTEGER NOT NULL, recipe_id TEXT NOT NULL, ingredient_slug TEXT NOT NULL, size_bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, last_accessed_at INTEGER NOT NULL, category TEXT, risk_tier TEXT);
    CREATE TABLE IF NOT EXISTS schedules (schedule_id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL, data TEXT NOT NULL);
  `);
  auditLog = createAuditLogStore(
    createSQLiteCollection<AuditEntry>(db, 'audit_entries'),
    createSQLiteCollection<ActivityEntry>(db, 'audit_activities'),
  );
  registry = createGateRegistry({
    config: mkConfig(),
    initialUsage: {
      vault: 0, account_store: 0, shared_store: 0,
      cache: 0, audit: 0, schedules: 0,
    },
  });
  collectionRegistry = createCollectionRegistry();
  pressureState = createPressureStateStore(db);
  cascade = createEvictionCascade({
    registry,
    state: pressureState,
    auditLog,
    config: () => DEFAULT_CASCADE_CONFIG,
  });
});

afterEach(async () => {
  await cascade.close();
  db.close();
});

// ────────────────────────────────────────────────────────────────
// Stub collection
// ────────────────────────────────────────────────────────────────

interface StubOverrides {
  runRetention?: () => Promise<CollectionPruneResult>;
}

const stubCollection = (
  platform: CollectionPlatform,
  slug: string,
  overrides: StubOverrides = {},
): Collection => {
  const sync: CollectionSyncAdapter = { start: async () => {}, stop: async () => {} };
  const health: CollectionHealth = {
    platform, slug,
    last_indexed_at: 0, pending_queue_size: 0, error_count_24h: 0,
    state: 'idle',
  };
  return {
    platform, slug,
    gate: {} as StorageGate,
    sync,
    upsert: () => {},
    delete: () => true,
    get: () => null,
    list: () => [] as CollectionRecord[],
    search: () => [] as CollectionSearchMatch[],
    health: () => health,
    runRetention: overrides.runRetention ?? (async () => ({
      pruned_count: 0, bytes_freed: 0, blob_hashes_freed: [], duration_ms: 0,
    })),
    close: async () => {},
  };
};

// ────────────────────────────────────────────────────────────────
// GateRegistry dynamic surfaces
// ────────────────────────────────────────────────────────────────

describe('GateRegistry — dynamic gates', () => {
  it('register creates a gate and primes initialUsage', () => {
    const gate = registry.register('collection:mail:work', {
      quota: 1000, reservePct: 1, initialUsage: 400,
    });
    expect(gate.info().surface).toBe('collection:mail:work');
    expect(gate.info().used).toBe(400);
    expect(gate.info().quota).toBe(1000);
    expect(registry.get('collection:mail:work')).toBe(gate);
  });

  it('all() includes static + dynamic gates in order', () => {
    registry.register('collection:mail:work', { quota: 100, reservePct: 1, initialUsage: 0 });
    registry.register('collection:file:downloads', { quota: 100, reservePct: 1, initialUsage: 0 });
    const names = registry.all().map((g) => g.info().surface);
    // Static surfaces come first, in the GATED_SURFACES order.
    expect(names.slice(0, 6)).toEqual([
      'vault', 'account_store', 'shared_store', 'cache', 'audit', 'schedules',
    ]);
    expect(names.slice(6)).toEqual([
      'collection:mail:work', 'collection:file:downloads',
    ]);
  });

  it('rejects duplicate registration', () => {
    registry.register('collection:mail:work', { quota: 100, reservePct: 1, initialUsage: 0 });
    expect(() =>
      registry.register('collection:mail:work', { quota: 100, reservePct: 1, initialUsage: 0 }),
    ).toThrow(/duplicate surface name/);
  });

  it('rejects collision with a static surface', () => {
    expect(() =>
      registry.register('vault', { quota: 100, reservePct: 1, initialUsage: 0 }),
    ).toThrow(/duplicate surface name/);
  });

  it('unregister removes dynamic gates only', () => {
    registry.register('collection:mail:work', { quota: 100, reservePct: 1, initialUsage: 0 });
    expect(registry.unregister('collection:mail:work')).toBe(true);
    expect(registry.get('collection:mail:work')).toBeUndefined();
    // Second unregister is a no-op on the same name.
    expect(registry.unregister('collection:mail:work')).toBe(false);
    // Static surfaces can't be unregistered.
    expect(registry.unregister('vault')).toBe(false);
    expect(registry.get('vault')).toBeDefined();
  });

  it('onGateRegistered fires once per register call', () => {
    const seen: string[] = [];
    const unsub = registry.onGateRegistered((_gate, name) => { seen.push(name); });
    registry.register('collection:mail:work', { quota: 100, reservePct: 1, initialUsage: 0 });
    registry.register('collection:file:downloads', { quota: 100, reservePct: 1, initialUsage: 0 });
    unsub();
    registry.register('collection:mail:archive', { quota: 100, reservePct: 1, initialUsage: 0 });
    expect(seen).toEqual(['collection:mail:work', 'collection:file:downloads']);
  });

  // D-403 — the owner's mail and calendar copies have no quota of their own (2026-11-27).
  it('a disk-limited surface takes the disk\'s room as its limit, and moves when the disk does', () => {
    let room: DiskRoom = { headroom: 4_000, level: 'ok' };
    const diskRegistry = createGateRegistry({
      config: mkConfig(),
      initialUsage: { vault: 0, account_store: 0, shared_store: 0, cache: 0, audit: 0, schedules: 0 },
      diskRoom: () => room,
    });
    const gate = diskRegistry.register('collection:mail:work', { limit: 'disk', initialUsage: 400 });
    expect(gate.info()).toMatchObject({ limit: 'disk', used: 400, quota: 4_400, state: 'running' });
    const seen: string[] = [];
    gate.onStateChange((event) => { seen.push(`${event.previous}->${event.next}`); });
    // The disk filled from elsewhere: nothing wrote to this surface, the refresh still moves it.
    room = { headroom: 0, level: 'full' };
    diskRegistry.refreshDiskGates();
    expect(seen).toEqual(['running->writes_blocked']);
    // A quota surface beside it is not touched by the disk.
    const files = diskRegistry.register('collection:file:downloads', { quota: 100_000_000, reservePct: 1, initialUsage: 0 });
    diskRegistry.refreshDiskGates();
    expect(files.info()).toMatchObject({ state: 'running', quota: 100_000_000 });
    expect(files.info().limit).toBeUndefined();
  });

  it('with no disk wired, a disk-limited surface is open: unmeasured, never full', () => {
    const gate = registry.register('collection:calendar:home', { limit: 'disk', initialUsage: 10 });
    expect(gate.info()).toMatchObject({ limit: 'disk', quota: 0, state: 'running' });
    expect(gate.canWrite(1_000_000_000).ok).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────
// Eviction cascade — collection surfaces
// ────────────────────────────────────────────────────────────────

describe('EvictionCascade — collection:file:*', () => {
  it('returns not_evictable for file collections', async () => {
    registry.register('collection:file:downloads', {
      quota: 100, reservePct: 1, initialUsage: 50,
    });
    collectionRegistry.register(stubCollection('file', 'downloads'));
    const res = await cascade.reclaim('collection:file:downloads');
    expect(res.ran).toBe(false);
    expect(res.reason_if_skipped).toBe('not_evictable');
  });
});

// D-403 ruling 1, "manual for owner to take action": until 2026-11-27 a mailbox past 80% of a
// fixed 512 MB had its old mail deleted here, on its own. Now the owner deletes copies in Storage.
describe('EvictionCascade — the owner\'s copies are never reclaimed', () => {
  it('⛔ never runs a mailbox\'s retention: not under pressure, not on a manual reclaim', async () => {
    const gate = registry.register('collection:mail:work', { quota: 100 * 1024 * 1024, reservePct: 10, initialUsage: 0 });
    let retentionCalls = 0;
    collectionRegistry.register(stubCollection('mail', 'work', {
      runRetention: async () => { retentionCalls++; return { pruned_count: 3, bytes_freed: 600, blob_hashes_freed: [], duration_ms: 1 }; },
    }));
    gate.setUsed(85 * 1024 * 1024);
    expect(gate.info().state).toBe('pressure_managed');
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    const res = await cascade.reclaim('collection:mail:work', { force: true });
    expect(res).toMatchObject({ ran: false, reason_if_skipped: 'not_evictable', steps_run: [] });
    expect(retentionCalls).toBe(0);
  });

  it('nor a calendar\'s', async () => {
    registry.register('collection:calendar:home', { limit: 'disk', initialUsage: 50 });
    const res = await cascade.reclaim('collection:calendar:home');
    expect(res).toMatchObject({ ran: false, reason_if_skipped: 'not_evictable' });
  });

  it('returns no_such_surface when the gate is unregistered', async () => {
    const res = await cascade.reclaim('collection:mail:never_registered');
    expect(res.ran).toBe(false);
    expect(res.reason_if_skipped).toBe('no_such_surface');
  });

  it('returns not_evictable when the surface name is malformed', async () => {
    registry.register('collection:junk', { quota: 100, reservePct: 1, initialUsage: 0 });
    const res = await cascade.reclaim('collection:junk');
    expect(res.ran).toBe(false);
    expect(res.reason_if_skipped).toBe('not_evictable');
  });
});

describe('EvictionCascade — late-registered gates', () => {
  // MIN_RESERVE_BYTES in @recued/storage-gate clamps the reserve floor
  // at 10 MB; tests that exercise state transitions must use quotas
  // comfortably above that floor so the gate's pressureAt/blockedAt
  // thresholds are meaningful.
  const BIG_QUOTA = 100 * 1024 * 1024; // 100 MB
  const AT_PRESSURE = 85 * 1024 * 1024; // 85 MB — above 72 MB pressureAt, below blockedAt.

  it('a post-creation gate\'s time under pressure is still recorded', async () => {
    // The cascade subscribes to `onGateRegistered` at construction; a gate added after it must
    // still have its pressure window recorded (the heartbeat's "pressure since"), though a
    // collection is never reclaimed.
    const gate = registry.register('collection:mail:work', {
      quota: BIG_QUOTA, reservePct: 10, initialUsage: 0,
    });
    expect(pressureState.getEnteredAt('collection:mail:work')).toBeNull();
    gate.setUsed(AT_PRESSURE);
    expect(pressureState.getEnteredAt('collection:mail:work')).not.toBeNull();
  });

  it('manual reclaim resolves a late-registered gate without a restart', async () => {
    // The direct rpc call (`server.runPressureReclaim` → `cascade.reclaim`) finds the surface: it
    // answers not_evictable, never no_such_surface.
    registry.register('collection:mail:late', {
      quota: BIG_QUOTA, reservePct: 10, initialUsage: 0,
    });
    const result = await cascade.reclaim('collection:mail:late');
    expect(result.reason_if_skipped).toBe('not_evictable');
  });
});
