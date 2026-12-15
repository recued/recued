import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { CONNECTION_SOURCE_ID, filePreviewKind, getFileVendorDeclaration, isFileCloudCapture, RpcError,
  connectedPdfSelectable, fileSourceOAuthProvider,
  type CloudFileSource, type CloudFileListRequest, type CloudFileListResult,
  type CloudFileSelection, type CloudFileImportRequest, type CloudFileUpdateRequest, type CloudFileUpdateResult, type FileAttachmentSelection,
  type FileCloudCapture,
} from '@recued/contracts';
import type { FileReadDeps } from './collections/file/file-read-handler.js';
import { acceptsAttachmentVersion, inboundFileRecordId, sanitizeFileDisplayName, type InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { REMOTE_FILE_READ_MAX_BYTES, resolveRemoteFileBytes, describeRemoteFileDownload, type RemoteFileReadDeps, type RemoteFileReadResult } from './collections/file/remote-file-byte-resolver.js';
import { parseRemoteFileRecordId, remoteFileRecordId } from './file-view-resolver.js';
import { connectionVendorOf } from './work-entity-source-boot.js';
import type { ConnectionStoreSqlite } from './storage/connection-store.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';
import type { FileMetaRow } from './storage/file-meta-store.js';
import { deriveFileSourceFreshness, type FileSourceSyncStateStore } from './storage/file-source-sync-state.js';
import { initializePreapprovalConnections, synchronizePreapprovalConnection } from './storage/preapproval-connections.js';

export interface CloudFileAttachmentDeps {
  db: Database.Database;
  connections: Pick<ConnectionStoreSqlite, 'get' | 'list'>;
  sources: Pick<WorkEntityStore, 'getSource'>;
  syncState?: FileSourceSyncStateStore;
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const changed = (): RpcError => new RpcError('file_selection_changed', 'The cloud file or connection changed. Search again and select the file.', 409);
const singleFlights = new WeakMap<Database.Database, Map<string, { key: string; promise: Promise<FileAttachmentSelection> }>>();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const digestId = /^[a-f0-9]{64}$/;
const CLOUD_REVIEW_LIMIT = 4;
const CLOUD_REVIEW_TTL = 10 * 60_000;

interface CloudUpdateCandidate extends RemoteFileReadResult {
  capture: FileCloudCapture;
}

interface CloudUpdateReview {
  owner: string;
  recordId: string;
  libraryRevision: string;
  remoteRevision: string;
  candidate: CloudUpdateCandidate;
  expires: ReturnType<typeof setTimeout>;
  saving?: Promise<CloudFileUpdateResult>;
}

const cloudUpdateReviews = new WeakMap<Database.Database, { active: Map<string, CloudUpdateReview>; preparing: number }>();
const reviewChanged = () => new RpcError('resource_changed', 'The saved file, its source, or this review changed. Check the original again.', 409);

export const createCloudFileSelections = (deps: CloudFileAttachmentDeps,
  getRemote: () => RemoteFileReadDeps | undefined, retainedRoom: () => number = () => Infinity,
) => {
  const { db } = deps;
  initializePreapprovalConnections(db);
  const reads = (): RemoteFileReadDeps => {
    const remote = getRemote();
    if (!remote) throw new RpcError('not_configured', 'Connected file sources are unavailable.', 503);
    return remote;
  };
  const source = (id: string) => {
    const registration = deps.sources.getSource(id);
    if (!registration || registration.top_tier_kind !== 'file' || registration.source_kind !== 'connection') throw changed();
    const row = deps.connections.list({ kind: 'api' }).find(row => {
      const provider = connectionVendorOf(row);
      return provider !== null && CONNECTION_SOURCE_ID(provider, row.name, 'file') === id;
    });
    const provider = row ? connectionVendorOf(row) : null;
    if (!row || !provider || !getFileVendorDeclaration(provider)) throw changed();
    return { row, provider, registration };
  };
  const sourceIdentity = (id: string) => {
    const { row, registration } = source(id);
    const pins = db.transaction(() => synchronizePreapprovalConnection(db, 'api', row.name, row)).immediate();
    return { revision: hash(JSON.stringify([pins, registration.registered_at])),
      enrolledAt: row.enrolled_at, registeredAt: registration.registered_at, unchanged: pins.every(pin => pin.revision === 1) };
  };
  const sourceRevision = (id: string): string => sourceIdentity(id).revision;
  const sources = (): { sources: CloudFileSource[] } => ({ sources: deps.connections.list({ kind: 'api' }).flatMap(row => {
    const provider = connectionVendorOf(row); const declaration = provider ? getFileVendorDeclaration(provider) : null;
    if (!provider || !declaration) return [];
    const source_id = CONNECTION_SOURCE_ID(provider, row.name, 'file');
    const registration = deps.sources.getSource(source_id);
    if (!registration || registration.top_tier_kind !== 'file') return [];
    const freshness = deriveFileSourceFreshness(deps.syncState?.get(source_id) ?? null, Date.now());
    let authSwitch = false;
    try { const config = JSON.parse(row.config_json) as { base_url?: unknown }; authSwitch = fileSourceOAuthProvider(provider, config.base_url) !== undefined; } catch { /* No migration link for an invalid config. */ }
    return [{ ...(authSwitch ? { authentication_connection: row.name } : {}), source_id, provider, label: `${declaration.display_name} · ${row.display_name || row.name}`,
      last_synced_at: freshness.last_success_at, stale: freshness.stale }];
  }) });
  const selection = (row: FileMetaRow, revision: string): CloudFileSelection => {
    const meta = row.meta; const remote = reads();
    const maxBytes = Math.min(REMOTE_FILE_READ_MAX_BYTES, remote.maxBytes ?? REMOTE_FILE_READ_MAX_BYTES, retainedRoom());
    const download = describeRemoteFileDownload(remote.byteResolvers, meta);
    const exportAs = download.export_as ? { ...download.export_as, filename: sanitizeFileDisplayName(download.export_as.filename) } : undefined;
    const unavailable_reason = download.unavailable_reason
      ?? (!download.export_as && meta.size !== undefined && meta.size > maxBytes
        ? `This file exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB import limit.` : undefined);
    const file: CloudFileSelection = { record_id: remoteFileRecordId(row.scope, row.target_id), source_id: row.scope, filename: meta.filename,
      ...(meta.path !== undefined ? { path: meta.path } : {}), ...(meta.mime_type !== undefined ? { mime_type: meta.mime_type } : {}),
      ...(meta.size !== undefined ? { size: meta.size } : {}),
      ...(meta.mtime !== undefined ? { mtime: meta.mtime } : {}),
      selection_revision: hash(JSON.stringify([row.scope, row.target_id, meta.snapshot_hash, revision,
        ...(exportAs ? [exportAs] : [])])),
      ...(exportAs ? { export_as: exportAs } : {}),
      ...(download.unavailable_reason ? { download_unavailable_reason: download.unavailable_reason } : {}),
      ...(unavailable_reason ? { unavailable_reason } : {}) };
    const withinDownloadLimit = exportAs !== undefined || (meta.size ?? 0) <= (remote.maxBytes ?? REMOTE_FILE_READ_MAX_BYTES);
    if (withinDownloadLimit && connectedPdfSelectable(file) && remote.admitRemoteFetch?.() !== false) file.can_ask_in_chat = true;
    return file;
  };
  const get = (args: { record_id: string }): CloudFileSelection => {
    const parsed = args && typeof args.record_id === 'string' && args.record_id.length <= 12000
      ? parseRemoteFileRecordId(args.record_id) : null;
    if (!parsed) throw new RpcError('bad_request', 'Choose a connected source file.', 400);
    const current = source(parsed.scope);
    const row = reads().fileMetaStore.get(parsed.scope, parsed.target_id);
    if (!row || row.meta.provider !== current.provider || row.meta.remote_id !== parsed.target_id) throw changed();
    return selection(row, sourceRevision(parsed.scope));
  };
  const list = (args: CloudFileListRequest): CloudFileListResult => {
    if (!args || typeof args.source_id !== 'string' || args.source_id.length > 2048
      || (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200))
      || (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100))) {
      throw new RpcError('bad_request', 'Invalid cloud file search.', 400);
    }
    source(args.source_id);
    const revision = sourceRevision(args.source_id); const query = (args.query ?? '').trim(); const limit = args.limit ?? 30;
    const scope = hash(JSON.stringify([args.source_id, revision, query])); let after: string | undefined;
    if (args.cursor !== undefined) {
      try {
        if (typeof args.cursor !== 'string' || args.cursor.length > 12000) throw new Error();
        const cursor = JSON.parse(Buffer.from(args.cursor, 'base64url').toString()) as { scope: string; after: string };
        if (cursor.scope !== scope || typeof cursor.after !== 'string' || !cursor.after || cursor.after.length > 4096) throw new Error();
        after = cursor.after;
      } catch { throw new RpcError('bad_request', 'Cloud file search changed. Search again.', 400); }
    }
    const rows = reads().fileMetaStore.browse(args.source_id, query, limit + 1, after);
    const page = rows.slice(0, limit); const last = page.at(-1);
    return { files: page.map(row => selection(row, revision)), ...(rows.length > limit && last
      ? { next_cursor: Buffer.from(JSON.stringify({ scope, after: last.target_id })).toString('base64url') } : {}) };
  };
  return { sources, list, get, source, sourceRevision, sourceIdentity, selection };
};

/** Paired-owner import. Listings never fetch bytes; completed receipts never
 * redownload, including after disconnection, deletion, or a lost acknowledgement. */
export const createCloudFileAttachments = (deps: CloudFileAttachmentDeps, getReadDeps: () => FileReadDeps | undefined) => {
  const { db } = deps;
  db.exec(`CREATE TABLE IF NOT EXISTS file_cloud_imports (
    import_id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, remote_record_id TEXT NOT NULL,
    source_revision TEXT NOT NULL, record_id TEXT NOT NULL, selection_revision TEXT,
    imported_at INTEGER, connection_revision TEXT
  );
  CREATE INDEX IF NOT EXISTS file_cloud_imports_record ON file_cloud_imports(record_id);
  CREATE TABLE IF NOT EXISTS file_cloud_update_receipts (
    review_id TEXT PRIMARY KEY, owner TEXT NOT NULL, record_id TEXT NOT NULL, version_key TEXT NOT NULL
  )`);
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('file_cloud_imports') WHERE name='connection_revision'").get())
      db.exec('ALTER TABLE file_cloud_imports ADD COLUMN connection_revision TEXT');
  }).immediate();
  const reviews = cloudUpdateReviews.get(db) ?? { active: new Map<string, CloudUpdateReview>(), preparing: 0 };
  cloudUpdateReviews.set(db, reviews);
  const flights = singleFlights.get(db) ?? new Map<string, { key: string; promise: Promise<FileAttachmentSelection> }>();
  singleFlights.set(db, flights);
  const reads = (): FileReadDeps & { remote: NonNullable<FileReadDeps['remote']> } => {
    const read = getReadDeps();
    if (!read?.remote) throw new RpcError('not_configured', 'Connected file sources are unavailable.', 503);
    return { ...read, remote: read.remote };
  };
  const retained = (read: FileReadDeps): InboundFileCollection => {
    const files = read.registry.get('file', 'received') as InboundFileCollection | undefined;
    if (!files?.ingestStored || !files.attachmentLifecycle) throw new RpcError('not_configured', 'Retained files are unavailable.', 503);
    return files;
  };
  const { sources, list, get, source, sourceIdentity, selection } = createCloudFileSelections(deps,
    () => getReadDeps()?.remote, () => retained(reads()).gate.info().available);
  const inspect = (remote: RemoteFileReadDeps, recordId: string) => {
    if (remote.admitRemoteFetch && !remote.admitRemoteFetch()) throw new RpcError('remote_fetch_not_granted', 'Downloading from connected sources is disabled in Contracts.', 403);
    const parsed = parseRemoteFileRecordId(recordId);
    if (!parsed) throw changed();
    const current = source(parsed.scope);
    const row = remote.fileMetaStore.get(parsed.scope, parsed.target_id);
    if (!row || row.meta.provider !== current.provider || row.meta.remote_id !== parsed.target_id) throw changed();
    const identity = sourceIdentity(parsed.scope);
    return { current, row, identity, selected: selection(row, identity.revision) };
  };
  const download = async (remote: RemoteFileReadDeps, recordId: string, maxBytes: number,
    assertCurrent: () => ReturnType<typeof inspect>): Promise<CloudUpdateCandidate> => {
    const { current, row } = assertCurrent();
    const result = await resolveRemoteFileBytes({ ...remote, maxBytes, resolveConnection: async name => {
      const credential = await remote.resolveConnection(name);
      assertCurrent();
      return credential;
    } }, recordId);
    assertCurrent();
    const meta = row.meta;
    return { ...result, capture: {
      remote_record_id: recordId, source_id: row.scope, provider: meta.provider,
      source_label: `${getFileVendorDeclaration(meta.provider)!.display_name} · ${current.row.display_name || current.row.name}`,
      remote_id: meta.remote_id, filename: meta.filename,
      ...(meta.path !== undefined ? { path: meta.path } : {}),
      ...(meta.revision !== undefined ? { observed_revision: meta.revision } : {}),
      captured_at: Date.now(), content_hash: createHash('sha256').update(result.bytes).digest('hex'),
      ...(result.export_as ? { export_as: { filename: sanitizeFileDisplayName(result.filename), mime_type: result.mime_type } } : {}),
    } };
  };
  const importFile = (args: CloudFileImportRequest): Promise<FileAttachmentSelection> => {
    if (!args || typeof args.record_id !== 'string' || args.record_id.length > 12000 || !parseRemoteFileRecordId(args.record_id)
      || typeof args.selection_revision !== 'string' || !digestId.test(args.selection_revision)
      || typeof args.import_id !== 'string' || !uuid.test(args.import_id)) {
      return Promise.reject(new RpcError('bad_request', 'Select a cloud file before importing.', 400));
    }
    const key = hash(JSON.stringify([args.record_id, args.selection_revision])); const active = flights.get(args.import_id);
    if (active) return active.key === key ? active.promise : Promise.reject(changed());
    if (flights.size >= 4) return Promise.reject(new RpcError('busy', 'Other files are importing. Try again shortly.', 429));
    const run = async (): Promise<FileAttachmentSelection> => {
      const read = getReadDeps();
      if (!read) throw new RpcError('not_configured', 'Retained files are unavailable.', 503);
      const files = retained(read); const lifecycle = files.attachmentLifecycle!;
      const recordId = inboundFileRecordId('connection_download', `cloud-attachment:${args.import_id}`);
      const receipt = (): FileAttachmentSelection | undefined => {
        const prior = db.prepare('SELECT request_hash,record_id,selection_revision FROM file_cloud_imports WHERE import_id=?').get(args.import_id) as
          { request_hash: string; record_id: string; selection_revision: string | null } | undefined;
        if (!prior) return undefined;
        if (prior.request_hash !== key) throw changed();
        if (!prior.selection_revision) return undefined;
        const current = lifecycle.selection(prior.record_id);
        if (current.selection_revision !== prior.selection_revision) throw changed();
        return current;
      };
      const replay = receipt(); if (replay) return replay;
      const remote = reads().remote;
      const assertCurrent = () => {
        const observed = inspect(remote, args.record_id);
        if (observed.selected.selection_revision !== args.selection_revision) throw changed();
        if (observed.selected.unavailable_reason) throw new RpcError('remote_unresolvable', observed.selected.unavailable_reason, 422);
        return observed;
      };
      assertCurrent();
      db.prepare(`INSERT OR IGNORE INTO file_cloud_imports (import_id,request_hash,remote_record_id,source_revision,record_id)
        VALUES(?,?,?,?,?)`).run(args.import_id, key, args.record_id, args.selection_revision, recordId);
      const concurrent = receipt(); if (concurrent) return concurrent;
      const result = await download(remote, args.record_id,
        Math.min(REMOTE_FILE_READ_MAX_BYTES, remote.maxBytes ?? REMOTE_FILE_READ_MAX_BYTES, files.gate.info().available), assertCurrent);
      const cloudCapture = result.capture, blobHash = cloudCapture.content_hash;
      const release = lifecycle.leaseBlob(recordId, blobHash);
      try {
        if (await read.blobs.put(result.bytes) !== blobHash) throw new Error('Cloud import content hash mismatch.');
        let created = false;
        const stored = files.ingestStored({ storage_ref: { kind: 'cas', blob_hash: blobHash }, content_hash: blobHash,
          size_bytes: result.size_bytes, filename: result.filename, mime_type: result.mime_type,
          origin: 'connection_download', source_id: `cloud-attachment:${args.import_id}`,
          cloud_capture: cloudCapture }, publish => db.transaction(() => {
            const replay = receipt(); if (replay) return files.get(replay.file_id)!;
            const observed = assertCurrent();
            if (result.size_bytes > files.gate.info().available) throw new RpcError('remote_too_large', 'This file exceeds the current storage limit.', 413);
            const record = publish(); const selected = lifecycle.selection(record.record_id);
            db.prepare('UPDATE file_cloud_imports SET selection_revision=?,imported_at=?,connection_revision=? WHERE import_id=?')
              .run(selected.selection_revision, cloudCapture.captured_at, observed.identity.revision, args.import_id);
            created = true; return record;
          }).immediate());
        const selected = lifecycle.selection(stored.record_id);
        if (created) await read.auditLog?.logActivity({ activity_id: '', timestamp: Date.now(), action: 'collection_record_created',
          target: recordId, detail: JSON.stringify({ operation: 'cloud_attachment_import', remote_record_id: args.record_id, content_hash: blobHash }) })
          .catch(() => { console.error('Cloud attachment import audit write failed after commit.'); });
        return selected;
      } finally { release(); }
    };
    const promise = run().finally(() => { flights.delete(args.import_id); });
    flights.set(args.import_id, { key, promise }); return promise;
  };
  const library = (recordId: string, revision: string) => {
    const read = reads(), files = retained(read);
    const lifecycle = files.attachmentLifecycle!;
    const record = lifecycle.requireLibraryRevision(recordId, revision);
    const capture = record.hot_fields.cloud_capture;
    if (!files.updateLibraryFile || !acceptsAttachmentVersion(record) || !isFileCloudCapture(capture)
      || capture.content_hash !== record.hot_fields.content_hash) throw reviewChanged();
    return { read, files, lifecycle, record, capture };
  };
  const original = (remote: RemoteFileReadDeps, recordId: string, capture: FileCloudCapture) => {
    const observed = inspect(remote, capture.remote_record_id);
    if (observed.row.scope !== capture.source_id || observed.row.target_id !== capture.remote_id
      || observed.row.meta.provider !== capture.provider) throw reviewChanged();
    const imported = db.prepare(`SELECT import_id,remote_record_id,source_revision,imported_at,connection_revision
      FROM file_cloud_imports WHERE record_id=? AND imported_at IS NOT NULL`).get(recordId) as {
        import_id: string; remote_record_id: string; source_revision: string; imported_at: number; connection_revision: string | null;
      } | undefined;
    if (!imported || imported.remote_record_id !== capture.remote_record_id) throw reviewChanged();
    const { identity, selected } = observed;
    // A legacy import can still prove its exact selection or a connection
    // whose enrollment predates the capture and whose pins have never changed.
    if (imported.connection_revision ? imported.connection_revision !== identity.revision
      : imported.source_revision !== selected.selection_revision
        && !(identity.unchanged && identity.enrolledAt < imported.imported_at && identity.registeredAt < imported.imported_at)) {
      throw new RpcError('resource_changed', 'Recued could not verify the original connection for this saved copy. Open the file in Connected files to check its source.', 409);
    }
    if (selected.download_unavailable_reason) throw new RpcError('remote_unresolvable', selected.download_unavailable_reason, 422);
    if (selected.export_as?.mime_type !== capture.export_as?.mime_type)
      throw new RpcError('resource_changed', 'The original uses a different download format. Open it in Connected files to review it.', 409);
    return { observed, imported };
  };
  const discard = (id: string) => {
    const entry = reviews.active.get(id);
    if (entry) clearTimeout(entry.expires);
    reviews.active.delete(id);
  };
  const check = async (recordId: string, revision: string, owner: string): Promise<CloudFileUpdateResult> => {
    if (reviews.active.size + reviews.preparing >= CLOUD_REVIEW_LIMIT)
      throw new RpcError('busy', 'Other cloud file updates are being reviewed. Close a review and try again.', 429);
    reviews.preparing++;
    try {
      const initial = library(recordId, revision);
      const { observed, imported } = original(initial.read.remote, recordId, initial.capture);
      const remoteRevision = observed.selected.selection_revision;
      const assertCurrent = () => {
        const current = library(recordId, revision);
        const { observed: live } = original(current.read.remote, recordId, current.capture);
        if (live.selected.selection_revision !== remoteRevision) throw reviewChanged();
        return live;
      };
      const candidate = await download(initial.read.remote, initial.capture.remote_record_id,
        Math.min(REMOTE_FILE_READ_MAX_BYTES, initial.read.remote.maxBytes ?? REMOTE_FILE_READ_MAX_BYTES), assertCurrent);
      if (candidate.export_as?.mime_type !== initial.capture.export_as?.mime_type) throw reviewChanged();
      // Retain verified lineage for older captures once there is proof.
      if (!imported.connection_revision) {
        db.prepare('UPDATE file_cloud_imports SET connection_revision=? WHERE import_id=? AND connection_revision IS NULL')
          .run(observed.identity.revision, imported.import_id);
      }
      if (candidate.capture.content_hash === initial.capture.content_hash) return { state: 'current', record_id: recordId };
      const review_id = randomUUID();
      const expires = setTimeout(() => discard(review_id), CLOUD_REVIEW_TTL);
      expires.unref();
      reviews.active.set(review_id, { owner, recordId, libraryRevision: revision, remoteRevision, candidate, expires });
      return { state: 'review', review_id, record_id: recordId, filename: candidate.filename,
        size_bytes: candidate.size_bytes, capture: candidate.capture };
    } finally { reviews.preparing--; }
  };
  const verifySource = (remote: RemoteFileReadDeps, review: CloudUpdateReview) => {
    const { observed } = original(remote, review.recordId, review.candidate.capture);
    if (observed.selected.selection_revision !== review.remoteRevision) throw reviewChanged();
  };
  const verifyReview = (review: CloudUpdateReview) => {
    const current = library(review.recordId, review.libraryRevision);
    verifySource(current.read.remote, review);
    return current;
  };
  const receiptById = db.prepare('SELECT owner,record_id,version_key FROM file_cloud_update_receipts WHERE review_id=?');
  const recordUpdate = db.prepare('INSERT INTO file_cloud_update_receipts(review_id,owner,record_id,version_key) VALUES(?,?,?,?)');
  const save = async (id: string, review: CloudUpdateReview): Promise<CloudFileUpdateResult> => {
    const { read, files, lifecycle, record } = verifyReview(review);
    const candidate = review.candidate, content_hash = candidate.capture.content_hash;
    const requireRoom = () => {
      if (candidate.size_bytes > files.gate.info().available)
        throw new RpcError('remote_too_large', 'This file exceeds the current storage limit.', 413);
    };
    requireRoom();
    const release = lifecycle.leaseBlob(review.recordId, content_hash);
    try {
      if (await read.blobs.put(candidate.bytes) !== content_hash) throw new Error('Cloud update content hash mismatch.');
      let versionKey = '';
      await files.updateLibraryFile!({ mode: 'add_version', record_id: review.recordId, revision: review.libraryRevision }, {
        upload_id: id, content_hash, mime_type: candidate.mime_type, size_bytes: candidate.size_bytes,
        filename: record.hot_fields.mime_type === candidate.mime_type ? record.hot_fields.filename : candidate.filename,
        origin: 'connection_download', cloud_capture: candidate.capture,
      }, () => {
        verifySource(reads().remote, review);
        requireRoom();
        versionKey = lifecycle.preview(review.recordId).version_history!.current_version_key;
        recordUpdate.run(id, review.owner, review.recordId, versionKey);
      });
      discard(id);
      await read.auditLog?.logActivity({ activity_id: '', timestamp: Date.now(), action: 'collection_record_updated',
        target: review.recordId, detail: JSON.stringify({ operation: 'cloud_update', content_hash }) })
        .catch(() => { console.error('Cloud file update audit write failed after commit.'); });
      return { state: 'saved', record_id: review.recordId, version_key: versionKey };
    } finally { release(); }
  };
  const updateFromOriginal = async (input: CloudFileUpdateRequest, owner: string): Promise<CloudFileUpdateResult> => {
    if (input?.action === 'check' && typeof input.record_id === 'string' && /^file:[a-f0-9]{32}$/.test(input.record_id)
      && typeof input.revision === 'string' && digestId.test(input.revision)) {
      return check(input.record_id, input.revision, owner);
    }
    if (!input || (input.action !== 'preview' && input.action !== 'save' && input.action !== 'discard')
      || typeof input.review_id !== 'string' || !uuid.test(input.review_id)) {
      throw new RpcError('bad_request', 'Choose a saved cloud file or a current update review.', 400);
    }
    const id = input.review_id;
    if (input.action === 'save') {
      const prior = receiptById.get(id) as { owner: string; record_id: string; version_key: string } | undefined;
      if (prior) {
        if (prior.owner !== owner) throw reviewChanged();
        return { state: 'saved', record_id: prior.record_id, version_key: prior.version_key };
      }
    }
    const review = reviews.active.get(id);
    if (input.action === 'discard') {
      if (review?.owner === owner && !review.saving) discard(id);
      return { state: 'discarded' };
    }
    if (!review || review.owner !== owner) throw reviewChanged();
    if (input.action === 'save') {
      review.saving ??= save(id, review).finally(() => { review.saving = undefined; });
      return review.saving;
    }
    verifyReview(review);
    const candidate = review.candidate, kind = filePreviewKind(candidate.mime_type, candidate.filename);
    return { state: 'preview', preview: {
      record_id: review.recordId, filename: candidate.filename, mime_type: candidate.mime_type, size_bytes: candidate.size_bytes,
      content_hash: candidate.capture.content_hash, transient: true, can_download: false, created_at: candidate.capture.captured_at,
      ...(kind ? { content: { kind, bytes_b64: candidate.bytes.toString('base64') } }
        : { unavailable_reason: 'This file format has no preview.' }),
    } };
  };
  return { sources, list, get, importFile, updateFromOriginal };
};
