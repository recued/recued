import { captureCalendarResource } from './resource-review.js';
/** D-117 Phase 9 — calendar-adapter composition helper.
 *
 *  Parallel to `composeFileStack`: assembles the adapter registry,
 *  instance store, live-collection map, watcher cursor store, and
 *  enrollment hooks. bin.ts calls this once, spreads the kernel
 *  dispatchers into the executor config, wires `calendarEnroll` onto
 *  `collectionDeps`, and passes each `CalendarCollection` into the
 *  shared collection registry for heartbeat + retention plumbing.
 *
 *  Owns live-collection lifecycle:
 *    - `startAll()` reads every `platform='calendar'` row from the
 *      instance store and spins up a `CalendarCollection` per row
 *      (factory + provider + retention + emitter + watcher surface).
 *      Individual adapter failures log + skip so one broken row can't
 *      prevent the server from booting.
 *    - `enrollDeps.onEnrolled` / `onDeleted` flow enroll-rpc and
 *      delete-rpc through the same helpers so the live map stays
 *      consistent with the instance store.
 *    - `disposeAll()` closes every live collection during the
 *      lifecycle drain.
 *
 *  D-117 Phase 6 + Phase 8 integration points:
 *    - Calendar-* kernel dispatchers (`calendarList`, `calendarGet`,
 *      …) resolve slugs against the internal `live` map directly —
 *      same-process pointer avoids a registry re-walk on every call.
 *    - the time-relative watcher reads events through the shared
 *      `createWatcherDispatcher` (watchers/index.ts) against the
 *      `CollectionRegistry` mirror populated by
 *      `registerCalendarCollections`. (The calendar watcher and its
 *      per-recipe cursor store were retired 2026-10-05.)
 */

import type Database from 'better-sqlite3';
import type { KernelDispatchers } from '@recued/ingredients';
import type { WarehouseEventBus } from '@recued/warehouse-events';
import type { StorageGate } from '@recued/storage-gate';
import type { AuditLogStore } from '@recued/storage';

import type { BlobStore } from '../../storage/blob-store.js';
import type { CalendarEventCreationStore } from '../../storage/calendar-event-creations.js';
import { ownerRepeatingEvents, type OwnerRepeatingEvents } from './event-create-handler.js';
import { ownerSeriesAlerts, type OwnerSeriesAlerts } from './local-weekly-series.js';
import { eventAlertsIn } from './provider.js';
import { readCalendarClashes, type CalendarClash, type CalendarClashRequest } from './event-overlaps.js';
import {
  createInstanceStore,
  type CollectionInstanceRecord,
  type CollectionInstanceStore,
} from '../instance-store.js';
import type { CollectionRegistry } from '../registry.js';
import {
  createCollectionSyncController,
  syncDeferredWhileLocked,
} from '../vault-gated-sync.js';

import {
  createCalendarAdapterRegistry,
  type CalendarAdapterRegistry,
} from './adapter-registry.js';
import {
  createCalendarCollection,
  type CalendarCollection,
  type CalendarCollectionConfig,
} from './calendar-collection.js';
import {
  calendarUpdateChanges,
  checkCalendarCreate,
  checkCalendarUpdate,
  type CalendarUpdateCheck,
  defaultCalendarFor,
  handleCalendarCreate,
  handleCalendarDelete,
  handleCalendarGet,
  handleCalendarList as handleCalendarListKernel,
  handleCalendarRsvp,
  handleCalendarSearch,
  handleCalendarStat,
  handleCalendarUpdate,
  prepareLocalCalendarUpdate,
  type CalendarDispatcherDeps,
} from './calendar-dispatcher.js';
import type {
  CalendarProvider,
  CalendarProviderKind,
} from './provider.js';
import type { CalendarAdapterFactory } from './adapter-registry.js';
import type { CalendarEnrollDeps } from './enroll.js';
import type { OAuthAccountStore } from '../mail/oauth.js';
import { settleWithin, STOP_GRACE_MS } from '../../lifecycle/settle-within.js';

export type CalendarKernelDispatchers = Required<
  Pick<
    KernelDispatchers,
    | 'calendarList'
    | 'calendarGet'
    | 'calendarSearch'
    | 'calendarCreate'
    | 'calendarUpdate'
    | 'calendarDelete'
    | 'calendarRsvp'
    | 'calendarStat'
  >
>;

export type CalendarStackLogger = (
  level: 'info' | 'warn' | 'error',
  msg: string,
  data?: unknown,
) => void;

/** Shared storage dependencies passed to each `CalendarCollection`. */
export interface CalendarStackStorageDeps {
  blobs: BlobStore;
  /** Per-collection storage gate factory. Returns the gate for
   *  `(platform='calendar', slug)`. Mirrors the mail/file pattern —
   *  bin.ts threads the live gate registry through, tests pass a
   *  no-op gate. */
  getGate: (slug: string) => StorageGate;
  /** Warehouse event bus — every verified upsert/delete fires a
   *  warehouse event through the emitter. Shared with mail + file so
   *  the event-trigger dispatcher has a single source of truth. */
  bus: WarehouseEventBus;
  auditLog?: AuditLogStore;
  /** D-121 Phase 1 — derivation hook fired after a successful upsert.
   *  Threaded into every live `CalendarCollection` so contact rows
   *  materialize as calendar events arrive. Optional — production
   *  bin.ts wires this; test harnesses without contact storage can
   *  omit it and the collections run unchanged. */
  onEventUpserted?: (
    payload: import('./provider.js').ProviderEventPayload,
    prev?: import('@recued/contracts').CanonicalEvent | null,
    ctx?: { relisted?: true },
  ) => void;
}

export interface ComposeCalendarStackOptions {
  log?: CalendarStackLogger;
  /** When true, auto-start live collections immediately after
   *  construction. Defaults to false — bin.ts calls `startAll()`
   *  explicitly after the lifecycle manager is ready. */
  autoStart?: boolean;
}

export interface CalendarStack {
  prepareLocalUpdate(input: Parameters<typeof prepareLocalCalendarUpdate>[1]): ReturnType<typeof prepareLocalCalendarUpdate>;
  reviewMutation(operation: 'calendar-update' | 'calendar-delete',
    input: Record<string, unknown>): import('@recued/contracts').ReviewedResource;
  instances: CollectionInstanceStore;
  adapters: CalendarAdapterRegistry;
  /** Read-only snapshot of every live calendar collection — used by
   *  the Phase 10 dashboard UI when listing collections. bin.ts can
   *  pass `listLive()` into heartbeat enrichment if finer-grained
   *  per-collection metadata is needed. */
  listLive(): CalendarCollection[];
  /** Kernel dispatcher slots for the eight calendar-* ingredients. */
  kernelDispatchers: CalendarKernelDispatchers;
  /** D-329 — what an event create or update checks before it calls its calendar, for a
   *  chat write's check before the owner is asked. Throws the write's own refusal. Not a
   *  kernel slot: no recipe step reaches it. */
  writeChecks: {
    create(input: { slug: string }): void;
    /** 2026-12-07 — and what the update would change, with the event as it stands (`calendarUpdateChanges`). */
    update(input: { slug: string; source_id: string; patch: Record<string, unknown> }): CalendarUpdateCheck;
  };
  /** D-336 (spec §48) — the calendar on an account that a chat create naming none goes on
   *  (`defaultCalendarFor`): its main one, or its only writable one. Throws the refusal. */
  defaultCalendar(input: { slug: string }): Promise<string>;
  /** 2026-12-23 — what is on the owner's calendars, and among their confirmed bookings, at given times (`readCalendarClashes`),
   *  for a chat write's approval. Not a kernel slot. */
  clashes(readBookings?: Parameters<typeof readCalendarClashes>[2]): (input: CalendarClashRequest) => CalendarClash[];
  /** 2026-12-23 — repeating events for the chat, saved as the owner's New event form saves one. Not a kernel slot. */
  repeatingEvents(creations: CalendarEventCreationStore): OwnerRepeatingEvents;
  /** 2026-12-24 — the alert of a repeating event on a date and every later one, for the chat. Not a kernel slot. */
  seriesAlerts: OwnerSeriesAlerts;
  /** Feed to `collectionDeps.calendarEnroll`. Carries `onEnrolled`/
   *  `onDeleted` hooks that maintain the live-collection map. */
  enrollDeps: CalendarEnrollDeps;
  /** Rehydrate every live `CalendarCollection` from the instance
   *  store. Call once at boot before `startServer`. `'background'` resolves
   *  once each calendar is live and leaves its first scan running, as boot
   *  needs (the mail stack's `startAll` says why). */
  startAll(firstSync?: 'wait' | 'background'): Promise<void>;
  /** Stop every live collection. Called from the lifecycle drain's
   *  `pause_collections` step. Idempotent. */
  disposeAll(): Promise<void>;
  /** Start the poll loop for every live collection whose sync is deferred /
   *  stopped — the vault→unlocked edge. Idempotent; collections stay
   *  registered/readable throughout. */
  resumeSync(): Promise<void>;
  /** Stop the poll loop for every live collection without closing it (reads
   *  stay) — the vault→locked edge. Idempotent. */
  pauseSync(): Promise<void>;
}

/** Dependencies the composition root needs to wire the three
 *  first-wave adapters. Optional in test harnesses that don't need
 *  live network — the adapters simply won't register, and any enroll
 *  attempt against that kind surfaces a `bad_request`.
 *
 *  bin.ts threads `accountStore`, `oauthConfig`, and `etagStore`
 *  through to this builder; tests with no network inject
 *  in-memory doubles or skip the optional entries entirely. */
export interface CalendarAdapterBundle {
  readCalendarFeed?: CalendarEnrollDeps['readCalendarFeed'];
  managedOAuth?: import('../../managed-oauth-consumers.js').ManagedOAuthConsumers;
  /** LAZY accessor for the shared `CollectionRegistry`.
   *
   *  ⚠ Lazy because the registry is constructed AFTER this stack in the boot
   *  composer. Same defect as mail had: a calendar enrolled AFTER boot went live
   *  in this stack's own map but was never added to the SHARED registry (done
   *  once, in `startCollectionAdapters`), so `collection.*` reads answered
   *  `COLLECTION_NOT_FOUND` until restart. */
  getCollectionRegistry?: () => CollectionRegistry | undefined;
  /** Factory list. Registered in order; the caller can reuse this
   *  point to inject stubbed factories from tests. */
  factories: CalendarAdapterFactory[];
  /** OAuth config resolver for the enroll rpc path. Each adapter
   *  that needs OAuth (gcal/graph) reads this; return null to
   *  surface `not_configured` on the rpc. */
  oauthConfig?: (adapter: 'gcal' | 'graph', appId?: string) => import('../mail/oauth.js').OAuthProviderConfig | null;
  /** OAuth / account store shared with mail. When absent the enroll
   *  rpc surfaces `not_configured`. */
  accountStore?: OAuthAccountStore;
  /** Test-friendly HTTP fetcher hook. */
  fetcher?: import('../mail/oauth.js').HttpFetcher;
  now?: () => number;
  /** The owner's IANA zone, read per call — `calendar-list` reads windows on
   *  their clock. Absent (a harness): an all-day event is met at its stored
   *  UTC midnight. */
  ownerTimeZone?: () => string;
  /** Vault-lock predicate — when it returns false (server vault LOCKED), a live
   *  collection's poll loop is deferred (`sync.start()` skipped) so no provider
   *  fetch happens while sealed. Mirrors the mail stack; `resumeSync()` starts
   *  the deferred loops on the vault→unlocked edge. Absent (dbless / harness —
   *  no vault) ⇒ sync always starts. */
  isVaultUnlocked?: () => boolean;
  /** D-188 — the master pause. While it holds, a live collection's poll loop is deferred as
   *  while the vault is locked: nothing comes in during the emergency stop (the owner's ruling
   *  of 2026-11-08). `resumeSync()` starts the loops on Resume. Absent ⇒ never paused. */
  isPaused?: () => boolean;
  /** D-403 — the disk at its floor (`storage/disk-room.ts`). A live collection's poll loop is not
   *  started while it holds, as for the pause: nothing new is stored, nothing is deleted, and
   *  `resumeSync()` starts the loops once there is room. Absent ⇒ never held. */
  isStorageHeld?: () => boolean;
}

export const composeCalendarStack = (
  db: Database.Database,
  storage: CalendarStackStorageDeps,
  bundle: CalendarAdapterBundle,
  options: ComposeCalendarStackOptions = {},
): CalendarStack => {
  const log: CalendarStackLogger = options.log ?? (() => {});

  const instances = createInstanceStore({ db });
  const adapters = createCalendarAdapterRegistry();
  for (const factory of bundle.factories) {
    adapters.register(factory);
  }

  const live = new Map<string, CalendarCollection>();
  const starts = new Map<string, Promise<void>>();
  const authenticationPaused = new Set<string>();
  let closed = false;
  let disposePromise: Promise<void> | null = null;

  const onSyncEdgeError = (message: string, err: unknown): void =>
    log('warn', `calendar-stack: ${message}`, {
      err: err instanceof Error ? err.message : String(err),
    });
  const syncController = createCollectionSyncController(
    () => live.values(),
    onSyncEdgeError,
  );

  const buildCollectionConfig = (
    row: CollectionInstanceRecord,
  ): CalendarCollectionConfig => {
    const cfg = (row.config ?? {}) as Record<string, unknown>;
    const num = (key: string, fallback: number): number => {
      const v = cfg[key];
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    };
    return {
      backfill_days: num('backfill_days', 30),
      retention_days: num('retention_days', 365),
      quota_bytes: num('quota_bytes', 512 * 1024 * 1024),
      expansion_past_days: num('expansion_past_days', 30),
      expansion_future_days: num('expansion_future_days', 90),
    };
  };

  const runStartLive = async (row: CollectionInstanceRecord, firstSync: 'wait' | 'background'): Promise<void> => {
    if (closed) return;
    if (live.has(row.slug)) return;
    const factory = adapters.get(row.adapter_type);
    if (!factory) {
      log(
        'warn',
        `calendar-stack: unknown adapter_type '${row.adapter_type}' for slug '${row.slug}' — skipping`,
      );
      return;
    }
    let provider: CalendarProvider;
    try {
      provider = factory.create({
        slug: row.slug,
        config: (row.config ?? {}) as Record<string, unknown>,
        getAccountValue: async (key) =>
          bundle.accountStore
            ? bundle.accountStore.get(`${row.adapter_type}.${row.slug}.${key}`)
            : null,
        log,
      });
    } catch (err) {
      log('error', `calendar-stack: factory.create failed for '${row.slug}'`, {
        err: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    let collection: CalendarCollection;
    try {
      collection = createCalendarCollection({
        db,
        blobs: storage.blobs,
        gate: storage.getGate(row.slug),
        bus: storage.bus,
        slug: row.slug,
        provider,
        config: () => buildCollectionConfig(row),
        ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
        ...(bundle.now ? { now: bundle.now } : {}),
        ...(storage.onEventUpserted && provider.kind !== 'ics_feed' ? { onEventUpserted: storage.onEventUpserted } : {}),
        instances,
        log,
      });
    } catch (err) {
      log('error', `calendar-stack: createCalendarCollection failed for '${row.slug}'`, {
        err: err instanceof Error ? err.message : String(err),
      });
      try { await provider.close(); } catch { /* ignore */ }
      return;
    }

    live.set(row.slug, collection);
    // Register with the SHARED registry as soon as it goes live — see the bundle
    // field's note. Guarded: `register` throws on duplicates and both `startAll`
    // and the boot sweep can reach the same slug.
    try {
      const shared = bundle.getCollectionRegistry?.();
      if (shared && !shared.get('calendar', row.slug)) shared.register(collection);
    } catch (err) {
      log('warn', `calendar-stack: registry register failed for '${row.slug}'`, {
        err: err instanceof Error ? err.message : String(err),
      });
    }

    if (syncDeferredWhileLocked(bundle.isVaultUnlocked)) {
      // Vault LOCKED → defer the poll loop. The collection stays live (its
      // dispatcher reads the plaintext warehouse), but we do NOT start the
      // provider fetch while sealed. `resumeSync()` starts it on unlock.
      // ⚠ SAY WHAT HAPPENS NEXT. Read at boot, the old wording ("sync deferred
      // — vault locked") looked like a startup ORDERING bug: sync firing before
      // the server was ready. It is the opposite — `bootSigningIdentity()` (and
      // with it the keyfile auto-unlock) runs at
      // `start-boot-recovery-and-adapters.ts:85`, BEFORE
      // `startCollectionAdapters()` at :190. Reaching here means the vault was
      // still locked after auto-unlock had its turn, which is the designed state
      // for a passphrase-sealed keyfile (D-212) or an unenrolled realm.
      // A deferral that does not name its resumer reads as a silent drop.
      log(
        'info',
        `calendar-stack: sync deferred for '${row.slug}' — vault locked; `
          + 'reads still serve, and the poll loop starts automatically on unlock',
      );
      return;
    }

    if (bundle.isPaused?.() === true) {
      // D-188 — the owner's pause holds the poll loop like a locked vault (see `isPaused`).
      log(
        'info',
        `calendar-stack: sync deferred for '${row.slug}' — server paused; `
          + 'reads still serve, and the poll loop starts automatically on Resume',
      );
      return;
    }

    if (bundle.isStorageHeld?.() === true) {
      // D-403 — the disk is at its floor: the loop waits for room, as for the pause.
      log(
        'info',
        `calendar-stack: sync deferred for '${row.slug}' — the disk is at its floor; `
          + 'reads still serve, and the poll loop starts automatically when there is room',
      );
      return;
    }

    const syncing = collection.sync.start().catch((err: unknown) => {
      log('warn', `calendar-stack: sync.start failed for '${row.slug}'`, {
        err: err instanceof Error ? err.message : String(err),
      });
      // The collection still lives in the map — its dispatcher reads
      // continue to work against the warehouse, and a future resync
      // can restart the sync loop.
    });
    // D-322 §44 — authentication RPCs return after registration. The collection
    // owns the scan promise and drains it on stop/close before any later change.
    if (firstSync === 'wait') await syncing;
  };

  const startLive = (row: CollectionInstanceRecord, firstSync: 'wait' | 'background' = 'wait'): Promise<void> => {
    if (closed || authenticationPaused.has(row.slug)) return Promise.resolve();
    const existing = starts.get(row.slug); if (existing) return existing;
    let task: Promise<void>;
    task = runStartLive(row, firstSync).finally(() => { if (starts.get(row.slug) === task) starts.delete(row.slug); });
    starts.set(row.slug, task); return task;
  };

  const stopLive = async (slug: string, failOnError = false): Promise<void> => {
    const collection = live.get(slug);
    if (!collection) return;
    live.delete(slug);
    // Drop it from the shared registry too — `register` throws on duplicates and
    // there is no other way out, so a stale entry makes delete → re-enroll serve
    // the CLOSED collection.
    try { bundle.getCollectionRegistry?.()?.unregister('calendar', slug); }
    catch { /* registry teardown races drain; never block a stop */ }
    try {
      await collection.close();
    } catch (err) {
      log('warn', `calendar-stack: close failed for '${slug}'`, {
        err: err instanceof Error ? err.message : String(err),
      });
      if (failOnError) throw err;
    }
  };

  const dispatchDeps: CalendarDispatcherDeps = {
    instances,
    getCollection: (slug) => live.get(slug),
    ...(bundle.ownerTimeZone ? { ownerTimeZone: bundle.ownerTimeZone } : {}),
    ...(bundle.now ? { now: bundle.now } : {}),
  };

  // Kernel slots type events as `Record<string, unknown>` (the loose
  // transport shape); server-side handlers use the strict
  // `CanonicalEvent` / `CreateEventInput` / `Partial<CanonicalEvent>`.
  // The boundary casts below bridge the two — runtime values are
  // CanonicalEvent shapes either way, TS just needs the nudge.
  const kernelDispatchers: CalendarKernelDispatchers = {
    calendarList: (input) => handleCalendarListKernel(dispatchDeps, input),
    calendarGet: (input) =>
      handleCalendarGet(dispatchDeps, input) as ReturnType<
        NonNullable<CalendarKernelDispatchers['calendarGet']>
      >,
    calendarSearch: (input) => handleCalendarSearch(dispatchDeps, input),
    calendarStat: (input) => handleCalendarStat(dispatchDeps, input),
    calendarCreate: (input) =>
      handleCalendarCreate(
        dispatchDeps,
        input as Parameters<typeof handleCalendarCreate>[1],
      ),
    calendarUpdate: (input) =>
      handleCalendarUpdate(
        dispatchDeps,
        input as Parameters<typeof handleCalendarUpdate>[1],
      ),
    calendarDelete: (input) => handleCalendarDelete(dispatchDeps, input),
    calendarRsvp: (input) => handleCalendarRsvp(dispatchDeps, input),
  };

  const enrollDeps: CalendarEnrollDeps = {
    ...(bundle.readCalendarFeed ? { readCalendarFeed: bundle.readCalendarFeed } : {}),
    ...(bundle.managedOAuth ? { managedOAuth: bundle.managedOAuth } : {}),
    instances,
    adapters,
    accountStore: bundle.accountStore ?? {
      // Safe null-route for test harnesses that skip the account
      // store — every enroll that needs credentials throws
      // `not_configured` before reaching this stub.
      async get() { return null; },
      async set() { /* ignored */ },
      async delete() { /* ignored */ },
    },
    ...(bundle.oauthConfig ? { oauthConfig: bundle.oauthConfig } : {}),
    ...(bundle.fetcher ? { fetcher: bundle.fetcher } : {}),
    ...(bundle.now ? { now: bundle.now } : {}),
    onEnrolled: async (row) => {
      if (closed) return;
      // enroll rpc hands us the public `CollectionInstanceRow` (no
      // `config`); pull the full record out of the store to reach
      // the adapter config.
      const full = instances.get('calendar', row.slug);
      if (full) await startLive(full);
    },
    onDeleted: (slug) => stopLive(slug),
    authenticationChange: {
      running: (slug) => live.has(slug),
      async stop(slug) { authenticationPaused.add(slug); await starts.get(slug); await stopLive(slug, true); },
      async restart(slug) { authenticationPaused.delete(slug); const row = instances.get('calendar', slug);
        if (!row || closed) throw new Error('Calendar collection is unavailable.');
        await startLive(row, 'background'); if (!live.has(slug)) throw new Error('Calendar collection did not restart.'); },
      caughtUp: (slug) => live.get(slug)?.caughtUp ?? Promise.resolve(),
    },
  };

  const startAll = async (firstSync: 'wait' | 'background' = 'wait'): Promise<void> => {
    if (closed) return;
    const rows = instances.list('calendar');
    for (const row of rows) {
      try { await startLive(row, firstSync); }
      catch {
        // startLive logs inline — keep booting.
      }
    }
  };

  const disposeAll = (): Promise<void> => {
    if (disposePromise) return disposePromise;
    closed = true;
    // Every stop begins at once — the vault-edge controller's dispose, the
    // starts in flight, and each live collection's close — rather than the
    // closes waiting on whatever a start or a controller pass was waiting on.
    // Safe because `close()` sets the collection's own `closed` before it
    // awaits anything: a controller pass that reaches it afterwards finds
    // `sync.start()` a no-op and `sync.stop()` an idempotent second stop (see
    // the mail stack's `disposeAll`, which has the same shape).
    const work = Promise.allSettled([
      syncController.dispose(),
      ...starts.values(),
      ...[...live.keys()].map((slug) => stopLive(slug, true)),
    ]);
    // Each close aborts its outbound work and bounds its own wait; this bounds
    // the stack's. What runs past it was told to stop and can write nothing.
    disposePromise = settleWithin(work, STOP_GRACE_MS).then(async (waited) => {
      if (waited === 'timed_out') {
        log('warn', `calendar-stack: stopped waiting for calendars to stop after ${STOP_GRACE_MS} ms`);
        return;
      }
      const failures = (await work)
        .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
        .map((result) => result.reason);
      if (failures.length > 0) {
        throw new AggregateError(failures, 'calendar-stack: one or more collections failed to stop');
      }
    });
    return disposePromise;
  };

  // R21.1 parity — vault-gated pause/resume of the live poll loops (driven by
  // the vault-state edges in compose-collection-context). Shared with the mail
  // stack via `vault-gated-sync`.
  const resumeSync = (): Promise<void> =>
    syncController.resume();
  const pauseSync = (): Promise<void> =>
    syncController.pause();

  if (options.autoStart) {
    // Fire-and-forget constructor option; contain + report boot failures.
    void startAll().catch((err) => {
      log('error', 'calendar-stack: autoStart failed', {
        err: err instanceof Error ? err.message : String(err),
      });
    });
  }

  return {
    instances,
    adapters,
    reviewMutation: (operation, input) => captureCalendarResource(dispatchDeps, operation, input),
    prepareLocalUpdate: input => prepareLocalCalendarUpdate(dispatchDeps, input),
    listLive: () => [...live.values()],
    kernelDispatchers,
    writeChecks: {
      create: (input) => { checkCalendarCreate(dispatchDeps, input); },
      update: (input) => {
        const { collection, existing, patch } = checkCalendarUpdate(dispatchDeps, input as Parameters<typeof checkCalendarUpdate>[1]);
        const { summary, start_at, end_at, is_all_day, marked_private, location, timezone, status, recurring_event_id, recurrence_rule } = existing.event;
        const { kind } = collection.provider, set = eventAlertsIn(kind, existing.event);
        return { changes: calendarUpdateChanges(existing.event, patch, kind), alert: { ...(set ? { set } : {}), sent_by: kind === 'local' ? 'recued' : 'calendar' }, event: { ...(summary !== undefined ? { summary } : {}), start_at, end_at,
          ...(is_all_day !== undefined ? { is_all_day } : {}), ...(marked_private !== undefined ? { marked_private } : {}),
          ...(location !== undefined ? { location } : {}), ...(timezone !== undefined ? { timezone } : {}), status,
          ...(recurring_event_id || recurrence_rule ? { is_recurring: true as const } : {}) } };
      },
    },
    defaultCalendar: (input) => defaultCalendarFor(dispatchDeps, input),
    clashes: (readBookings) => (input) => readCalendarClashes(dispatchDeps, input, readBookings),
    repeatingEvents: (creations) => ownerRepeatingEvents(dispatchDeps, creations),
    seriesAlerts: ownerSeriesAlerts(dispatchDeps),
    enrollDeps,
    startAll,
    disposeAll,
    resumeSync,
    pauseSync,
  };
};

/** Register every live `CalendarCollection` with the shared
 *  collection registry so heartbeat enrichment + retention sweeps
 *  find them via `registry.list()` the same way they do mail / file
 *  collections. Safe to call after every enroll — dedupes on the
 *  `(platform, slug)` key. */
export const registerCalendarCollections = (
  stack: CalendarStack,
  registry: CollectionRegistry,
): void => {
  for (const collection of stack.listLive()) {
    if (!registry.get('calendar', collection.slug)) {
      registry.register(collection);
    }
  }
};

// Re-export for bin.ts consumers.
export type { CalendarProviderKind };
