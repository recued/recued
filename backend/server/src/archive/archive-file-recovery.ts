import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type Database from 'better-sqlite3';
import { RpcError, type ArchiveFileRecoveryEntry, type ArchiveFileRecoveryPage } from '@recued/contracts';
import {
  inboundFileRecordId, isInboundFileRecordId, type InboundFileCollection,
} from '../collections/file/inbound-file-collection.js';
import { collectionTableName } from '../collections/table.js';
import type { ArchiveKeys } from './archive-crypto.js';
import { DISCARD_RECORD_WRITER, streamImportArchive } from './archive-import.js';
import { makeFileSink } from './archive-restore.js';
import { restoreBlobScratchPath } from './archive-scratch.js';

type FileRecoveryRow = Omit<ArchiveFileRecoveryEntry, 'earlier_version'> & {
  earlier_version: 0 | 1;
  blob_hash: string;
  mime_type: string | null;
  scan_status: string | null;
};

const PAGE_SIZE = 20;
const FILES_TABLE = collectionTableName('file', 'received');
const VERSION_TABLE = 'collection_file_attachment_versions';
const normalizeName = (value: unknown): string => typeof value === 'string' ? value.normalize('NFKC').toLowerCase() : '';
const fileMissing = (): RpcError => new RpcError('not_found', 'This file version is unavailable in the backup.', 404);
const toEntry = ({ version_id, filename, saved_at, size_bytes, earlier_version }: FileRecoveryRow): ArchiveFileRecoveryEntry =>
  ({ version_id, filename, saved_at, size_bytes, earlier_version: earlier_version === 1 });

/** Read the saved library and its explicitly saved older versions directly
 * from the authenticated database image. This reader opens no collection. */
export const createArchiveFileCatalog = (db: Database.Database, includesFileContents: boolean) => {
  const tableExists = (name: string): boolean =>
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const hasFiles = tableExists(FILES_TABLE);
  const hasVersions = tableExists(VERSION_TABLE) && !!db.prepare(
    "SELECT 1 FROM pragma_table_info('collection_file_attachment_versions') WHERE name='library_saved'",
  ).get();
  db.function('normalize_archive_filename', { deterministic: true }, normalizeName);
  const catalog = `
    WITH captures AS (
      SELECT record_id AS version_id, blob_hash, size_bytes, received_at, 0 AS earlier_version, NULL AS recorded_scan_status,
        CASE WHEN json_valid(hot_fields) THEN hot_fields ELSE '{}' END AS fields
      FROM ${FILES_TABLE}
      ${hasVersions ? `
        UNION ALL
        SELECT v.version_id, v.blob_hash, json_extract(v.record_json, '$.size_bytes'),
          json_extract(v.record_json, '$.received_at'), 1, v.scan_status,
          json_extract(v.record_json, '$.hot_fields')
        FROM ${VERSION_TABLE} v JOIN ${FILES_TABLE} f ON f.record_id=v.source_id
        WHERE v.state='retained' AND v.library_saved=1 AND json_valid(v.record_json)
      ` : ''}
    ), files AS (
      SELECT version_id, blob_hash, size_bytes, earlier_version,
        json_extract(fields, '$.filename') AS filename,
        json_extract(fields, '$.mime_type') AS mime_type,
        COALESCE(recorded_scan_status, json_extract(fields, '$.scan_status')) AS scan_status,
        COALESCE(json_extract(fields, '$.library_version_at'), received_at) AS saved_at
      FROM captures
      WHERE length(blob_hash)=64 AND blob_hash NOT GLOB '*[^a-f0-9]*'
        AND json_extract(fields, '$.content_hash')=blob_hash
    )
    SELECT version_id, filename, saved_at, size_bytes, earlier_version, blob_hash, mime_type, scan_status
    FROM files
    WHERE typeof(filename)='text' AND length(filename) BETWEEN 1 AND 512
      AND typeof(size_bytes)='integer' AND size_bytes BETWEEN 0 AND 4294967295
      AND typeof(saved_at)='integer' AND saved_at BETWEEN 0 AND 8640000000000000
  `;
  const list = hasFiles && includesFileContents ? db.prepare(`${catalog}
    AND (? = '' OR instr(normalize_archive_filename(filename), ?) > 0)
    ORDER BY saved_at DESC, earlier_version, version_id LIMIT ? OFFSET ?
  `) : null;
  const selected = hasFiles && includesFileContents ? db.prepare(`${catalog} AND version_id=?`) : null;
  return {
    search(input: { query?: string; offset?: number }): ArchiveFileRecoveryPage {
      const query = input.query ?? '';
      const offset = input.offset ?? 0;
      if (typeof query !== 'string' || query.length > 500 || !Number.isSafeInteger(offset) || offset < 0) {
        throw new RpcError('bad_request', 'Enter a filename and a valid result offset.', 400);
      }
      const normalized = normalizeName(query.trim());
      const rows = (list?.all(normalized, normalized, PAGE_SIZE + 1, offset) ?? []) as FileRecoveryRow[];
      return { files: rows.slice(0, PAGE_SIZE).map(toEntry), includes_file_contents: includesFileContents,
        next_offset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
    },
    get(versionId: unknown): FileRecoveryRow {
      if (!isInboundFileRecordId(versionId)) throw fileMissing();
      const file = selected?.get(versionId) as FileRecoveryRow | undefined;
      if (!file) throw fileMissing();
      return file;
    },
  };
};
export type ArchiveFileCatalog = ReturnType<typeof createArchiveFileCatalog>;
export type FileRecoveryDestination = Pick<InboundFileCollection, 'get' | 'ingest'>;

/** Stage one blob. Authenticate the full archive and verify the selected
 * plaintext's length and hash before publishing a new saved file. */
export const recoverArchiveFile = async (opts: {
  library: FileRecoveryDestination;
  file: FileRecoveryRow;
  archivePath: string;
  archiveFingerprint: string;
  keys: ArchiveKeys;
  serverVersion: string;
  dataPath: string;
  maxStagingBytes: number;
  signal: AbortSignal;
  checkCurrent: () => void;
}): Promise<{ file_id: string }> => {
  const { file, library, archiveFingerprint, signal } = opts;
  const source = 'archive-recovery:' + createHash('sha256')
    .update(JSON.stringify([archiveFingerprint, file.version_id, file.blob_hash]))
    .digest('hex');
  const file_id = inboundFileRecordId('archive_recovery', source);
  const existing = library.get(file_id);
  if (existing) {
    if (existing.source_id !== source) throw new RpcError('resource_changed', 'The recovered file could not be verified.', 409);
    return { file_id };
  }
  if (file.size_bytes > opts.maxStagingBytes) {
    throw new RpcError('insufficient_storage', 'Free up space on the server to recover this file.', 507);
  }

  const scratch = restoreBlobScratchPath(opts.dataPath);
  let sink: ReturnType<typeof makeFileSink> | undefined;
  let bytes = 0;
  const hash = createHash('sha256');
  try {
    const summary = await streamImportArchive({
      archivePath: opts.archivePath, archiveKeys: opts.keys, consumerVersion: opts.serverVersion, signal,
    }, {
      onDb: () => DISCARD_RECORD_WRITER,
      onBlob(blobHash) {
        if (blobHash !== file.blob_hash || sink) return DISCARD_RECORD_WRITER;
        const target = makeFileSink(scratch);
        sink = target;
        return {
          async write(chunk) {
            signal.throwIfAborted();
            bytes += chunk.length;
            if (bytes > file.size_bytes) throw new RpcError('resource_changed', 'The stored file size does not match this version.', 409);
            hash.update(chunk);
            await target.write(chunk);
          },
          end: target.end,
        };
      },
    });
    if (summary.archiveFingerprint !== archiveFingerprint) {
      throw new RpcError('resource_changed', 'The backup changed. Open it again to recover a file.', 409);
    }
    if (!sink) throw new RpcError('not_found', 'The backup does not contain this file’s bytes.', 404);
    if (bytes !== file.size_bytes || hash.digest('hex') !== file.blob_hash) {
      throw new RpcError('resource_changed', 'The stored file contents do not match this version.', 409);
    }
    signal.throwIfAborted();
    opts.checkCurrent();
    const recovered = await library.ingest({
      src_path: scratch, source_id: source, filename: file.filename, size_bytes: bytes,
      mime_type: typeof file.mime_type === 'string' && file.mime_type.length <= 255 && /^[\x20-\x7e]+$/u.test(file.mime_type)
        ? file.mime_type : 'application/octet-stream',
      content_hash: file.blob_hash, origin: 'archive_recovery', ai_enrichment: 'opt_out', in_drain: true,
      scan_status: file.scan_status === 'flagged' ? 'flagged' : 'unscanned',
    });
    return { file_id: recovered.record_id };
  } finally {
    if (sink) await sink.destroy();
    await rm(scratch, { force: true }).catch(() => { /* reclaimed by the archive scratch sweep */ });
  }
};
