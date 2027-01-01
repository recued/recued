/** D-403 (D-403) — what takes space on the owner's server, by kind, and a purge the
 *  owner runs: "manual for owner to take action".
 *
 *  The wire shape of `storage.kinds.read`, `storage.purge.preview` and `storage.purge.run`. Counts,
 *  sizes and dates only, never content. */

/** Where a kind sits in the view, in order. */
export const STORAGE_KIND_GROUPS = ['records', 'activity', 'assets', 'copies', 'conversations', 'derived', 'yours'] as const;
export type StorageKindGroup = (typeof STORAGE_KIND_GROUPS)[number];

/** Why a kind can't be purged here, said in one word on its row:
 *  - `yours`: the owner's own (knowledge, shared data), never deleted here;
 *  - `with_source`: derived from other data, it goes when that goes;
 *  - `resyncs`: a copy a sync would bring back;
 *  - `only_copy`: held nowhere else (Recued's own local calendar, the files the owner uploaded or
 *    was sent through a drop link): deleted one at a time where it is shown, never by date here
 *    (the owner, 2026-11-27, choosing "Leave them out");
 *  - `from_folder`: a folder Recued watches; the files are the folder's, and Recued keeps only what
 *    it read from them, which its next scan reads again;
 *  - `not_yet`: a later slice of D-403;
 *  - `once`: kept so nothing happens twice (a mail sent once, a declined commitment not proposed again):
 *    deleting one lets the thing it guards happen again. Never purged;
 *  - `visitor_record`: what visitors sent through a public form or booking page. A booking is one, and each
 *    is the sealed record an approved answer is checked against. Never purged;
 *  - `history`: what changed in each record, one entry per change (the Records outbox). The change review reads
 *    it, and payments, credits and refunds are checked against it, so it is never purged; only its delivery
 *    receipts go, 30 days after each change finished delivering (the owner, 2026-11-28: "Receipts only");
 *  - `import` (D-437 §4.8): what an import has read and not saved yet. It goes when the import ends. */
export type StorageKindHold =
  | 'yours' | 'with_source' | 'resyncs' | 'only_copy' | 'from_folder' | 'not_yet' | 'once' | 'visitor_record' | 'history' | 'import';

/** One kind of stored data. */
export interface StorageKindRow {
  /** Stable id: `records:<publisher>/<pack_slug>/<kind>`, `runs`, `reading_history`, … */
  kind: string;
  group: StorageKindGroup;
  /** The owner's words: "Body signals · Daily metric", "Run history". */
  label: string;
  /** The items it holds: rows, runs, messages. Absent when only its size is known (a copy's gate). */
  items?: number;
  /** What the items are called, plural: "rows", "runs", "messages". */
  item_words: string;
  /** Bytes, where the server already accounts them; absent when it does not. */
  bytes?: number;
  /** Epoch ms of the oldest item, by `purge.by` when the kind can be purged. */
  oldest_at?: number;
  /** Items added in the last 30 days. */
  added_30d?: number;
  /** Bytes those items take, where the server knows them (slice 6: which kind is growing). */
  added_bytes_30d?: number;
  /** Present when the owner can delete this kind's items older than a date here. */
  purge?: {
    /** What "older than" counts by: when a row was last saved, a run started, a reading was taken,
     *  a message or a file was received (a mailbox's copies, received files), an event ended (a
     *  calendar's copies), a conversation was last active. */
    by: 'saved' | 'started' | 'taken' | 'received' | 'ended' | 'active' | 'visited';
    /** The export to offer before deleting, when the kind has one. */
    export?: 'records' | 'runs';
    /** D-403 — a Records kind's own dates: each `date` or `datetime` field every row has, in the pack's
     *  words. A purge can go by one (`by`) instead of by when each row was saved: a backfill saves
     *  months of readings on one day. Absent when the kind has none. */
    dates?: Array<{ field: string; label: string; kind: 'date' | 'datetime' }>;
  };
  /** Why it can't be purged here; absent when it can. */
  hold?: StorageKindHold;
  /** D-403 slice 4 — a mailbox's or a calendar's sync start date (epoch ms): its copies from before
   *  it were deleted here, and no listing stores them again. The mail and the events stay in the
   *  account. */
  kept_from?: number;
  /** D-403 — the start date can move back (`storage.copies.keep_from`): the copies from the earlier
   *  date are fetched again, as copies, never as news. `earliest_at`: a mailbox lists no further back
   *  than its window. */
  refetch?: { earliest_at?: number };
}

export interface StorageDatabaseInfo {
  /** The database file's size on disk. */
  file_bytes: number;
  /** Space inside the file that deletes freed, which SQLite fills before the file grows. */
  free_bytes: number;
}

/** D-403 — the disk the server keeps its data on, and the floor it keeps free. The owner's mail and
 *  calendar copies have no quota of their own: they take what the disk allows above the floor, and
 *  at the floor their sync holds (nothing is deleted) until there is room. */
export interface StorageDiskInfo {
  /** Free bytes on the disk; absent when it could not be measured. */
  free_bytes?: number;
  /** The free space Recued keeps: the owner's `storage.disk_floor_bytes`, or the database's size
   *  plus 512 MB when that is more. */
  floor_bytes: number;
  /** `low` within 2 GB of the floor, `full` at it (mail and calendar sync held). */
  level: 'ok' | 'low' | 'full';
}

/** D-403 slice 6 — the kind that added the most bytes in the last 30 days. */
export interface StorageGrowingKind {
  kind: string;
  label: string;
  added_bytes_30d: number;
}

export interface StorageKindsResponse {
  measured_at: number;
  database: StorageDatabaseInfo;
  kinds: StorageKindRow[];
  /** Absent from a server that does not measure its disk (an older one, a harness). */
  disk?: StorageDiskInfo;
  /** The kind that grew most in the last 30 days, by bytes; absent when none grew by a known size. */
  growing?: StorageGrowingKind;
}

export interface StoragePurgePreviewRequest {
  kind: string;
  /** Epoch ms: items older than this go. At least a day ago. */
  before: number;
  /** One of the kind's own dates (`purge.dates[].field`); absent ⇒ `purge.by`. A `date` field goes by the
   *  owner's calendar day `before` falls on. */
  by?: string;
}

export interface StoragePurgePreview {
  kind: string;
  before: number;
  /** The kind's own date it went by, when one was asked for. */
  by?: string;
  items: number;
  bytes?: number;
  oldest_at?: number;
  newest_at?: number;
  /** Items from before the cutoff that stay, including owner-kept runs. Absent when none do. */
  kept?: number;
  /** Received files from before the cutoff that stay because Recued holds their only copy: the owner
   *  uploaded them, was sent them through a drop link, or a tool made them (the owner, 2026-11-27,
   *  choosing "Leave them out"). Each is deleted where it is shown. Absent when none do. */
  only_copy?: number;
  /** A mailbox's purge: the attachments (received files) its messages take with them because nothing
   *  else uses them, and those that stay because something does. Absent when the messages carry none,
   *  or on a server that does not check a file's uses. */
  attachments?: {
    items: number;
    bytes: number;
    /** Attachments of those messages that stay: another email, a dish, a draft or a send uses them. */
    kept?: number;
  };
  /** Binds a run to this preview: the same kind, cutoff and count, within `expires_at`. */
  token: string;
  expires_at: number;
}

export interface StoragePurgeRunRequest {
  kind: string;
  before: number;
  token: string;
  /** The same date the preview went by: a run binds to its preview. */
  by?: string;
}

export interface StoragePurgeRunResult {
  kind: string;
  before: number;
  by?: string;
  deleted: number;
  /** Items left because something else still points at them (a Records row another row restricts, a
   *  file a conversation took up or a read held while the purge ran). */
  blocked: number;
  /** Runs before the cutoff kept out of deletion by an owner's keep. */
  kept?: number;
  /** Bytes freed inside the database file, where the kind accounts them; a received file's, on the disk. */
  bytes_freed?: number;
  /** A mailbox's purge: the attachments deleted with its messages, those left because a conversation
   *  or a read took them up while it ran, and the bytes they took. */
  attachments?: { deleted: number; blocked: number; bytes_freed: number };
}

/** D-403 — move a mailbox's or a calendar's start date back: its copies from `from` on are fetched
 *  again. */
export interface StorageKeepFromRequest {
  kind: string;
  /** Epoch ms, before the row's `kept_from`. */
  from: number;
}

export interface StorageKeepFromResult {
  kind: string;
  /** The start date now. */
  from: number;
  /** The date it moved back from: a copy from before it that comes again is one Recued held before. */
  until: number;
}

/** How long a preview binds a run. */
export const STORAGE_PURGE_PREVIEW_TTL_MS = 60_000;
/** The newest cutoff a purge takes: nothing from the last day goes. */
export const STORAGE_PURGE_MIN_AGE_MS = 86_400_000;

/** A kind id for a pack's Records kind. */
export const recordsStorageKind = (publisher: string, packSlug: string, kind: string): string => `records:${publisher}/${packSlug}/${kind}`;

/** The pack and kind a Records kind id names, or undefined. */
export const parseRecordsStorageKind = (kind: string): { publisher: string; pack_slug: string; kind: string } | undefined => {
  const match = /^records:([^/\s]+)\/([^/\s]+)\/([^/\s]+)$/u.exec(kind);
  return match ? { publisher: match[1]!, pack_slug: match[2]!, kind: match[3]! } : undefined;
};

/** A key in words: `daily_metric` → "Daily metric", `body-signals` → "Body signals". */
export const storageKeyWords = (key: string): string => {
  const words = key.replace(/[_-]+/gu, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
};
