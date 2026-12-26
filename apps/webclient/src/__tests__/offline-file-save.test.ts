import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { saveOfflineFileCopy, type OfflineFileSaveOptions } from '../data/offline-file-save.js';
import { createOfflineFileStore } from '../data/offline-file-store.js';

const app = new URL('https://app.example/');
const recordId = 'file:0123456789abcdef0123456789abcdef';
const original = new TextEncoder().encode('North entrance');
const newer = Buffer.from('South entrance');
const setup = (): OfflineFileSaveOptions => ({
  document: {
    defaultView: {
      location: app,
      navigator: {
        onLine: true,
        serviceWorker: { getRegistration: async () => ({ scope: app.href, active: {} }) },
      },
      caches: { match: async () => new Response() },
    },
  } as unknown as Document,
  store: createOfflineFileStore(new IDBFactory(), app, 'paired workspace'),
  verifyPair: async () => {},
  callers: {
    preview: async () => ({
      record_id: recordId, filename: 'Access.txt', mime_type: 'text/plain', size_bytes: newer.length,
      selection_revision: 'b'.repeat(64), content_hash: createHash('sha256').update(newer).digest('hex'),
      transient: false, can_download: true,
    }),
    read: vi.fn(async () => ({
      record_id: recordId, filename: 'Access.txt', mime_type: 'text/plain', bytes_b64: newer.toString('base64'),
    })),
  },
});

it('rejects keeping a file when the version shown in its details has changed', async () => {
  const opts = setup();
  const signal = new AbortController().signal;
  await expect(saveOfflineFileCopy(opts, {
    record_id: recordId, content_hash: createHash('sha256').update(original).digest('hex'),
  }, signal)).rejects.toThrow('This file changed or is unavailable.');
  expect(opts.callers.read).not.toHaveBeenCalled();
  expect(await opts.store.read(recordId)).toBeUndefined();
});

it('keeps the prior timestamp and bytes when an update is cancelled during download', async () => {
  const opts = setup();
  const transfer = new AbortController();
  const stored = {
    id: recordId, revision: 'local revision', selectionRevision: 'a'.repeat(64), savedAt: 1700000000000,
    filename: 'Access.txt', size: original.length,
    file: { filename: 'Access.txt', mimeType: 'text/plain', bytes: original.buffer },
  };
  await opts.store.save(stored, await opts.store.prepare(recordId), transfer.signal);
  const read = opts.callers.read;
  opts.callers.read = async (args, signal) => {
    const response = await read(args, signal);
    transfer.abort();
    return response;
  };

  await expect(saveOfflineFileCopy(opts, { record_id: recordId }, transfer.signal, stored.revision))
    .rejects.toHaveProperty('name', 'AbortError');
  expect(read).toHaveBeenCalledOnce();
  expect(await opts.store.read(recordId)).toMatchObject(stored);
});

it('does not report a copy as current after another tab removes it during the version check', async () => {
  const opts = setup();
  const signal = new AbortController().signal;
  const selection = { record_id: recordId };
  await saveOfflineFileCopy(opts, selection, signal);
  const copy = (await opts.store.read(recordId))!;
  await expect(saveOfflineFileCopy(opts, selection, signal, copy.revision)).resolves.toBe('current');

  const preview = opts.callers.preview;
  opts.callers.preview = async (args, signal) => {
    const result = await preview(args, signal);
    await opts.store.remove(copy);
    return result;
  };
  await expect(saveOfflineFileCopy(opts, selection, signal, copy.revision)).rejects.toThrow(/changed in another tab/);
  expect(await opts.store.read(recordId)).toBeUndefined();
  expect(opts.callers.read).toHaveBeenCalledOnce();
});
