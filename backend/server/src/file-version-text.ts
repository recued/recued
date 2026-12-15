import { FILE_PREVIEW_TEXT_CHARACTERS, RpcError, type FileVersionTextRequest, type FileVersionTextResult } from '@recued/contracts';
import { handleFileRead, type FileReadDeps } from './collections/file/file-read-handler.js';
import { MAX_DOCUMENT_TEXT_BYTES, decodeDocumentText, documentMediaType, documentTextPrefix, isPlainDocumentText } from './document-text.js';
import type { createFilePreviewConversions } from './file-preview-conversion.js';
import type { FileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';
import type { WsClient } from './ws-server.js';

const sha256 = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const changed = () => new RpcError('resource_changed', 'A selected file version is no longer available. Review its version history.', 409);

/** Resolve the selected version within its library history. A later upload
 * can move the chosen current copy to history, but cannot change its key or hash. */
export const readFileVersionText = async (
  input: FileVersionTextRequest,
  deps: { read: FileReadDeps; files: FileAttachmentLifecycle; conversions: ReturnType<typeof createFilePreviewConversions> | undefined },
  client: WsClient,
): Promise<FileVersionTextResult> => {
  if (!input || !sha256(input.version_key) || !sha256(input.content_hash)
    || typeof input.request_id !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/u.test(input.request_id)) {
    throw new RpcError('bad_request', 'Choose a saved file version to compare.', 400);
  }
  const { record_id, version_key, content_hash, request_id } = input;
  const record = deps.files.findLibraryVersion(record_id, version_key, content_hash);
  if (!record || record.storage_ref.kind !== 'cas' || record.storage_ref.blob_hash !== content_hash
    || record.hot_fields.content_hash !== content_hash) throw changed();
  const media = documentMediaType(record.hot_fields.mime_type);
  const identity = { version_key, content_hash };

  if (isPlainDocumentText(media.essence)) {
    if (record.size_bytes > MAX_DOCUMENT_TEXT_BYTES) {
      throw new RpcError('file_too_large', 'This version exceeds the 2 MB text reading limit.', 413);
    }
    const file = await handleFileRead(deps.read, {
      record_id: record.record_id, offset: 0, length: MAX_DOCUMENT_TEXT_BYTES, expected_hash: content_hash,
    }, undefined, { maxBytes: MAX_DOCUMENT_TEXT_BYTES });
    if (file.content_hash !== content_hash || file.next_offset !== null
      || !deps.files.findLibraryVersion(record_id, version_key, content_hash)) throw changed();
    const text = decodeDocumentText(Buffer.from(file.bytes_b64, 'base64'), media.charset);
    if (text === null) throw new RpcError('unsupported_encoding', 'This version’s text encoding could not be read.', 422);
    return { ...identity, kind: 'text', ...documentTextPrefix(text, FILE_PREVIEW_TEXT_CHARACTERS) };
  }

  const selected = deps.files.selection(record.record_id);
  const available = deps.conversions?.availability({ ...selected, content_hash });
  if (!available) throw new RpcError('file_text_unavailable', 'This file version has no supported text reader here.', 422);
  const converter = available.readers[0];
  if (!converter || !deps.conversions) {
    throw new RpcError('not_configured', available.unavailable_reason ?? 'Enable a document reader in Packs to compare this version.', 503);
  }
  const conversion = await deps.conversions.call({
    action: 'start', record_id: record.record_id, selection_revision: selected.selection_revision, request_id, converter,
  }, client);
  if (conversion.state === 'ready' && conversion.source_content_hash !== content_hash) throw changed();
  return { ...identity, kind: 'conversion', conversion };
};
