import { dirname } from 'node:path';
import type Database from 'better-sqlite3';
import type { DataFileRecord } from './collections/file/inbound-file-collection.js';
import { stagePlaintext } from './collections/file/staged-plaintext.js';
import type { BlobStore } from './storage/blob-store.js';
import type { FileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';

interface SavedDownloadVersion {
  record_id: string;
  version_key: string;
  blob_hash: string;
  filename: string;
}

export const isShareableFileVersion = (file: DataFileRecord | undefined): file is DataFileRecord =>
  !!file && file.hot_fields.scan_status !== 'flagged' && file.hot_fields.scan_status !== 'pending';

/** Keep the CAS object alive while authenticating the exact saved version. Each
 * caller must recheck its visitor authority after staging and before streaming. */
export const stageLibraryDownload = async (
  db: Database.Database, blobs: BlobStore, files: FileAttachmentLifecycle, version: SavedDownloadVersion,
) => {
  const leased = db.transaction(() => {
    const record = files.findLibraryVersion(version.record_id, version.version_key, version.blob_hash);
    if (!isShareableFileVersion(record)) return null;
    return { record, release: files.lease(record.record_id, version.blob_hash) };
  }).immediate();
  if (!leased) return null;
  try {
    return await stagePlaintext({
      blobs,
      dataPath: dirname(blobs.root),
      blob_hash: version.blob_hash,
      filename: version.filename,
      mime_type: leased.record.hot_fields.mime_type,
      expect_sha256: version.blob_hash,
      max_bytes: leased.record.size_bytes,
    });
  } finally { leased.release(); }
};
