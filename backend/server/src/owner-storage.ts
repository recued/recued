/** D-403 (D-403) — what takes space on the owner's server, by kind, and the purge the
 *  owner runs: *"manual for owner to take action"*.
 *
 *  - **The read** (`read`) lists each kind with its items, size where the server already accounts it,
 *    oldest item and growth over 30 days, plus the database file and the space free inside it. Every
 *    figure is an index, a counter, a gate or a grouped read: better-sqlite3 runs on the server's one
 *    thread, so nothing here scans a large table without an index. Cached for a minute.
 *  - **The purge** (`preview`, then `run`) deletes one kind's items older than a date: Records rows by
 *    when they were last saved, runs by when they started, readings by when they were taken. A
 *    preview counts them and hands out a token; a run takes the token within its minute, counts
 *    again, and refuses when the count moved, so it never deletes more than the owner was shown. It
 *    deletes in batches and yields between them, then records itself as a reserve activity
 *    (`source_data_purged`), which no prune deletes.
 *
 *  - **Which kind is growing** (slice 6): each kind's bytes added in 30 days, where the server knows
 *    them, and the kind that added the most, with the disk's room above the floor Recued keeps free
 *    (`storage/disk-room.ts`). The owner's copies have no quota of their own: near the floor, the
 *    kind that grew most is where room is most likely found.
 *
 *  Nothing here deletes on its own (ruling 1). */
import { randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  STORAGE_KIND_GROUPS,
  STORAGE_PURGE_MIN_AGE_MS,
  STORAGE_PURGE_PREVIEW_TTL_MS,
  parseRecordsStorageKind,
  recordsStorageKind,
  storageKeyWords,
  type RecordsPackRef,
  type StorageGrowingKind,
  type StorageKindRow,
  type StorageKindsResponse,
  type StoragePurgePreview,
  type StoragePurgeRunResult,
  type StorageKeepFromResult,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import type { RecordsStore } from './records/store.js';

type RecordsNamespaceSchema = ReturnType<RecordsStore['listNamespaces']>[number]['schema'];
import { readAuditUsageBytes } from './audit-usage-counter.js';
import { collectionTableName } from './collections/table.js';
import { CALENDAR_SERIES_ROW_SQL } from './collections/calendar/calendar-table.js';
import { KeepFromError, type CopiesPurge } from './storage/copies-purge.js';
import type { DiskRoomReading } from './storage/disk-room.js';
import { ReceivedFilesPurgeError, type ReceivedFilesPurge } from './storage/received-files-purge.js';
import type { ConversationsPurge } from './storage/conversations-purge.js';
import { RUN_NOT_HELD_SQL, runCommits } from './storage/run-commits.js';
import { ensureKeptRunsSchema, keptRunIdsBefore, RUN_NOT_KEPT_SQL } from './storage/kept-runs.js';
import { VISITS_KEPT_DAYS, type VisitsPurge } from './storage/visits-purge.js';
import type { WebhookDeliveryStore } from './storage/webhook-delivery-store.js';

const DAY = 86_400_000;
/** Slice 5 — the records that keep something from happening twice (`onceKind`), where this server has them. */
const ONCE_TABLES = [
  'mail_send_claims', 'commitment_evidence_ledger', 'commitment_extraction_ledger', 'message_commitment_ledger',
  'trigger_preapproval_decisions', 'kind_grant_decisions', 'session_grant_decisions', 'browser_pass_decisions',
  'preflight_owner_override_decisions', 'preapproval_vendor_decisions', 'file_lifecycle_receipts', 'project_copy_receipts',
  'project_closeout_receipts',
  'calendar_event_creations', 'email_close_day_replies', 'reminder_triage_receipts', 'reminder_creation_requests',
  'reminder_follow_up_tasks',
  'saved_data_view_creations', 'data_repairs', 'after_update_points', 'claim_link_made',
  // D-410 slice 12a — the stop list: deleting an entry would let the outreach it holds back go (Purpose, §3.2).
  'contact_stop_list',
] as const;
const READ_TTL_MS = 60_000;
const RUN_BATCH = 1_000;
const RECORDS_BATCH = 500;

/** The run log's rows a purge never takes: a reserve row (the ledger of pressure, halts, prunes and
 *  purges), and a run that is held, waiting for the owner's approval (D-157 N.8) or for a peer's answer
 *  (slice 5: it was only the first). As `audit-retention.ts`. */
const NOT_RESERVE = `(json_extract(data, '$.reserve') IS NULL OR json_extract(data, '$.reserve') != 1)`;
const NOT_AWAITING = RUN_NOT_HELD_SQL;
const STARTED = `json_extract(data, '$.started_at')`;
const AT = `json_extract(data, '$.timestamp')`;
const RUNS_BEFORE = `${STARTED} < ? AND ${NOT_RESERVE} AND ${NOT_AWAITING}`;

export class OwnerStorageError extends Error {
  constructor(readonly code: 'unknown_kind' | 'not_purgeable' | 'bad_cutoff' | 'stale_preview' | 'unavailable', message: string) {
    super(message);
    this.name = 'OwnerStorageError';
  }
}

export interface OwnerStorageDeps {
  db: Database.Database;
  records?: Pick<RecordsStore, 'listNamespaces' | 'ownerKindAges' | 'ownerCountOlderThan' | 'ownerDeleteOlderThan'
    | 'ownerCountDatedBefore' | 'ownerDeleteDatedBefore'>;
  /** A pack's name as the Packs screen shows it; null or absent ⇒ its slug in words. */
  packName?: (owner: RecordsPackRef) => string | null;
  /** The storage gates' use, for the copies (mail, calendar, files) and shared data. */
  gates?: () => ReadonlyArray<{ surface: string; used: number }>;
  /** Where a purge records itself. Absent ⇒ the purge still runs, without the record. */
  auditLog?: Pick<AuditLogStore, 'logActivity'>;
  /** The room the disk has left above the floor (`storage/disk-room.ts`). Absent ⇒ no disk line. */
  disk?: () => DiskRoomReading;
  /** D-403 slice 4 — a mailbox's or a calendar's copies from before a date go: its sync start date
   *  moves to the cutoff first (so no listing stores them again), then its rows are pruned through
   *  retention and the blobs they freed deleted (`storage/copies-purge.ts`). `state` says which can
   *  be purged now; Recued's own local calendar never is. Absent ⇒ the copies are shown, not purged. */
  copies?: Pick<CopiesPurge, 'state' | 'purge'> & Partial<Pick<CopiesPurge, 'canKeepFrom' | 'keepFrom'>>;
  /** D-403 slice 4 — received files from before a date whose original stays elsewhere and that nothing
   *  uses (`storage/received-files-purge.ts`). Absent, or not `available` ⇒ shown, not purged. */
  receivedFiles?: Pick<ReceivedFilesPurge, 'available' | 'select' | 'selectAttachments' | 'purge'>;
  /** The owner's time zone (IANA): a Records kind's own `date` goes by the owner's calendar day. Absent ⇒
   *  the server process's. */
  timeZone?: () => string;
  /** D-403 slice 5 — conversations last active before a date, each through the owner's own delete; one
   *  still in use stays (`storage/conversations-purge.ts`). Absent ⇒ shown, not purged. */
  conversations?: Pick<ConversationsPurge, 'available' | 'count' | 'purge'>;
  /** D-403 slice 5 — webhook deliveries received before a date that the store's own prune could take now
   *  (`countReceivedBefore`, `pruneReceivedBefore`). Absent ⇒ shown, not purged. */
  webhooks?: () => Pick<WebhookDeliveryStore, 'countReceivedBefore' | 'pruneReceivedBefore'> | undefined;
  /** D-403 slice 5 — the visits to the server's public pages and links (`storage/visits-purge.ts`). */
  visits?: VisitsPurge;
  now?: () => number;
}

interface Counted { items: number; bytes?: number; oldest_at?: number; newest_at?: number; kept?: number; only_copy?: number;
  attachments?: StoragePurgePreview['attachments'];
  /** The received files a purge takes: the run deletes exactly those it counted. Never in a preview. */
  ids?: readonly string[];
  /** A mailbox's: the attachments that go with its messages, read before any message is deleted. */
  attachmentIds?: readonly string[];
  /** Owner-kept run ids bind a purge to the protection decisions it showed. */
  keptRunIds?: readonly string[];
}

/** The received files' kind (`collection:file:received`). */
const RECEIVED_FILES = 'files:received';

export interface OwnerStorage {
  read(): StorageKindsResponse;
  /** Async: received files are counted after every use of them is read. `by` is one of a Records kind's own
   *  dates (`purge.dates`); absent, it goes by when each row was saved. */
  preview(kind: string, before: number, by?: string): Promise<StoragePurgePreview>;
  run(kind: string, before: number, token: string, by?: string): Promise<StoragePurgeRunResult>;
  /** D-403 — move a mailbox's or a calendar's start date back to `from` (`refetch` on its row): the
   *  copies from then on are fetched again, as copies, never as news. */
  keepFrom(kind: string, from: number): Promise<StorageKeepFromResult>;
}

/** The calendar day an instant falls on in a zone (`YYYY-MM-DD`). */
export const dayIn = (at: number, zone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};
/** The instant a calendar day starts in a zone: the day at midnight UTC, less the zone's offset then,
 *  taken twice so a change of offset that night is followed. */
export const dayStartIn = (day: string, zone: string): number => {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const wall = (at: number): number => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
    const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
    return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  };
  const first = utc - (wall(utc) - utc);
  return utc - (wall(first) - first);
};

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

export const createOwnerStorage = (deps: OwnerStorageDeps): OwnerStorage => {
  const { db } = deps;
  ensureKeptRunsSchema(db);
  const now = deps.now ?? Date.now;
  const tokens = new Map<string, { kind: string; before: number; items: number; expires_at: number; by?: string; keptRunIds?: readonly string[] }>();
  let cached: StorageKindsResponse | undefined;

  /** A read of a table that may not exist on this server (a dbless boot, a store not composed). */
  const optional = <T>(read: () => T): T | undefined => {
    try { return read(); } catch { return undefined; }
  };
  const one = <T>(sql: string, ...params: unknown[]): T => db.prepare(sql).get(...params) as T;
  const hasReadingCorrections = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='asset_reading_correction'").get();
  const readingHistorySource = () => hasReadingCorrections()
    ? '(SELECT as_of,value FROM asset_reading_history UNION ALL SELECT as_of,value FROM asset_reading_correction WHERE restored_at IS NULL)'
    : 'asset_reading_history';

  const database = () => {
    const pageSize = Number(db.pragma('page_size', { simple: true }));
    return { file_bytes: Number(db.pragma('page_count', { simple: true })) * pageSize,
      free_bytes: Number(db.pragma('freelist_count', { simple: true })) * pageSize };
  };

  // ── The kinds ────────────────────────────────────────────────────────────────────────────────
  const recordsKinds = (since: number): StorageKindRow[] => {
    if (!deps.records) return [];
    const ready = new Set(deps.records.listNamespaces().filter((ns) => ns.state.state === 'ready')
      .map((ns) => `${ns.owner.publisher}/${ns.owner.pack_slug}`));
    const names = new Map<string, string>();
    const packWords = (owner: RecordsPackRef): string => {
      const key = `${owner.publisher}/${owner.pack_slug}`;
      if (!names.has(key)) {
        let name: string | null = null;
        try { name = deps.packName?.(owner) ?? null; } catch { name = null; }
        names.set(key, typeof name === 'string' && name.trim() ? name.trim() : storageKeyWords(owner.pack_slug));
      }
      return names.get(key)!;
    };
    const schemas = new Map(deps.records.listNamespaces().map((ns) => [`${ns.owner.publisher}/${ns.owner.pack_slug}`, ns.schema]));
    return deps.records.ownerKindAges(since).map((row) => ({
      kind: recordsStorageKind(row.owner.publisher, row.owner.pack_slug, row.kind),
      group: 'records' as const,
      label: `${packWords(row.owner)} · ${storageKeyWords(row.kind)}`,
      items: row.rows,
      item_words: 'rows',
      bytes: row.payload_bytes,
      ...(row.oldest_updated_at !== null ? { oldest_at: row.oldest_updated_at } : {}),
      added_30d: row.added_since,
      added_bytes_30d: row.added_bytes_since,
      ...(ready.has(`${row.owner.publisher}/${row.owner.pack_slug}`)
        ? { purge: { by: 'saved' as const, export: 'records' as const,
          ...(() => { const dates = ownDates(schemas.get(`${row.owner.publisher}/${row.owner.pack_slug}`), row.kind);
            return dates.length ? { dates } : {}; })() } }
        : { hold: 'not_yet' as const }),
    }));
  };
  /** D-403 — a Records kind's own dates: each `date` or `datetime` field every row has, in the pack's words.
   *  A purge can go by one instead of by when each row was saved. */
  const ownDates = (schema: RecordsNamespaceSchema | undefined, kind: string): Array<{ field: string; label: string; kind: 'date' | 'datetime' }> =>
    (schema?.entities[kind]?.fields ?? []).filter((field) => field.required && (field.kind === 'date' || field.kind === 'datetime'))
      .map((field) => ({ field: field.key, label: field.label?.trim() || storageKeyWords(field.key), kind: field.kind as 'date' | 'datetime' }));

  const runsKind = (since: number): StorageKindRow | undefined => optional(() => {
    const { items, oldest } = one<{ items: number; oldest: number | null }>(`SELECT count(*) AS items, min(${STARTED}) AS oldest FROM audit_entries`);
    const added = one<{ n: number; bytes: number }>(`SELECT count(*) AS n, coalesce(sum(length(data)),0) AS bytes
      FROM audit_entries WHERE ${STARTED} >= ?`, since);
    const activityBytes = optional(() => one<{ bytes: number }>(`SELECT coalesce(sum(length(data)),0) AS bytes
      FROM audit_activities WHERE ${AT} >= ?`, since).bytes) ?? 0;
    const bytes = optional(() => readAuditUsageBytes(db));
    return { kind: 'runs', group: 'activity', label: 'Run history', items, item_words: 'runs',
      ...(bytes !== undefined ? { bytes } : {}), ...(finite(oldest) !== undefined ? { oldest_at: oldest! } : {}), added_30d: added.n,
      added_bytes_30d: added.bytes + activityBytes, purge: { by: 'started', export: 'runs' } };
  });

  const readingsKind = (since: number): StorageKindRow | undefined => optional(() => {
    const row = one<{ items: number; bytes: number; oldest: number | null; added: number; added_bytes: number }>(`SELECT count(*) AS items,
      coalesce(sum(length(value)),0) AS bytes, min(as_of) AS oldest, coalesce(sum(as_of >= ?),0) AS added,
      coalesce(sum(CASE WHEN as_of >= ? THEN length(value) ELSE 0 END),0) AS added_bytes FROM ${readingHistorySource()}`, since, since);
    return { kind: 'reading_history', group: 'assets', label: 'Reading history', items: row.items, item_words: 'readings',
      bytes: row.bytes, ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added, added_bytes_30d: row.added_bytes,
      purge: { by: 'taken' } };
  });

  const conversationsKind = (since: number): StorageKindRow | undefined => optional(() => {
    const row = one<{ items: number; oldest: number | null; added: number }>(`SELECT count(*) AS items, min(last_active_at) AS oldest,
      coalesce(sum(created_at >= ?),0) AS added FROM chat_sessions`, since);
    const live = optional(() => deps.conversations?.available()) === true;
    return { kind: 'conversations', group: 'conversations', label: 'Conversations', items: row.items, item_words: 'conversations',
      ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added,
      ...(live ? { purge: { by: 'active' as const } } : { hold: 'not_yet' as const }) };
  });

  const derivedKind = (since: number): StorageKindRow | undefined => optional(() => {
    const row = one<{ items: number; oldest: number | null; added: number }>(`SELECT count(*) AS items, min(ingested_at) AS oldest,
      coalesce(sum(ingested_at >= ?),0) AS added FROM data_enrichment`, since);
    return { kind: 'derived', group: 'derived', label: 'Derived facts', items: row.items, item_words: 'facts',
      ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added, hold: 'with_source' };
  });

  /** Slice 5 — the deliveries the server's webhooks took in. */
  const webhooksKind = (since: number): StorageKindRow | undefined => optional(() => {
    // Each through `received_at`'s index (§4.2: no scan of a large table).
    const row = one<{ items: number; oldest: number | null; added: number }>(`SELECT (SELECT count(*) FROM webhook_accepted_deliveries) AS items,
      (SELECT min(received_at) FROM webhook_accepted_deliveries) AS oldest,
      (SELECT count(*) FROM webhook_accepted_deliveries WHERE received_at >= ?) AS added`, since);
    const live = optional(() => deps.webhooks?.()) !== undefined;
    return { kind: 'webhook_deliveries', group: 'activity', label: 'Webhook deliveries', items: row.items, item_words: 'deliveries',
      ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added,
      ...(live ? { purge: { by: 'received' as const } } : { hold: 'not_yet' as const }) };
  });
  /** Slice 5 — the visits to the public pages and links. */
  const visitsKind = (since: number): StorageKindRow | undefined => optional(() => {
    if (!deps.visits?.available()) return undefined;
    const row = deps.visits.totals(since);
    return { kind: 'page_visits', group: 'activity', label: 'Page and link visits', items: row.items, item_words: 'visits',
      ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added, purge: { by: 'visited' as const } };
  });
  /** Slice 5 — what visitors sent through a public form or booking page: shown, never purged here. A booking IS
   *  one of these rows (an upcoming booking can have been made months ago), and each is the sealed record of
   *  what a visitor sent, which an answer the owner approved is checked against. Nothing else deletes one. */
  const formPostsKind = (since: number): StorageKindRow | undefined => optional(() => {
    // Each through `submitted_at`'s index.
    const row = one<{ items: number; oldest: number | null; added: number }>(`SELECT (SELECT count(*) FROM reception_form_submission) AS items,
      (SELECT min(submitted_at) FROM reception_form_submission) AS oldest,
      (SELECT count(*) FROM reception_form_submission WHERE submitted_at >= ?) AS added`, since);
    return { kind: 'form_posts', group: 'activity', label: 'Form posts and bookings', items: row.items, item_words: 'posts',
      ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added, hold: 'visitor_record' };
  });
  /** 2026-11-28 — what changed in each record, one entry per change, every pack's (the Records outbox). Shown,
   *  never purged: the change review reads it, and payments, credits and refunds are checked against it (the
   *  owner chose "Receipts only": its delivery receipts go after 30 days, the entries stay). SQLite reads it
   *  through the history index, which holds every column this needs, so no row is read: measured 2026-11-28,
   *  22 ms for 200,000 changes, once a minute at most and only while Storage is open. */
  const historyKind = (since: number): StorageKindRow | undefined => optional(() => {
    const row = one<{ items: number; oldest: number | null; added: number }>(`SELECT count(*) AS items, min(created_at) AS oldest,
      coalesce(sum(created_at >= ?),0) AS added FROM core_record_outbox`, since);
    return row.items > 0
      ? { kind: 'records_history', group: 'records', label: 'Records change history', items: row.items, item_words: 'changes',
        ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), added_30d: row.added, hold: 'history' as const }
      : undefined;
  });
  /** Slice 5 — the small records that keep something from happening twice: a mail sent once, a declined
   *  commitment not proposed again, an old answer not reused, a request not repeated, a repair not run twice.
   *  Shown, never purged: deleting one lets the thing it guards happen again. */
  const onceKind = (): StorageKindRow | undefined => optional(() => {
    let items = 0; let found = false;
    for (const table of ONCE_TABLES) {
      const row = optional(() => one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`));
      if (row) { items += row.n; found = true; }
    }
    return found && items > 0
      ? { kind: 'kept_once', group: 'yours', label: 'Once-only records', items, item_words: 'records', hold: 'once' as const } : undefined;
  });

  /** D-437 §4.8 — what imports have read and not saved yet. `octet_length` reads no long text: 9 ms for 120,000 records
   *  of 6 kB (measured 2026-12-29). */
  const importsKind = (): StorageKindRow | undefined => optional(() => {
    const { items, bytes } = one<{ items: number; bytes: number }>('SELECT count(*) AS items, coalesce(sum(octet_length(body)),0) AS bytes FROM import_rows');
    return items > 0 ? { kind: 'imports', group: 'activity', label: 'Imports under way', items, item_words: 'records', bytes, hold: 'import' as const } : undefined;
  });

  const knowledgeKind = (): StorageKindRow | undefined => optional(() => ({
    kind: 'knowledge', group: 'yours', label: 'Your knowledge', items: one<{ n: number }>('SELECT count(*) AS n FROM user_memory').n,
    item_words: 'notes', hold: 'yours' as const,
  }));
  /** D-419 — the owner's goals, each with its readings and its trail: kept until the owner deletes the goal, on its page. */
  const goalsKind = (): StorageKindRow | undefined => optional(() => {
    const { n } = one<{ n: number }>('SELECT count(*) AS n FROM goals');
    return n > 0 ? { kind: 'goals', group: 'yours', label: 'Your goals', items: n, item_words: 'goals', hold: 'yours' as const } : undefined;
  });

  /** A copy's items, oldest and the last 30 days, from its table: `received_at` is indexed on every
   *  copy but a calendar's, whose table is small. Absent when the table is not there yet. */
  const copyCounts = (platform: 'mail' | 'calendar' | 'file', slug: string, since: number) => optional(() => {
    const table = collectionTableName(platform, slug);
    const all = one<{ items: number; oldest: number | null }>(`SELECT count(*) AS items, min(received_at) AS oldest FROM ${table}`);
    const added = one<{ n: number; bytes: number }>(`SELECT count(*) AS n, coalesce(sum(size_bytes),0) AS bytes FROM ${table}
      WHERE received_at >= ?`, since);
    return { items: all.items, ...(all.oldest !== null ? { oldest_at: all.oldest } : {}), added_30d: added.n, added_bytes_30d: added.bytes };
  });

  /** A mailbox's or a calendar's sync start date, from its row (`collection_instances`), when a
   *  purge set one. */
  const syncFromOf = (platform: 'mail' | 'calendar', slug: string): number | undefined => optional(() => {
    const row = one<{ at: unknown } | undefined>(`SELECT json_extract(config_json, '$.sync_from') AS at FROM collection_instances
      WHERE platform = ? AND slug = ?`, platform, slug);
    return typeof row?.at === 'number' && row.at > 0 ? row.at : undefined;
  });
  /** Whether a mailbox's or a calendar's copies can be purged now. */
  const copyState = (platform: 'mail' | 'calendar', slug: string) => optional(() => deps.copies?.state(platform, slug));
  /** How far back a start date can usefully move: a mailbox lists no further than where its history starts
   *  (D-413 slice 3: its year setting, `history_from`; all mail reaches back to any date; a mailbox enrolled
   *  before slice 3, its `backfill_days` counted back from now), a calendar reaches back to whatever date it is given. */
  const refetchOf = (platform: 'mail' | 'calendar', slug: string): { earliest_at?: number } => {
    if (platform !== 'mail') return {};
    const row = optional(() => one<{ days: unknown; history: unknown } | undefined>(`SELECT
      json_extract(config_json, '$.backfill_days') AS days, json_extract(config_json, '$.history_from') AS history
      FROM collection_instances WHERE platform = 'mail' AND slug = ?`, slug));
    if (row?.history === 'all') return {};
    if (typeof row?.history === 'number' && row.history > 0) return { earliest_at: row.history };
    const days = row?.days;
    return typeof days === 'number' && days > 0 ? { earliest_at: now() - days * DAY } : {};
  };
  /** Whether received files can be purged now. */
  const receivedFilesLive = (): boolean => optional(() => deps.receivedFiles?.available()) === true;
  /** A received-files step whose uses could not all be read, or whose chat history is still being
   *  indexed, says so to the owner. */
  const filesStep = async <T>(step: () => Promise<T>): Promise<T> => {
    try { return await step(); } catch (error) {
      if (error instanceof ReceivedFilesPurgeError) throw new OwnerStorageError('unavailable', error.message);
      throw error;
    }
  };
  /** A calendar's events that ended before a date, but for the rows that stand for their whole series. */
  const calendarEnded = (slug: string, before: number) => {
    const table = collectionTableName('calendar', slug);
    const row = one<{ items: number; bytes: number; oldest: number | null; newest: number | null }>(`SELECT count(*) AS items,
      coalesce(sum(size_bytes),0) AS bytes, min(end_at) AS oldest, max(end_at) AS newest FROM ${table}
      WHERE end_at < ? AND NOT (${CALENDAR_SERIES_ROW_SQL})`, before);
    const kept = one<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE end_at < ? AND ${CALENDAR_SERIES_ROW_SQL}`, before).n;
    return { items: row.items, bytes: row.bytes, ...(row.oldest !== null ? { oldest_at: row.oldest } : {}),
      ...(row.newest !== null ? { newest_at: row.newest } : {}), ...(kept > 0 ? { kept } : {}) };
  };

  /** The copies and the shared data, from their gates: a size, and for a copy its counts. */
  const gatedKinds = (since: number): StorageKindRow[] => (optional(() => deps.gates?.() ?? []) ?? []).flatMap((gate): StorageKindRow[] => {
    const copy = /^collection:(mail|calendar|file):(.+)$/u.exec(gate.surface);
    if (copy) {
      const platform = copy[1] as 'mail' | 'calendar' | 'file';
      const slug = copy[2]!;
      const words = platform === 'mail' ? 'Mail copies' : platform === 'calendar' ? 'Calendar copies' : 'File copies';
      const state = platform === 'file' ? undefined : copyState(platform, slug);
      const keptFrom = platform === 'file' ? undefined : syncFromOf(platform, slug);
      // A calendar's oldest goes by when its events ended, as its purge does.
      const ended = platform === 'calendar' && state === 'live'
        ? optional(() => one<{ oldest: number | null }>(`SELECT min(end_at) AS oldest FROM ${collectionTableName('calendar', slug)}`).oldest)
        : undefined;
      // A watched folder's files are the folder's: Recued keeps what it read from them, and its next
      // scan reads them again. Received files go by when Recued received them, once every use of them
      // can be checked (`storage/received-files-purge.ts`).
      const filesLive = platform === 'file' && slug === 'received' && receivedFilesLive();
      const hold = platform === 'file' ? (slug === 'received' ? 'not_yet' as const : 'from_folder' as const)
        : state === 'only_copy' ? 'only_copy' as const : 'resyncs' as const;
      return [{ kind: `${platform === 'file' ? 'files' : platform}:${slug}`, group: 'copies', label: `${words} · ${slug}`,
        item_words: platform === 'mail' ? 'messages' : platform === 'calendar' ? 'events' : 'files',
        bytes: gate.used, ...(copyCounts(platform, slug, since) ?? {}),
        ...(typeof ended === 'number' ? { oldest_at: ended } : {}),
        ...(state === 'live' || filesLive
          ? { purge: { by: platform === 'calendar' ? 'ended' as const : 'received' as const } } : { hold }),
        ...(keptFrom !== undefined ? { kept_from: keptFrom } : {}),
        ...(keptFrom !== undefined && state === 'live' && platform !== 'file' && optional(() => deps.copies?.canKeepFrom?.()) === true
          ? { refetch: refetchOf(platform, slug) } : {}) }];
    }
    if (gate.surface === 'shared_store') {
      return [{ kind: 'shared', group: 'yours', label: 'Shared data', item_words: 'items', bytes: gate.used, hold: 'yours' }];
    }
    return [];
  });

  const read = (): StorageKindsResponse => {
    const at = now();
    // The minute's cache holds unless the disk changed level: "full" must not read as "room" for
    // up to a minute after it filled, nor the other way round after a purge or a new floor.
    const level = optional(() => deps.disk?.())?.level;
    if (cached && at - cached.measured_at < READ_TTL_MS && cached.disk?.level === level) return cached;
    const since = at - 30 * DAY;
    const kinds = [
      ...recordsKinds(since),
      historyKind(since),
      runsKind(since), readingsKind(since), conversationsKind(since), derivedKind(since), knowledgeKind(), goalsKind(),
      webhooksKind(since), visitsKind(since), formPostsKind(since), importsKind(), onceKind(),
      ...gatedKinds(since),
    ].filter((kind): kind is StorageKindRow => kind !== undefined);
    const order = (kind: StorageKindRow) => STORAGE_KIND_GROUPS.indexOf(kind.group);
    kinds.sort((a, b) => order(a) - order(b) || (b.bytes ?? 0) - (a.bytes ?? 0) || a.label.localeCompare(b.label));
    // Slice 6 — the kind that added the most bytes; ties go to the first in the view's order.
    const growing = kinds.reduce<StorageGrowingKind | undefined>((best, kind) =>
      (kind.added_bytes_30d ?? 0) > (best?.added_bytes_30d ?? 0)
        ? { kind: kind.kind, label: kind.label, added_bytes_30d: kind.added_bytes_30d! } : best, undefined);
    const room = optional(() => deps.disk?.());
    cached = { measured_at: at, database: database(), kinds,
      ...(room ? { disk: { ...(room.free_bytes !== null ? { free_bytes: room.free_bytes } : {}), floor_bytes: room.floor_bytes, level: room.level } } : {}),
      ...(growing ? { growing } : {}) };
    return cached;
  };

  // ── The purge ────────────────────────────────────────────────────────────────────────────────
  /** A Records kind's own date a purge goes by, with the cutoff in that field's own form. */
  const datedBy = (kind: string, by: string, before: number) => {
    const pack = parseRecordsStorageKind(kind);
    const ns = pack ? optional(() => deps.records?.listNamespaces()
      .find((entry) => entry.owner.publisher === pack.publisher && entry.owner.pack_slug === pack.pack_slug)) : undefined;
    const field = pack && ns ? ownDates(ns.schema, pack.kind).find((date) => date.field === by) : undefined;
    if (!pack || !field) throw new OwnerStorageError('bad_cutoff', `${kind} keeps no date '${by}' on every row`);
    const zone = optional(() => deps.timeZone?.()) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { pack, field, zone, cutoff: field.kind === 'date' ? dayIn(before, zone) : before };
  };
  /** A date field's value as the epoch ms the view shows: a day from its start in the owner's zone. */
  const asInstant = (value: string | number | null, zone: string): number | undefined =>
    typeof value === 'number' ? value : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? dayStartIn(value, zone) : undefined;

  const count = async (kind: string, before: number, by?: string): Promise<Counted> => {
    const pack = parseRecordsStorageKind(kind);
    if (pack && by !== undefined) {
      if (!deps.records) throw new OwnerStorageError('unknown_kind', `${kind} is not a kind this server holds`);
      const dated = datedBy(kind, by, before);
      const row = deps.records.ownerCountDatedBefore({ publisher: pack.publisher, pack_slug: pack.pack_slug }, pack.kind, by, dated.cutoff);
      const oldest = asInstant(row.oldest, dated.zone); const newest = asInstant(row.newest, dated.zone);
      return { items: row.rows, bytes: row.payload_bytes, ...(oldest !== undefined ? { oldest_at: oldest } : {}),
        ...(newest !== undefined ? { newest_at: newest } : {}) };
    }
    if (by !== undefined) throw new OwnerStorageError('bad_cutoff', `${kind} goes only by its own date`);
    if (pack) {
      if (!deps.records) throw new OwnerStorageError('unknown_kind', `${kind} is not a kind this server holds`);
      const row = deps.records.ownerCountOlderThan({ publisher: pack.publisher, pack_slug: pack.pack_slug }, pack.kind, before);
      return { items: row.rows, bytes: row.payload_bytes, ...(row.oldest !== null ? { oldest_at: row.oldest } : {}),
        ...(row.newest !== null ? { newest_at: row.newest } : {}) };
    }
    if (kind === 'runs') {
      const purgeable = `${RUNS_BEFORE} AND ${RUN_NOT_KEPT_SQL}`;
      const runs = one<{ items: number; bytes: number; oldest: number | null; newest: number | null }>(`SELECT count(*) AS items,
        coalesce(sum(length(data)),0) AS bytes, min(${STARTED}) AS oldest, max(${STARTED}) AS newest FROM audit_entries
        WHERE ${purgeable}`, before);
      const activities = one<{ bytes: number }>(`SELECT coalesce(sum(length(data)),0) AS bytes FROM audit_activities
        WHERE ${AT} < ? AND ${NOT_RESERVE}`, before);
      // Slice 5 — and the commits that go with those runs: each action they took, with its arguments and output.
      const commits = optional(() => runCommits(db)?.bytesOfRuns(purgeable, before)) ?? 0;
      const keptRunIds = keptRunIdsBefore(db, before);
      return { items: runs.items, bytes: runs.bytes + activities.bytes + commits, keptRunIds,
        ...(keptRunIds.length ? { kept: keptRunIds.length } : {}), ...(finite(runs.oldest) !== undefined ? { oldest_at: runs.oldest! } : {}),
        ...(finite(runs.newest) !== undefined ? { newest_at: runs.newest! } : {}) };
    }
    const webhooks = kind === 'webhook_deliveries' ? optional(() => deps.webhooks?.()) : undefined;
    if (webhooks) {
      const found = webhooks.countReceivedBefore(before, now());
      return { items: found.deliveries, bytes: found.bytes, ...(found.oldest !== null ? { oldest_at: found.oldest } : {}),
        ...(found.newest !== null ? { newest_at: found.newest } : {}), ...(found.kept > 0 ? { kept: found.kept } : {}) };
    }
    if (kind === 'page_visits' && deps.visits?.available()) {
      // ⛔ The Abuse Inbox reads the last 7 days: no purge takes them.
      if (before > now() - VISITS_KEPT_DAYS * DAY) {
        throw new OwnerStorageError('bad_cutoff', `visits keep their last ${String(VISITS_KEPT_DAYS)} days: the Abuse Inbox reads them. Choose a date before then`);
      }
      const found = deps.visits.count(before);
      return { items: found.items, bytes: found.bytes, ...(found.oldest !== null ? { oldest_at: found.oldest } : {}),
        ...(found.newest !== null ? { newest_at: found.newest } : {}) };
    }
    if (kind === 'conversations' && optional(() => deps.conversations?.available()) === true) {
      const found = deps.conversations!.count(before);
      return { items: found.items, bytes: found.bytes, ...(found.oldest_at !== undefined ? { oldest_at: found.oldest_at } : {}),
        ...(found.newest_at !== undefined ? { newest_at: found.newest_at } : {}), ...(found.kept > 0 ? { kept: found.kept } : {}) };
    }
    if (kind === 'reading_history') {
      const row = one<{ items: number; bytes: number; oldest: number | null; newest: number | null }>(`SELECT count(*) AS items,
        coalesce(sum(length(value)),0) AS bytes, min(as_of) AS oldest, max(as_of) AS newest FROM ${readingHistorySource()} WHERE as_of < ?`, before);
      return { items: row.items, bytes: row.bytes, ...(row.oldest !== null ? { oldest_at: row.oldest } : {}), ...(row.newest !== null ? { newest_at: row.newest } : {}) };
    }
    const calendar = /^calendar:(.+)$/u.exec(kind);
    if (calendar && copyState('calendar', calendar[1]!) === 'live') return calendarEnded(calendar[1]!, before);
    if (kind === RECEIVED_FILES && receivedFilesLive()) {
      const found = await filesStep(() => deps.receivedFiles!.select(before));
      return { items: found.items, bytes: found.bytes, ...(found.oldest_at !== undefined ? { oldest_at: found.oldest_at } : {}),
        ...(found.newest_at !== undefined ? { newest_at: found.newest_at } : {}), ...(found.kept > 0 ? { kept: found.kept } : {}),
        ...(found.only_copy > 0 ? { only_copy: found.only_copy } : {}), ids: found.ids };
    }
    const mail = /^mail:(.+)$/u.exec(kind);
    if (mail && copyState('mail', mail[1]!) === 'live') {
      const row = one<{ items: number; bytes: number; oldest: number | null; newest: number | null }>(`SELECT count(*) AS items,
        coalesce(sum(size_bytes),0) AS bytes, min(received_at) AS oldest, max(received_at) AS newest
        FROM ${collectionTableName('mail', mail[1]!)} WHERE received_at < ?`, before);
      // Their attachments go with them when nothing else uses them. ⛔ Read before any message is
      // deleted: a use that cannot be checked refuses the purge with nothing gone.
      const files = receivedFilesLive() ? await filesStep(() => deps.receivedFiles!.selectAttachments(mail[1]!, before)) : undefined;
      return { items: row.items, bytes: row.bytes, ...(row.oldest !== null ? { oldest_at: row.oldest } : {}),
        ...(row.newest !== null ? { newest_at: row.newest } : {}),
        ...(files && (files.items > 0 || files.kept > 0)
          ? { attachments: { items: files.items, bytes: files.bytes, ...(files.kept > 0 ? { kept: files.kept } : {}) } } : {}),
        ...(files ? { attachmentIds: files.ids } : {}) };
    }
    const known = read().kinds.find((row) => row.kind === kind);
    if (!known) throw new OwnerStorageError('unknown_kind', `${kind} is not a kind this server holds`);
    throw new OwnerStorageError('not_purgeable', known.hold === 'only_copy'
      ? `${kind} holds the only copy of its items: each is deleted where it is shown, never by date here`
      : `${kind} can't be purged here yet`);
  };

  const checkCutoff = (before: number) => {
    if (!Number.isSafeInteger(before) || before <= 0) throw new OwnerStorageError('bad_cutoff', 'before must be an epoch ms');
    if (before > now() - STORAGE_PURGE_MIN_AGE_MS) throw new OwnerStorageError('bad_cutoff', 'a purge keeps the last day: choose a date at least a day ago');
  };

  const preview = async (kind: string, before: number, by?: string): Promise<StoragePurgePreview> => {
    checkCutoff(before);
    const { ids: _ids, attachmentIds: _attachments, keptRunIds, ...counted } = await count(kind, before, by);
    const at = now();
    for (const [token, held] of tokens) if (held.expires_at <= at) tokens.delete(token);
    const token = randomBytes(16).toString('hex');
    const expires_at = at + STORAGE_PURGE_PREVIEW_TTL_MS;
    tokens.set(token, { kind, before, items: counted.items, expires_at, keptRunIds, ...(by !== undefined ? { by } : {}) });
    return { kind, before, ...(by !== undefined ? { by } : {}), ...counted, token, expires_at };
  };

  const purgeRecords = async (kind: string, before: number, by?: string) => {
    const pack = parseRecordsStorageKind(kind)!;
    const owner = { publisher: pack.publisher, pack_slug: pack.pack_slug };
    let deleted = 0; let blocked = 0; let bytes = 0;
    if (by !== undefined) {
      // By the kind's own date: each batch starts after the last row the one before read, and a row saved
      // once the run began stays.
      const { cutoff } = datedBy(kind, by, before);
      const savedBefore = now();
      let after: { value: string | number; pk: string } | undefined;
      for (;;) {
        const batch = deps.records!.ownerDeleteDatedBefore(owner, pack.kind, by, cutoff, savedBefore, RECORDS_BATCH, after);
        deleted += batch.deleted; blocked += batch.blocked; bytes += batch.payload_bytes;
        if (!batch.last || batch.deleted + batch.blocked < RECORDS_BATCH) break;
        after = batch.last;
        await yieldToLoop();
      }
      return { deleted, blocked, bytes_freed: bytes };
    }
    for (;;) {
      // The rows a reference holds stay the oldest, so the next batch starts after them.
      const batch = deps.records!.ownerDeleteOlderThan(owner, pack.kind, before, RECORDS_BATCH, blocked);
      deleted += batch.deleted; blocked += batch.blocked; bytes += batch.payload_bytes;
      if (batch.deleted + batch.blocked < RECORDS_BATCH) break;
      await yieldToLoop();
    }
    return { deleted, blocked, bytes_freed: bytes };
  };

  const purgeRuns = async (before: number, reviewedKeeps: readonly string[]) => {
    const usage = () => optional(() => readAuditUsageBytes(db));
    const startBytes = usage();
    // A keep added during a purge takes effect immediately. Releasing a
    // reviewed keep makes that run eligible for the next purge.
    const protectedAtReview = JSON.stringify(reviewedKeeps);
    const pick = db.prepare(`SELECT key, json_extract(data, '$.commit_status') AS status FROM audit_entries
      WHERE ${RUNS_BEFORE} AND ${RUN_NOT_KEPT_SQL}
        AND key NOT IN (SELECT value FROM json_each(?)) LIMIT ${RUN_BATCH}`);
    const dropRun = db.prepare('DELETE FROM audit_entries WHERE key = ?');
    // Each run's provenance links go with it: `links.memory_id` is the run's id.
    const dropLinks = optional(() => db.prepare('DELETE FROM links WHERE memory_id = ?'));
    // Slice 5 — and its commits, but those a failed run, a reviewed execution or the owner still needs.
    const commits = optional(() => runCommits(db));
    let commitBytes = 0;
    let deleted = 0;
    const batch = db.transaction(() => {
      const runs = pick.all(before, protectedAtReview) as Array<{ key: string; status: unknown }>;
      if (runs.length === 0) return 0;
      const freed = commits?.bytesOfRuns('key IN (SELECT value FROM json_each(?))', JSON.stringify(runs.map(run => run.key))) ?? 0;
      for (const run of runs) {
        dropRun.run(run.key);
        dropLinks?.run(run.key);
        commits?.drop(run.key, run.status);
      }
      commitBytes += freed;
      return runs.length;
    });
    for (;;) {
      const removed = batch.immediate();
      if (!removed) break;
      deleted += removed;
      await yieldToLoop();
    }
    const dropActivities = db.prepare(`DELETE FROM audit_activities WHERE rowid IN
      (SELECT rowid FROM audit_activities WHERE ${AT} < ? AND ${NOT_RESERVE} LIMIT ${RUN_BATCH})`);
    while (dropActivities.run(before).changes > 0) await yieldToLoop();
    const endBytes = usage();
    const { kept } = one<{ kept: number }>(`SELECT count(*) AS kept FROM audit_entries
      WHERE ${STARTED} < ? AND (NOT (${RUN_NOT_KEPT_SQL}) OR key IN (SELECT value FROM json_each(?)))`, before, protectedAtReview);
    return { deleted, blocked: 0, ...(kept ? { kept } : {}),
      ...(startBytes !== undefined && endBytes !== undefined ? { bytes_freed: Math.max(0, startBytes - endBytes) + commitBytes } : {}) };
  };

  const purgeReadings = async (before: number, bytes?: number) => {
    const drop = db.prepare(`DELETE FROM asset_reading_history WHERE rowid IN
      (SELECT rowid FROM asset_reading_history WHERE as_of < ? LIMIT 2000)`);
    let deleted = 0;
    for (;;) {
      const changes = drop.run(before).changes;
      if (!changes) break;
      deleted += changes;
      await yieldToLoop();
    }
    if (hasReadingCorrections()) {
      const dropMarked = db.prepare(`DELETE FROM asset_reading_correction WHERE rowid IN
        (SELECT rowid FROM asset_reading_correction WHERE as_of < ? LIMIT 2000) RETURNING restored_at`);
      for (;;) {
        const removed = dropMarked.all(before) as Array<{ restored_at: number | null }>;
        if (!removed.length) break;
        deleted += removed.filter(row => row.restored_at === null).length;
        await yieldToLoop();
      }
    }
    return { deleted, blocked: 0, ...(bytes !== undefined ? { bytes_freed: bytes } : {}) };
  };

  /** A mailbox's or a calendar's copies, then the attachments the mailbox's messages took with them:
   *  those this run counted, each only if no conversation or read took it up since. */
  const purgeCopies = async (platform: 'mail' | 'calendar', slug: string, before: number, attachmentIds?: readonly string[]) => {
    const copies = await deps.copies!.purge(platform, slug, before);
    const attachments = attachmentIds && attachmentIds.length > 0
      ? await filesStep(() => deps.receivedFiles!.purge(attachmentIds)) : undefined;
    return { ...copies, blocked: 0, ...(attachments ? { attachments } : {}) };
  };

  const run = async (kind: string, before: number, token: string, by?: string): Promise<StoragePurgeRunResult> => {
    checkCutoff(before);
    const held = tokens.get(token);
    tokens.delete(token);
    if (!held || held.kind !== kind || held.before !== before || held.by !== by || held.expires_at <= now()) {
      throw new OwnerStorageError('stale_preview', 'That preview has expired. Preview again.');
    }
    const counted = await count(kind, before, by);
    if (counted.items !== held.items) {
      throw new OwnerStorageError('stale_preview', `The items changed since the preview (${String(held.items)}, now ${String(counted.items)}). Preview again.`);
    }
    if (JSON.stringify(counted.keptRunIds) !== JSON.stringify(held.keptRunIds)) {
      throw new OwnerStorageError('stale_preview', 'The kept runs changed. Preview again.');
    }
    const copy = /^(mail|calendar):(.+)$/u.exec(kind);
    const result: Omit<StoragePurgeRunResult, 'kind' | 'before'> = parseRecordsStorageKind(kind) ? await purgeRecords(kind, before, by)
      : kind === 'runs' ? await purgeRuns(before, counted.keptRunIds ?? [])
        : kind === 'conversations' ? await deps.conversations!.purge(before)
          : kind === 'webhook_deliveries' ? (() => {
            const pruned = deps.webhooks!()!.pruneReceivedBefore(before, now());
            return { deleted: pruned.deliveries_deleted, blocked: 0, ...(counted.bytes !== undefined ? { bytes_freed: counted.bytes } : {}) };
          })()
            : kind === 'page_visits' ? { ...(await deps.visits!.purge(before)), blocked: 0 }
        : copy ? await purgeCopies(copy[1] as 'mail' | 'calendar', copy[2]!, before, counted.attachmentIds)
          // The files this run counted, each only if nothing took it up since.
          : counted.ids ? await filesStep(() => deps.receivedFiles!.purge(counted.ids!))
            : await purgeReadings(before, counted.bytes);
    cached = undefined;
    if (deps.auditLog && result.deleted > 0) {
      try {
        await deps.auditLog.logActivity({ activity_id: '', timestamp: now(), action: 'source_data_purged', target: `storage:${kind}`,
          detail: JSON.stringify({ by: 'owner', kind, before, ...(by !== undefined ? { dated_by: by } : {}), deleted: result.deleted, blocked: result.blocked,
            ...(result.kept !== undefined ? { kept: result.kept } : {}),
            ...(result.bytes_freed !== undefined ? { bytes_freed: result.bytes_freed } : {}),
            ...(result.attachments ? { attachments: result.attachments } : {}) }) });
      } catch { /* the purge happened; its record is best-effort, as a connection teardown's is */ }
    }
    return { kind, before, ...(by !== undefined ? { by } : {}), ...result };
  };

  const keepFrom = async (kind: string, from: number): Promise<StorageKeepFromResult> => {
    const copy = /^(mail|calendar):(.+)$/u.exec(kind);
    if (!copy) throw new OwnerStorageError('not_purgeable', `${kind} has no start date to move back`);
    const platform = copy[1] as 'mail' | 'calendar';
    const slug = copy[2]!;
    if (!Number.isSafeInteger(from) || from <= 0) throw new OwnerStorageError('bad_cutoff', 'from must be an epoch ms');
    if (from > now()) throw new OwnerStorageError('bad_cutoff', 'Choose a date in the past.');
    if (!deps.copies?.keepFrom || optional(() => deps.copies?.canKeepFrom?.()) !== true || copyState(platform, slug) !== 'live') {
      throw new OwnerStorageError('not_purgeable', `${kind} can't fetch older copies again here`);
    }
    try {
      const moved = await deps.copies.keepFrom(platform, slug, from);
      cached = undefined;
      return { kind, ...moved };
    } catch (error) {
      if (error instanceof KeepFromError) {
        throw new OwnerStorageError(error.code === 'not_live' ? 'not_purgeable' : 'bad_cutoff', error.message);
      }
      throw error;
    }
  };

  return { read, preview, run, keepFrom };
};
