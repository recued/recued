import type { FilePreviewRequest, FilePreviewResult } from '@recued/contracts';
import { WEBCLIENT_SHELL_CACHE_NAME } from '../runtime/service-worker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { OfflineCopyFile } from '../storage/offline-copy-store.js';
import { readStoredFileDownload, type FilePreviewCallers } from './file-preview.js';

const MAX_FILE_MIB = 16;
export const OFFLINE_FILE_MAX_BYTES = MAX_FILE_MIB * 1024 * 1024;
export const OFFLINE_FILE_SIZE_MESSAGE = `Choose a file up to ${MAX_FILE_MIB} MiB.`;

export interface OfflineFileCallers {
  preview: (args: FilePreviewRequest, signal: AbortSignal) => ReturnType<FilePreviewCallers['preview']>;
  read: (args: Parameters<FilePreviewCallers['read']>[0], signal: AbortSignal) => ReturnType<FilePreviewCallers['read']>;
}

type FileVersion = Required<Pick<FilePreviewResult, 'content_hash' | 'selection_revision' | 'size_bytes'>>;

export type OfflineFileSelection = Pick<FilePreviewResult, 'record_id'>
  & Partial<FileVersion & Pick<FilePreviewResult, 'filename' | 'mime_type'>>;

type OfflineFileMetadata = Pick<FilePreviewResult, 'record_id' | 'filename' | 'mime_type'> & FileVersion;

export const resolveOfflineFile = async (
  selected: OfflineFileSelection, callers: OfflineFileCallers, signal: AbortSignal,
): Promise<OfflineFileMetadata> => {
  if (selected.size_bytes !== undefined && selected.size_bytes > OFFLINE_FILE_MAX_BYTES) {
    throw new Error(OFFLINE_FILE_SIZE_MESSAGE);
  }
  signal.throwIfAborted();
  const meta = await callers.preview({
    record_id: selected.record_id,
    ...(selected.selection_revision ? { selection_revision: selected.selection_revision } : {}),
    metadata_only: true,
  }, signal);
  signal.throwIfAborted();
  const { record_id, filename, mime_type, selection_revision, content_hash, size_bytes } = meta;
  if (record_id !== selected.record_id || meta.transient || !meta.can_download
    || !content_hash || !/^[a-f0-9]{64}$/.test(content_hash) || !selection_revision
    || size_bytes === undefined || !Number.isSafeInteger(size_bytes) || size_bytes < 0
    || (selected.selection_revision !== undefined && selection_revision !== selected.selection_revision)
    || (selected.content_hash !== undefined && content_hash !== selected.content_hash)
    || (selected.size_bytes !== undefined && size_bytes !== selected.size_bytes)
    || (selected.filename !== undefined && filename !== selected.filename)
    || (selected.mime_type !== undefined && mime_type !== selected.mime_type)) {
    throw new Error('This file changed or is unavailable. Reopen it and try again.');
  }
  if (size_bytes > OFFLINE_FILE_MAX_BYTES) throw new Error(OFFLINE_FILE_SIZE_MESSAGE);
  return { record_id, filename, mime_type, selection_revision, content_hash, size_bytes };
};

export const readOfflineFile = async (
  meta: OfflineFileMetadata, callers: OfflineFileCallers, signal: AbortSignal,
): Promise<OfflineCopyFile> => {
  const download = await readStoredFileDownload({
    record_id: meta.record_id, content_hash: meta.content_hash, size: meta.size_bytes,
  }, { read: args => callers.read(args, signal) }, signal);
  signal.throwIfAborted();
  if (!download || download.filename !== meta.filename || download.mime_type !== meta.mime_type) {
    throw new Error('This file changed during download. Reopen it and try again.');
  }
  return {
    filename: meta.filename,
    mimeType: meta.mime_type,
    // WebKit private contexts can reject Blob values in IndexedDB.
    bytes: new Uint8Array(download.bytes).buffer,
  };
};

export const verifyOfflineLaunch = async (doc: Document): Promise<void> => {
  const browser = doc.defaultView!;
  const app = new URL('./', browser.location.href);
  const registration = await browser.navigator.serviceWorker.getRegistration(app.href);
  const shell = ['./', 'boot-shell.js', 'tokens.css', 'webclient-main.js'];
  if (registration?.scope !== app.href || !registration.active || !(await Promise.all(shell.map(path =>
    browser.caches.match(new URL(path, app).href, { cacheName: WEBCLIENT_SHELL_CACHE_NAME }),
  ))).every(Boolean)) {
    throw new Error('The offline app is still getting ready. Try again in a moment.');
  }
};

export const offlineCopyError = (error: unknown): string =>
  error instanceof DOMException && error.name === 'QuotaExceededError'
    ? 'This device is out of space. Remove an offline copy and try again.'
    : humanizeRpcError(error);
