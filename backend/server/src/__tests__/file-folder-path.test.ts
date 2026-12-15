import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import type { FileFolderPathPreview } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';
import { fsAdapterFactory } from '../collections/file/adapters/fs/index.js';
import { composeFileStack } from '../collections/file/compose.js';
import { handleFileRead } from '../collections/file/file-read-handler.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { makeCollectionHandlers } from '../collections/collection-handler.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createBlobStore } from '../storage/blob-store.js';
import type { WsClient } from '../ws-server.js';

const slug = 'documents';
const owner = { client_kind: 'webclient', instance_id: 'pair' } as WsClient;
const caps = {
  read: 'yes', write: 'yes', delete: 'yes', watch: 'none',
  mirror: 'optional', auth: 'none', path_style: 'posix',
} as const;
const openWorlds: Array<() => Promise<void>> = [];
afterEach(async () => {
  try { for (const close of openWorlds.splice(0)) await close(); }
  finally { vi.restoreAllMocks(); }
});

const fixture = () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'recued-folder-path-test-')));
  const original = join(base, 'Original');
  const destination = join(base, 'Destination');
  for (const path of [original, destination]) mkdirSync(path);
  const events: WarehouseEvent[] = [];
  const bus = createWarehouseEventBus();
  bus.subscribe('**', event => { events.push(event); });
  let closeRuntime: () => Promise<void> = async () => {};
  const boot = async (first = false) => {
    const db = new Database(join(base, 'warehouse.sqlite'));
    const registry = createCollectionRegistry();
    const stack = composeFileStack(db);
    closeRuntime = async () => {
      await stack.disposeAll();
      db.close();
    };
    stack.attachWatchedFolders({
      registry, bus, gates: {
        get: () => createStorageGate({ quota: 512 * 1024 * 1024, reservePct: 1, surface: 'folder-path-test' }),
        release: () => {},
      },
    });
    if (first) stack.instances.upsert({
      platform: 'file', slug, adapter_type: 'fs', config: { path: original, ignore: ['*.ignore'] },
      caps, auth_state: 'healthy', last_synced_at: null,
    });
    await stack.startAll();
    const handlers = makeCollectionHandlers({ registry, fileEnroll: stack.enrollDeps })!.handlers;
    const read = async (path: string) => {
      const file = await handleFileRead({
        registry, blobs: createBlobStore(join(base, 'blobs')),
        auditLog: { logActivity: async () => {} } as never,
      }, { record_id: watchedFileRecordId(slug, path) });
      return Buffer.from(file.bytes_b64, 'base64').toString('utf8');
    };
    return {
      stack, registry, handlers, read,
      preview: async (path = destination) =>
        await handlers['collection.file.folder_path.preview']({ slug, path }, owner) as FileFolderPathPreview,
      apply: (review: FileFolderPathPreview) =>
        handlers['collection.file.folder_path.apply']({ slug, path: review.path, revision: review.revision }, owner),
    };
  };
  openWorlds.push(async () => {
    await closeRuntime();
    rmSync(base, { recursive: true, force: true });
  });
  vi.spyOn(fsAdapterFactory, 'probeCaps').mockResolvedValue(caps);
  return {
    original, destination, events, boot: () => boot(true),
    restart: async () => { await closeRuntime(); return boot(); },
  };
};

it('switches a reviewed local source and opens the original record ID after reopening its database', async () => {
  const f = fixture();
  const same = join(f.original, 'same.txt');
  writeFileSync(same, 'same');
  utimesSync(same, 1_700_000_000, 1_700_000_000);
  writeFileSync(join(f.destination, 'same.txt'), 'new!');
  const time = statSync(same).mtime;
  utimesSync(join(f.destination, 'same.txt'), time, time);
  writeFileSync(join(f.original, 'linked.txt'), 'original contents');
  writeFileSync(join(f.destination, 'linked.txt'), 'contents at the new path');
  writeFileSync(join(f.original, 'removed.txt'), 'removed');
  writeFileSync(join(f.destination, 'new.txt'), 'new');
  writeFileSync(join(f.destination, 'extra.ignore'), 'ignored');
  const runtime = await f.boot();
  const incarnation = runtime.stack.instances.getIncarnation?.('file', slug);
  const originalFile = runtime.registry.get('file', slug)!.get(watchedFileRecordId(slug, 'linked.txt'))!;
  const review = await runtime.preview();
  expect(review).toMatchObject({
    current_path: f.original, path: f.destination, present: 1, changed: 1, missing: 1, added: 1,
    examples: expect.arrayContaining([
      { path: 'linked.txt', change: 'changed' }, { path: 'removed.txt', change: 'missing' }, { path: 'new.txt', change: 'added' },
    ]),
  });
  expect(await runtime.read('linked.txt')).toBe('original contents');
  await expect(runtime.apply(review)).resolves.toEqual({ path: f.destination });
  expect(await runtime.read('linked.txt')).toBe('contents at the new path');
  expect(runtime.registry.get('file', slug)!.get(watchedFileRecordId(slug, 'same.txt'))?.body_inline).toBe('new!');
  expect(runtime.stack.instances.getIncarnation?.('file', slug)).toBe(incarnation);
  expect(runtime.registry.get('file', slug)!.get(originalFile.record_id)).toMatchObject({
    received_at: originalFile.received_at, body_inline: 'contents at the new path',
  });
  expect(runtime.registry.get('file', slug)!.get(watchedFileRecordId(slug, 'removed.txt'))).toBeNull();
  rmSync(f.original, { recursive: true });
  const restarted = await f.restart();
  expect(restarted.stack.instances.get('file', slug)?.config).toEqual({ path: f.destination, ignore: ['*.ignore'] });
  expect(await restarted.read('linked.txt')).toBe('contents at the new path');
});

it('leaves the original source readable when the destination is invalid or changed after review', async () => {
  const f = fixture();
  writeFileSync(join(f.original, 'linked.txt'), 'keep');
  writeFileSync(join(f.destination, 'linked.txt'), 'candidate');
  const runtime = await f.boot();
  const active = runtime.stack.getLiveAdapter(slug);
  await expect(runtime.preview(join(f.destination, 'linked.txt'))).rejects.toMatchObject({ code: 'probe_failed' });
  const review = await runtime.preview();
  writeFileSync(join(f.destination, 'linked.txt'), 'edited after review');
  await expect(runtime.apply(review)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(runtime.stack.getLiveAdapter(slug)).toBe(active);
  expect(runtime.stack.instances.get('file', slug)?.config.path).toBe(f.original);
  expect(await runtime.read('linked.txt')).toBe('keep');
});

it('keeps the original index and adapter when a replacement fails after walking its files', async () => {
  const f = fixture();
  writeFileSync(join(f.original, 'linked.txt'), 'keep');
  writeFileSync(join(f.destination, 'early.txt'), 'seen before the failure');
  const runtime = await f.boot();
  const active = runtime.stack.getLiveAdapter(slug);
  const review = await runtime.preview();
  const create = fsAdapterFactory.create;
  vi.spyOn(fsAdapterFactory, 'create').mockImplementation(context => {
    const adapter = create(context);
    if (context.config.path !== f.destination) return adapter;
    return {
      ...adapter,
      async start() {
        await adapter.start();
        throw new Error('destination disappeared during startup');
      },
    };
  });
  f.events.length = 0;
  await expect(runtime.apply(review)).rejects.toMatchObject({ code: 'adapter_start_failed' });
  expect(runtime.stack.instances.get('file', slug)?.config.path).toBe(f.original);
  expect(runtime.stack.getLiveAdapter(slug)).toBe(active);
  expect(runtime.registry.get('file', slug)!.get(watchedFileRecordId(slug, 'early.txt'))).toBeNull();
  expect(f.events).toEqual([]);
  expect(await runtime.read('linked.txt')).toBe('keep');
});

it('restores the original watcher if the destination changes during the final switch', async () => {
  const f = fixture();
  writeFileSync(join(f.original, 'linked.txt'), 'keep');
  writeFileSync(join(f.destination, 'linked.txt'), 'candidate');
  const runtime = await f.boot();
  const review = await runtime.preview();
  const previous = runtime.stack.getLiveAdapter(slug)!;
  const stop = previous.stop.bind(previous);
  vi.spyOn(previous, 'stop').mockImplementationOnce(async () => {
    await stop();
    // Both walks saw the reviewed folder. Replace its directory before the
    // path is saved, while the original watcher is already stopped.
    renameSync(f.destination, f.destination + '-moved');
    mkdirSync(f.destination);
  });
  await expect(runtime.apply(review)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(runtime.stack.instances.get('file', slug)?.config.path).toBe(f.original);
  expect(await runtime.read('linked.txt')).toBe('keep');
});

it('requires the paired webclient for previews and path changes', async () => {
  const f = fixture();
  const runtime = await f.boot();
  const args = { slug, path: f.destination, revision: 'a'.repeat(64) };
  for (const method of ['collection.file.folder_path.preview', 'collection.file.folder_path.apply'] as const) {
    await expect(runtime.handlers[method](args, { ...owner, instance_id: null }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(runtime.handlers[method](args, { ...owner, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
  }
});
