import { initializePreapprovalLifecycle, synchronizePreapprovalIdentity } from '../../storage/preapproval-lifecycle.js';
import { filePreapprovalMaterial } from './file-snapshot.js';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { listCollectionReferencedBlobHashes, quoteSqliteIdent } from '../../storage/collection-blob-refs.js';
import { listReferencedBlobHashes } from '../../storage/sqlite-cache-store.js';
import { createFileAttachmentLifecycle, fileLibraryVersionKey, type FileAttachmentLifecycle, type FileLifecycleResult } from '../../storage/file-attachment-lifecycle.js';
import type Database from 'better-sqlite3';
import type { StorageGate } from '@recued/storage-gate';
import type { AuditLogStore } from '@recued/storage';
import { RpcError, isFileCloudCapture, type FileCloudCapture } from '@recued/contracts';
import type {
  FileLifecycleMutation,
  FileLifecyclePreview,
  FileRenameRequest,
  FileRestoreVersionRequest,
  FileVersionUpdateTarget,
  CollectionHealth,
  CollectionListQuery,
  CollectionRecord,
  CollectionSearchMatch,
  CollectionSearchQuery,
  CollectionState,
} from '@recued/contracts';
import type { WarehouseEventBus } from '@recued/warehouse-events';

import { fileEventEmitter } from '../../arrival-file-key.js';
import type { BlobStore } from '../../storage/blob-store.js';
import {
  createCollectionTable,
  type CollectionTable,
} from '../table.js';
import { changedHotFields, createCollectionEmitter } from '../events.js';
import { createRecentErrors } from '../recent-errors.js';
import {
  createCollectionRetention,
  type CollectionRetention,
} from '../retention.js';
import type {
  Collection,
  CollectionPruneResult,
  CollectionSyncAdapter,
} from '../types.js';

export type FileOrigin =
  | 'reception_drop'
  | 'messenger_media'
  | 'mail_attachment'
  // The owner added a retained email attachment to an independent library file.
  | 'mail_attachment_version'
  | 'reception_drop_version'
  // Document-toolkit — a deterministic local tool (docling / pandoc) wrote this
  // file as the captured output of a granted cli op (`CliOutputCaptureSpec`).
  // The bytes are content-addressed in the CAS; the producing op was already
  // grant-gated, and the resulting file_ref read stays Gateway-gated.
  | 'tool_output'
  // SMB-finance slice 3 (storage-gdrive) — the body of a granted REST
  // `response_capture` op (`file.download`) fetched over the network. Same
  // CAS / Gateway-gated posture as `tool_output`; a distinct origin keeps the
  // CAS sweep + audit honest about network egress provenance.
  | 'connection_download'
  // D-172 resumable uploads — the authenticated webclient owner pushed this
  // file from the Data -> File view via the resumable chunked uploader (control
  // plane over rpc, chunk bytes over the dedicated binary `/ws/upload` socket).
  // The chunk-core streamed the assembled scratch into the CAS, so the bytes are
  // already content-addressed at finalize; a distinct origin keeps provenance +
  // the CAS sweep honest about owner-pushed uploads vs. the reception-drop
  // (`reception_drop`) open-visitor path that shares the same upload substrate.
  | 'webclient_upload'
  | 'archive_recovery'
  // D-106 follow-up — a copy of a file in a folder Recued watches, made when the
  // owner brought it into Chat from the Files tab (`folder-file-attachments.ts`).
  // The owner's own file, from her own disk; later edits in the folder leave the
  // copy alone.
  | 'watched_folder'
  // D-335 slice AP — a file the owner's AI saved from a web page through the
  // Browser Bridge (`bridges/browser-files.ts`): a link it followed, fetched as
  // the page would fetch it, in a run the owner started. As untrusted as the page.
  | 'browser_download'
  // D-345 — a file the owner's AI downloaded from a public web address with the
  // server's own fetch (`http-toolkit/http-actions.ts`), nothing of the owner's
  // sent with it. As untrusted as the site.
  | 'http_download';

/** D-403 — where each origin's original is. The owner, 2026-11-27, asked whether a purge by date should
 *  also take what exists only on this server, chose "Leave them out":
 *  - `elsewhere`: Recued's copy of a file whose original stays where it came from (an email, a chat
 *    app, a connected account, the web, a folder Recued watches). A purge by date takes it;
 *  - `only_copy`: Recued holds the only copy (the owner's upload, a drop link's file, what a tool
 *    made). It is deleted one at a time in Data → Files, never by date.
 *  Keyed by every origin, so a new origin has to say which it is. */
export const FILE_ORIGIN_COPY: Readonly<Record<FileOrigin, 'elsewhere' | 'only_copy'>> = {
  reception_drop: 'only_copy',
  messenger_media: 'elsewhere',
  mail_attachment: 'elsewhere',
  mail_attachment_version: 'only_copy',
  reception_drop_version: 'only_copy',
  tool_output: 'only_copy',
  connection_download: 'elsewhere',
  webclient_upload: 'only_copy',
  archive_recovery: 'only_copy',
  watched_folder: 'elsewhere',
  browser_download: 'elsewhere',
  http_download: 'elsewhere',
};

export type FileMediaClass = 'voice' | 'image' | 'document' | 'other';

export type FileScanStatus = 'pending' | 'clean' | 'flagged' | 'unscanned';

export type FileStorageRef =
  | { kind: 'cas'; blob_hash: string }
  | { kind: 'remote'; provider: string; remote_id: string; fetch_hint?: string };

export interface DataFileHotFields extends Record<string, unknown> {
  filename: string;
  mime_type: string;
  size: number;
  content_hash: string;
  origin: FileOrigin;
  scan_status: FileScanStatus;
  media_class: FileMediaClass;
  document_request_upload?: true;
  cloud_capture?: FileCloudCapture;
  /** Set when the owner updates or restores the saved library copy. */
  library_version_key?: string;
  library_version_at?: number;
  /** Not for unattended AI enrichment — the capturing op's
   *  `response_capture.ai_enrichment`. `mayAiEnrichFile` refuses it whatever the
   *  origin. Absent ⇒ the origin decides. */
  ai_enrichment?: 'opt_out';
}

export interface DataFileRecord extends CollectionRecord {
  hot_fields: DataFileHotFields;
  storage_ref: FileStorageRef;
}

export interface InboundFileIngestInput {
  bytes?: Buffer;
  storage_ref?: FileStorageRef;
  /** Stream a SOURCE FILE into the CAS via `BlobStore.putFile` — the
   *  large-untrusted-media path (messenger / future mail-stream). The whole
   *  plaintext never lands in memory; the producer streams the download to a
   *  temp file and passes the path here. The CAS content-addresses it; the
   *  resulting `content_hash`/`blob_hash` is the streamed sha256. The PRODUCER
   *  owns the temp file's lifecycle (delete after this resolves). Exactly one
   *  of `bytes` / `storage_ref` / `src_path`. */
  src_path?: string;
  filename: string;
  mime_type: string;
  content_hash?: string;
  size_bytes?: number;
  origin: FileOrigin;
  source_id: string;
  /** Server-assigned when a one-time Reception link targets a checklist row. */
  document_request_upload?: true;
  /** Server-captured source metadata, never supplied by the attachment picker. */
  cloud_capture?: FileCloudCapture;
  /** See `DataFileHotFields.ai_enrichment`. Re-ingesting the same record
   *  restamps it from THIS input. */
  ai_enrichment?: 'opt_out';
  scan_status?: FileScanStatus;
  now?: number;
  /** D-124 — published while its source drained its initial backfill (a
   *  mailbox's first scan): its event starts no trigger, as the drain's own
   *  events start none. */
  in_drain?: boolean;
  /** D-417 — an email's attachment: whether the owner sent that email
   *  (`mailSentByOwner`). Its event says so, for a trigger meant only for the
   *  files that came to them; its row does not, as the email's own row does. */
  sent?: boolean;
}

/** Bytes must already be in CAS. Synchronous publication can join a receipt transaction. */
export type StoredFileIngestInput = Omit<InboundFileIngestInput, 'bytes' | 'src_path' | 'storage_ref'> & {
  storage_ref: FileStorageRef;
  /** Keep a review upload as a source copy outside the active file library. */
  archive_on_ingest?: true;
};

export interface InboundFileCollection extends Collection {
  attachmentLifecycle?: FileAttachmentLifecycle;
  mutateLifecycle?(input: FileLifecycleMutation): FileLifecycleResult;
  renameLifecycle?(input: FileRenameRequest): FileLifecycleResult;
  updateLibraryFile?(target: FileVersionUpdateTarget, upload: {
    upload_id: string; filename: string; mime_type: string; content_hash: string; size_bytes: number;
    origin?: 'tool_output' | 'connection_download'; cloud_capture?: FileCloudCapture;
  }, recordReceipt: () => void): Promise<void>;
  addLibraryVersionFromAttachment?(target: Omit<FileVersionUpdateTarget, 'mode'>, source: {
    file_id: string; content_hash: string; version_key: string; verify(): DataFileRecord;
    origin?: 'reception_drop_version'; recordReceipt?: () => void;
  }): Promise<void>;
  restoreLibraryVersion?(input: FileRestoreVersionRequest): Promise<FileLifecyclePreview>;
  ingest(input: InboundFileIngestInput): Promise<DataFileRecord>;
  /** A receipt can wrap publication in its transaction; events fire after commit. */
  ingestStored(input: StoredFileIngestInput, transaction?: (publish: () => DataFileRecord) => DataFileRecord): DataFileRecord;
  get(record_id: string): DataFileRecord | null;
  list(query: CollectionListQuery): DataFileRecord[];
  /** D-173 P5 (scan-gate part B) — patch one record's `scan_status` hot field
   *  to a scanner verdict (`clean` / `flagged` / `pending` / `unscanned`) and
   *  emit an `updated` event so the reception inbox + reactive subscribers see
   *  the new verdict. IDEMPOTENT: a no-op (no event) when the record already
   *  carries `status`, so a resumed run / duplicate reactive fire never emits a
   *  spurious `updated`. Returns the hydrated record, or `null` when the record
   *  is gone (a benign race — retention pruned it before the async scan
   *  finished). The ClamAV pack's reactive recipe reaches this through the
   *  MCP-reserved `file-set-scan-status` kernel op; it is never an agent tool
   *  (a forged `clean` verdict on a malicious upload must be impossible).
   *
   *  `scan` is whose word it is: the recipe that scanned, as the engine names it.
   *  A file one scan flagged stays flagged whatever another says of it; only that
   *  scan's own later verdict takes it back. The record returned has what stands. */
  setScanStatus(record_id: string, status: FileScanStatus, scan?: string): DataFileRecord | null;
  /** SMB-finance slice 3 — read the CAS bytes for one record so a cli op can
   *  materialize a `file_ref` arg to a temp file (`CliInputMaterializeSpec`).
   *  Encapsulates the blob-store access so the engine wiring stays thin. Throws
   *  on an unknown record or a non-`cas` storage_ref. Mirrored provider files
   *  live in `file_meta_ref` and resolve through the D-192 file-read path, not
   *  through this CAS collection method.
   *  This is a server-internal read — the Gateway-gated content surface for
   *  recipes / AI is `data-file-read`; this path is reached only after the
   *  producing cli op was itself grant-gated. */
  readBytes(record_id: string): Promise<{ bytes: Buffer; mime_type: string; filename: string }>;
  /** Server-internal streaming materialization for an already authorized
   * consumer. The caller supplies private scratch, waits for authentication to
   * finish, and owns cleanup. Not a new RPC or model/recipe read capability. */
  copyToFile?(record_id: string, destPath: string): Promise<void>;
  liveCasBlobHashes(): Set<string>;
  sweepOrphanCasBlobs(): Promise<InboundFileCasSweepResult>;
  totalBytes(): number;
  /** D-403 — the owner's purge by date (`storage/received-files-purge.ts`) deletes one file as `delete`
   *  does (its row, its storage ref, its preapproval identity) and sends no warehouse event, so no
   *  recipe wakes for a purge, as none wakes for a mailbox's. The table's own guard keeps a file a
   *  conversation retains or a read holds at that moment: then nothing is deleted and this returns
   *  null, as it does for a file already gone. The blob is the caller's to free. */
  purgeQuietly(record_id: string): { size_bytes: number; blob_hash?: string } | null;
}

export interface InboundFileCasSweepResult {
  keep_count: number;
  deleted_count: number;
  covered: string[];
  truncated: false;
}

export interface CreateInboundFileCollectionOptions {
  db: Database.Database;
  blobs: BlobStore;
  gate: StorageGate;
  bus: WarehouseEventBus;
  slug: 'received' | string;
  auditLog?: AuditLogStore;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: unknown) => void;
}

const sha256Hex = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex');

export const inboundFileRecordId = (
  origin: FileOrigin,
  source_id: string,
): string => `file:${sha256Hex(`${origin}:${source_id}`).slice(0, 32)}`;

export const markdownImportFileSourceId = (key: string, contentHash: string): string =>
  `markdown-folder:${key}:${contentHash}`;

/** An original intake or mail record must continue to name its received bytes. */
export const isOriginalInboundFile = (file: DataFileRecord): boolean =>
  file.hot_fields.origin === 'mail_attachment' || file.hot_fields.origin === 'reception_drop'
  || inboundFileRecordId('mail_attachment', file.source_id) === file.record_id
  || inboundFileRecordId('reception_drop', file.source_id) === file.record_id;

export const acceptsAttachmentVersion = (file: DataFileRecord): boolean =>
  file.storage_ref.kind === 'cas' && file.hot_fields.archived !== 1
  && !isOriginalInboundFile(file);

/** The canonical `data.file.received` record_id shape minted by
 *  `inboundFileRecordId` — `file:` + 32 lowercase hex chars. Used to tell a
 *  `file_ref` apart from a literal local path / URL when a cli op's
 *  `input_materialize` arg can carry either (docling's `source` serves both a
 *  manual local-path lane and the storage-gdrive download→file_ref lane). A
 *  `file://` URI or local path never matches (no `//`, wrong length). */
export const INBOUND_FILE_RECORD_ID_PATTERN = /^file:[0-9a-f]{32}$/;

export const isInboundFileRecordId = (value: unknown): value is string =>
  typeof value === 'string' && INBOUND_FILE_RECORD_ID_PATTERN.test(value);

export const mediaClassForMimeType = (mime_type: string): FileMediaClass => {
  const lower = mime_type.toLowerCase();
  if (lower.startsWith('audio/')) return 'voice';
  if (lower.startsWith('image/')) return 'image';
  return 'document';
};

const FILENAME_MAX_BYTES = 255;

export const sanitizeFileDisplayName = (raw: string): string => {
  let s = String(raw ?? '').normalize('NFC');
  const parts = s.split(/[\\/]/);
  s = parts[parts.length - 1] ?? '';
  s = s.replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length === 0 || s === '.' || s === '..') return 'file';
  if (Buffer.byteLength(s, 'utf8') <= FILENAME_MAX_BYTES) return s;

  const dotIdx = s.lastIndexOf('.');
  const ext = dotIdx > 0 && s.length - dotIdx <= 16 ? s.slice(dotIdx) : '';
  const extBytes = Buffer.byteLength(ext, 'utf8');
  const room = Math.max(1, FILENAME_MAX_BYTES - extBytes);
  const stem = dotIdx > 0 ? s.slice(0, dotIdx) : s;
  return Buffer.from(stem, 'utf8').subarray(0, room).toString('utf8') + ext;
};

const STORAGE_REFS_TABLE = 'collection_file_inbound_storage_refs';
/** Which scans flagged a file's bytes and have not taken it back (`setScanStatus`). */
const SCAN_FLAGS_TABLE = 'file_scan_flags';

interface StorageRefRow {
  storage_ref: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseStorageRef = (value: unknown): FileStorageRef | null => {
  if (!isObject(value)) return null;
  if (value.kind === 'cas' && typeof value.blob_hash === 'string' && value.blob_hash.length > 0) {
    return { kind: 'cas', blob_hash: value.blob_hash };
  }
  if (
    value.kind === 'remote' &&
    typeof value.provider === 'string' &&
    value.provider.length > 0 &&
    typeof value.remote_id === 'string' &&
    value.remote_id.length > 0
  ) {
    return {
      kind: 'remote',
      provider: value.provider,
      remote_id: value.remote_id,
      ...(typeof value.fetch_hint === 'string' && value.fetch_hint.length > 0
        ? { fetch_hint: value.fetch_hint }
        : {}),
    };
  }
  return null;
};

const assertStorageRef = (value: unknown): FileStorageRef => {
  const parsed = parseStorageRef(value);
  if (!parsed) {
    throw new Error('data.file.received: storage_ref must be {kind:"cas", blob_hash} or {kind:"remote", provider, remote_id}');
  }
  return parsed;
};

const normalizeRecordForStorage = (
  record: CollectionRecord,
  storage_ref: FileStorageRef,
): CollectionRecord => {
  const next: CollectionRecord = {
    ...record,
    hot_fields: { ...(record.hot_fields ?? {}) },
  };
  delete (next as { storage_ref?: unknown }).storage_ref;
  if (storage_ref.kind === 'cas') next.blob_hash = storage_ref.blob_hash;
  else delete next.blob_hash;
  delete next.body_inline;
  return next;
};

export const createInboundFileCollection = (
  opts: CreateInboundFileCollectionOptions,
): InboundFileCollection => {
  const { db, blobs, gate, bus, slug, log } = opts;
  const nowOf = (): number => opts.now?.() ?? Date.now();

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${STORAGE_REFS_TABLE} (
      slug TEXT NOT NULL,
      record_id TEXT NOT NULL,
      storage_ref TEXT NOT NULL,
      PRIMARY KEY (slug, record_id)
    );
    CREATE TABLE IF NOT EXISTS ${SCAN_FLAGS_TABLE} (
      content_hash TEXT NOT NULL,
      scan TEXT NOT NULL,
      PRIMARY KEY (content_hash, scan)
    ) WITHOUT ROWID;
  `);

  const refGet = db.prepare(
    `SELECT storage_ref FROM ${STORAGE_REFS_TABLE} WHERE slug = ? AND record_id = ?`,
  );
  const refUpsert = db.prepare(
    `INSERT INTO ${STORAGE_REFS_TABLE} (slug, record_id, storage_ref)
     VALUES (?, ?, ?)
     ON CONFLICT(slug, record_id) DO UPDATE SET
       storage_ref = excluded.storage_ref`,
  );
  const refDelete = db.prepare(
    `DELETE FROM ${STORAGE_REFS_TABLE} WHERE slug = ? AND record_id = ?`,
  );
  const table: CollectionTable = createCollectionTable({
    db,
    platform: 'file',
    slug,
    onBytesChanged: (delta) => { gate.addUsed(delta); },
  });
  const attachmentLifecycle = createFileAttachmentLifecycle(db, nowOf);
  db.exec(`UPDATE ${quoteSqliteIdent(table.tableName)} SET hot_fields=json_set(hot_fields,'$.archived',0)
    WHERE json_extract(hot_fields,'$.archived') IS NULL`);
  attachmentLifecycle.register(slug, table.tableName);

  const emitter = fileEventEmitter(createCollectionEmitter({
    bus,
    platform: 'file',
    slug,
    entityType: 'file',
    now: () => nowOf(),
  }));

  const retention: CollectionRetention = createCollectionRetention({
    table,
    platform: 'file',
    slug,
    auditLog: opts.auditLog,
    now: () => nowOf(),
    config: () => ({ retentionDays: 0 }),
  });

  let lastIndexedAt = 0;
  const errors = createRecentErrors(nowOf);
  let state: CollectionState = 'connected';

  const refForRecord = (record: CollectionRecord): FileStorageRef | null => {
    const row = refGet.get(slug, record.record_id) as StorageRefRow | undefined;
    if (row) {
      try {
        const parsed = parseStorageRef(JSON.parse(row.storage_ref));
        if (parsed) return parsed;
      } catch {
        log?.('warn', `data.file.${slug}: invalid storage_ref JSON`, {
          record_id: record.record_id,
        });
      }
    }
    if (typeof record.blob_hash === 'string' && record.blob_hash.length > 0) {
      return { kind: 'cas', blob_hash: record.blob_hash };
    }
    return null;
  };

  const hydrate = (record: CollectionRecord | null): DataFileRecord | null => {
    if (!record) return null;
    const storage_ref = refForRecord(record);
    if (!storage_ref) {
      errors.add();
      throw new Error(`data.file.${slug}: record '${record.record_id}' has no storage_ref`);
    }
    const hot = record.hot_fields as unknown as DataFileHotFields;
    return {
      ...record,
      hot_fields: hot,
      storage_ref,
      ...(storage_ref.kind === 'cas' ? { blob_hash: storage_ref.blob_hash } : {}),
    };
  };

  initializePreapprovalLifecycle(db);
  // Cover table-level retention/eviction too. A subsequent identical ingest
  // must mint a new incarnation even if no review occurred during deletion.
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${quoteSqliteIdent(`${table.tableName}_preapproval_delete`)}
    AFTER DELETE ON ${quoteSqliteIdent(table.tableName)} BEGIN
      UPDATE preapproval_resource_identity SET present=0, content_hash='', revision=revision+1
      WHERE kind='file_source' AND key='${slug.replaceAll("'", "''")}:' || OLD.record_id AND present=1;
    END`);
  // What scans said of a file's bytes goes with the last file or kept version that has them.
  for (const owner of [table.tableName, 'collection_file_attachment_versions']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${quoteSqliteIdent(`${owner}_scan_flags_delete`)}
      AFTER DELETE ON ${quoteSqliteIdent(owner)} BEGIN
        DELETE FROM ${SCAN_FLAGS_TABLE} WHERE content_hash = OLD.blob_hash
          AND NOT EXISTS (SELECT 1 FROM ${quoteSqliteIdent(table.tableName)} WHERE blob_hash = OLD.blob_hash)
          AND NOT EXISTS (SELECT 1 FROM collection_file_attachment_versions WHERE blob_hash = OLD.blob_hash);
      END`);
  }
  const upsertWithRef = (record: CollectionRecord, storage_ref: FileStorageRef, archiveOnCreate = false): CollectionRecord | null => {
    if (attachmentLifecycle.version(record.record_id)) throw new Error('Retained attachment versions are immutable.');
    const stored = normalizeRecordForStorage(record, storage_ref);
    stored.hot_fields.archived = table.get(record.record_id)?.hot_fields.archived ?? (archiveOnCreate ? 1 : 0);
    const tx = db.transaction(() => {
      synchronizePreapprovalIdentity(db, 'file_source', `${slug}:${record.record_id}`,
        filePreapprovalMaterial({ ...stored, storage_ref }));
      const prev = table.upsert(stored);
      refUpsert.run(slug, record.record_id, JSON.stringify(storage_ref));
      return prev;
    });
    return tx();
  };

  const sync: CollectionSyncAdapter = {
    async start() {
      state = 'connected';
    },
    async stop() {
      state = 'disconnected';
    },
  };

  const ingest = async (input: InboundFileIngestInput): Promise<DataFileRecord> => {
    const forms =
      (input.bytes !== undefined ? 1 : 0) +
      (input.storage_ref !== undefined ? 1 : 0) +
      (input.src_path !== undefined ? 1 : 0);
    if (forms !== 1) {
      throw new Error('data.file.received.ingest: exactly one of bytes, storage_ref, or src_path is required');
    }

    let storage_ref: FileStorageRef;
    let content_hash: string;
    let size_bytes: number;

    if (input.bytes) {
      content_hash = sha256Hex(input.bytes);
      if (input.content_hash !== undefined && input.content_hash !== content_hash) {
        throw new Error('data.file.received.ingest: content_hash_mismatch');
      }
      storage_ref = { kind: 'cas', blob_hash: await blobs.put(input.bytes) };
      if (storage_ref.blob_hash !== content_hash) {
        throw new Error('data.file.received.ingest: blob_hash_mismatch');
      }
      size_bytes = input.bytes.length;
    } else if (input.src_path !== undefined) {
      // Stream the source file into the CAS — peak memory is one chunk, never
      // the whole file (the large-untrusted-media path). `putFile` returns the
      // streamed sha256 = the canonical content_hash + blob_hash.
      if (!blobs.putFile) {
        throw new Error('data.file.received.ingest: src_path requires a streaming-capable BlobStore (putFile)');
      }
      const blob_hash = await blobs.putFile(input.src_path);
      storage_ref = { kind: 'cas', blob_hash };
      content_hash = input.content_hash ?? blob_hash;
      if (content_hash !== blob_hash) {
        throw new Error('data.file.received.ingest: src_path_content_hash_mismatch');
      }
      if (input.size_bytes === undefined || input.size_bytes < 0 || !Number.isFinite(input.size_bytes)) {
        throw new Error('data.file.received.ingest: size_bytes required for src_path ingest');
      }
      size_bytes = input.size_bytes;
    } else {
      storage_ref = assertStorageRef(input.storage_ref);
      if (storage_ref.kind === 'cas') {
        content_hash = input.content_hash ?? storage_ref.blob_hash;
        if (content_hash !== storage_ref.blob_hash) {
          throw new Error('data.file.received.ingest: cas_content_hash_mismatch');
        }
      } else {
        if (!input.content_hash) {
          throw new Error('data.file.received.ingest: content_hash required for remote storage_ref');
        }
        content_hash = input.content_hash;
      }
      if (input.size_bytes === undefined || input.size_bytes < 0 || !Number.isFinite(input.size_bytes)) {
        throw new Error('data.file.received.ingest: size_bytes required for pre-stored storage_ref');
      }
      size_bytes = input.size_bytes;
    }

    return ingestStored({ ...input, storage_ref, content_hash, size_bytes });
  };

  const ingestStored: InboundFileCollection['ingestStored'] = (input, transaction) => {
    const storage_ref = assertStorageRef(input.storage_ref);
    const content_hash = input.content_hash ?? (storage_ref.kind === 'cas' ? storage_ref.blob_hash : '');
    if (!content_hash || (storage_ref.kind === 'cas' && content_hash !== storage_ref.blob_hash)) {
      throw new Error('data.file.received.ingest: stored_content_hash_mismatch');
    }
    if (input.cloud_capture !== undefined && (!isFileCloudCapture(input.cloud_capture)
      || input.origin !== 'connection_download' || storage_ref.kind !== 'cas'
      || input.cloud_capture.content_hash !== content_hash
      || (input.cloud_capture.export_as !== undefined
        && (input.cloud_capture.export_as.filename !== sanitizeFileDisplayName(input.filename) || input.cloud_capture.export_as.mime_type !== input.mime_type)))) {
      throw new Error('data.file.received.ingest: cloud_capture_content_mismatch');
    }
    const size_bytes = input.size_bytes;
    if (size_bytes === undefined || !Number.isSafeInteger(size_bytes) || size_bytes < 0) {
      throw new Error('data.file.received.ingest: size_bytes required for pre-stored storage_ref');
    }
    let record_id = inboundFileRecordId(input.origin, input.source_id);
    let prior = table.get(record_id);
    // Repeat delivery by the source must not overwrite the owner's library
    // selection. Address a new source capture independently of the library.
    while (prior?.hot_fields.library_version_key) {
      const retained = attachmentLifecycle.resolveSnapshot(record_id, content_hash, sanitizeFileDisplayName(input.filename), input.mime_type, size_bytes);
      const exact = retained ? attachmentLifecycle.getVersion(retained) : null;
      if (exact?.hot_fields.origin === input.origin) return transaction ? transaction(() => exact) : exact;
      record_id = inboundFileRecordId(input.origin, JSON.stringify(['source-capture', record_id, content_hash]));
      prior = table.get(record_id);
    }
    const stamp = input.now ?? nowOf();
    // The same bytes published again — a restart's scan re-reads every stored
    // email's attachments — keep the scanner's verdict: it was about these
    // bytes, and one it flagged must stay blocked. New bytes have none yet.
    const keptVerdict = prior !== null && prior.hot_fields.content_hash === content_hash
      ? prior.hot_fields.scan_status as FileScanStatus | undefined
      : undefined;
    const archiveOnCreate = input.archive_on_ingest === true && !prior;
    const record: DataFileRecord = {
      record_id,
      received_at: prior?.received_at ?? stamp,
      modified_at: stamp,
      hot_fields: {
        filename: sanitizeFileDisplayName(input.filename),
        mime_type: input.mime_type,
        size: size_bytes,
        content_hash,
        origin: input.origin,
        scan_status: input.scan_status ?? keptVerdict ?? 'unscanned',
        media_class: mediaClassForMimeType(input.mime_type),
        ...(input.document_request_upload ? { document_request_upload: true as const } : {}),
        ...(archiveOnCreate ? { archived: 1 as const } : {}),
        ...(input.cloud_capture ? { cloud_capture: input.cloud_capture } : {}),
        ...(input.ai_enrichment === 'opt_out' ? { ai_enrichment: 'opt_out' as const } : {}),
      },
      size_bytes,
      source_id: input.source_id,
      storage_ref,
      ...(storage_ref.kind === 'cas' ? { blob_hash: storage_ref.blob_hash } : {}),
    };

    const publication: { previous: CollectionRecord | null; written: boolean } = { previous: null, written: false };
    const publish = (): DataFileRecord => {
      publication.previous = upsertWithRef(record, storage_ref, archiveOnCreate); publication.written = true;
      return hydrate(table.get(record_id))!;
    };
    let result: DataFileRecord;
    try { result = transaction ? transaction(publish) : publish(); }
    catch (error) {
      // CollectionTable accounts writes eagerly; a surrounding receipt transaction
      // may roll back those rows, so restore the gate's live total as well.
      gate.setUsed(totalBytes()); throw error;
    }
    if (publication.written) {
      gate.setUsed(totalBytes());
      // D-315 slice 7 — a received file's event carries its hot fields, so a
      // trigger can wake on one kind of file (`record.mime_type`) without a
      // run for every other: an invite recipe started on every attachment of
      // every email is a run per PDF that does nothing.
      const announced = { in_drain: input.in_drain === true,
        record: { ...record.hot_fields, ...(input.sent !== undefined ? { sent: input.sent } : {}) } };
      if (publication.previous) {
        // Only a change is an update, named by what changed.
        const changed = changedHotFields(publication.previous.hot_fields, table.get(record_id)?.hot_fields ?? {});
        if (changed.length > 0) emitter.updated(record_id, publication.previous.hot_fields, changed, announced);
      } else emitter.created(record_id, announced);
      lastIndexedAt = stamp;
    }
    return result;
  };

  const readBytes = async (
    record_id: string,
  ): Promise<{ bytes: Buffer; mime_type: string; filename: string }> => {
    const record = attachmentLifecycle.getVersion(record_id) ?? hydrate(table.get(record_id));
    if (!record) {
      throw new Error(`data.file.${slug}.readBytes: unknown record '${record_id}'`);
    }
    if (record.storage_ref.kind !== 'cas') {
      throw new Error(`data.file.${slug}.readBytes: record '${record_id}' is not a CAS blob (remote refs resolve through the file_meta_ref read path)`);
    }
    const release = attachmentLifecycle.lease(record_id, record.storage_ref.blob_hash);
    try {
      const bytes = await blobs.get(record.storage_ref.blob_hash);
      if (!bytes) {
        throw new Error(`data.file.${slug}.readBytes: CAS blob missing for record '${record_id}'`);
      }
      return {
        bytes,
        mime_type: record.hot_fields.mime_type,
        filename: record.hot_fields.filename,
      };
    } finally { release(); }
  };

  const setScanStatus = (
    record_id: string,
    said: FileScanStatus,
    scan = '',
  ): DataFileRecord | null => {
    const version = attachmentLifecycle.getVersion(record_id);
    const existing = version ?? hydrate(table.get(record_id));
    if (!existing) return null;
    const { content_hash } = existing.hot_fields;
    // ⛔ ONE SCAN'S "CLEAN" NEVER LIFTS ANOTHER'S FLAG. Two scans that start on one file (ClamAV and Windows Defender)
    // each write it, so the last to finish decided, and a file one had flagged was given out as clean (found
    // 2026-12-27). A scan speaks for itself alone: its own later verdict takes its flag back, as a new check with
    // newer definitions must. A flag is kept, never handed on: another copy of the same bytes has its own scans.
    if (said === 'flagged') db.prepare(`INSERT OR IGNORE INTO ${SCAN_FLAGS_TABLE} (content_hash, scan) VALUES (?, ?)`).run(content_hash, scan);
    else db.prepare(`DELETE FROM ${SCAN_FLAGS_TABLE} WHERE content_hash=? AND scan=?`).run(content_hash, scan);
    const flagStands = said !== 'flagged'
      && db.prepare(`SELECT 1 FROM ${SCAN_FLAGS_TABLE} WHERE content_hash=? LIMIT 1`).get(content_hash) !== undefined;
    const sayOfVersions = (): void => {
      db.prepare(`UPDATE collection_file_attachment_versions SET scan_status=? WHERE content_hash=?${flagStands ? " AND scan_status<>'flagged'" : ''}`)
        .run(said, content_hash);
    };
    if (version) {
      sayOfVersions();
      return attachmentLifecycle.getVersion(record_id);
    }
    const status = flagStands && existing.hot_fields.scan_status === 'flagged' ? 'flagged' : said;
    // Idempotent — re-reporting the same verdict (a resumed run, a duplicate
    // reactive fire, a re-scan that confirms `clean`) must NOT emit a spurious
    // `updated`, which would re-trigger every `data.file.received.*.updated`
    // subscriber for no real change.
    if (existing.hot_fields.scan_status === status) return existing;
    const next: DataFileRecord = {
      ...existing,
      modified_at: nowOf(),
      hot_fields: { ...existing.hot_fields, scan_status: status },
    };
    // Re-use the same storage_ref — the bytes are untouched, only the verdict
    // changes. `upsertWithRef` strips the in-memory `storage_ref` back into the
    // side table + `blob_hash` (via `normalizeRecordForStorage`).
    const prev = upsertWithRef(next, existing.storage_ref);
    sayOfVersions();
    if (prev) emitter.updated(record_id, prev.hot_fields, undefined, { record: next.hot_fields });
    else emitter.created(record_id, { record: next.hot_fields });
    lastIndexedAt = nowOf();
    return hydrate(table.get(record_id))!;
  };

  const liveCasBlobHashes = (): Set<string> => {
    const keep = listCollectionReferencedBlobHashes(db);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cache_entries'").get()) {
      for (const hash of listReferencedBlobHashes(db)) keep.add(hash);
    }
    return keep;
  };

  // A sweep may have captured its keep-set before a cloud import acquired its
  // lease. Hold the same SQLite writer lock as lease admission through unlink;
  // this also protects imports from the cache-pressure sweep on this CAS root.
  blobs.addOrphanDeleteGuard?.((hash, remove) => {
    if (!db.open) return false;
    return db.transaction(() => liveCasBlobHashes().has(hash) ? false : remove()).immediate();
  });

  const sweepOrphanCasBlobs = async (): Promise<InboundFileCasSweepResult> => {
    const keepSet = liveCasBlobHashes();
    const covered = [
      `live data.file.${slug} records with storage_ref.kind=cas`,
    ];
    const deleted_count = await blobs.sweepOrphans(keepSet);
    const result: InboundFileCasSweepResult = {
      keep_count: keepSet.size,
      deleted_count,
      covered,
      truncated: false,
    };
    log?.('info', `data.file.${slug}.cas_sweep`, result);
    return result;
  };

  const totalBytes = (): number => table.totalBytes() + (db.prepare(`SELECT COALESCE(SUM(size),0) AS bytes FROM (
    SELECT blob_hash,MAX(json_extract(record_json,'$.size_bytes')) AS size FROM collection_file_attachment_versions
    WHERE blob_hash IS NOT NULL AND blob_hash NOT IN (SELECT blob_hash FROM ${quoteSqliteIdent(table.tableName)} WHERE blob_hash IS NOT NULL)
    GROUP BY blob_hash)`).get() as { bytes: number }).bytes;

  const health = (): CollectionHealth => ({
    platform: 'file',
    slug,
    last_indexed_at: lastIndexedAt,
    pending_queue_size: 0,
    // Not when the last one was: the next file that comes in does not bring back one that failed.
    error_count_24h: errors.health().error_count_24h,
    state,
  });

  const changeLibraryFile = (
    target: { record_id: string; revision: string },
    choice: FileVersionUpdateTarget['mode'] | { restore: string },
    replacement: (current: DataFileRecord, saved?: DataFileRecord) => DataFileRecord,
    recordReceipt?: () => void,
  ): FileLifecyclePreview => {
    let previous: DataFileRecord | undefined;
    let next: DataFileRecord | undefined;
    let result: FileLifecyclePreview;
    try {
      result = attachmentLifecycle.changeLibrary(target.record_id, target.revision, choice, (current, saved) => {
        previous = current;
        next = replacement(current, saved);
        upsertWithRef(next, next.storage_ref);
        recordReceipt?.();
      });
    } finally { gate.setUsed(totalBytes()); }
    if (previous && next) {
      emitter.updated(next.record_id, previous.hot_fields, changedHotFields(previous.hot_fields, next.hot_fields), { record: next.hot_fields });
      lastIndexedAt = next.modified_at;
    }
    return result;
  };

  const newLibraryContent = (current: DataFileRecord, incoming: {
    filename: string; mime_type: string; content_hash: string; size_bytes: number; cloud_capture?: FileCloudCapture;
  }, versionKey: string, origin: FileOrigin, scanStatus: FileScanStatus): DataFileRecord => {
    const stamp = Math.max(nowOf(), current.modified_at + 1);
    const ref: FileStorageRef = { kind: 'cas', blob_hash: incoming.content_hash };
    const hot_fields: DataFileHotFields = {
      filename: sanitizeFileDisplayName(incoming.filename), mime_type: incoming.mime_type,
      size: incoming.size_bytes, content_hash: incoming.content_hash, origin,
      media_class: mediaClassForMimeType(incoming.mime_type), scan_status: scanStatus,
      library_version_key: versionKey, library_version_at: stamp,
      ...(incoming.cloud_capture ? { cloud_capture: incoming.cloud_capture } : {}),
      ...(current.hot_fields.ai_enrichment === 'opt_out' ? { ai_enrichment: 'opt_out' } : {}),
    };
    return { ...current, modified_at: stamp, size_bytes: incoming.size_bytes, hot_fields, storage_ref: ref, blob_hash: ref.blob_hash };
  };

  return {
    platform: 'file',
    slug,
    gate,
    sync,
    ingest,
    ingestStored,
    attachmentLifecycle,
    async updateLibraryFile(target, upload, recordReceipt) {
      const release = attachmentLifecycle.leaseBlob(target.record_id, upload.content_hash);
      try {
        if (!await blobs.has(upload.content_hash)) throw new RpcError('file_not_found', 'The uploaded file is unavailable. Upload it again.', 404);
        changeLibraryFile(target, target.mode, current => newLibraryContent(current, upload,
          sha256Hex(`library-upload:${upload.upload_id}`), upload.origin ?? 'webclient_upload',
          current.hot_fields.content_hash === upload.content_hash ? current.hot_fields.scan_status : 'unscanned'), recordReceipt);
      } finally { release(); }
    },
    async addLibraryVersionFromAttachment(target, source) {
      const saved = () => attachmentLifecycle.findLibraryVersion(target.record_id, source.version_key, source.content_hash);
      if (saved()) return;
      source.verify();
      const release = attachmentLifecycle.lease(source.file_id, source.content_hash);
      try {
        const available = await blobs.has(source.content_hash);
        if (saved()) return;
        if (!available) throw new RpcError('resource_changed', 'The saved attachment is unavailable. Refresh attachments and review again.', 409);
        try {
          changeLibraryFile(target, 'add_version', current => {
            if (current.record_id === source.file_id || !acceptsAttachmentVersion(current))
              throw new RpcError('resource_changed', 'This library file is no longer available for a new version. Choose a file again.', 409);
            const { hot_fields, size_bytes } = source.verify();
            const verdict = current.hot_fields.content_hash === source.content_hash && current.hot_fields.scan_status === 'flagged'
              ? 'flagged' : hot_fields.scan_status;
            const next = newLibraryContent(current, { filename: hot_fields.filename, mime_type: hot_fields.mime_type,
              content_hash: source.content_hash, size_bytes }, source.version_key, source.origin ?? 'mail_attachment_version', verdict);
            if (hot_fields.ai_enrichment === 'opt_out') next.hot_fields.ai_enrichment = 'opt_out';
            return next;
          }, source.recordReceipt);
        } catch (error) {
          if (!saved()) throw error;
        }
      } finally { release(); }
    },
    async restoreLibraryVersion(input) {
      const selected = attachmentLifecycle.getVersion(input.version_id);
      if (attachmentLifecycle.rootId(input.version_id) !== input.record_id || selected?.storage_ref.kind !== 'cas')
        throw new RpcError('file_not_found', 'The saved version is unavailable.', 404);
      const release = attachmentLifecycle.lease(input.version_id, selected.storage_ref.blob_hash);
      try {
        if (!await blobs.has(selected.storage_ref.blob_hash)) throw new RpcError('file_not_found', 'The saved version is unavailable.', 404);
        changeLibraryFile(input, { restore: input.version_id }, (current, saved) => {
          if (!saved || saved.storage_ref.kind !== 'cas') throw new RpcError('file_not_found', 'The saved version is unavailable.', 404);
          return { ...current, modified_at: Math.max(nowOf(), current.modified_at + 1), size_bytes: saved.size_bytes,
            hot_fields: { ...saved.hot_fields, library_version_key: fileLibraryVersionKey(current.record_id, saved),
              library_version_at: saved.hot_fields.library_version_at ?? saved.received_at,
              ...(current.hot_fields.ai_enrichment === 'opt_out' ? { ai_enrichment: 'opt_out' } : {}) },
            storage_ref: saved.storage_ref, blob_hash: saved.storage_ref.blob_hash };
        });
      } finally { release(); }
      return attachmentLifecycle.preview(input.record_id);
    },
    renameLifecycle(input) {
      const filename = input.filename.normalize('NFC').trim();
      if (!filename || filename === '.' || filename === '..' || /[\\/\x00-\x1f\x7f]/.test(input.filename)) {
        throw new RpcError('bad_request', 'Enter a filename without slashes or control characters.', 400);
      }
      if (Buffer.byteLength(filename, 'utf8') > FILENAME_MAX_BYTES) {
        throw new RpcError('bad_request', 'This filename is too long. Try a shorter name.', 400);
      }
      let changed: CollectionRecord | undefined;
      const result = attachmentLifecycle.mutate(input.record_id, 'rename', input.revision, id => {
        const previous = table.get(id);
        if (previous?.hot_fields.filename === filename) return;
        db.prepare(`UPDATE ${quoteSqliteIdent(table.tableName)} SET hot_fields=json_set(hot_fields,'$.filename',?),
          modified_at=MAX(modified_at+1,?) WHERE record_id=?`).run(filename, Date.now(), id);
        synchronizePreapprovalIdentity(db, 'file_source', `${slug}:${id}`, filePreapprovalMaterial(hydrate(table.get(id))!));
        changed = previous ?? undefined;
      }, filename);
      if (changed) emitter.updated(result.record_id, changed.hot_fields, ['filename'], { record: table.get(result.record_id)!.hot_fields });
      return result;
    },
    mutateLifecycle(input) {
      const changed: CollectionRecord[] = [];
      let result: FileLifecycleResult;
      try {
        result = attachmentLifecycle.mutate(input.record_id, input.action, input.revision, id => {
          const previous = table.get(id);
          if (previous) changed.push(previous);
          if (input.action === 'archive' || input.action === 'restore') {
            // Every transition needs a fresh revision, even with a fixed clock.
            // Otherwise archive → restore could reuse an old archive receipt.
            db.prepare(`UPDATE ${quoteSqliteIdent(table.tableName)} SET hot_fields=json_set(hot_fields,'$.archived',?),
              modified_at=MAX(modified_at+1,?) WHERE record_id=?`).run(input.action === 'archive' ? 1 : 0, Date.now(), id);
          } else if (input.action === 'delete') {
            synchronizePreapprovalIdentity(db, 'file_source', `${slug}:${id}`, null);
            table.delete(id); refDelete.run(slug, id);
          } else {
            throw new RpcError('bad_request', 'Choose archive, restore or delete.');
          }
        }, undefined, input.delete_scope);
      } finally { gate.setUsed(totalBytes()); }
      const previous = changed[0];
      if (previous) {
        const fields = previous.hot_fields;
        if (input.action === 'delete') emitter.deleted(result.record_id, fields);
        else emitter.updated(result.record_id, table.get(result.record_id)?.hot_fields ?? fields);
      }
      return result;
    },
    upsert(record) {
      const storage_ref = assertStorageRef(
        (record as { storage_ref?: unknown }).storage_ref ??
          (record.blob_hash ? { kind: 'cas', blob_hash: record.blob_hash } : undefined),
      );
      const prev = upsertWithRef(record, storage_ref);
      gate.setUsed(totalBytes());
      if (prev) emitter.updated(record.record_id, prev.hot_fields, undefined, { record: record.hot_fields });
      else emitter.created(record.record_id, { record: record.hot_fields });
      lastIndexedAt = nowOf();
    },
    delete(record_id) {
      attachmentLifecycle.assertDelete(record_id);
      const tx = db.transaction(() => {
        synchronizePreapprovalIdentity(db, 'file_source', `${slug}:${record_id}`, null);
        const prev = table.delete(record_id);
        refDelete.run(slug, record_id);
        return prev;
      });
      const prev = tx();
      if (prev) emitter.deleted(record_id, prev.hot_fields);
      return prev !== null;
    },
    purgeQuietly(record_id) {
      let prev: CollectionRecord | null;
      try {
        prev = db.transaction(() => {
          if (!table.get(record_id)) return null;
          synchronizePreapprovalIdentity(db, 'file_source', `${slug}:${record_id}`, null);
          const deleted = table.delete(record_id);
          refDelete.run(slug, record_id);
          return deleted;
        }).immediate();
      } catch (error) {
        // The delete guard (`file-attachment-lifecycle.ts`): a conversation retains the file, a read
        // holds it, or the chat history is still being indexed. The file stays.
        if ((error as { code?: unknown }).code === 'SQLITE_CONSTRAINT_TRIGGER') return null;
        throw error;
      }
      if (!prev) return null;
      return { size_bytes: prev.size_bytes, ...(typeof prev.blob_hash === 'string' && prev.blob_hash ? { blob_hash: prev.blob_hash } : {}) };
    },
    get(record_id) {
      return attachmentLifecycle.getVersion(record_id) ?? hydrate(table.get(record_id));
    },
    list(query: CollectionListQuery) {
      return table.list({ ...query, filters: { ...query.filters, archived: query.filters?.archived ?? 0 } }).map((record) => hydrate(record)!);
    },
    countRecords() {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM ${quoteSqliteIdent(table.tableName)}
        WHERE json_extract(hot_fields, '$.archived') = 0`).get() as { n: number };
      return row.n;
    },
    search(query: CollectionSearchQuery): CollectionSearchMatch[] {
      return table.search(query);
    },
    checkSpelling(query: string) {
      return table.checkSpelling(query);
    },
    health,
    runRetention: async (): Promise<CollectionPruneResult> => retention.run(),
    async close() {
      await sync.stop();
    },
    readBytes,
    async copyToFile(record_id, destPath) {
      const record = attachmentLifecycle.getVersion(record_id) ?? hydrate(table.get(record_id));
      if (!record || record.storage_ref.kind !== 'cas') throw new Error('Retained file unavailable.');
      const release = attachmentLifecycle.lease(record_id, record.storage_ref.blob_hash);
      try {
        if (blobs.encrypted) {
          if (!blobs.decryptToFile) throw new Error('Streaming file read unavailable.');
          await blobs.decryptToFile(record.storage_ref.blob_hash, destPath);
        } else {
          const stream = await blobs.getStream?.(record.storage_ref.blob_hash);
          if (!stream) throw new Error('Retained file unavailable.');
          await pipeline(stream, createWriteStream(destPath, { flags: 'wx', mode: 0o600 }));
        }
      } finally { release(); }
    },
    setScanStatus,
    liveCasBlobHashes,
    sweepOrphanCasBlobs,
    totalBytes,
  };
};
