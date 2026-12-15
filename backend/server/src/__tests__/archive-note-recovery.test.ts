import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { isReservedLocalRpc, RECUED_BUILTIN_SOURCE_ID } from '@recued/contracts';
import { generateRecoveryKey, generateServerKey } from '@recued/crypto';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { makeArchiveHandlers } from '../archive/archive-handler.js';
import { createArchiveNoteRecovery } from '../archive/archive-note-recovery.js';
import { createArchiveRuntime } from '../archive/archive-runtime.js';
import { PREVIEW_DB_SCRATCH_PREFIX, RESTORE_BLOB_SCRATCH_PREFIX } from '../archive/archive-scratch.js';
import { createArchiveOperationGate } from '../archive/unattended-backups.js';
import { createKeyManager } from '../key-manager.js';
import { openDatabase, rekeyDatabase } from '../open-database.js';
import { createServerBundleStore } from '../server-bundle-store.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createEncryptedBlobStore } from '../storage/blob-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import type { WsClient } from '../ws-server.js';

const SOURCE = RECUED_BUILTIN_SOURCE_ID('note');
const PAIRED = { instance_id: null, token_instance_id: 'paired-owner', client_token_id: 'test-token' } as WsClient;
const ANOTHER = { ...PAIRED, token_instance_id: 'another-owner-device' };
const BACKUP_AGE_MS = 11 * 60_000;
const saved = '  Original client notes\nReview the estimate before Friday.\n';
const title = 'RÉSUMÉ de réunion';
const fileName = 'Signed agreement.txt';

describe('one-note archive recovery', () => {
  let dir: string;
  let db: Database.Database | undefined;
  let keys: ReturnType<typeof createKeyManager> | undefined;
  let bus: ReturnType<typeof createWarehouseEventBus> | undefined;
  let closePreview: (() => Promise<unknown>) | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'recued-note-recovery-test-'));
  });
  afterEach(async () => {
    try { await closePreview?.(); }
    finally {
      closePreview = undefined;
      db?.close();
      db = undefined;
      bus?.dispose();
      bus = undefined;
      keys?.lock();
      keys = undefined;
      await rm(dir, { force: true, recursive: true });
    }
  });

  const fixture = async (withFiles = false) => {
    const dbPath = join(dir, 'realm.db');
    const recoveryKey = generateRecoveryKey().mnemonic;
    const bundles = createServerBundleStore(dbPath);
    keys = createKeyManager({
      loadBundle: () => null, saveBundle: () => {},
      loadServerBundle: () => bundles.load(), saveServerBundle: bundle => bundles.save(bundle),
    });
    await keys.initServerVault({ recoveryKey, serverKey: generateServerKey() });
    db = await openDatabase(dbPath, { databaseKey: null });
    const databaseKey = keys.getSubDEK('database');
    try { rekeyDatabase(db, databaseKey); } finally { databaseKey.fill(0); }
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    work.registerSource({ id: SOURCE, top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Notes',
      write_capable: true, registered_at: 1 });
    const original = work.writeNote({ id: 'original', source_id: SOURCE, body: saved, title });
    const deleted = work.writeNote({ source_id: SOURCE, body: 'Deleted note body', title: 'Deleted note title' });
    work.deleteNote(deleted.id, { tombstone: true });

    const library = withFiles ? await (async () => {
      bus = createWarehouseEventBus();
      const blobs = createEncryptedBlobStore(join(dir, 'cache_blobs'), keys!.keyProvider('blob-store'));
      const files = createInboundFileCollection({ db: db!, blobs, slug: 'received', bus,
        gate: createStorageGate({ quota: 10_000_000, reservePct: 10, surface: 'collection:file:received' }) });
      const file = await files.ingest({ bytes: Buffer.from('Signed on Monday'), filename: fileName, mime_type: 'text/plain',
        source_id: 'agreement-upload', origin: 'webclient_upload' });
      const update = async (text: string, mode: 'add_version' | 'replace_current') => {
        const bytes = Buffer.from(text);
        await files.updateLibraryFile!({ record_id: file.record_id, mode,
          revision: files.attachmentLifecycle!.preview(file.record_id).version_history!.revision }, {
          upload_id: text, filename: fileName, mime_type: 'text/plain',
          size_bytes: bytes.length, content_hash: await blobs.put(bytes),
        }, () => {});
      };
      await update('Signed on Tuesday', 'add_version');
      return { files, file, update };
    })() : undefined;
    const requestRestart = vi.fn();
    const runtime = createArchiveRuntime({
      db, dbPath, dataPath: dir, configPath: null, serverVersion: '0.2.0',
      getKeys: () => keys, requestRestart,
    });
    const { path } = await runtime.runExport({ includeBlobs: withFiles, includePassport: false, recoveryKey });
    let now = Date.now();
    const noteRecovery = createArchiveNoteRecovery({
      dataPath: dir, gate: createArchiveOperationGate(), serverVersion: '0.2.0',
      canRun: () => true, now: () => now,
    });
    const { slice } = makeArchiveHandlers({ dataPath: dir, runtime, noteRecovery, fileRecovery: library?.files }, work);
    return {
      handlers: slice!.handlers, requestRestart, original, deleted, path, recoveryKey, work, library,
      expire: () => { now += BACKUP_AGE_MS; },
    };
  };

  const scratchFiles = async () => (await readdir(dir)).filter(name => name.startsWith(PREVIEW_DB_SCRATCH_PREFIX));

  it('copies the reviewed backup version once alongside edited and newer notes', async () => {
    const { handlers, original, deleted, path, recoveryKey, work, requestRestart } = await fixture();
    work.writeNote({ id: original.id, source_id: SOURCE, title, body: 'Updated since the backup' });
    const fresh = work.writeNote({ source_id: SOURCE, title: 'After the backup', body: 'A new note' });
    const open = () => handlers['server.archive.notes.open']!({ path, recoveryKey }, PAIRED);
    const close = (session_id: string) => handlers['server.archive.notes.close']!({ session_id }, PAIRED);
    const { session_id, backup_at } = await open();
    closePreview = () => close(session_id);

    const search = handlers['server.archive.notes.search']!;
    expect(Number.isFinite(Date.parse(backup_at))).toBe(true);
    await expect(search({ session_id, query: 'résumé' }, PAIRED)).resolves.toEqual({
      notes: [{ note_id: original.id, title, updated_at: original.updated_at }], next_offset: null,
    });
    await expect(search({ session_id }, ANOTHER)).rejects.toMatchObject({ code: 'not_found' });
    await expect(search({ session_id }, { ...PAIRED, client_token_id: undefined })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(search({ session_id, query: 'After the backup' }, PAIRED)).resolves.toEqual({ notes: [], next_offset: null });

    const preview = handlers['server.archive.notes.preview']!;
    const recover = handlers['server.archive.notes.recover']!;
    const selected = { session_id, note_id: original.id };
    await expect(preview(selected, PAIRED)).resolves.toMatchObject({ title, body: saved, truncated: false });
    await expect(recover({ session_id, note_id: deleted.id }, PAIRED)).rejects.toMatchObject({ code: 'not_found' });
    expect(work.listNotes()).toHaveLength(2);

    const copy = await recover(selected, PAIRED);
    expect(copy.note_id).not.toBe(original.id);
    expect(work.readNote(copy.note_id)).toMatchObject({ title, body: saved, source_id: SOURCE,
      source_extension_blob: { archive_recovery: { backup_at, note_id: original.id } } });
    expect(work.readNote(original.id)?.body).toBe('Updated since the backup');
    expect(work.readNote(fresh.id)?.body).toBe('A new note');
    await expect(recover(selected, PAIRED)).resolves.toEqual(copy);
    await close(session_id);
    expect(await scratchFiles()).toEqual([]);

    const reopened = await open();
    closePreview = () => close(reopened.session_id);
    await expect(recover({ session_id: reopened.session_id, note_id: original.id }, PAIRED)).resolves.toEqual(copy);
    expect(work.listNotes()).toHaveLength(3);
    expect(requestRestart).not.toHaveBeenCalled();
    expect(isReservedLocalRpc('server.archive.notes.recover')).toBe(true);
  }, 60_000);

  it('cleans up failed verification and expires an abandoned preview', async () => {
    const { handlers, expire, path, recoveryKey } = await fixture();
    const damaged = join(dir, 'damaged.recued.archive');
    const bytes = await readFile(path);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(damaged, bytes);
    const open = handlers['server.archive.notes.open']!;
    await expect(open({ path: damaged, recoveryKey }, PAIRED)).rejects.toMatchObject({ code: 'bad_request' });
    expect(await scratchFiles()).toEqual([]);

    const { session_id } = await open({ path, recoveryKey }, PAIRED);
    closePreview = () => handlers['server.archive.notes.close']!({ session_id }, PAIRED);
    expect(await scratchFiles()).toHaveLength(1);
    expire();
    await expect(handlers['server.archive.notes.search']!({ session_id }, PAIRED)).rejects.toMatchObject({ code: 'not_found' });
    expect(await scratchFiles()).toEqual([]);
  }, 60_000);

  it('recovers the selected older file once and refuses a backup changed after preview', async () => {
    const { handlers, path, recoveryKey, library, requestRestart } = await fixture(true);
    const { files, file, update } = library!;
    await update('Live agreement on Wednesday', 'replace_current');
    const open = () => handlers['server.archive.notes.open']!({ path, recoveryKey, include_files: true }, PAIRED);
    const close = (session_id: string) => handlers['server.archive.notes.close']!({ session_id }, PAIRED);
    const { session_id, files_available } = await open();
    closePreview = () => close(session_id);
    expect(files_available).toBe(true);
    const list = handlers['server.archive.files.search']!;
    const recover = handlers['server.archive.files.recover']!;
    const page = await list({ session_id, query: 'AGREEMENT' }, PAIRED);
    expect(page.files).toHaveLength(2);
    const earlier = page.files.find(row => row.earlier_version)!;
    expect(earlier).toMatchObject({ filename: fileName, size_bytes: Buffer.byteLength('Signed on Monday') });
    const selection = { session_id, version_id: earlier.version_id };
    await expect(recover(selection, ANOTHER)).rejects.toMatchObject({ code: 'not_found' });
    const copy = await recover(selection, PAIRED);
    expect(copy.file_id).not.toBe(file.record_id);
    expect((await files.readBytes(copy.file_id)).bytes.toString()).toBe('Signed on Monday');
    expect((await files.readBytes(file.record_id)).bytes.toString()).toBe('Live agreement on Wednesday');
    await expect(recover(selection, PAIRED)).resolves.toEqual(copy);
    await close(session_id);

    const reopened = await open();
    closePreview = () => close(reopened.session_id);
    await expect(recover({ ...selection, session_id: reopened.session_id }, PAIRED)).resolves.toEqual(copy);
    const bytes = await readFile(path);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(path, bytes);
    await expect(recover({ session_id: reopened.session_id, version_id: file.record_id }, PAIRED))
      .rejects.toMatchObject({ code: 'resource_changed' });
    expect(files.attachmentLifecycle!.listSelections({}).files).toHaveLength(2);
    expect((await readdir(dir)).filter(name => name.startsWith(RESTORE_BLOB_SCRATCH_PREFIX))).toEqual([]);
    expect(requestRestart).not.toHaveBeenCalled();
    expect(isReservedLocalRpc('server.archive.files.recover')).toBe(true);
  }, 60_000);
});
