import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID,
  RpcError,
  workEntityIdFromIdempotencyKey,
  type ArchiveFileRecoveryPage,
  type ArchiveNoteRecoveryEntry,
  type ArchiveNoteRecoveryPage,
  type ArchiveNoteRecoveryPreview,
  type ArchiveNoteRecoverySession,
} from '@recued/contracts';
import { recoveryKeyToEntropy, serverBundleFromJSON } from '@recued/crypto';
import { deriveDatabaseKeyFromRecoveryEntropy } from '../database-encryption.js';
import { assertArchiveDatabaseSchema } from '../database-schema.js';
import { openDatabase } from '../open-database.js';
import { osFreeBytes } from '../storage/disk-free.js';
import { NOTE_TABLE, type WorkEntityStore } from '../storage/work-entity-store.js';
import { deriveArchiveImportKeys, type ArchiveKeys } from './archive-crypto.js';
import { createArchiveFileCatalog, recoverArchiveFile, type ArchiveFileCatalog, type FileRecoveryDestination } from './archive-file-recovery.js';
import { previewToTempDb } from './archive-restore.js';
import { previewDatabaseScratchPath } from './archive-scratch.js';
import type { ArchiveOperationGate } from './unattended-backups.js';

const SESSION_MS = 10 * 60_000;
const OPEN_TIMEOUT_MS = 14 * 60_000;
const DISK_RESERVE_BYTES = 64 * 1024 * 1024;
const PAGE_SIZE = 20;
const PREVIEW_CHARS = 32_000;
const LOCAL_NOTE_SOURCE = RECUED_BUILTIN_SOURCE_ID('note');
const AVAILABLE_NOTE = "source_id = ? AND connection_id IS NULL AND deleted_at IS NULL AND sync_state = 'live'";
const NOTE_SUMMARY = 'id AS note_id, title, updated_at';

type Snapshot = ArchiveNoteRecoverySession & {
  clientId: string;
  db: Database.Database;
  hasNotes: boolean;
  path: string;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
  files?: {
    catalog: ArchiveFileCatalog;
    archivePath: string;
    archiveFingerprint: string;
    keys: ArchiveKeys;
    lifetime: AbortController;
  };
};

const clearScratch = (path: string): void => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { rmSync(path + suffix, { force: true }); } catch { /* reclaimed by the archive scratch sweep */ }
  }
};

const availableDatabaseBytes = (dataPath: string): number => {
  try { return Math.max(0, osFreeBytes(dataPath) - DISK_RESERVE_BYTES); }
  catch { return Infinity; } // A filesystem without statfs still reports ENOSPC on a write.
};

const validNoteId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 1024;

const normalizeTitle = (title: string | null): string =>
  (title?.trim() || 'Untitled note').normalize('NFKC').toLowerCase();

/** Open only the database record from a verified archive. This never boots
 * the snapshot, installs its configuration, or brings its provider links live. */
export const createArchiveNoteRecovery = (options: {
  dataPath: string;
  serverVersion: string;
  gate: ArchiveOperationGate;
  canRun(): boolean;
  now?: () => number;
}) => {
  const now = options.now ?? Date.now;
  let snapshot: Snapshot | undefined;
  let opening = false;

  const close = (): void => {
    if (!snapshot) return;
    const current = snapshot;
    snapshot = undefined;
    clearTimeout(current.timer);
    if (current.files) {
      current.files.lifetime.abort();
      current.files.keys.content.fill(0);
      current.files.keys.hmac.fill(0);
    }
    try { current.db.close(); } finally { clearScratch(current.path); }
  };

  const prune = (): void => {
    if (snapshot && snapshot.expiresAt <= now()) close();
  };

  const readSession = (clientId: string, sessionId: unknown): Snapshot => {
    prune();
    if (!options.canRun()) throw new RpcError('conflict', 'Wait for server maintenance to finish.', 409);
    if (!snapshot || snapshot.session_id !== sessionId || snapshot.clientId !== clientId) {
      throw new RpcError('not_found', 'This backup preview is unavailable. Open the backup again.', 404);
    }
    return snapshot;
  };

  const noteMissing = (): RpcError => new RpcError('not_found', 'This note is unavailable in the backup.', 404);

  return {
    async open(clientId: string, archivePath: string, recoveryKey: string, includeFiles = false): Promise<ArchiveNoteRecoverySession> {
      prune();
      if (!options.canRun()) throw new RpcError('conflict', 'Wait for server maintenance to finish.', 409);
      if (opening || (snapshot && snapshot.clientId !== clientId)) {
        throw new RpcError('conflict', 'A backup is already open for item recovery. Close it or wait for it to expire.', 409);
      }
      const release = options.gate.acquire();
      opening = true;
      const path = previewDatabaseScratchPath(options.dataPath);
      const signal = AbortSignal.timeout(OPEN_TIMEOUT_MS);
      let entropy: Uint8Array | undefined;
      let databaseKey: Uint8Array | null = null;
      let db: Database.Database | undefined;
      try {
        close();
        if (!(await stat(archivePath)).isFile()) {
          throw new RpcError('bad_request', 'Choose a backup archive file.', 400);
        }
        entropy = recoveryKeyToEntropy(recoveryKey);
        const preview = await previewToTempDb(path, {
          archivePath, recoveryKey: Buffer.from(entropy.buffer, entropy.byteOffset, entropy.byteLength),
          consumerVersion: options.serverVersion, signal,
        }, availableDatabaseBytes(options.dataPath));
        if (preview.serverVaultBundle) {
          try {
            databaseKey = await deriveDatabaseKeyFromRecoveryEntropy(
              serverBundleFromJSON(preview.serverVaultBundle.toString('utf8')), entropy,
            );
          } finally {
            preview.serverVaultBundle.fill(0);
          }
        }
        db = await openDatabase(path, { databaseKey, readonly: true, fileMustExist: true });
        db.pragma('query_only = ON');
        db.pragma('trusted_schema = OFF');
        assertArchiveDatabaseSchema(db, preview.manifest.schema_version);
        const hasNotes = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(NOTE_TABLE) !== undefined;
        db.function('normalize_archive_note_title', { deterministic: true }, normalizeTitle);
        signal.throwIfAborted();
        if (!options.canRun()) throw new RpcError('conflict', 'Wait for server maintenance to finish.', 409);

        const session: ArchiveNoteRecoverySession = {
          session_id: randomUUID(), backup_at: new Date(preview.manifest.created_at).toISOString(),
          ...(includeFiles ? { files_available: true as const } : {}),
        };
        const files = includeFiles ? {
          catalog: createArchiveFileCatalog(db, preview.manifest.blob_count > 0),
          archivePath,
          archiveFingerprint: preview.archiveFingerprint,
          // The mnemonic entropy is wiped below. These keys can only open the
          // reviewed archive and expire with its read-only preview.
          keys: deriveArchiveImportKeys(Buffer.from(entropy.buffer, entropy.byteOffset, entropy.byteLength), preview.manifest.encryption),
          lifetime: new AbortController(),
        } : undefined;
        const timer = setTimeout(close, SESSION_MS);
        timer.unref();
        snapshot = { ...session, db, hasNotes, path, expiresAt: now() + SESSION_MS, timer, clientId, files };
        return session;
      } catch (error) {
        if (error instanceof RpcError) throw error;
        const { code, message } = error as NodeJS.ErrnoException;
        if (code === 'ENOENT') throw new RpcError('not_found', 'The backup file is no longer available. Choose it again.', 404);
        if (code === 'ENOSPC') throw new RpcError('insufficient_storage', 'Free up space on the server to open this backup.', 507);
        if (signal.aborted) throw new RpcError('timeout', 'Opening the backup took too long.', 408);
        if (/^(ARCHIVE_FUTURE_VERSION|ARCHIVE_SCHEMA_TOO_NEW|DATABASE_SCHEMA_TOO_NEW):/u.test(message)) {
          throw new RpcError('bad_request', 'Upgrade this server to open a backup made by a newer version.', 400);
        }
        throw new RpcError('bad_request', 'The backup could not be opened. Check the archive and its recovery key.', 400);
      } finally {
        entropy?.fill(0);
        databaseKey?.fill(0);
        try {
          if (!snapshot || snapshot.db !== db) {
            try { db?.close(); } finally { clearScratch(path); }
          }
        } finally {
          opening = false;
          release();
        }
      }
    },

    search(clientId: string, input: { session_id: string; query?: string; offset?: number }): ArchiveNoteRecoveryPage {
      const current = readSession(clientId, input?.session_id);
      const query = input.query ?? '';
      const offset = input.offset ?? 0;
      if (typeof query !== 'string' || query.length > 500 || !Number.isSafeInteger(offset) || offset < 0) {
        throw new RpcError('bad_request', 'Enter a note title and a valid result offset.', 400);
      }
      if (!current.hasNotes) return { notes: [], next_offset: null };
      const rows = current.db.prepare<[string, string, string, number, number], ArchiveNoteRecoveryEntry>(`
        SELECT ${NOTE_SUMMARY} FROM ${NOTE_TABLE}
        WHERE ${AVAILABLE_NOTE} AND (? = '' OR instr(normalize_archive_note_title(title), ?) > 0)
        ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?
      `).all(LOCAL_NOTE_SOURCE, query.trim(), normalizeTitle(query), PAGE_SIZE + 1, offset);
      return { notes: rows.slice(0, PAGE_SIZE), next_offset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
    },

    preview(clientId: string, input: { session_id: string; note_id: string }): ArchiveNoteRecoveryPreview {
      const current = readSession(clientId, input?.session_id);
      if (!current.hasNotes || !validNoteId(input.note_id)) throw noteMissing();
      const row = current.db.prepare<[number, number, string, string], ArchiveNoteRecoveryEntry & { body: string; truncated: number }>(`
        SELECT ${NOTE_SUMMARY}, substr(body, 1, ?) AS body, length(body) > ? AS truncated
        FROM ${NOTE_TABLE} WHERE ${AVAILABLE_NOTE} AND id = ?
      `).get(PREVIEW_CHARS, PREVIEW_CHARS, LOCAL_NOTE_SOURCE, input.note_id);
      if (!row) throw noteMissing();
      return { ...row, truncated: row.truncated === 1 };
    },

    recover(clientId: string, input: { session_id: string; note_id: string }, store: Pick<WorkEntityStore, 'ensureNote'>): { note_id: string } {
      const current = readSession(clientId, input?.session_id);
      if (!current.hasNotes || !validNoteId(input.note_id)) throw noteMissing();
      const row = current.db.prepare<[string, string], ArchiveNoteRecoveryEntry & { body: string }>(`
        SELECT ${NOTE_SUMMARY}, body FROM ${NOTE_TABLE} WHERE ${AVAILABLE_NOTE} AND id = ?
      `).get(LOCAL_NOTE_SOURCE, input.note_id);
      if (!row) throw noteMissing();

      // One copy of this saved version, including after a lost reply or opening
      // the same archive again. Content and backup time distinguish past versions.
      const digest = createHash('sha256')
        .update(JSON.stringify([current.backup_at, row.note_id, row.updated_at, row.title]))
        .update(row.body)
        .digest('hex');
      const id = workEntityIdFromIdempotencyKey('note', `archive-recovery:${digest}`)!;
      const release = options.gate.acquire();
      try {
        const { note } = store.ensureNote({
          id, source_id: LOCAL_NOTE_SOURCE, body: row.body,
          ...(row.title === null ? {} : { title: row.title }),
          source_extension_blob: { archive_recovery: { backup_at: current.backup_at, note_id: row.note_id, digest } },
        });
        const evidence = note.source_extension_blob?.archive_recovery as { digest?: string } | undefined;
        if (note.source_id !== LOCAL_NOTE_SOURCE || evidence?.digest !== digest) {
          throw new RpcError('resource_changed', 'The recovered note could not be verified.', 409);
        }
        if (note.deleted_at !== undefined || note.sync_state !== 'live') {
          throw new RpcError('resource_changed', 'This copy is in Recently deleted. Restore it from there.', 409);
        }
        return { note_id: note.id };
      } finally {
        release();
      }
    },

    searchFiles(clientId: string, input: { session_id: string; query?: string; offset?: number }): ArchiveFileRecoveryPage {
      const { files } = readSession(clientId, input?.session_id);
      if (!files) throw new RpcError('not_found', 'Open the backup to browse its files.', 404);
      return files.catalog.search(input);
    },

    async recoverFile(clientId: string, input: { session_id: string; version_id: string },
      library: FileRecoveryDestination,
    ): Promise<{ file_id: string }> {
      const { files } = readSession(clientId, input?.session_id);
      if (!files) throw new RpcError('not_found', 'Open the backup to recover a file.', 404);
      const file = files.catalog.get(input.version_id);
      const release = options.gate.acquire();
      const signal = AbortSignal.any([files.lifetime.signal, AbortSignal.timeout(OPEN_TIMEOUT_MS)]);
      try {
        return await recoverArchiveFile({
          ...files, library, file, signal, dataPath: options.dataPath, serverVersion: options.serverVersion,
          maxStagingBytes: availableDatabaseBytes(options.dataPath),
          checkCurrent: () => { readSession(clientId, input.session_id); },
        });
      } catch (error) {
        if (error instanceof RpcError) throw error;
        if (files.lifetime.signal.aborted) throw new RpcError('not_found', 'This backup preview closed. Open it again.', 404);
        if (signal.aborted) throw new RpcError('timeout', 'Recovering the file took too long.', 408);
        if ((error as NodeJS.ErrnoException).code === 'ENOSPC') {
          throw new RpcError('insufficient_storage', 'Free up space on the server to recover this file.', 507);
        }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error instanceof Error && /^ARCHIVE_/u.test(error.message))) {
          throw new RpcError('resource_changed', 'The backup could not be verified again. Open it again to recover a file.', 409);
        }
        throw error;
      } finally {
        release();
      }
    },

    close(clientId: string, sessionId: unknown): { closed: true } {
      if (snapshot && snapshot.clientId === clientId && snapshot.session_id === sessionId) close();
      return { closed: true };
    },
  };
};

export type ArchiveNoteRecovery = ReturnType<typeof createArchiveNoteRecovery>;
