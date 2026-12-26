import type { DropLinkScanStatus } from './drop-link-config.js';
import type { EndpointSummary } from './reception-registry.js';

/** Download lifecycle: ordinary remote reads are transient. Explicit cloud
 * import retains the current download at import time, before Send. Remote edits,
 * deletion and disconnection never rewrite or erase that copy; local file
 * retention/deletion governs it. Sent messages pin immutable retained versions.
 * See internal design notes. */
/** The portable file produced when a source exports a native document. */
export interface FileExportRepresentation {
  filename: string;
  mime_type: string;
}

/** A bounded, transient owner preview over the existing file-read contract. */
export const FILE_PREVIEW_MAX_BYTES = 25 * 1024 * 1024;
export const FILE_PREVIEW_TEXT_CHARACTERS = 100_000;
export type FilePreviewKind = 'image' | 'pdf' | 'text' | 'docx' | 'xlsx';
/** Recorded provenance only; an absent origin must not be inferred from a name. */
export interface FilePreviewOrigin {
  label: string;
  path?: string;
  source_filename?: string;
  captured_at?: number;
  saved_copy?: boolean;
}
export interface FilePreviewRequest {
  record_id: string;
  selection_revision?: string;
  /** Check the selected identity and download capability without reading bytes. */
  metadata_only?: boolean;
}
export interface FilePreviewResult {
  record_id: string;
  selection_revision?: string;
  filename: string;
  mime_type: string;
  size_bytes?: number;
  transient: boolean;
  can_download: boolean;
  origin?: FilePreviewOrigin;
  export_as?: FileExportRepresentation;
  created_at?: number;
  modified_at?: number;
  content_hash?: string;
  download_unavailable_reason?: string;
  content?: { kind: FilePreviewKind; bytes_b64: string };
  unavailable_reason?: string;
  /** Availability only. Opening a preview never starts a converter. */
  conversion?: FilePreviewConversionAvailability;
  /** The installed OCR operation can prepare a new version of this saved PDF. */
  can_make_searchable?: true;
}

export type FilePdfOcrRequest =
  | { action: 'start'; record_id: string; selection_revision: string; request_id: string; language: string }
  | { action: 'status' | 'preview' | 'discard'; job_id: string }
  | { action: 'save'; job_id: string; content_hash: string };

export interface FilePdfOcrResult {
  job_id: string;
  record_id: string;
  state: 'running' | 'awaiting_approval' | 'ready' | 'saved' | 'failed' | 'discarded';
  message: string;
  preview?: { bytes_b64: string; size_bytes: number; content_hash: string };
  saved?: FileAttachmentSelection;
}

export type FilePreviewConverter = 'markitdown' | 'docling';
export interface FilePreviewConversionAvailability {
  readers: FilePreviewConverter[];
  unavailable_reason?: string;
}
export type FilePreviewConversionRequest =
  | { action: 'start'; record_id: string; selection_revision: string; request_id: string; converter: FilePreviewConverter }
  | { action: 'status'; conversion_id: string };
export interface FilePreviewConversionResult {
  conversion_id: string;
  record_id: string;
  selection_revision: string;
  state: 'running' | 'awaiting_approval' | 'ready' | 'failed';
  converter: FilePreviewConverter;
  run_id?: string;
  message: string;
  /** Bounded, inert extracted text; never a file ref or executable HTML. */
  text?: string;
  truncated?: boolean;
  /** Hash of the actual source handed to the converter, for original downloads. */
  source_content_hash?: string;
}

/** Format adapters are independent of the provider that supplied the bytes.
 * HTML, XML and SVG are shown as text, never executed or embedded. */
export const filePreviewKind = (mime: string, filename?: string): FilePreviewKind | undefined => {
  const type = mime.toLowerCase().split(';')[0]!.trim();
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'].includes(type)) return 'image';
  if (type === 'application/pdf') return 'pdf';
  if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    || type === 'application/octet-stream' && /\.xlsx$/i.test(filename ?? '')) return 'xlsx';
  if (type.startsWith('text/') || ['application/json', 'application/xml', 'application/javascript', 'application/csv',
    'application/x-ndjson', 'application/yaml', 'application/x-yaml', 'image/svg+xml'].includes(type)
    || type.endsWith('+json') || type.endsWith('+xml')) return 'text';
  return undefined;
};

export interface FileCloudCapture {
  /** Original, connection-scoped file identity. This is provenance, not read authority. */
  remote_record_id: string;
  source_id: string;
  provider: string;
  /** Provider and connection display name as observed at import. */
  source_label: string;
  remote_id: string;
  filename: string;
  path?: string;
  /** Mirror metadata only; never a claim about the downloaded provider version. */
  observed_revision?: string;
  /** When the download completed, in epoch milliseconds. */
  captured_at: number;
  /** SHA-256 of the actual downloaded bytes, independent of observed_revision. */
  content_hash: string;
  /** Actual exported representation, distinct from the original cloud filename. */
  export_as?: FileExportRepresentation;
}

/** Optional metadata from older servers/records may be absent or incomplete. */
export const isFileCloudCapture = (value: unknown): value is FileCloudCapture => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return ['remote_record_id', 'source_id', 'provider', 'source_label', 'remote_id', 'filename']
    .every(key => typeof v[key] === 'string' && v[key].length > 0)
    && (v.path === undefined || typeof v.path === 'string')
    && (v.observed_revision === undefined || typeof v.observed_revision === 'string')
    && typeof v.captured_at === 'number' && Number.isSafeInteger(v.captured_at) && v.captured_at >= 0
    && typeof v.content_hash === 'string' && /^[a-f0-9]{64}$/.test(v.content_hash)
    && (v.export_as === undefined || (v.export_as !== null && typeof v.export_as === 'object'
      && 'filename' in v.export_as && typeof v.export_as.filename === 'string' && v.export_as.filename.length > 0
      && 'mime_type' in v.export_as && typeof v.export_as.mime_type === 'string' && v.export_as.mime_type.length > 0));
};

/** Owner file lifecycle. The revision covers both the file and its users. */
export interface FileUsage {
  session_id: string;
  message_id?: string;
  turn_id?: string;
  state: string;
}

/** D-403 — something besides a conversation that uses this file (`storage/file-usage.ts`): a dish's
 *  setting, a draft's attachment, a send not done yet, a link from an email, a contact or your work, a
 *  fact read from an email, a Records row, a recipe's template, a download link, a run waiting for your
 *  approval. */
export interface FileHeldBy {
  kind: 'dish' | 'mail_draft' | 'mail_send' | 'mail_fact' | 'linked' | 'asset' | 'suggestion' | 'record' | 'recipe'
    | 'download_link' | 'paused_run' | 'note_attachment';
  /** In the owner's words: `Dish "Weekly invoice"`, `Mail draft "Quote for May"`. */
  label: string;
  /** An available note that owns this exact attachment. */
  note_id?: string;
  /** Work in flight that deleting the file would fail: the delete waits until it is done. A check that
   *  could not run blocks too, so "nothing else uses it" is never a guess. */
  blocks?: true;
}

export interface FileLifecyclePreview {
  record_id: string;
  filename: string;
  revision: string;
  archived: boolean;
  deleted: boolean;
  /** True for an archived library record that can be restored. Older servers omit
   * this field and do not accept the restore action. */
  can_restore?: boolean;
  /** Only the saved-library record can be renamed; retained attachment versions stay immutable. */
  can_rename?: boolean;
  can_request_version?: true;
  /** A new version someone sent through a request link waits for the owner's look. */
  version_arrived?: true;
  can_check_original?: true;
  /** Authoritative library metadata time, when the saved record still exists. */
  modified_at?: number;
  message_count: number;
  conversation_count: number;
  queued_count: number;
  delivery_count: number;
  in_use: boolean;
  usages: FileUsage[];
  usages_truncated: boolean;
  /** D-403 — what else uses the whole file, besides conversations. Shown before a delete; the delete is
   *  refused while one `blocks`, and `in_use` is then true. Absent from older servers and for a delete
   *  of older versions only, except for exact note attachments. */
  held_by?: FileHeldBy[];
  /** The affected versions include a copy retained for document evidence in Yours. */
  retained_as_evidence?: true;
  retained_for_mail?: true;
  /** Project attachments whose exact versions are in this deletion scope. */
  project_attachment_count?: number;
  /** Note attachments whose exact versions are in this deletion scope. */
  note_attachment_count?: number;
  /** Task completions whose exact file versions are in this deletion scope. */
  task_completion_attachment_count?: number;
  /** Document checklist items whose saved versions are in this deletion scope. */
  document_checklist_attachment_count?: number;
  cloud_capture?: FileCloudCapture;
  /** Omitted by servers that only support the whole-file lifecycle. */
  version_history?: FileLibraryVersionHistory;
  delete_scope?: FileOlderVersionScope;
  delete_version_keys?: string[];
  version_count?: number;
}

export const FILE_VERSION_REQUEST_DROP_CONFIG = 'file_version_request';
export const isFileVersionRequestEndpoint = (endpoint: EndpointSummary | null): boolean => {
  const ref = endpoint?.packet_declaration.source_query_ref;
  return endpoint?.kind === 'drop_link' && ref?.kind === 'reception_drop_config'
    && ref.drop_config_id === FILE_VERSION_REQUEST_DROP_CONFIG;
};

interface FileVersionRequestVersion {
  filename: string;
  saved_at: number;
  version_key: string;
}

export interface FileVersionRequestView {
  current?: FileVersionRequestVersion & { revision: string; selection_revision: string };
  /** Who asks, as the upload page names them: what the owner typed for the last link that asks for files, else the name
   *  of their Reception page. Absent while they gave neither. */
  sender_name?: string;
  request?: {
    endpoint_id: string;
    expires_at: number;
    base: FileVersionRequestVersion;
    base_changed: boolean;
  } & (
    | { state: 'waiting'; enabled: boolean }
    | { state: 'processing' | 'unavailable' | 'accepted' | 'declined' }
    | { state: 'ready'; upload: FileAttachmentSelection & { content_hash: string; scan_status: DropLinkScanStatus } }
  );
}

export type FileVersionRequestChange = { record_id: string } & (
  /** An app that does not send `sender_name` gets the one the view names. */
  | { action: 'create'; revision: string; sender_name?: string }
  | { action: 'revoke' | 'decline'; endpoint_id: string }
  | { action: 'accept'; endpoint_id: string; revision: string; file_id: string; selection_revision: string }
);

export interface FileVersionRequestResult {
  view: FileVersionRequestView;
  share_url_once?: string;
}

export type FileOlderVersionScope = { kind: 'older' } | { kind: 'version'; version_id: string };

export interface FileUsageRequest {
  record_id: string;
  delete_scope?: FileOlderVersionScope;
}

export interface FileLifecycleMutation {
  record_id: string;
  action: 'archive' | 'restore' | 'delete';
  revision: string;
  delete_scope?: FileOlderVersionScope;
}

export interface FileLibraryVersion extends FileAttachmentSelection {
  /** Groups immutable attachment captures of the same library version. */
  version_key: string;
  /** Present on servers that support reading exact versions for comparison. */
  content_hash?: string;
  saved_at: number;
  can_restore: boolean;
}

export interface FileLibraryVersionHistory {
  /** Binds an upload or restore to the reviewed current library record. */
  revision: string;
  current_version_key: string;
  current: FileAttachmentSelection;
  current_content_hash: string;
  older: FileLibraryVersion[];
  recipient_links_supported?: true;
}

export interface FileVersionUpdateTarget {
  record_id: string;
  revision: string;
  mode: 'add_version' | 'replace_current';
}

export interface FileRestoreVersionRequest {
  record_id: string;
  version_id: string;
  revision: string;
}

export interface FileVersionTextRequest {
  record_id: string;
  version_key: string;
  content_hash: string;
  request_id: string;
}

export type FileVersionTextResult = Pick<FileVersionTextRequest, 'version_key' | 'content_hash'> & (
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'conversion'; conversion: FilePreviewConversionResult }
);

export const isFileOlderVersionScope = (value: unknown): value is FileOlderVersionScope => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (obj.kind === 'older') return Object.keys(obj).length === 1;
  return obj.kind === 'version' && Object.keys(obj).length === 2
    && typeof obj.version_id === 'string' && /^file:[0-9a-f]{32}$/.test(obj.version_id);
};

export const isFileVersionUpdateTarget = (value: unknown): value is FileVersionUpdateTarget => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return Object.keys(obj).length === 3 && typeof obj.record_id === 'string' && /^file:[0-9a-f]{32}$/.test(obj.record_id)
    && typeof obj.revision === 'string' && /^[0-9a-f]{64}$/.test(obj.revision)
    && (obj.mode === 'add_version' || obj.mode === 'replace_current');
};

/** Rename saved-library metadata. Accepted attachments retain their captured names. */
export interface FileRenameRequest {
  record_id: string;
  filename: string;
  revision: string;
}

/** Metadata only. The revision pins the owner's selection until queue admission;
 * accepted messages use the existing immutable attachment version instead. */
export interface FileAttachmentSelection {
  file_id: string;
  media_class: string;
  filename: string;
  mime_type: string;
  size: number;
  selection_revision: string;
  /** The library family and version, when returned by a retained file lookup. */
  source_file_id?: string;
  library_version_key?: string;
  /** Saved time of the selected library version. */
  version_saved_at?: number;
  /** Recued made it: a workflow's or a program's output (`tool_output`). It often has the name of the file it was made
   *  from, like a photo cleaned for a customer, so a list says it. */
  made_here?: true;
}

export interface FileAttachmentListRequest {
  query?: string;
  archived?: boolean;
  limit?: number;
  cursor?: string;
  /** Active library files suitable as a destination for a saved attachment. */
  version_destinations?: true;
}

export interface FileAttachmentListResult {
  files: FileAttachmentSelection[];
  next_cursor?: string;
}

/** Connected-source browsing reads metadata only. Import explicitly saves bytes. */
export interface CloudFileSource {
  /** Saved connection identity only; no credential or provider URL in navigation. */
  authentication_connection?: string;
  source_id: string;
  label: string;
  provider: string;
  last_synced_at: number | null;
  stale: boolean;
}

export interface CloudFileSelection {
  /** The paired owner can select this PDF for temporary reading in Chat. */
  can_ask_in_chat?: true;
  record_id: string;
  source_id?: string;
  filename: string;
  path?: string;
  mime_type?: string;
  size?: number;
  mtime?: number;
  selection_revision: string;
  unavailable_reason?: string;
  download_unavailable_reason?: string;
  export_as?: FileExportRepresentation;
}

export interface CloudFileListRequest {
  source_id: string;
  query?: string;
  limit?: number;
  cursor?: string;
}

export interface CloudFileListResult {
  files: CloudFileSelection[];
  next_cursor?: string;
}

export interface CloudFileImportRequest {
  record_id: string;
  selection_revision: string;
  /** Stable across retries of this import, independent of chat.send. */
  import_id: string;
}

export type CloudFileUpdateRequest =
  | { action: 'check'; record_id: string; revision: string }
  | { action: 'preview' | 'save' | 'discard'; review_id: string };

export type CloudFileUpdateResult =
  | { state: 'current'; record_id: string }
  | { state: 'review'; review_id: string; record_id: string; filename: string; size_bytes: number; capture: FileCloudCapture }
  | { state: 'preview'; preview: FilePreviewResult }
  | { state: 'saved'; record_id: string; version_key: string }
  | { state: 'discarded' };

/** One retained version, grouped across its messages in this conversation. */
export interface ConversationFile {
  file_id: string;
  source_file_id: string;
  filename: string;
  mime_type: string;
  media_class: string;
  size: number;
  availability: 'available' | 'deleted' | 'missing';
  archived: boolean;
  legacy_capture: boolean;
  /** Frozen with the retained version; survives source disconnection and file deletion. */
  cloud_capture?: FileCloudCapture;
  message_count: number;
  last_message_id: string;
  last_message_at: number;
  /** Ordered by first use among this conversation's retained versions. */
  version_number: number;
  version_count: number;
}

export interface ConversationFileListRequest {
  session_id: string;
  query?: string;
  media_class?: 'image' | 'voice' | 'document' | 'other';
  limit?: number;
  cursor?: string;
}

export interface ConversationFileListResult {
  files: ConversationFile[];
  next_cursor?: string;
}
