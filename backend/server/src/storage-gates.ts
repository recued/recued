/** Phase B gate registry.
 *
 *  Central composition point for every gated surface. The registry owns
 *  the six Phase B gates (vault, account_store, shared_store, cache,
 *  audit, schedules), hands each one its quota + reserve% pulled from
 *  the runtime config, and primes each with the live on-disk usage so
 *  the gate is correct from the first write.
 *
 *  Downstream consumers:
 *   - Commit 6 wires each store's write path to the gate via
 *     `gate.canWrite(bytes)` + `gate.addUsed/subUsed(delta)`.
 *   - Commit 8 subscribes to every gate's `onStateChange` to drive the
 *     eviction cascade.
 *   - Commit 9 reads `gate.info()` per-surface to build the heartbeat
 *     + `server.getStatus` pressure_details envelope.
 *
 *  Wiring in `bin.ts`: compute each surface's initial usage with its
 *  store-specific recipe (generic collections are one COUNT(length(data))
 *  per table; shared_store / cache have dedicated size columns), pass
 *  the resulting usage map in, and the registry takes care of gate
 *  construction. A single registry instance is shared across the
 *  bootstrap handler, the cache deps, the shared-handler deps, etc. */

import {
  createStorageGate,
  type DiskRoom,
  type StorageGate,
} from '@recued/storage-gate';
import type { RuntimeConfigStore } from '@recued/config';

import { readAuditUsageBytes } from './audit-usage-counter.js';

/** The six Phase B gated surfaces. Adding one here also requires a
 *  quota lookup + reserve multiplier below AND a new entry in
 *  `SurfaceUsageMap` so the boot-time initial-usage pass is
 *  exhaustive. */
export const GATED_SURFACES = [
  'vault',
  'account_store',
  'shared_store',
  'cache',
  'audit',
  'schedules',
] as const;

export type GatedSurface = (typeof GATED_SURFACES)[number];

/** Byte counts per surface as seen at registry construction time. */
export type SurfaceUsageMap = Record<GatedSurface, number>;

export interface CreateGateRegistryOptions {
  config: RuntimeConfigStore;
  /** Live byte totals per surface at boot. Each gate is primed with
   *  `setUsed(initialUsage[surface])` so its state is correct before
   *  the first write. */
  initialUsage: SurfaceUsageMap;
  /** ⛔ AUTHORITATIVE USAGE PER SURFACE, pulled instead of pushed. A surface
   *  listed here never consults its caller-maintained counter — the gate asks
   *  this function instead, so a mutation that bypasses `addUsed` cannot
   *  desynchronise it.
   *
   *  Only `audit` supplies one today, and only because
   *  `audit-compaction` deletes audit rows through raw SQL and reports nothing
   *  — the gate over-reported until the hourly retention pass re-anchored it,
   *  and the pressure read-out then showed the owner that stale number.
   *
   *  ⚠ Each provider is called on every read and every state recompute, so it
   *  must be O(1). `readAuditUsageBytes` qualifies only because the
   *  trigger-maintained counter exists; against a `SUM(length(data))` this
   *  would be far worse than the drift it fixes. */
  usageProviders?: Partial<Record<GatedSurface, () => number>>;
  /** D-403 — the room the disk has left (`storage/disk-room.ts`), for the dynamic surfaces that
   *  register with `limit: 'disk'`. Absent (a harness, a dbless boot) ⇒ those surfaces read the
   *  disk as unmeasured, which leaves them open. */
  diskRoom?: () => DiskRoom;
  /** Time source — injectable for deterministic tests. */
  now?: () => number;
}

/** Options passed to `GateRegistry.register` for a Phase D dynamic
 *  surface (collection gates). Unlike the static Phase B surfaces,
 *  dynamic gates don't have their config resolved from the shared
 *  runtime config — the caller (each collection's constructor) does
 *  that lookup once with the per-collection config key and passes
 *  concrete numbers. Reconfiguration after the fact goes through the
 *  gate's own `reconfigure` method, not the registry. */
export type DynamicGateSpec = QuotaGateSpec | DiskGateSpec;

export interface QuotaGateSpec {
  /** Byte ceiling for this surface. */
  quota: number;
  /** Reserve percentage (0–100). File collections pass 1 to keep the
   *  baseline reserve; mail/webhook do the same — retention handles
   *  the eviction, not the reserve tier. */
  reservePct: number;
  /** Live byte total at registration time, used to prime the gate
   *  so its state is correct from the first write. Collections get
   *  this from `CollectionTable.totalBytes()`. */
  initialUsage: number;
}

/** D-403 — a surface with NO QUOTA OF ITS OWN: it grows as far as the disk allows. The owner's
 *  mail and calendar copies: *"the mail quota should be lifted too, the storage should be as much
 *  as the user or system allows"* (2026-11-27). Their fixed 512 MB was never checked by a write;
 *  its one effect was that past 80% of it the pressure cascade deleted the mailbox's mail older
 *  than its retention, on its own. */
export interface DiskGateSpec {
  limit: 'disk';
  /** As {@link QuotaGateSpec.initialUsage}. */
  initialUsage: number;
}

export interface GateRegistry {
  vault: StorageGate;
  account_store: StorageGate;
  shared_store: StorageGate;
  cache: StorageGate;
  audit: StorageGate;
  schedules: StorageGate;
  /** Iterate all registered gates in a stable order — static
   *  Phase B surfaces first (in `GATED_SURFACES` order), then
   *  dynamic Phase D collection surfaces in registration order. */
  all(): StorageGate[];
  /** Lookup by surface name — covers both static and dynamic gates.
   *  Used by `server.runPressureReclaim` / `server.setPressureOverride`
   *  / heartbeat envelope / eviction cascade. */
  get(surface: string): StorageGate | undefined;
  /** Re-read each gate's config from the `RuntimeConfigStore` and
   *  call `reconfigure` on any that changed. Touches static gates
   *  only — dynamic collection gates own their own config sources. */
  reconfigureFromConfig(): void;
  /** Register a dynamic (Phase D) surface. `name` must be globally
   *  unique and follow the `collection:{platform}:{slug}` shape so
   *  the eviction cascade can parse it. Throws on duplicate name or
   *  collision with a static Phase B surface. Returns the newly-
   *  created gate so the caller can plumb `setUsed` / `addUsed`
   *  hooks immediately. */
  register(name: string, spec: DynamicGateSpec): StorageGate;
  /** D-403 — re-read the disk on every disk-limited gate, so a gate whose surface did not write
   *  still moves (and tells its listeners) when the disk fills or frees up elsewhere. */
  refreshDiskGates(): void;
  /** Remove a dynamic gate (Phase D). Returns `true` when a gate
   *  was present; `false` otherwise. Static Phase B gates can't be
   *  unregistered — the call is a no-op on those names. */
  unregister(name: string): boolean;
  /** Subscribe to dynamic-gate registrations. The cascade wires this
   *  to auto-subscribe its `onStateChange` listener so gates added
   *  after cascade construction still drive reclaims. Returns an
   *  unsubscribe handle. */
  onGateRegistered(listener: (gate: StorageGate, name: string) => void): () => void;
}

// ────────────────────────────────────────────────────────────────
// Per-surface configuration lookup
// ────────────────────────────────────────────────────────────────

/** Fallback quotas applied when a surface's config key isn't in the
 *  runtime schema yet (new Phase B keys ship in Commit 11). Once the
 *  schema carries every key, these fallbacks are dead code — kept here
 *  so boot doesn't crash if an older config TOML is pointed at a newer
 *  daemon. */
export const QUOTA_FALLBACKS: Readonly<Record<GatedSurface, number>> = {
  vault: 50 * 1024 * 1024,
  // ⚠ Raised past MIN_RESERVE_BYTES (10 MB). At exactly the floor this surface
  //    computed `available = 0` and was permanently `writes_blocked`; the
  //    clamp now prevents that arithmetic, and the quota no longer sits on the
  //    boundary that made it possible.
  account_store: 25 * 1024 * 1024,
  shared_store: 100 * 1024 * 1024,
  cache: 200 * 1024 * 1024,
  audit: 50 * 1024 * 1024,
  // ⛔ WAS 5 MB — BELOW the 10 MB reserve floor, so `schedules.create` was
  //    rejected on every server from boot with `storage_pressure:
  //    writes_blocked`, at zero usage. Schedule rows are small; the number was
  //    never the constraint, the arithmetic was.
  schedules: 25 * 1024 * 1024,
};

/** Reserve percentage applied per surface. Surfaces that need reserved
 *  headroom for diagnostic / identity writes at `writes_blocked` pick
 *  it up from `storage.reserve_pct`; audit doubles it so pressure-
 *  transition rows always land. Fully user-evictable surfaces (cache,
 *  shared_store) run with 0 reserve — the user sees the full quota. */
const RESERVE_MULTIPLIER: Readonly<Record<GatedSurface, number>> = {
  vault: 1,
  account_store: 1,
  shared_store: 0,
  cache: 0,
  audit: 2,
  schedules: 1,
};

interface SurfaceResolvedConfig {
  quota: number;
  reservePct: number;
}

/** Resolve a surface's live `{ quota, reservePct }` from the runtime
 *  config. Reads `storage.reserve_pct` for the base reserve and
 *  multiplies per `RESERVE_MULTIPLIER`. Reads the surface's own quota
 *  key with a fallback to `QUOTA_FALLBACKS[surface]`. */
const resolveSurfaceConfig = (
  config: RuntimeConfigStore,
  surface: GatedSurface,
): SurfaceResolvedConfig => {
  const quotaKey = QUOTA_KEY[surface];
  let quota: number;
  try {
    quota = config.get(quotaKey) as number;
  } catch {
    quota = QUOTA_FALLBACKS[surface];
  }
  if (typeof quota !== 'number' || !Number.isFinite(quota) || quota <= 0) {
    quota = QUOTA_FALLBACKS[surface];
  }
  let baseReserve: number;
  try {
    baseReserve = config.get('storage.reserve_pct') as number;
  } catch {
    baseReserve = 2;
  }
  if (typeof baseReserve !== 'number' || !Number.isFinite(baseReserve)) {
    baseReserve = 2;
  }
  const reservePct = Math.min(
    100,
    Math.max(0, baseReserve * RESERVE_MULTIPLIER[surface]),
  );
  return { quota, reservePct };
};

/** Map each surface to its runtime-config quota key. Lives here so a
 *  single change site adds a new surface (entry here + entry in
 *  `RESERVE_MULTIPLIER` + entry in `QUOTA_FALLBACKS` + entry in
 *  `SurfaceUsageMap`). */
const QUOTA_KEY: Readonly<Record<GatedSurface, string>> = {
  vault: 'vault.quota.total_bytes',
  account_store: 'account.quota.bytes',
  shared_store: 'data.shared.quota.bytes',
  cache: 'cache.max_bytes',
  audit: 'audit.quota.bytes',
  schedules: 'scheduler.quota.bytes',
};

// ────────────────────────────────────────────────────────────────
// Registry
// ────────────────────────────────────────────────────────────────

export const createGateRegistry = (
  opts: CreateGateRegistryOptions,
): GateRegistry => {
  const { config, initialUsage, now, usageProviders } = opts;
  /** An unmeasured disk when none is wired: a disk-limited gate stays open. */
  const diskRoom = opts.diskRoom ?? ((): DiskRoom => ({ headroom: null, level: 'ok' }));

  const buildGate = (surface: GatedSurface): StorageGate => {
    const { quota, reservePct } = resolveSurfaceConfig(config, surface);
    const usageProvider = usageProviders?.[surface];
    const gate = createStorageGate({
      quota, reservePct, surface, now,
      ...(usageProvider ? { usageProvider } : {}),
    });
    // ⚠ Still primed: `setUsed` recomputes state, and on a provider-backed
    // surface the write itself is skipped while the recompute reads the
    // provider — so the gate lands on the right state at boot either way.
    const used = initialUsage[surface];
    if (typeof used === 'number' && used >= 0) {
      gate.setUsed(used);
    }
    return gate;
  };

  const byName: Record<GatedSurface, StorageGate> = {
    vault: buildGate('vault'),
    account_store: buildGate('account_store'),
    shared_store: buildGate('shared_store'),
    cache: buildGate('cache'),
    audit: buildGate('audit'),
    schedules: buildGate('schedules'),
  };

  const lookup = new Map<string, StorageGate>();
  for (const surface of GATED_SURFACES) {
    lookup.set(surface, byName[surface]);
  }

  // Dynamic gates (Phase D collection surfaces). Insertion order
  // preserved so `all()` returns a stable sequence; the `lookup` map
  // above also carries these entries for O(1) `get`.
  const dynamicGates = new Map<string, StorageGate>();
  const diskGates = new Set<string>();
  type RegisteredListener = (gate: StorageGate, name: string) => void;
  const registeredListeners = new Set<RegisteredListener>();

  const reconfigureFromConfig = (): void => {
    for (const surface of GATED_SURFACES) {
      const { quota, reservePct } = resolveSurfaceConfig(config, surface);
      byName[surface].reconfigure({ quota, reservePct });
    }
  };

  return {
    ...byName,
    all() {
      return [
        ...GATED_SURFACES.map((s) => byName[s]),
        ...dynamicGates.values(),
      ];
    },
    get(surface) {
      return lookup.get(surface);
    },
    reconfigureFromConfig,
    register(name, spec) {
      if (name.length === 0) {
        throw new Error('GateRegistry.register: name is required');
      }
      if (lookup.has(name)) {
        throw new Error(
          `GateRegistry.register: duplicate surface name '${name}'`,
        );
      }
      const gate = 'limit' in spec
        // No quota of its own: the placeholders are not read under `room`.
        ? createStorageGate({ quota: 1, reservePct: 0, surface: name, now, room: diskRoom })
        : createStorageGate({
          quota: spec.quota,
          reservePct: spec.reservePct,
          surface: name,
          now,
        });
      if (spec.initialUsage >= 0) gate.setUsed(spec.initialUsage);
      dynamicGates.set(name, gate);
      if ('limit' in spec) diskGates.add(name);
      lookup.set(name, gate);
      for (const listener of registeredListeners) {
        try { listener(gate, name); } catch { /* never break a register */ }
      }
      return gate;
    },
    refreshDiskGates() {
      // A disk-limited gate recomputes on read, and a recompute that moves it tells its listeners.
      for (const name of diskGates) {
        try { dynamicGates.get(name)?.info(); } catch { /* one gate never stops the others */ }
      }
    },
    unregister(name) {
      if (!dynamicGates.has(name)) return false;
      dynamicGates.delete(name);
      diskGates.delete(name);
      lookup.delete(name);
      return true;
    },
    onGateRegistered(listener) {
      registeredListeners.add(listener);
      return () => { registeredListeners.delete(listener); };
    },
  };
};

// ────────────────────────────────────────────────────────────────
// Boot-time initial-usage helpers
// ────────────────────────────────────────────────────────────────

/** Internal: sum the UTF-8 byte length of every `data` cell in a
 *  generic `createSQLiteCollection` table. Used by `computeInitialUsage`
 *  for vault / audit / account_store / schedules. */
export const tableDataBytes = (
  db: import('better-sqlite3').Database,
  table: string,
): number => {
  // Existence check — the table only exists once its owning
  // collection is constructed, which bin.ts does before this helper
  // runs. Return 0 defensively otherwise so tests that skip certain
  // stores don't crash.
  const exists = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    )
    .get(table) as { name: string } | undefined;
  if (!exists) return 0;
  const row = db
    .prepare(`SELECT COALESCE(SUM(length(data)), 0) AS total FROM ${table}`)
    .get() as { total: number };
  return row.total;
};

/** Sum the byte length of every row across two columns of a specialised
 *  table. Used by `shared_store` + `cache` whose schemas carry their
 *  own `size_bytes` column (populated at write time). */
export const tableSizeColumn = (
  db: import('better-sqlite3').Database,
  table: string,
): number => {
  const exists = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    )
    .get(table) as { name: string } | undefined;
  if (!exists) return 0;
  const row = db
    .prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS total FROM ${table}`)
    .get() as { total: number };
  return row.total;
};

export interface ComputeInitialUsageDeps {
  db: import('better-sqlite3').Database;
}

/** Compute the boot-time usage total for every Phase B surface.
 *  Conservative: missing tables return 0 (e.g. an ephemeral server
 *  without an audit log). The resulting map can be passed directly
 *  into `createGateRegistry({ initialUsage })`. */
export const computeInitialUsage = (
  deps: ComputeInitialUsageDeps,
): SurfaceUsageMap => {
  const { db } = deps;
  return {
    // `server_vault` (backed by `createSQLiteCollection`) — row `data`
    // column holds the encrypted entry envelope, which is already the
    // on-disk byte cost.
    vault: tableDataBytes(db, 'server_vault'),
    account_store: tableDataBytes(db, 'account_store'),
    // shared_store carries its own `size_bytes` column (populated by
    // its write path so inline + CAS rows both contribute the post-
    // serialisation size).
    shared_store: tableSizeColumn(db, 'shared_store'),
    // Cache uses a `size_bytes` column too; the blob filesystem's
    // contribution is the blob's byte count stored in that column.
    cache: tableSizeColumn(db, 'cache_entries'),
    // ⚠ THE ONLY SURFACE HERE WITH A MAINTAINED COUNTER, so it does not pay a
    // boot-time scan. `readAuditUsageBytes` returns the trigger-maintained
    // total and falls back to the same `SUM(length(data))` this used to do if
    // the counter row is absent — so the value is identical either way, and a
    // pre-migration database still boots with a correct number rather than a
    // zero. Ordering is safe: `ensureAuditIndexes` (which creates the counter)
    // runs earlier in `compose-storage-context`, well before this.
    //
    // The other surfaces keep their scans: they are read ONCE at boot, and
    // `shared_store` / `cache` already read a maintained `size_bytes` column.
    audit: readAuditUsageBytes(db),
    schedules: tableDataBytes(db, 'schedules') + tableDataBytes(db, 'schedule_closure_calendars'),
  };
};
