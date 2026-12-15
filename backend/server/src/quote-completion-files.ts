import type Database from 'better-sqlite3';
import { RpcError, type QuoteCompletionDeliverable, type QuoteCompletionDeliverableSelection } from '@recued/contracts';
import { isShareableFileVersion, stageLibraryDownload } from './file-download-content.js';
import { QuoteSignoffError } from './quote-signoff-service.js';
import type { BlobStore } from './storage/blob-store.js';
import { fileLibraryVersionKey, type FileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';

const FILE_ID = /^file:[a-f0-9]{32}$/;
const HASH = /^[a-f0-9]{64}$/;
const isHash = (value: unknown): value is string => typeof value === 'string' && HASH.test(value);
const invalid = () => new QuoteSignoffError('quote_completion_invalid', 'Choose each deliverable from your saved files once.', 400);

export const createQuoteCompletionFiles = (
  db: Database.Database, blobs: BlobStore, files: FileAttachmentLifecycle,
) => ({
  configured: () => files.configured(),
  capture(selections: readonly QuoteCompletionDeliverableSelection[]): QuoteCompletionDeliverable[] {
    const seen = new Set<string>();
    return selections.map(selection => {
      if (!selection || typeof selection !== 'object' || Array.isArray(selection)
        || typeof selection.file_id !== 'string' || !FILE_ID.test(selection.file_id) || seen.has(selection.file_id)) {
        throw invalid();
      }
      const { file_id } = selection;
      seen.add(file_id);
      let record;
      if ('selection_revision' in selection) {
        if (!isHash(selection.selection_revision) || Object.keys(selection).length !== 2) throw invalid();
        try {
          record = files.selectLibraryVersion(file_id, file_id, selection.selection_revision);
        } catch (error) {
          if (error instanceof RpcError && error.code === 'resource_changed') {
            throw new RpcError('resource_changed', 'A selected file changed. Remove it and choose it again before preparing the preview.', 409);
          }
          throw error;
        }
      } else {
        if (!isHash(selection.version_key) || !isHash(selection.content_hash) || Object.keys(selection).length !== 3) throw invalid();
        record = files.findLibraryVersion(file_id, selection.version_key, selection.content_hash);
      }
      if (!isShareableFileVersion(record) || record.storage_ref.kind !== 'cas') {
        throw new QuoteSignoffError('quote_completion_file_unavailable',
          'A deliverable was removed, is awaiting a scan, or was flagged. Choose an available file and preview again.');
      }
      return {
        file_id,
        version_key: fileLibraryVersionKey(file_id, record),
        content_hash: record.storage_ref.blob_hash,
        filename: record.hot_fields.filename,
        version_saved_at: record.hot_fields.library_version_at ?? record.received_at,
        size_bytes: record.size_bytes,
      };
    });
  },
  available: (file: QuoteCompletionDeliverable) =>
    isShareableFileVersion(files.findLibraryVersion(file.file_id, file.version_key, file.content_hash)),
  stage: (file: QuoteCompletionDeliverable) => stageLibraryDownload(db, blobs, files, {
    record_id: file.file_id, version_key: file.version_key, blob_hash: file.content_hash, filename: file.filename,
  }),
});

export type QuoteCompletionFiles = ReturnType<typeof createQuoteCompletionFiles>;
