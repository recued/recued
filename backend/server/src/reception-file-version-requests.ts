import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DAY_MS, DROP_LINK_ALLOWED_MIME_TYPES, DROP_LINK_DISPLAY_NAME_MAX, DROP_LINK_EXPIRY_DAYS_DEFAULT,
  DROP_LINK_SIZE_CAP_DEFAULT_BYTES, FILE_VERSION_REQUEST_DROP_CONFIG, RpcError, isFileVersionRequestEndpoint,
  type FileVersionRequestChange, type FileVersionRequestView,
} from '@recued/contracts';
import { acceptsAttachmentVersion, isInboundFileRecordId, type InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { buildShareUrl } from './ports/reception/token-primitives.js';
import type { FileVersionArrival } from './reception-document-arrivals.js';
import { createKnownSender, makeRequestedUploadEndpoint, stageRequestedUpload, typedSender,
  type RequestedUploadConfig, type RequestedUploadEndpointOptions } from './reception-requested-upload.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { DropBlobStore, DropBlobSummary } from './storage/reception-drop-store.js';

interface RequestRow {
  endpoint_id: string;
  record_id: string;
  received_at: number;
  base_filename: string;
  base_saved_at: number;
  base_version_key: string;
  base_revision: string;
  decision: 'accepted' | 'declined' | null;
  accepted_file_id: string | null;
  accepted_selection_revision: string | null;
}

type Acceptance = Extract<FileVersionRequestChange, { action: 'accept' }>;
const changed = (message = 'The file or upload changed. Refresh the request and review it again.') =>
  new RpcError('resource_changed', message, 409);

export const createFileVersionRequests = (deps: {
  db: Database.Database;
  endpoints: PublicEndpointRegistryStore;
  drops: DropBlobStore;
  files: Pick<InboundFileCollection, 'attachmentLifecycle' | 'get' | 'ingestStored' | 'addLibraryVersionFromAttachment'>;
  now: () => number;
}) => {
  const { db, endpoints, drops, files, now } = deps;
  const lifecycle = files.attachmentLifecycle;
  if (!lifecycle || !files.addLibraryVersionFromAttachment) return undefined;
  const addVersion = files.addLibraryVersionFromAttachment.bind(files);
  const knownSender = createKnownSender(db, endpoints);
  const byEndpoint = db.prepare('SELECT * FROM reception_file_version_requests WHERE endpoint_id=?');
  const byTarget = db.prepare(`SELECT * FROM reception_file_version_requests WHERE record_id=?
    AND (? IS NULL OR received_at=?) ORDER BY rowid DESC LIMIT 1`);
  const binding = (endpointId: string) => byEndpoint.get(endpointId) as RequestRow | undefined;
  const latest = (recordId: string, receivedAt: number | null) =>
    byTarget.get(recordId, receivedAt, receivedAt) as RequestRow | undefined;
  const findTarget = (id: string) => {
    if (!isInboundFileRecordId(id)) throw new RpcError('bad_request', 'Choose a file saved in your library.', 400);
    return lifecycle.getLibraryFile(id);
  };
  const findUpload = (drop: DropBlobSummary) => {
    const file = drop.data_file_entity_id ? lifecycle.getLibraryFile(drop.data_file_entity_id) : undefined;
    return drop.processing_outcome === 'processed' && file && file.source_id === drop.blob_id
      && file.hot_fields.origin === 'reception_drop' && file.hot_fields.content_hash === drop.content_hash
      && file.storage_ref.kind === 'cas' && file.storage_ref.blob_hash === drop.content_hash && file.size_bytes === drop.size_bytes
      ? file : undefined;
  };

  const get = (id: string): FileVersionRequestView => {
    const file = findTarget(id);
    const history = file && acceptsAttachmentVersion(file) ? lifecycle.preview(id).version_history : undefined;
    const current = history && file ? {
      filename: file.hot_fields.filename, saved_at: history.current.version_saved_at ?? file.received_at,
      version_key: history.current_version_key, revision: history.revision, selection_revision: history.current.selection_revision,
    } : undefined;
    const sender_name = knownSender();
    const view: FileVersionRequestView = { current, ...(sender_name ? { sender_name } : {}) };
    const row = latest(id, file?.received_at ?? null);
    const endpoint = row && endpoints.findById(row.endpoint_id);
    if (!row || !endpoint || endpoint.expires_at === null) return view;
    const detail = {
      endpoint_id: row.endpoint_id, expires_at: endpoint.expires_at,
      base: { filename: row.base_filename, saved_at: row.base_saved_at, version_key: row.base_version_key },
      base_changed: !!current && current.revision !== row.base_revision,
    };
    if (row.decision) return { ...view, request: { ...detail, state: row.decision } };
    const drop = drops.findAcceptedForEndpoint(row.endpoint_id);
    if (drop?.processing_outcome === 'pending') return { ...view, request: { ...detail, state: 'processing' } };
    if (drop) {
      const upload = findUpload(drop);
      return { ...view, request: upload ? { ...detail, state: 'ready', upload: { ...lifecycle.selection(upload.record_id),
        content_hash: drop.content_hash, scan_status: upload.hot_fields.scan_status } } : { ...detail, state: 'unavailable' } };
    }
    return endpoint.revoked_at === null && endpoint.expires_at > now()
      ? { ...view, request: { ...detail, state: 'waiting', enabled: endpoint.enabled } } : view;
  };

  /** `typed`: the name the owner gave for this link. Without one, the name the server knows. */
  const mint = db.transaction((id: string, revision: string, options: RequestedUploadEndpointOptions & { baseUrl: string }, typed?: unknown) => {
    const file = findTarget(id);
    const sender_name = typed === undefined ? knownSender() : typedSender(typed);
    const { current, request } = get(id);
    if (!file || !current || current.revision !== revision) throw changed('Review the current library file before requesting a version.');
    if (request && request.state !== 'accepted' && request.state !== 'declined') throw changed('This file already has a version request.');
    const config: RequestedUploadConfig = {
      display_name: file.hot_fields.filename.trim().replace(/\s+/gu, ' ').slice(0, DROP_LINK_DISPLAY_NAME_MAX),
      instructions: `Upload the revised file${sender_name ? ` for ${sender_name}` : ''}. This link accepts one upload.`,
      link_kind: 'one_time', expiry_days: DROP_LINK_EXPIRY_DAYS_DEFAULT, size_cap_bytes: DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
      allowed_mime_types: DROP_LINK_ALLOWED_MIME_TYPES, max_uploads_per_endpoint_per_day: 1,
      required_visitor_fields: { name: 'optional', email: 'optional', description: 'optional' },
      on_upload: { create_data_file_entity: true, auto_attach_to_contact: false },
      ...(sender_name ? { sender_name } : {}),
    };
    const at = now();
    const { endpoint_id, bearer_secret } = makeRequestedUploadEndpoint(endpoints, config, FILE_VERSION_REQUEST_DROP_CONFIG,
      at + config.expiry_days * DAY_MS, at, options);
    db.prepare(`INSERT INTO reception_file_version_requests
      (endpoint_id,record_id,received_at,base_filename,base_saved_at,base_version_key,base_revision) VALUES (?,?,?,?,?,?,?)`)
      .run(endpoint_id, id, file.received_at, current.filename, current.saved_at, current.version_key, current.revision);
    return { endpoint_id, share_url_once: buildShareUrl({ base_url: options.baseUrl, kind: 'drop_link', endpoint_id, bearer_secret }) };
  });

  const decline = db.transaction((id: string, endpointId: string) => {
    const request = get(id).request;
    if (request?.endpoint_id !== endpointId) throw changed();
    if (request.state === 'declined') return;
    if (request.state !== 'ready' && request.state !== 'unavailable') throw changed('There is no uploaded version to decline.');
    db.prepare("UPDATE reception_file_version_requests SET decision='declined' WHERE endpoint_id=?").run(endpointId);
  });

  const accept = async (change: Acceptance): Promise<void> => {
    const { record_id, endpoint_id, file_id, revision, selection_revision } = change;
    const row = binding(endpoint_id);
    if (row?.record_id !== record_id) throw changed();
    if (row.decision === 'accepted' && row.accepted_file_id === file_id && row.accepted_selection_revision === selection_revision) return;
    const verify = () => {
      const { current, request } = get(record_id);
      if (!current || current.revision !== revision || request?.endpoint_id !== endpoint_id || request.state !== 'ready'
        || request.upload.file_id !== file_id || request.upload.selection_revision !== selection_revision) throw changed();
      if (request.upload.scan_status === 'flagged' || request.upload.scan_status === 'pending')
        throw changed('Wait for a clear scan verdict before accepting this upload.');
      const upload = lifecycle.getLibraryFile(file_id);
      if (!upload) throw changed();
      return upload;
    };
    const upload = verify();
    await addVersion({ record_id, revision }, {
      file_id, content_hash: upload.hot_fields.content_hash, verify, origin: 'reception_drop_version',
      version_key: createHash('sha256').update(`file-version-request:${endpoint_id}`).digest('hex'),
      recordReceipt: () => {
        const result = db.prepare(`UPDATE reception_file_version_requests
          SET decision='accepted', accepted_file_id=?, accepted_selection_revision=? WHERE endpoint_id=? AND decision IS NULL`)
          .run(file_id, selection_revision, endpoint_id);
        if (!result.changes) throw changed();
      },
    });
  };

  const untold = db.prepare<[], RequestRow & { uploaded_at: number }>(`
    SELECT v.*, b.uploaded_at FROM reception_file_version_requests v
      JOIN reception_drop_blob_metadata b ON b.endpoint_id=v.endpoint_id AND b.processing_outcome='processed'
      WHERE v.arrival_told_at IS NULL ORDER BY b.uploaded_at, v.rowid
  `);
  const markTold = db.prepare('UPDATE reception_file_version_requests SET arrival_told_at=? WHERE endpoint_id=?');
  const takeArrivals = db.transaction((settledBefore: number): FileVersionArrival[] => {
    const rows = untold.all();
    if (rows.length === 0 || rows.at(-1)!.uploaded_at > settledBefore) return [];
    return rows.flatMap(({ endpoint_id, record_id, base_filename }) => {
      markTold.run(now(), endpoint_id);
      const { current, request } = get(record_id);
      // Added, declined or asked for anew meanwhile, or the file is gone: the owner has seen it, or there is nothing to see.
      return request?.endpoint_id === endpoint_id && request.state === 'ready'
        ? [{ record_id, filename: current?.filename ?? base_filename, endpoint_id }] : [];
    });
  });

  return {
    get, mint: mint.immediate, decline: decline.immediate, accept,
    /** What arrived and the owner has not been told of, once nobody has sent anything for a while; each is taken once. */
    takeArrivals: (settledBefore: number): FileVersionArrival[] => takeArrivals.immediate(settledBefore),
    /** A sent version of this file waits for the owner's look. */
    hasArrived: (record_id: string): boolean => get(record_id).request?.state === 'ready',
    canReceive(endpointId: string): boolean {
      const row = binding(endpointId);
      if (!row || row.decision !== null || drops.findAcceptedForEndpoint(endpointId)) return false;
      const file = findTarget(row.record_id);
      return !!file && acceptsAttachmentVersion(file) && file.received_at === row.received_at
        && latest(row.record_id, row.received_at)?.endpoint_id === endpointId;
    },
    stage(upload: DropBlobSummary, at: number): boolean {
      if (!binding(upload.endpoint_id) || !isFileVersionRequestEndpoint(endpoints.findById(upload.endpoint_id))) return false;
      stageRequestedUpload(db, drops, files, upload, at, true);
      return true;
    },
  };
};

export type FileVersionRequests = NonNullable<ReturnType<typeof createFileVersionRequests>>;
