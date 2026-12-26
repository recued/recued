/** D-117 Phase 6 — calendar collection composition root.
 *
 *  Composes `CalendarCollectionTable` + `CalendarProvider` + retention
 *  emitter + a `Collection`-shaped wrapper into the surface bin.ts
 *  hands to the registry and the dispatcher consumes.
 *
 *  Differences from `mail-collection.ts`:
 *
 *  - Storage is `CalendarCollectionTable` (per-event hot columns +
 *    `prior_payload` rotation) rather than the generic
 *    `CollectionTable`. Reads in the dispatcher hit the calendar table
 *    directly; the `Collection` surface emits empty for legacy
 *    `collection.list` rpc against calendar slugs (recipes use the
 *    new `calendar-list` kernel ingredient instead).
 *  - The provider's mutate methods feed verified canonical events
 *    back into the warehouse — the dispatcher calls
 *    `applyVerifiedUpsert`/`applyVerifiedDelete` so the same
 *    inline-vs-CAS split applies to write-back as it does to sync.
 *  - `event_count` + `upcoming_count_24h` come from the table; the
 *    rest of `CollectionHealth` is the standard sync envelope.
 *
 *  The `Collection` surface returned here is **read-only** — `upsert`,
 *  `delete`, `list`, `search`, `get` emit empty results / no-ops.
 *  Calendar bypasses those legacy entry points; recipes use the
 *  calendar-* kernel ingredients which route through the dispatcher
 *  directly to the table. We still register the calendar `Collection`
 *  with the shared registry so heartbeat enrichment + retention runs
 *  through the same orchestration.
 */

import type Database from 'better-sqlite3';
import { withLocalMutationScope } from '../../local-mutation-context.js';
import { afterLocalCommit, commitLocalTransaction, type PreparedLocalWrite } from '../../local-transaction.js';
import { Buffer } from 'node:buffer';
import type { StorageGate } from '@recued/storage-gate';
import type { AuditLogStore } from '@recued/storage';
import type {
  CalendarCollectionHealth,
  CanonicalEvent,
  CollectionHealth,
  CollectionListQuery,
  CollectionRecord,
  CollectionSearchMatch,
  CollectionSearchQuery,
  CollectionState,
} from '@recued/contracts';
import { normalizeAllDaySpan } from '@recued/contracts';
import type { WarehouseEventBus } from '@recued/warehouse-events';

import type { BlobStore } from '../../storage/blob-store.js';
import { isCollectionRelist, type CollectionInstanceStore, type CollectionRelist } from '../instance-store.js';
import { createRecentErrors, errorsHealth } from '../recent-errors.js';
import { createBackfillAuditRecorder } from '../../triggers/backfill-audit.js';
import {
  createCollectionRetention,
  type CollectionRetention,
} from '../retention.js';
import {
  createCollectionEmitter,
  type CollectionEmitOptions,
  type CollectionEventEmitter,
} from '../events.js';
import type {
  Collection,
  CollectionPruneResult,
  CollectionSyncAdapter,
} from '../types.js';
import {
  CALENDAR_INLINE_CUTOFF_BYTES,
  CALENDAR_MAX_LIST_LIMIT,
  calendarEventChanges,
  calendarMarkingLearned, calendarAlertLearned,
  calendarNotesReadAnew,
  calendarRuleLearned,
  createCalendarTable,
  standsForCalendarSeries,
  type CalendarCollectionTable,
  type CalendarListQuery,
  type CalendarRowSnapshot,
} from './calendar-table.js';
import { inviteUidFromExchangeId } from './exchange-invite-uid.js';
import { calendarSyncFailureOf } from './provider.js';
import { settleWithin, STOP_GRACE_MS } from '../../lifecycle/settle-within.js';
import type {
  CalendarFeedSnapshot,
  CalendarProvider,
  CalendarSeriesSnapshot,
  CalendarSnapshot,
  CalendarSyncEvent,
  ProviderEventPayload,
} from './provider.js';

/** Default upcoming-window for the heartbeat counter. */
const UPCOMING_WINDOW_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
/** How long a read of the calendar's sync start date is held: a scan asks once per event. */
const SYNC_FROM_TTL_MS = 5_000;

export interface CalendarCollectionConfig {
  backfill_days: number;
  retention_days: number;
  quota_bytes: number;
  expansion_past_days: number;
  expansion_future_days: number;
}

export interface CreateCalendarCollectionOptions {
  db: Database.Database;
  blobs: BlobStore;
  gate: StorageGate;
  bus: WarehouseEventBus;
  slug: string;
  /** Pre-constructed provider — phase 3/4/5 factories build this from
   *  adapter config + account-store readers. The collection only
   *  touches the narrow surface so the dispatcher stays
   *  provider-agnostic. */
  provider: CalendarProvider;
  config: () => CalendarCollectionConfig;
  auditLog?: AuditLogStore;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: unknown) => void;
  /** D-121 Phase 1 — derivation hook fired after a successful upsert.
   *  The contact-derive integration uses this to materialize
   *  `data.contact` rows from organizer + attendees; left undefined
   *  the collection runs unchanged. Errors thrown by the hook are
   *  swallowed via `bumpError` so a contact write failure never
   *  rolls back a verified calendar ingest.
   *  `prev` is the event as its row held it before this upsert, `null` for a
   *  first sighting: every start's scan lists each stored event again. */
  /** `relisted`: D-403 — fetched again after the owner moved the start date back; its people were
   *  counted when it first came. */
  onEventUpserted?: (payload: ProviderEventPayload, prev?: CanonicalEvent | null, ctx?: { relisted?: true }) => void;
  /** D-124 Phase 2.1 — instance store reference used to flip
   *  `collection_instances.backfill_complete` to true after the
   *  provider's `initialScan` resolves successfully. Optional so test
   *  harnesses that exercise upsert / sync paths without a live
   *  enrollment row don't have to thread one in. Production stacks
   *  always supply it via `composeCalendarStack`. */
  instances?: CollectionInstanceStore;
}

/** Public surface — the Collection registered with the registry plus
 *  the calendar table + provider so the dispatcher can hit them
 *  directly without re-walking the registry. */
export interface CalendarCollection extends Collection {
  /** Host lifecycle fence without running aggregate health queries. */
  readonly stopped?: boolean;
  /** Host-only: prepare asynchronous body storage before a shared commit. */
  prepareVerifiedUpsert?(payload: ProviderEventPayload, expected_version: string | null): Promise<PreparedLocalWrite>;
  prepareVerifiedDelete?(source_id: string, expected_version: string): PreparedLocalWrite;
  /** Settles once the sync started last has caught up with the calendar — its
   *  scan and first poll are done, either of them failing — or has stopped.
   *  `null` until a sync starts: one deferred while the vault is locked has
   *  not. The owner's Re-sync answers on it (`resync-wait.ts`). */
  readonly caughtUp: Promise<void> | null;
  /** Calendar warehouse table backing the dispatcher's read path. */
  readonly table: CalendarCollectionTable;
  /** Live provider used for write-back. The dispatcher calls
   *  `provider.<mutate>` and on verified success hands the returned
   *  `ProviderEventPayload` back to `applyVerifiedUpsert`. */
  readonly provider: CalendarProvider;
  /** Apply a verified upsert to the warehouse — runs the same body-
   *  split (inline vs CAS) as the sync tick. The dispatcher uses this
   *  on `create`/`update`/`rsvp` to keep "remote-wins, verified-then-
   *  reflected" intact. The optional host fence is rechecked after async body
   *  storage and at commit, so a retired connection cannot mirror its reply. */
  applyVerifiedUpsert(payload: ProviderEventPayload, expected_version?: string | null, shouldContinue?: () => boolean,
    onStored?: (db: Database.Database, row: CalendarRowSnapshot) => void): Promise<void>;
  /** Apply a verified delete — drops the row + emits warehouse
   *  events. Used by the dispatcher on `delete`. */
  applyVerifiedDelete(source_id: string, expected_version?: string): void;
}

const stateName = (s: CollectionState): CollectionState => s;

/** Decide inline vs CAS for an event description and persist + return
 *  the body-split fields the table accepts. Mirrors the inline-vs-CAS
 *  branching used by mail-collection.ts. */
const splitDescriptionForStorage = async (
  payload: ProviderEventPayload,
  blobs: BlobStore,
): Promise<{ body_inline?: string; blob_hash?: string; size_bytes: number }> => {
  const description = payload.event.description ?? '';
  const size_bytes = payload.description_bytes;
  if (size_bytes === 0 || description === '') {
    return { size_bytes };
  }
  if (size_bytes <= CALENDAR_INLINE_CUTOFF_BYTES) {
    return { body_inline: description, size_bytes };
  }
  const blob_hash = await blobs.put(Buffer.from(description, 'utf8'));
  return { blob_hash, size_bytes };
};

/** D-198 Slice 5 — project a calendar warehouse snapshot into the generic
 *  `CollectionRecord` the `collection.list` / `collection.get` rpc return. The
 *  snapshot's `hot` set already carries the D-119 display fields (summary /
 *  start_at / end_at / location), so the schema-driven explorer renders it with
 *  no bespoke code. Body follows the same inline-vs-CAS split as mail. */
export const snapshotToCollectionRecord = (snap: CalendarRowSnapshot): CollectionRecord => {
  const record: CollectionRecord = {
    record_id: snap.record_id,
    received_at: snap.received_at,
    modified_at: snap.modified_at,
    size_bytes: snap.size_bytes,
    source_id: snap.source_id,
    hot_fields: { ...snap.hot },
  };
  if (snap.body_inline !== null) record.body_inline = snap.body_inline;
  if (snap.blob_hash !== null) record.blob_hash = snap.blob_hash;
  return record;
};

/** Map the generic list query onto the calendar warehouse query. Only the
 *  fields the calendar table can filter on are carried (limit / modified_since /
 *  calendar_id / status); browse order = most-recent events first.
 *
 *  Generic `since`/`until` are `received_at` bounds. The calendar warehouse list
 *  filters on `start_at` / `modified_at`, NOT a `received_at` range, so it can't
 *  honor them — and a forward cursor walk over them would silently MISS rows
 *  (limit applied on the wrong axis). Rather than return quietly-wrong data we
 *  fail loud: the only callers today (the Data explorer + the calendar
 *  source-walker) never send `since`/`until`. Add real `received_at` filtering +
 *  ordering here if a consumer ever needs it. */
const toCalendarListQuery = (query: CollectionListQuery): CalendarListQuery => {
  if (query.since !== undefined || query.until !== undefined) {
    throw new Error(
      'calendar collection.list does not support since/until (received_at) filtering',
    );
  }
  const out: CalendarListQuery = { order_by: 'start_at', direction: 'desc' };
  if (query.calendar_window !== undefined) {
    out.end_after = query.calendar_window.from;
    out.start_until = query.calendar_window.before;
    out.direction = 'asc';
  }
  if (query.offset !== undefined) out.offset = query.offset;
  if (query.filters?.is_all_day !== undefined) {
    if (typeof query.filters.is_all_day !== 'boolean') throw new Error('calendar is_all_day filter must be a boolean');
    out.is_all_day = query.filters.is_all_day;
  }
  if (query.limit !== undefined) out.limit = query.limit;
  if (query.modified_since !== undefined) out.modified_since = query.modified_since;
  const calendarId = query.filters?.calendar_id;
  if (typeof calendarId === 'string') out.calendar_id = calendarId;
  const status = query.filters?.status;
  if (typeof status === 'string') out.status = status as CalendarListQuery['status'];
  return out;
};

export const createCalendarCollection = (
  opts: CreateCalendarCollectionOptions,
): CalendarCollection => {
  const { db, blobs, gate, bus, slug, provider, log } = opts;
  const nowOf = (): number => opts.now?.() ?? Date.now();

  const table: CalendarCollectionTable = createCalendarTable({
    db,
    slug,
    onBytesChanged: (delta) => { gate.addUsed(delta); },
  });

  const emitter: CollectionEventEmitter = createCollectionEmitter({
    bus,
    platform: 'calendar',
    slug,
    entityType: 'calendar_event',
    now: () => nowOf(),
  });

  const retention: CollectionRetention = createCollectionRetention({
    table,
    platform: 'calendar',
    slug,
    auditLog: opts.auditLog,
    now: () => nowOf(),
    config: () => ({ retentionDays: opts.config().retention_days }),
  });
  /** D-403 — the owner's purge: retention's steps over the events that ended before a date. */
  const purge: CollectionRetention = createCollectionRetention({
    table: { pruneOlderThan: (cutoff) => table.pruneEndedBefore(cutoff) },
    platform: 'calendar',
    slug,
    auditLog: opts.auditLog,
    now: () => nowOf(),
    config: () => ({ retentionDays: 0 }),
  });

  let state: CollectionState = stateName('idle');
  let lastIndexedAt = 0;
  const errors = createRecentErrors(nowOf);
  let stopSync: (() => Promise<void>) | undefined;
  let startInFlight: Promise<void> | null = null;
  let syncGeneration = 0;
  let closed = false;
  /** See `CalendarCollection.caughtUp`; `markCaughtUp` settles it. */
  let caughtUp: Promise<void> | null = null;
  let settleCaughtUp: (() => void) | null = null;
  const markCaughtUp = (): void => {
    settleCaughtUp?.();
    settleCaughtUp = null;
  };

  const bumpError = (msg: string, err: unknown): void => {
    errors.add();
    log?.('warn', msg, { err: err instanceof Error ? err.message : String(err) });
  };

  /** D-403 — the sync start date an owner's purge set (`config.sync_from`): an event that ended
   *  before it is not stored again, whichever listing brings it. Read from the calendar's row, so
   *  a purge takes effect on a calendar that is already syncing; held a few seconds, as a scan
   *  asks once per event. */
  let syncFromCache: { at: number; value: number | undefined } | undefined;
  const syncFrom = (): number | undefined => {
    const at = nowOf();
    if (syncFromCache && at - syncFromCache.at < SYNC_FROM_TTL_MS) return syncFromCache.value;
    let value: number | undefined;
    try {
      const raw = (opts.instances?.get('calendar', slug)?.config as Record<string, unknown> | undefined)?.sync_from;
      value = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined;
    } catch (err) {
      bumpError('calendar sync start read failed', err);
      value = syncFromCache?.value;
    }
    syncFromCache = { at, value };
    return value;
  };
  /** D-403 — the owner moved the start date back (`config.relist`): until a start's listing finishes, it
   *  reaches back to the new date, past the calendar's usual window, and an event that ended before
   *  `until` is one fetched again. Held as briefly as the start date. */
  let relistCache: { at: number; value: CollectionRelist | undefined } | undefined;
  const relist = (): CollectionRelist | undefined => {
    const at = nowOf();
    if (relistCache && at - relistCache.at < SYNC_FROM_TTL_MS) return relistCache.value;
    let value: CollectionRelist | undefined;
    try {
      const raw = (opts.instances?.get('calendar', slug)?.config as Record<string, unknown> | undefined)?.relist;
      value = isCollectionRelist(raw) ? raw : undefined;
    } catch (err) {
      bumpError('calendar re-list read failed', err);
      value = relistCache?.value;
    }
    relistCache = { at, value };
    return value;
  };
  /** A window of `days` back from now, stopped at the sync start date. While the start date was moved
   *  back, the whole way back to it: the calendar's usual 30 days would bring none of the older events. */
  const daysBack = (days: number): number => {
    const from = syncFrom();
    if (from === undefined) return days;
    const toFrom = Math.max(0, nowOf() - from) / DAY_MS;
    return relist() !== undefined ? toFrom : Math.min(days, toFrom);
  };
  /** An event Recued held before: one fetched again after the start date moved back, which the purge took, or one
   *  whose row was under another date until now (`correction`). */
  const heldBefore = (payload: ProviderEventPayload): boolean => {
    if (payload.correction === true) return true;
    const pending = relist();
    return pending !== undefined && payload.event.end_at < pending.until;
  };
  /** An event a listing brings that ended before the sync start date and is not held here: the
   *  owner deleted its copy, and it is not stored again. A row that stands for its whole series
   *  is, and one already held still updates. */
  const beforeSyncStart = (payload: ProviderEventPayload): boolean => {
    const from = syncFrom();
    return from !== undefined && payload.event.end_at < from && !standsForCalendarSeries(payload.event)
      && table.get(payload.event.source_id) === null;
  };

  /** Minimum gap between two `last_synced_at` writes, as mail's: a 30 s poll
   *  would otherwise write the row on every tick. */
  const SYNC_CLOCK_WRITE_INTERVAL_MS = 60_000;
  let lastSyncClockWriteAt = 0;

  /** Advance the instance's `last_synced_at` — what Connections shows as
   *  synced — when a sync completed: the first import, or a provider's clean
   *  poll, including one that found nothing.
   *
   *  ⛔ Nothing wrote it but the owner's Re-sync, so every calendar, empty or
   *  full, read "First sync pending" for good (live, 2026-10-15).
   *
   *  It reports `healthy` alongside, as mail's does: a sync that worked is
   *  the credential's evidence, so a stale `expired` (a Re-sync's probe that
   *  failed) must not outlive the recovery. At once when the row is not
   *  healthy; the minute's throttle bounds only redundant writes. */
  const touchSyncClock = (at?: number): void => {
    const instances = opts.instances;
    if (instances === undefined) return;
    const now = at ?? nowOf();
    try {
      const row = instances.get('calendar', slug);
      if (row === null) return;
      if (provider.kind !== 'ics_feed' && row.auth_state === 'healthy' && now - lastSyncClockWriteAt < SYNC_CLOCK_WRITE_INTERVAL_MS) return;
      instances.updateAuthState('calendar', slug, { auth_state: 'healthy', last_synced_at: now });
      lastSyncClockWriteAt = now;
    } catch (err) {
      // A reporting write must never break a sync that otherwise worked.
      bumpError('calendar sync clock write failed', err);
    }
  };

  /** A rejected credential — on connect, the first import or a poll — marks
   *  the calendar `expired` at once: the healing above must never leave a dead
   *  credential looking healthy. A transient failure changes nothing: a
   *  calendar's writes are refused while it is not healthy, and a network
   *  blip must not refuse them. */
  const markCredentialRejected = (): void => {
    const instances = opts.instances;
    if (instances === undefined) return;
    try {
      const row = instances.get('calendar', slug);
      if (row === null || row.auth_state === 'expired' || row.auth_state === 'unauthorized') return;
      instances.updateAuthState('calendar', slug, { auth_state: 'expired' });
    } catch (err) {
      bumpError('calendar auth state write failed', err);
    }
  };
  /** When a whole sync last succeeded, while none has failed since. */
  let lastSyncAt: number | null = null;
  provider.onSyncOutcome?.((outcome) => {
    if (closed) return;
    lastSyncAt = outcome.ok ? outcome.at : null;
    if (outcome.ok) touchSyncClock(outcome.at);
    else if (outcome.failure === 'auth') markCredentialRejected();
    else if (provider.kind === 'ics_feed') {
      try { opts.instances?.updateAuthState('calendar', slug, { auth_state: 'degraded' }); }
      catch (err) { bumpError('calendar feed sync status write failed', err); }
    }
    markCaughtUp();
  });

  const prepareUpsert = async (
    payload: ProviderEventPayload,
    shouldContinue: () => boolean = () => true,
    expected_version?: string | null,
  ): Promise<() => void> => {
    const assertActive = (): void => {
      if (!shouldContinue()) {
        throw new Error('calendar sync generation is no longer active');
      }
    };
    assertActive();
    const split = await splitDescriptionForStorage(payload, blobs);
    // Large descriptions cross an async blob boundary. Re-check ownership
    // before the SQLite write so stop/lock cannot turn a stale callback into an
    // acknowledgement that advances the provider checkpoint.
    assertActive();
    return () => {
      assertActive();
      const prev = table.upsert({
        ...(expected_version !== undefined ? { expected_version } : {}),
        event: payload.event,
        size_bytes: split.size_bytes,
        ...(split.body_inline !== undefined ? { body_inline: split.body_inline } : {}),
        ...(split.blob_hash !== undefined ? { blob_hash: split.blob_hash } : {}),
        ...(payload.etag !== undefined ? { etag: payload.etag } : {}),
        ...(payload.kept_ical_uid !== undefined ? { kept_ical_uid: payload.kept_ical_uid } : {}),
        now: nowOf(),
      });
      const recordId = `cal:${slug}:${payload.event.source_id}`;
      afterLocalCommit(db, () => withLocalMutationScope(undefined, () => {
        if (prev) {
          // Only a change is an update, named by what changed: a restart's scan
          // lists every stored event again, and each would otherwise wake every
          // `updated` trigger. A correction is no change to the event either:
          // the provider's copy is the same, read differently now; nor is a
          // series rule, a private marking, "no alert" or notes Recued newly reads.
          const changed = calendarEventChanges(prev.event, payload.event)
            .filter(key => key !== 'availability' || prev.event.availability !== undefined);
          if (changed.length > 0 && payload.correction !== true && !calendarRuleLearned(prev.event, payload.event, changed)
            && !calendarMarkingLearned(prev.event, payload.event, changed) && !calendarAlertLearned(prev.event, payload.event, changed)
            && !calendarNotesReadAnew(prev.etag, payload.etag, changed)) {
            emitter.updated(recordId, prev.hot as unknown as Record<string, unknown>, changed);
          }
        } else emitter.created(recordId, heldBefore(payload) ? { in_drain: true } : undefined);
      }));
      afterLocalCommit(db, () => { lastIndexedAt = nowOf(); });
      // If stop raced the synchronous commit, reject anyway: replaying this
      // idempotent upsert is safe, while allowing the retired provider generation
      // to persist a newer cursor is not.
      assertActive();
      if (opts.onEventUpserted) {
        const again = !prev && heldBefore(payload);
        try { afterLocalCommit(db, () => withLocalMutationScope(undefined, () => opts.onEventUpserted!(payload, prev?.event ?? null,
          again ? { relisted: true } : undefined))); }
        catch (err) { bumpError(`calendar onEventUpserted hook failed for ${payload.event.source_id}`, err); }
      }
    };
  };

  const upsertPayload = async (payload: ProviderEventPayload, shouldContinue?: () => boolean,
    expected_version?: string | null): Promise<void> => { (await prepareUpsert(payload, shouldContinue, expected_version))(); };

  const deleteSource = (source_id: string, expected_version?: string, options?: CollectionEmitOptions): void => {
    const result = table.delete(source_id, expected_version);
    if (!result.deleted || !result.prior) return;
    const recordId = `cal:${slug}:${source_id}`;
    afterLocalCommit(db, () => withLocalMutationScope(undefined, () => emitter.deleted(recordId, result.prior!.hot as unknown as Record<string, unknown>, options)));
  };

  /** Remove the rows inside the window that the provider no longer makes — of
   *  one event (`ical_uid`, CalDAV), or of a whole calendar after a listing
   *  that read all of it (CalDAV's scan; Google's and Outlook's listing after
   *  an expired cursor). Read in full before any is removed, so a page
   *  boundary cannot skip one. */
  const reconcileRows = (snapshot: CalendarSeriesSnapshot | CalendarSnapshot): void => {
    const keep = new Set(snapshot.keep);
    const stale: string[] = [];
    for (let offset = 0; ; offset += CALENDAR_MAX_LIST_LIMIT) {
      const rows = table.list({
        calendar_id: snapshot.calendar_id,
        ...('ical_uid' in snapshot ? { ical_uid: snapshot.ical_uid } : {}),
        start_since: snapshot.window.start,
        start_until: snapshot.window.end + 1,
        order_by: 'start_at',
        direction: 'asc',
        limit: CALENDAR_MAX_LIST_LIMIT,
        offset,
      });
      for (const row of rows) if (!keep.has(row.source_id)) stale.push(row.source_id);
      if (rows.length < CALENDAR_MAX_LIST_LIMIT) break;
    }
    const options = 'ical_uid' in snapshot && snapshot.correction ? { in_drain: true } : undefined;
    for (const source_id of stale) deleteSource(source_id, undefined, options);
  };

  const applyFeedSnapshot = async (
    snapshot: CalendarFeedSnapshot, shouldContinue: () => boolean,
  ): Promise<void> => {
    const events = snapshot.events.filter(payload => !beforeSyncStart(payload));
    const writes: Array<() => void> = [];
    for (const payload of events) writes.push(await prepareUpsert(payload, shouldContinue));
    if (!shouldContinue()) throw new Error('calendar sync generation is no longer active');
    commitLocalTransaction(db, () => {
      for (const write of writes) write();
      reconcileRows({
        calendar_id: snapshot.calendar_id,
        window: { start: -8.64e15, end: 8.64e15 },
        keep: events.map(payload => payload.event.source_id),
      });
    });
  };

  const onSyncEvent = async (
    event: CalendarSyncEvent,
    shouldContinue: () => boolean,
  ): Promise<void> => {
    try {
      if (event.kind === 'deleted') {
        deleteSource(event.source_id);
        return;
      }
      if (event.kind === 'series') {
        if (!event.series) throw new Error(`calendar sync series '${event.source_id}' is missing its rows`);
        if (!shouldContinue()) throw new Error('calendar sync generation is no longer active');
        reconcileRows(event.series);
        return;
      }
      if (event.kind === 'calendar') {
        if (!event.calendar) throw new Error(`calendar sync snapshot '${event.source_id}' is missing its rows`);
        if (!shouldContinue()) throw new Error('calendar sync generation is no longer active');
        reconcileRows(event.calendar);
        return;
      }
      if (event.kind === 'feed_snapshot') {
        if (!event.feed_snapshot) throw new Error('Calendar feed refresh is missing its snapshot.');
        await applyFeedSnapshot(event.feed_snapshot, shouldContinue);
        return;
      }
      if (!event.payload) {
        bumpError(`calendar sync ${event.kind} event missing payload`, null);
        throw new Error(
          `calendar sync event '${event.source_id}' is missing its payload`,
        );
      }
      if (beforeSyncStart(event.payload)) return;
      await upsertPayload(event.payload, shouldContinue);
    } catch (err) {
      // A resolved callback is an acknowledgement to cursor-bearing providers.
      // Keep the collection diagnostic but reject so gcal/Graph/CalDAV retain
      // the event's checkpoint and retry it instead of silently skipping it.
      if (event.payload !== undefined || event.kind === 'deleted' || event.kind === 'series' || event.kind === 'calendar' || event.kind === 'feed_snapshot') {
        bumpError(`calendar sync ingest failed for ${event.source_id}`, err);
      }
      throw err;
    }
  };

  const isCurrentGeneration = (generation: number): boolean =>
    !closed && syncGeneration === generation;

  /** ⛔ All-day rows stored before every write was held to days (2026-10-07,
   *  `calendar-days.ts`): an intake form's local midnight, a model's choice, a
   *  time picked for the event. Every reader would place them a day off.
   *  Corrected in place and quietly — the event did not change, only how it was
   *  stored; mostly the local calendar's, since a provider's sync rewrites its
   *  own. */
  const repairAllDayRows = (): void => {
    let rows: CalendarRowSnapshot[];
    try {
      rows = table.listAllDayOffDays();
    } catch (err) {
      bumpError('calendar all-day repair failed', err);
      return;
    }
    for (const row of rows) {
      const days = normalizeAllDaySpan(row.event.start_at, row.event.end_at, row.event.timezone);
      table.upsert({
        event: { ...row.event, ...days },
        size_bytes: row.size_bytes,
        ...(row.body_inline !== null ? { body_inline: row.body_inline } : {}),
        ...(row.blob_hash !== null ? { blob_hash: row.blob_hash } : {}),
        ...(row.etag !== null ? { etag: row.etag } : {}),
        now: nowOf(),
      });
    }
    if (rows.length > 0) log?.('info', `calendar ${slug}: stored ${rows.length} all-day event(s) as days`);
  };

  /** Outlook rows stored before the Graph mapping read an outside invite's
   *  UID out of Exchange's id (`inviteUidFromExchangeId`, 2026-11-22) get it
   *  now, quietly, as a sync would write them. Until then a join by the
   *  invite's UID found none of them; a delta sync rewrites only what
   *  changed, and the window is read again only once a week. */
  const repairExchangeInviteUids = (): void => {
    let rows: CalendarRowSnapshot[];
    try {
      rows = table.listExchangeOutsideIds();
    } catch (err) {
      bumpError('calendar invite UID repair failed', err);
      return;
    }
    let repaired = 0;
    for (const row of rows) {
      const uid = inviteUidFromExchangeId(row.event.ical_uid);
      if (uid === undefined) continue;
      table.upsert({
        event: { ...row.event, ical_uid: uid },
        size_bytes: row.size_bytes,
        ...(row.body_inline !== null ? { body_inline: row.body_inline } : {}),
        ...(row.blob_hash !== null ? { blob_hash: row.blob_hash } : {}),
        ...(row.etag !== null ? { etag: row.etag } : {}),
        now: nowOf(),
      });
      repaired += 1;
    }
    if (repaired > 0) log?.('info', `calendar ${slug}: read ${repaired} invite UID(s) out of Exchange's meeting ids`);
  };

  const runSyncStart = async (generation: number): Promise<void> => {
    state = stateName('syncing');
    repairAllDayRows();
    repairExchangeInviteUids();
    try {
      await provider.connect();
    } catch (err) {
      if (!isCurrentGeneration(generation)) return;
      state = stateName('error');
      bumpError('calendar provider connect failed', err);
      if (calendarSyncFailureOf(err) === 'auth') markCredentialRejected();
      markCaughtUp();
      throw err;
    }
    if (!isCurrentGeneration(generation)) return;

    // D-124 Phase 2.4 — record one sync-level `collection_backfill`
    // activity row at drain completion. `recordImport(start_at)`
    // tags the underlying calendar event date so `data.timeline()`
    // event-axis queries can later show the imported window
    // (e.g. earliest → latest event of the user's 5-year history).
    // `recordFailure()` captures per-event ingest failures (the
    // provider's payload was malformed, retention rejected the
    // body, etc.) without aborting the drain.
    const backfillRecorder = createBackfillAuditRecorder({
      auditLog: opts.auditLog,
      platform: 'calendar',
      slug,
      now: nowOf,
      log,
    });
    // D-403 — the re-list this listing serves, read fresh with the start date; cleared once it is done.
    syncFromCache = undefined; relistCache = undefined;
    const relisting = relist();
    try {
      await provider.initialScan({
        backfill_days: daysBack(opts.config().backfill_days),
        expansion_future_days: opts.config().expansion_future_days,
        expansion_past_days: daysBack(opts.config().expansion_past_days),
        onEvent: async (payload) => {
          if (!isCurrentGeneration(generation)) return false;
          if (beforeSyncStart(payload)) return true;
          try {
            await upsertPayload(payload, () => isCurrentGeneration(generation));
          } catch (err) {
            bumpError(`calendar initialScan ingest failed`, err);
            backfillRecorder.recordFailure();
            throw err;
          }
          if (!isCurrentGeneration(generation)) return false;
          backfillRecorder.recordImport(payload.event.start_at);
          return true;
        },
        onSeries: async (series) => {
          if (!isCurrentGeneration(generation)) return;
          reconcileRows(series);
        },
        onCalendar: async (calendar) => {
          if (!isCurrentGeneration(generation)) return;
          reconcileRows(calendar);
        },
        onFeedSnapshot: async (snapshot) => {
          await applyFeedSnapshot(snapshot, () => isCurrentGeneration(generation));
          for (const payload of snapshot.events) backfillRecorder.recordImport(payload.event.start_at);
        },
      });
      if (!isCurrentGeneration(generation)) return;
      // D-124 Phase 2.1 — flip the denormalized backfill bool
      // exactly once when the provider's initial drain resolves.
      // The provider's cursor (gcal nextSyncToken / graph
      // calendarView range / caldav etagStore) is now stable;
      // future restarts re-enter this code path but the write is
      // idempotent. Threaded as optional so legacy in-memory test
      // harnesses keep working without an instance row.
      try { opts.instances?.markBackfillComplete('calendar', slug); }
      catch (err) { bumpError('calendar markBackfillComplete failed', err); }
      if (relisting !== undefined) {
        try {
          const current = relist();
          if (current?.from === relisting.from && current.until === relisting.until) opts.instances?.updateRelist?.('calendar', slug, null);
          relistCache = undefined;
        } catch (err) { bumpError('calendar re-list clear failed', err); }
      }
      // The first import is a sync too, though it found no events.
      touchSyncClock();
      await backfillRecorder.finish();
    } catch (err) {
      if (!isCurrentGeneration(generation)) return;
      bumpError('calendar initialScan failed', err);
      if (calendarSyncFailureOf(err) === 'auth') markCredentialRejected();
      markCaughtUp();
      await backfillRecorder.finish('failed');
    }
    if (!isCurrentGeneration(generation)) return;
    try {
      const stop = await provider.startSync(async (event) => {
        if (!isCurrentGeneration(generation)) {
          throw new Error('calendar sync generation is no longer active');
        }
        await onSyncEvent(event, () => isCurrentGeneration(generation));
      });
      if (!isCurrentGeneration(generation)) {
        try { await stop(); } catch { /* stale start teardown */ }
        return;
      }
      stopSync = stop;
      state = stateName('connected');
      lastIndexedAt = nowOf();
      // A start polls once before it returns; a provider that reports no
      // outcomes has caught up here.
      if (provider.onSyncOutcome === undefined) markCaughtUp();
    } catch (err) {
      if (!isCurrentGeneration(generation)) return;
      state = stateName('error');
      bumpError('calendar startSync failed', err);
      markCaughtUp();
    }
  };

  const sync: CollectionSyncAdapter = {
    start() {
      if (closed || stopSync) return Promise.resolve();
      if (startInFlight) return startInFlight;
      const generation = syncGeneration;
      caughtUp = new Promise<void>((resolve) => { settleCaughtUp = resolve; });
      let active: Promise<void>;
      active = runSyncStart(generation).finally(() => {
        if (startInFlight === active) startInFlight = null;
      });
      startInFlight = active;
      return active;
    },
    async stop() {
      // Invalidate initial-scan and live-sync callbacks before the first await.
      syncGeneration += 1;
      markCaughtUp();
      state = stateName('disconnected');
      const activeStart = startInFlight;
      const stops: Promise<void>[] = [];
      const failures: unknown[] = [];
      if (stopSync) {
        const s = stopSync;
        stopSync = undefined;
        try {
          stops.push(Promise.resolve(s()).catch((err) => {
            bumpError('calendar stopSync failed', err);
            failures.push(err);
          }));
        } catch (err) {
          bumpError('calendar stopSync failed', err);
          failures.push(err);
        }
      }
      const closeProvider = async (): Promise<void> => {
        try {
          await provider.close();
        } catch (err) {
          bumpError('calendar close failed', err);
          failures.push(err);
        }
      };
      stops.push(closeProvider());
      if (activeStart) stops.push(activeStart.catch(() => undefined));
      // `close()` is also the cancellation signal for a slow provider connect
      // or initial scan: the provider aborts the calls it has in flight, so
      // these settle soon after it. The wait is bounded all the same — this
      // runs inside the lifecycle drain, and a start still unwinding past
      // `STOP_GRACE_MS` can write nothing: the generation bump above refuses
      // its callbacks, and the provider stores no cursor once stopped.
      const deadline = Date.now() + STOP_GRACE_MS;
      const waited = await settleWithin(Promise.all(stops), STOP_GRACE_MS);
      // If that operation acquired a socket after the first close raced past
      // it, seal the late-open window once the owned start has settled (mail's
      // collection lifecycle has the same final fence) — within what is left
      // of the grace, or past it, once the start settles.
      if (activeStart) {
        if (waited === 'settled') await settleWithin(closeProvider(), Math.max(0, deadline - Date.now()));
        else void activeStart.then(closeProvider, closeProvider);
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, 'calendar collection failed to stop');
      }
    },
  };

  const health = (): CollectionHealth => {
    let providerHealth = {
      last_successful_sync_at: 0,
      error_count_24h: 0,
      pending_queue_size: 0,
      pending_series_expansions: 0,
    };
    try { providerHealth = provider.health(); } catch { /* never bubble */ }
    const now = nowOf();
    const calendarHealth: CalendarCollectionHealth = {
      platform: 'calendar',
      slug,
      last_indexed_at: Math.max(lastIndexedAt, providerHealth.last_successful_sync_at),
      pending_queue_size:
        providerHealth.pending_queue_size + providerHealth.pending_series_expansions,
      ...errorsHealth([providerHealth, errors.health()], lastSyncAt),
      state,
      event_count: table.eventCount(),
      upcoming_count_24h: table.upcomingCount(now, UPCOMING_WINDOW_MS),
    };
    return calendarHealth;
  };

  const runRetention = async (): Promise<CollectionPruneResult> => retention.run();

  const applyVerifiedUpsert: CalendarCollection['applyVerifiedUpsert'] = async (payload, expectedVersion, shouldContinue, onStored) => {
    const apply = await prepareUpsert(payload, shouldContinue ? () => !closed && shouldContinue() : undefined, expectedVersion);
    if (!onStored) { apply(); return; }
    commitLocalTransaction(db, () => {
      apply();
      const row = table.get(payload.event.source_id);
      if (!row) throw new Error('The verified calendar event could not be stored.');
      onStored(db, row);
    });
  };
  const applyVerifiedDelete = (source_id: string, expected_version?: string): void => {
    deleteSource(source_id, expected_version);
  };

  // The Collection surface — calendar exposes its own kernel
  // ingredients, so the legacy `collection.list/get/search` rpc
  // against calendar slugs returns empty + no-ops on writes. The
  // table is the canonical source the dispatcher reads from.
  return {
    platform: 'calendar',
    slug,
    gate,
    sync,
    get caughtUp() { return caughtUp; },
    upsert: (_record: CollectionRecord) => { /* legacy surface — dispatcher writes via applyVerifiedUpsert */ },
    delete: (_record_id: string) => false,
    // D-198 Slice 5 — real read surface (the dispatcher still owns writes). The
    // warehouse table backs `collection.get` / `collection.list` so the Data
    // explorer can browse calendar events like mail / files.
    get: (record_id: string): CollectionRecord | null => {
      const snap = table.getByRecordId(record_id);
      return snap === null ? null : snapshotToCollectionRecord(snap);
    },
    list: (query: CollectionListQuery): CollectionRecord[] =>
      table.listSnapshots(toCalendarListQuery(query)).map(snapshotToCollectionRecord),
    search: (_query: CollectionSearchQuery): CollectionSearchMatch[] => [],
    // Unlike `search`, the spelling check is real: the universal search's
    // "did you mean" must hear from every store it searched, calendar included.
    checkSpelling: (query: string) => table.checkSpelling(query),
    health,
    runRetention,
    pruneBefore: (cutoff: number): Promise<CollectionPruneResult> => {
      // The purge set the start date on the row first: read it fresh from here on.
      syncFromCache = undefined;
      relistCache = undefined;
      return purge.runBefore(cutoff);
    },
    async close() {
      closed = true;
      await sync.stop();
    },
    table,
    provider,
    get stopped() { return state === 'disconnected'; },
    applyVerifiedUpsert,
    prepareVerifiedUpsert: async (payload, expectedVersion) => {
      if (provider.kind !== 'local') throw new Error('Only local Calendar can join a local transaction.');
      const apply = await prepareUpsert(payload, () => !closed, expectedVersion);
      return { db, apply: () => {
        if (!db.inTransaction) throw new Error('Prepared Calendar writes require the shared transaction.');
        apply();
      } };
    },
    applyVerifiedDelete,
    prepareVerifiedDelete: (source_id, expected_version) => ({ db, apply: () => deleteSource(source_id, expected_version) }),
  };
};
