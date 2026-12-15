import type { InboxItem } from '@recued/contracts';
import { inboundFileRecordId, type InboundFileCollection } from './collections/file/inbound-file-collection.js';
import type { FormSubmissionSummary } from './storage/reception-form-store.js';

/** Resolve the uploaded bytes even after a newer version has been saved. */
export const resolveIntakeFormAttachment = (
  row: FormSubmissionSummary, files: InboundFileCollection,
): InboxItem['attachment'] => {
  const stamp = row.metadata.intake_attachment;
  if (!stamp || typeof stamp !== 'object' || !('file_id' in stamp) || !('content_hash' in stamp)) return undefined;
  if (typeof stamp.file_id !== 'string' || typeof stamp.content_hash !== 'string') return undefined;
  const libraryId = inboundFileRecordId('reception_drop', row.submission_id);
  if (files.attachmentLifecycle?.rootId(stamp.file_id) !== libraryId) return undefined;
  const file = files.attachmentLifecycle?.getVersion(stamp.file_id);
  if (!file || file.source_id !== row.submission_id || file.hot_fields.content_hash !== stamp.content_hash) return undefined;
  const { filename, mime_type, scan_status } = file.hot_fields;
  let selectionRevision: string | undefined;
  try {
    selectionRevision = files.attachmentLifecycle?.selection(file.record_id).selection_revision;
  } catch {
    return undefined;
  }
  return {
    file_id: file.record_id, filename, mime_type, scan_status, size: file.size_bytes,
    ...(selectionRevision ? { selection_revision: selectionRevision } : {}),
  };
};
