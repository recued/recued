import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { access, lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  RpcError,
  type FileFolderPathApplyRequest,
  type FileFolderPathPreview,
  type FileFolderPathRequest,
  type FileFolderPathResult,
} from '@recued/contracts';
import type { CollectionInstanceRecord, CollectionInstanceStore } from '../instance-store.js';
import { parseFsAdapterConfig } from './adapters/fs/index.js';
import { createFsWatcher } from './fs-adapter.js';

export interface FolderPathService {
  preview(input: FileFolderPathRequest): Promise<FileFolderPathPreview>;
  apply(input: FileFolderPathApplyRequest): Promise<FileFolderPathResult>;
}

export interface IndexedFolderFile {
  path: string;
  size: number;
  mtime: number;
}

interface DestinationFile extends IndexedFolderFile {
  identity: number[];
}

export interface FolderPathDestination {
  path: string;
  identity: string;
}

export const folderPathChanged = (): RpcError =>
  new RpcError('resource_changed', 'The source or destination changed. Preview the folder again.', 409);

const unreadableFolder = (): RpcError =>
  new RpcError('probe_failed', 'Recued could not read the whole destination folder. Check the path and its permissions.', 422);

/** The owner chooses an absolute server path. Resolve the destination once so
 * a symlink used to select it cannot later redirect the saved connection. */
export const folderPathDestination = async (path: string): Promise<FolderPathDestination> => {
  if (!isAbsolute(path) || path.includes('\0'))
    throw new RpcError('bad_request', 'Enter an absolute folder path on the server.', 400);
  try {
    const canonical = await realpath(path);
    const info = await lstat(canonical);
    if (info.isDirectory()) return { path: canonical, identity: JSON.stringify([info.dev, info.ino]) };
  } catch { /* Report platform-specific path failures through the same owner-facing error. */ }
  throw unreadableFolder();
};

export const folderPathSourceRevision = (store: CollectionInstanceStore, row: CollectionInstanceRecord): string =>
  JSON.stringify([store.getIncarnation?.('file', row.slug), row.slug, row.created_at, row.adapter_type, row.config, row.caps]);

const pathOrder = (a: IndexedFolderFile, b: IndexedFolderFile): number => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/** Use the watcher's discovery rules, including the source's ignore patterns,
 * so the review describes the files Recued can actually index. */
export const folderPathFiles = async (
  destination: FolderPathDestination,
  config: Record<string, unknown>,
): Promise<DestinationFile[]> => {
  const files = new Map<string, DestinationFile>();
  let incomplete = false;
  const parsed = parseFsAdapterConfig(config);
  const walk = createFsWatcher({
    root: destination.path,
    ignore: parsed.ignore ?? [],
    watchMode: 'none',
    async onEvent(event) {
      try {
        const info = await lstat(event.path);
        if (!info.isFile()) { incomplete = true; return; }
        await access(event.path, fsConstants.R_OK);
        const path = relative(destination.path, event.path).split(sep).join('/');
        files.set(path, {
          path,
          size: info.size,
          mtime: Math.floor(info.mtimeMs),
          identity: [info.dev, info.ino, info.ctimeMs, info.mtimeMs],
        });
      } catch { incomplete = true; }
    },
  });
  try {
    await walk.start();
    if (incomplete || walk.walkErrors() > 0) throw unreadableFolder();
    const current = await folderPathDestination(destination.path);
    if (current.path !== destination.path || current.identity !== destination.identity) throw folderPathChanged();
    return [...files.values()].sort(pathOrder);
  } finally {
    await walk.stop();
  }
};

export const indexedFolderRevision = (files: IndexedFolderFile[]): string => {
  const hash = createHash('sha256');
  for (const file of files) hash.update(JSON.stringify(file) + '\n');
  return hash.digest('hex');
};

export const reviewFolderPath = (
  currentPath: string,
  sourceRevision: string,
  indexed: IndexedFolderFile[],
  destination: FolderPathDestination,
  found: DestinationFile[],
): FileFolderPathPreview => {
  const hash = createHash('sha256').update(JSON.stringify([sourceRevision, destination, indexedFolderRevision(indexed)]));
  const oldFiles = new Map(indexed.map(file => [file.path, file]));
  const result: FileFolderPathPreview = {
    current_path: resolve(currentPath), path: destination.path, revision: '',
    present: 0, changed: 0, missing: 0, added: 0, examples: [],
  };
  const example = (path: string, change: FileFolderPathPreview['examples'][number]['change']) => {
    result[change]++;
    if (result[change] <= 8) result.examples.push({ path, change });
  };
  for (const file of found) {
    hash.update(JSON.stringify(file) + '\n');
    const prior = oldFiles.get(file.path);
    if (!prior) example(file.path, 'added');
    else if (prior.size !== file.size || prior.mtime !== file.mtime) example(file.path, 'changed');
    else result.present++;
    oldFiles.delete(file.path);
  }
  for (const path of oldFiles.keys()) example(path, 'missing');
  result.revision = hash.digest('hex');
  return result;
};
