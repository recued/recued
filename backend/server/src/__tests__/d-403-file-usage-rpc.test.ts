/** D-403 — Data → Files names what besides a conversation uses a file, and a delete is refused while a
 *  use is work in flight (`file-read-rpc-handler.ts` over `storage/file-usage.ts`). Over the real file
 *  collection, its attachment lifecycle and the real handlers; the uses come from sources this test
 *  sets, since each source is tested against its own store in `file-usage-sources.test.ts`. */
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { FileHeldBy } from '@recued/contracts';

import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createEncryptedBlobStore } from '../storage/blob-store.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createFileUsage } from '../storage/file-usage.js';
import { makeFileReadRpcHandlers } from '../file-read-rpc-handler.js';
import type { WsClient } from '../ws-server.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close(); });
const client = { instance_id: 'paired' } as WsClient;

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'd403-file-usage-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Database(':memory:'); ensureChatSchema(db);
  cleanups.push(() => db.close());
  const blobs = createEncryptedBlobStore(join(dir, 'cas'), () => new Uint8Array(32).fill(7));
  const bus = createWarehouseEventBus(); cleanups.push(() => bus.dispose());
  const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
    gate: createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' }) });
  const registry = createCollectionRegistry(); registry.register(files);
  // What uses which file, as the sources would find it; a test changes it between calls.
  const uses = new Map<string, FileHeldBy[]>();
  let unreadable = false;
  const fileUsage = createFileUsage({
    rootId: (id) => files.attachmentLifecycle!.rootId(id),
    ttlMs: 60_000,
    sources: [{ what: 'mail drafts', kind: 'mail_draft', scan: () => {
      if (unreadable) throw Object.assign(new Error('locked'), { code: 'server_locked' });
      return [...uses].flatMap(([file_id, held]) => held.map((use) => ({ file_id, use })));
    } }],
  });
  const handlers = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry, blobs }), fileUsage })!.handlers;
  const ingest = async (source_id: string) => (await files.ingest({ bytes: Buffer.from(`bytes of ${source_id}`), filename: `${source_id}.txt`,
    mime_type: 'text/plain', origin: 'mail_attachment', source_id, scan_status: 'clean' })).record_id;
  const usage = (record_id: string) => handlers['data.file.usage']!({ record_id } as never, client);
  const remove = async (record_id: string) => handlers['data.file.mutate']!({ record_id, action: 'delete',
    revision: (await usage(record_id)).revision } as never, client);
  return { files, uses, handlers, ingest, usage, remove, unreadable: (value: boolean) => { unreadable = value; } };
};

describe('D-403 — what else uses a file, before a delete', () => {
  it('names every use outside conversations, and the delete goes ahead when none is work in flight', async () => {
    const f = fixture();
    const id = await f.ingest('invoice');
    f.uses.set(id, [{ kind: 'mail_draft', label: 'Mail draft "Invoice for May"' }, { kind: 'dish', label: 'Dish "Monthly invoice"' }]);
    const preview = await f.usage(id);
    expect(preview.held_by).toEqual([{ kind: 'mail_draft', label: 'Mail draft "Invoice for May"' }, { kind: 'dish', label: 'Dish "Monthly invoice"' }]);
    expect(preview.in_use).toBe(false);
    await f.remove(id);
    expect(f.files.get(id)).toBeNull();
  });

  it('⛔ a send not done yet holds the file: in use in the preview, and the delete is refused, read again as it runs', async () => {
    const f = fixture();
    const id = await f.ingest('quote');
    const revision = (await f.usage(id)).revision;
    expect((await f.usage(id)).held_by).toBeUndefined();
    // A reply watch picks the file up after the owner's preview: the delete reads the uses again.
    f.uses.set(id, [{ kind: 'mail_send', label: 'Reply watch email "Quote", not sent yet', blocks: true }]);
    await expect(f.handlers['data.file.mutate']!({ record_id: id, action: 'delete', revision } as never, client))
      .rejects.toThrow('The file was not deleted while this still needs it: Reply watch email "Quote", not sent yet.');
    expect(f.files.get(id)).not.toBeNull();
    expect(await f.usage(id)).toMatchObject({ in_use: true, held_by: [{ kind: 'mail_send', blocks: true }] });
  });

  it('⛔ a check that cannot run keeps the file, never reads as unused', async () => {
    const f = fixture();
    const id = await f.ingest('statement');
    const revision = (await f.usage(id)).revision;
    f.unreadable(true);
    await expect(f.handlers['data.file.mutate']!({ record_id: id, action: 'delete', revision } as never, client))
      .rejects.toThrow('Could not check mail drafts, so the file was not deleted. Try again in a moment.');
    expect(f.files.get(id)).not.toBeNull();
  });

  it('archiving is not a delete: the file stays where it is used', async () => {
    const f = fixture();
    const id = await f.ingest('contract');
    f.uses.set(id, [{ kind: 'mail_send', label: 'A reviewed send not finished yet', blocks: true }]);
    const { revision } = await f.usage(id);
    await expect(f.handlers['data.file.mutate']!({ record_id: id, action: 'archive', revision } as never, client)).resolves.toMatchObject({ archived: true });
  });
});
