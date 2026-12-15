/** D-172 resumable uploads — WEBCLIENT consumer (server-half).
 *
 *  The authenticated webclient owner is the first real consumer of the shared
 *  chunk-core (build step 4 of the rev-4 locked plan). This module is the
 *  consumer "endpoint wiring" the core's header anticipates: it instantiates
 *  `createUploadChunkCore` with the webclient `policy.finalize` (-> ingest into
 *  `data.file.received` with `origin: 'webclient_upload'`) and exposes the thin
 *  surface the WS layer drives:
 *
 *    - `create` / `probe` / `finalize` / `delete` — the CONTROL plane, called
 *      by the typed `upload.*` rpc handlers over the existing webclient WS. Each
 *      is scope-isolated: the caller's verified `scope_key`
 *      (`WsClient.token_instance_id`) must own the session, so one paired client
 *      can never poke another's upload (the upload_id alone is the capability,
 *      the scope check is defense-in-depth + cross-device hygiene).
 *    - `handleChunkFrame` — the DATA plane, called by the dedicated binary
 *      `/ws/upload` socket. It decodes one `UploadChunkFrame`, scope-checks, and
 *      drives `core.chunk`, returning an `UploadChunkAck`. The bytes never ride
 *      rpc (the rpc WS is text-JSON-only) and the binary socket is separate from
 *      the rpc/event WS, so a multi-minute large upload never head-of-line-blocks
 *      approvals / warehouse pushes.
 *    - `sweepExpired` — the TTL reaper, driven by D-123 housekeeping.
 *
 *  Everything safety-critical (crash-correct positional append, offset-as-truth,
 *  per-chunk checksum, disk caps, fail-closed expiry, the per-upload mutex,
 *  finalize idempotency + delete-before-unlink + orphan backstop) lives in the
 *  shared core; this layer only adds scope isolation + the webclient finalize
 *  target + the rpc/frame mapping.
 *
 *  Spec: internal design notes
 *  (rev 3 shared-split + rev 4 build order). */

import type Database from 'better-sqlite3';
import {
  decodeUploadChunkFrame,
  isFileVersionUpdateTarget,
  RpcError,
  UPLOAD_FRAME_HEADER_OFFSET,
  UPLOAD_FRAME_MAX_HEADER_BYTES,
  type UploadChunkAck,
  type UploadCreateRpcResponse,
  type UploadProbeRpcResponse,
  type UploadFinalizeRpcResponse,
  type UploadDeleteRpcResponse,
  type FileVersionUpdateTarget,
  type NoteMarkdownImportUpload,
} from '@recued/contracts';
import type { DiskRoom } from '@recued/storage-gate';

import type { BlobStore } from '../storage/blob-store.js';
import {
  createUploadSessionStore,
  UPLOAD_CHUNK_MAX_BYTES,
  type UploadSession,
  type UploadSessionStore,
} from '../storage/upload-session-store.js';
import { inboundFileRecordId, markdownImportFileSourceId, type InboundFileCollection } from '../collections/file/inbound-file-collection.js';
import {
  createUploadChunkCore,
  type UploadChunkCore,
  type UploadFinalizeInput,
} from './upload-chunk-core.js';

/** Per-upload POLICY ceiling for the authenticated webclient owner — the
 *  absolute hard max on a single file (matching the reception drop hard max),
 *  independent of live storage; over it the create acks `size_cap_exceeded`.
 *  The other limit is the disk's (D-403): received files have no quota of their
 *  own, so a file larger than the room the disk has above Recued's floor
 *  (`diskRoom`, below) acks `insufficient_disk`, at create rather than after a
 *  wasted upload. The core enforces `declared_size <= the smaller of the two`. */
export const WEBCLIENT_UPLOAD_SIZE_CAP_BYTES = 1024 * 1024 * 1024; // 1 GiB

/** Max accepted size of ONE binary `/ws/upload` frame: the largest chunk
 *  payload (`UPLOAD_CHUNK_MAX_BYTES`, the core's per-chunk cap) + the fixed
 *  frame prefix + the JSON-header budget. Set as the upload socket's
 *  `maxPayload` (Codex 2026-06-24 fold) so an over-cap frame is rejected at the
 *  WS layer — before a full 100 MiB (`ws`'s default) message buffer lands AND
 *  before the service-side `Buffer.from` copy. A valid 16 MiB chunk + a near-max
 *  header still fits. */
export const UPLOAD_WS_MAX_PAYLOAD_BYTES =
  UPLOAD_CHUNK_MAX_BYTES + UPLOAD_FRAME_HEADER_OFFSET + UPLOAD_FRAME_MAX_HEADER_BYTES;

/** What the webclient finalize hands back to the rpc layer (durable record id +
 *  the content hash the bytes are addressed by). */
export interface WebclientUploadFinalizeResult {
  readonly record_id: string;
  readonly content_hash: string;
  readonly size_bytes: number;
}

export interface WebclientUploadCreateInput {
  readonly scope_key: string;
  readonly filename: string;
  readonly declared_size: number;
  readonly mime_reported: string;
  readonly fingerprint?: string | null;
  readonly file_update?: FileVersionUpdateTarget;
  readonly now?: number;
}

export interface WebclientUploadProbeInput {
  readonly scope_key: string;
  readonly upload_id: string;
  readonly filename: string;
  readonly declared_size: number;
  readonly fingerprint?: string | null;
  readonly now?: number;
}

export interface WebclientUploadIdInput {
  readonly scope_key: string;
  readonly upload_id: string;
  readonly now?: number;
}

export interface WebclientUploadService {
  create(input: WebclientUploadCreateInput): Promise<UploadCreateRpcResponse>;
  probe(input: WebclientUploadProbeInput): UploadProbeRpcResponse;
  finalize(input: WebclientUploadIdInput & { markdown_import?: NoteMarkdownImportUpload }): Promise<UploadFinalizeRpcResponse>;
  delete(input: WebclientUploadIdInput): Promise<UploadDeleteRpcResponse>;
  /** Drive one chunk from a decoded binary `/ws/upload` frame. `scope_key` is
   *  the BINARY socket's verified identity (must own the session). Never
   *  throws — every outcome (incl. a malformed frame) maps to an ack. */
  handleChunkFrame(
    scope_key: string,
    frame: Uint8Array,
    now?: number,
  ): Promise<UploadChunkAck>;
  /** TTL + orphan reaper for D-123 housekeeping. */
  sweepExpired(input?: { now?: number; limit?: number }): Promise<{ reaped: number; orphans: number }>;
}

export interface CreateWebclientUploadServiceOptions {
  /** Per-pair SQLite handle — backs the `upload_session` store. */
  readonly db: Database.Database;
  /** Per-pair CAS BlobStore (must be streaming-capable / `putFile`). */
  readonly blobs: BlobStore;
  /** Dedicated scratch tree, a data-volume sibling of the CAS (`upload_blobs`). */
  readonly uploadsRoot: string;
  /** Finalize target — the bytes are already CAS-stored at finalize. */
  readonly inboundFileCollection: InboundFileCollection;
  /** Injectable clock (tests). Production omits it. */
  readonly now?: () => number;
  readonly log?: (level: 'info' | 'warn', msg: string, data?: unknown) => void;
  /** Test seam to make `upload_id`s deterministic. */
  readonly mintUploadId?: () => string;
  /** Override the per-upload size cap (tests / future per-owner config). */
  readonly sizeCapBytes?: number;
  /** D-403 — the room the server's disk has above Recued's floor
   *  (`storage/disk-room.ts`), read at each create. Received files have no quota
   *  of their own: they take what the disk allows. A file larger than that room,
   *  or any file once the disk is at the floor, is refused at create (acked
   *  `insufficient_disk`) rather than stored into the room an update and a
   *  compaction need. Only this upload path asks: the other ways a file arrives
   *  (mail attachments, drops, messenger media) account their bytes and never
   *  refuse, and mail's attachments wait with its sync at the floor. A disk that
   *  cannot be measured (`headroom: null`), a room that throws, or no room at all
   *  (dbless boots, tests) leaves only the policy cap. */
  readonly diskRoom?: () => DiskRoom;
  /** Override the session TTL (tests inject a short window; production uses the
   *  shared `UPLOAD_SESSION_TTL_MS` default in the store). */
  readonly ttlMs?: number;
}

export const createWebclientUploadService = (
  options: CreateWebclientUploadServiceOptions,
): WebclientUploadService => {
  const { db, blobs, uploadsRoot, inboundFileCollection, log } = options;
  const sizeCapBytes = options.sizeCapBytes ?? WEBCLIENT_UPLOAD_SIZE_CAP_BYTES;
  /** What one upload may take from the disk now: nothing at the floor, else the room above it;
   *  `undefined` when the disk is not measured (a probe failing is not the disk filling). */
  const diskRoomForUpload = (): number | undefined => {
    let room: DiskRoom | undefined;
    try { room = options.diskRoom?.(); } catch { return undefined; }
    if (room === undefined) return undefined;
    if (room.level === 'full') return 0;
    return room.headroom === null || !Number.isFinite(room.headroom) ? undefined : Math.max(0, room.headroom);
  };

  const store: UploadSessionStore = createUploadSessionStore(db);
  // Keep the existing table name so already-issued version receipts survive.
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_version_upload_receipts (
      upload_id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, expires_at INTEGER NOT NULL,
      record_id TEXT NOT NULL, content_hash TEXT NOT NULL, size_bytes INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_file_version_upload_receipts_expiry ON file_version_upload_receipts (expires_at);
  `);
  const receipt = (uploadId: string, scopeKey: string, now: number): WebclientUploadFinalizeResult | undefined =>
    db.prepare(`SELECT record_id,content_hash,size_bytes FROM file_version_upload_receipts
      WHERE upload_id=? AND scope_key=? AND expires_at>?`).get(uploadId, scopeKey, now) as WebclientUploadFinalizeResult | undefined;
  const insertReceipt = db.prepare('INSERT INTO file_version_upload_receipts VALUES (?,?,?,?,?,?)');
  const recordReceipt = (session: UploadSession, result: WebclientUploadFinalizeResult): void => {
    insertReceipt.run(session.upload_id, session.scope_key, session.expires_at,
      result.record_id, result.content_hash, result.size_bytes);
  };

  // Webclient finalize: the scratch is already content-addressed in the CAS by
  // the core's `putFile`, so ingest a pre-stored `cas` storage_ref. `source_id`
  // = `upload_id` keys the durable record deterministically, so a retried
  // finalize (the core re-runs the policy if a prior attempt threw after putFile)
  // upserts the SAME `data.file.received` row — idempotent. No magic-byte gate
  // here: that is the reception allowlist's job; the webclient owner is trusted.
  const finalize = async (
    input: UploadFinalizeInput,
  ): Promise<WebclientUploadFinalizeResult> => {
    const { session, content_hash, size_bytes } = input;
    const committed = receipt(session.upload_id, session.scope_key, options.now?.() ?? Date.now());
    if (committed) return committed;
    const imported = input.finalize_context as NoteMarkdownImportUpload | undefined;
    if (imported && (session.file_update || imported.content_hash !== content_hash)) {
      throw new RpcError('resource_changed', 'The linked file changed. Review the Markdown folder again.', 409);
    }
    if (session.file_update) {
      if (!inboundFileCollection.updateLibraryFile) throw new RpcError('not_configured', 'Updating library files is unavailable.', 503);
      const result = { record_id: session.file_update.record_id, content_hash, size_bytes };
      await inboundFileCollection.updateLibraryFile(session.file_update, { upload_id: session.upload_id,
        filename: session.filename, mime_type: session.mime_reported, content_hash, size_bytes }, () => recordReceipt(session, result));
      return result;
    }
    const source_id = imported ? markdownImportFileSourceId(imported.key, content_hash) : session.upload_id;
    const record = inboundFileCollection.ingestStored({
      storage_ref: { kind: 'cas', blob_hash: input.content_hash },
      content_hash: input.content_hash,
      size_bytes: input.size_bytes,
      filename: input.session.filename,
      mime_type: input.session.mime_reported,
      origin: 'webclient_upload',
      source_id,
    }, publish => db.transaction(() => {
      const id = inboundFileRecordId('webclient_upload', source_id);
      const lifecycle = inboundFileCollection.attachmentLifecycle;
      const priorId = imported && lifecycle?.findImportCopy(id, content_hash, size_bytes);
      const prior = priorId ? lifecycle?.getVersion(priorId) ?? lifecycle?.getLibraryFile(priorId) : null;
      if (imported && !prior && lifecycle?.getLibraryFile(id)) {
        throw new RpcError('resource_changed', 'The exact linked file is no longer available in Files.', 409);
      }
      const published = prior ?? publish();
      recordReceipt(session, { record_id: published.record_id, content_hash, size_bytes });
      return published;
    }).immediate());
    return {
      record_id: record.record_id,
      content_hash: input.content_hash,
      size_bytes: input.size_bytes,
    };
  };

  const core: UploadChunkCore<WebclientUploadFinalizeResult> = createUploadChunkCore({
    store,
    blobs,
    uploadsRoot,
    policy: { finalize },
    ...(options.now ? { now: options.now } : {}),
    ...(options.mintUploadId ? { mintUploadId: options.mintUploadId } : {}),
    ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
    ...(log ? { log } : {}),
  });

  /** Scope-ownership gate — the session must exist AND belong to this webclient
   *  scope. A miss returns null; callers map that to a non-leaking "not found"
   *  so a wrong-scope caller can't distinguish "absent" from "not yours". */
  const ownedSession = (upload_id: string, scope_key: string): UploadSession | null => {
    const s = store.get(upload_id);
    if (!s || s.scope_kind !== 'webclient' || s.scope_key !== scope_key) return null;
    return s;
  };

  return {
    async create(input) {
      if (input.file_update !== undefined) {
        if (!isFileVersionUpdateTarget(input.file_update)) throw new RpcError('bad_request', 'Review the file and choose how to update it.', 400);
        const lifecycle = inboundFileCollection.attachmentLifecycle;
        if (!lifecycle || !inboundFileCollection.updateLibraryFile)
          throw new RpcError('not_configured', 'Updating library files is unavailable.', 503);
        lifecycle.requireLibraryRevision(input.file_update.record_id, input.file_update.revision);
      }
      // The effective ceiling is the smaller of the owner policy cap and the
      // disk's room above Recued's floor (D-403), so a file the disk has no
      // room for is refused up front rather than after its bytes arrive.
      const room = diskRoomForUpload();
      const effectiveCap = room === undefined ? sizeCapBytes : Math.min(sizeCapBytes, room);
      const result = await core.create({
        scope_kind: 'webclient',
        scope_key: input.scope_key,
        filename: input.filename,
        declared_size: input.declared_size,
        mime_reported: input.mime_reported,
        size_cap_bytes: effectiveCap,
        ...(input.fingerprint !== undefined ? { fingerprint: input.fingerprint } : {}),
        ...(input.file_update ? { file_update: input.file_update } : {}),
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
      if (result.ok) return { status: 'created', upload_id: result.upload_id };
      // Within the policy cap, a file refused for its size was refused for the disk's room: say so.
      const reason = result.reason === 'size_cap_exceeded' && input.declared_size <= sizeCapBytes
        ? 'insufficient_disk' as const
        : result.reason;
      return {
        status: 'rejected',
        reason,
        ...(result.detail !== undefined ? { detail: result.detail } : {}),
      };
    },

    probe(input) {
      if (!ownedSession(input.upload_id, input.scope_key)) {
        return { resumable: false, reason: 'not_found' };
      }
      const r = core.probe({
        upload_id: input.upload_id,
        filename: input.filename,
        declared_size: input.declared_size,
        ...(input.fingerprint !== undefined ? { fingerprint: input.fingerprint } : {}),
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
      if (r.ok) return { resumable: true, offset: r.offset, complete: r.complete };
      return { resumable: false, reason: r.reason };
    },

    async finalize(input) {
      const imported = input.markdown_import;
      if (imported !== undefined && (!imported || typeof imported !== 'object'
        || typeof imported.key !== 'string' || !/^[a-f0-9]{64}$/u.test(imported.key)
        || typeof imported.content_hash !== 'string' || !/^[a-f0-9]{64}$/u.test(imported.content_hash))) {
        throw new RpcError('bad_request', 'Review the linked file before saving it.', 400);
      }
      const now = input.now ?? options.now?.() ?? Date.now();
      const completed = receipt(input.upload_id, input.scope_key, now);
      if (completed) {
        if (ownedSession(input.upload_id, input.scope_key)) await core.delete(input.upload_id);
        return { status: 'finalized', ...completed };
      }
      if (!ownedSession(input.upload_id, input.scope_key)) {
        return { status: 'gone', reason: 'not_found' };
      }
      const r = await core.finalize({
        upload_id: input.upload_id,
        ...(imported ? { finalize_context: imported } : {}),
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
      if (r.ok) {
        return {
          status: 'finalized',
          record_id: r.result.record_id,
          content_hash: r.result.content_hash,
          size_bytes: r.result.size_bytes,
        };
      }
      if (r.reason === 'incomplete') {
        return { status: 'pending', reason: 'incomplete', offset: r.offset };
      }
      const committed = receipt(input.upload_id, input.scope_key, now);
      if (committed) return { status: 'finalized', ...committed };
      return { status: 'gone', reason: r.reason };
    },

    async delete(input) {
      if (!ownedSession(input.upload_id, input.scope_key)) {
        return { deleted: false };
      }
      const r = await core.delete(input.upload_id);
      return { deleted: r.ok };
    },

    async handleChunkFrame(scope_key, frame, now) {
      const decoded = decodeUploadChunkFrame(frame);
      if (!decoded.ok) return { type: 'upload_error', reason: decoded.reason };
      const { req_id, upload_id, offset, checksum, bytes } = decoded.frame;

      if (!ownedSession(upload_id, scope_key)) {
        return { type: 'upload_ack', req_id, ok: false, reason: 'forbidden' };
      }

      // Copy the payload out of the (possibly pooled) WS frame buffer before the
      // async fs write — the core fsyncs it, so an alias hazard would be subtle.
      const r = await core.chunk({
        upload_id,
        expected_offset: offset,
        bytes: Buffer.from(bytes),
        ...(checksum !== undefined ? { checksum } : {}),
        ...(now !== undefined ? { now } : {}),
      });
      if (r.ok) {
        return { type: 'upload_ack', req_id, ok: true, offset: r.offset, complete: r.complete };
      }
      if (r.reason === 'offset_conflict') {
        return { type: 'upload_ack', req_id, ok: false, reason: 'offset_conflict', offset: r.offset };
      }
      return { type: 'upload_ack', req_id, ok: false, reason: r.reason };
    },

    async sweepExpired(input) {
      db.prepare('DELETE FROM file_version_upload_receipts WHERE expires_at<=?').run(input?.now ?? options.now?.() ?? Date.now());
      const r = await core.sweepExpired(input);
      return { reaped: r.reaped, orphans: r.orphans };
    },
  };
};
