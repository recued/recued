/** D-403 slice 4 — the owner deletes received files from before a date (`../received-files-purge.ts`),
 *  over the real file collection, its attachment lifecycle and an encrypted CAS on disk. What uses each
 *  file comes from a check this test sets: each source is tested against its own store in
 *  `file-usage-sources.test.ts`. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { createInboundFileCollection, FILE_ORIGIN_COPY, type FileOrigin } from '../../collections/file/inbound-file-collection.js';
import { ATTACH_FILE_AUTHOR_ID, ATTACHMENT_LINK_ROLE } from '../../collections/file/attach-file.js';
import { createCollectionTable } from '../../collections/table.js';
import { createAnnotationStore } from '../annotation-store.js';
import { createBlobStore, createEncryptedBlobStore } from '../blob-store.js';
import { ensureChatSchema } from '../chat-store.js';
import { createFileUsage, linkFileUses } from '../file-usage.js';
import { createReceivedFilesPurge } from '../received-files-purge.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const CUTOFF = NOW - 30 * DAY;

const cleanups: Array<() => void> = [];
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close(); });

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'd403-files-purge-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Database(':memory:'); ensureChatSchema(db);
  cleanups.push(() => db.close());
  const root = join(dir, 'cas');
  const blobs = createEncryptedBlobStore(root, () => new Uint8Array(32).fill(7));
  const bus = createWarehouseEventBus(); cleanups.push(() => bus.dispose());
  const heard: WarehouseEvent[] = [];
  bus.subscribe('**', (event) => { heard.push(event); });
  const gate = createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' });
  const files = createInboundFileCollection({ db, blobs, slug: 'received', bus, gate, now: () => NOW });
  // What uses which file, as the sources would find it; a test changes it between calls.
  const used = new Set<string>();
  let unreadable = false;
  const purge = createReceivedFilesPurge({ db, files: () => files, blobs,
    usage: () => ({ usedFileIds: async () => {
      if (unreadable) throw new Error('Could not check mail drafts');
      return new Set(used);
    } }) });
  const ingest = async (origin: FileOrigin, name: string, daysAgo: number, text = `bytes of ${name}`) => {
    const record = await files.ingest({ bytes: Buffer.from(text), filename: `${name}.txt`, mime_type: 'text/plain', origin,
      source_id: name, scan_status: 'clean', now: NOW - daysAgo * DAY });
    return { id: record.record_id, blob: record.storage_ref.kind === 'cas' ? record.storage_ref.blob_hash : '' };
  };
  const onDisk = (hash: string) => existsSync(join(root, 'objects', hash.slice(0, 2), `${hash.slice(2)}.bin`));
  return { db, dir, files, gate, blobs, purge, used, heard, ingest, onDisk, unreadable: (value: boolean) => { unreadable = value; } };
};

describe('D-403 — received files from before a date', () => {
  it('takes a copy whose original stays elsewhere and nothing uses; keeps what something uses and what Recued holds the only copy of', async () => {
    const f = fixture();
    const media = await f.ingest('messenger_media', 'voice-note', 100);
    const attachment = await f.ingest('mail_attachment', 'invoice', 90);
    const download = await f.ingest('http_download', 'brochure', 80, 'the same bytes as an upload');
    const upload = await f.ingest('webclient_upload', 'my-brochure', 60, 'the same bytes as an upload');
    await f.ingest('reception_drop', 'dropped', 70);
    await f.ingest('tool_output', 'converted', 50);
    const recent = await f.ingest('messenger_media', 'recent-photo', 10);
    const linked = await f.ingest('mail_attachment', 'statement', 40);
    f.used.add(linked.id);
    // Received at the date itself is not before it.
    const atCutoff = await f.ingest('messenger_media', 'at-the-date', 30);

    const selection = await f.purge.select(CUTOFF);
    expect(selection).toMatchObject({ items: 3, oldest_at: NOW - 100 * DAY, newest_at: NOW - 80 * DAY, kept: 1, only_copy: 3 });
    expect([...selection.ids].sort()).toEqual([media.id, attachment.id, download.id].sort());
    expect(selection.bytes).toBe(['bytes of voice-note', 'bytes of invoice', 'the same bytes as an upload']
      .reduce((sum, text) => sum + Buffer.byteLength(text), 0));

    const usedBefore = f.gate.info().used;
    f.heard.length = 0;
    const result = await f.purge.purge(selection.ids);
    expect(result).toMatchObject({ deleted: 3, blocked: 0 });
    // What left the disk: the download's bytes stay with the upload of the same bytes.
    expect(result.bytes_freed).toBe(Buffer.byteLength('bytes of voice-note') + Buffer.byteLength('bytes of invoice'));
    for (const gone of [media, attachment, download]) expect(f.files.get(gone.id)).toBeNull();
    for (const kept of [upload, recent, linked, atCutoff]) expect(f.files.get(kept.id)).not.toBeNull();
    // The bytes go with the last row that held them: the upload of the same bytes keeps its blob.
    expect(f.onDisk(media.blob)).toBe(false);
    expect(f.onDisk(attachment.blob)).toBe(false);
    expect(download.blob).toBe(upload.blob);
    expect(f.onDisk(upload.blob)).toBe(true);
    expect((await f.files.readBytes(upload.id)).bytes.toString()).toBe('the same bytes as an upload');
    // No recipe wakes for a purge: no warehouse event at all.
    expect(f.heard).toEqual([]);
    expect(f.gate.info().used).toBe(usedBefore - selection.bytes);
  });

  it('⛔ keeps a file a conversation retains or a read holds, before and while it runs', async () => {
    const f = fixture();
    const retained = await f.ingest('mail_attachment', 'contract', 100);
    const reading = await f.ingest('messenger_media', 'scan', 100);
    const later = await f.ingest('connection_download', 'report', 100);
    const lifecycle = f.files.attachmentLifecycle!;
    lifecycle.bind('message', 'message-1', 'session-1', lifecycle.prepare([{ file_id: retained.id, media_class: 'document' }]));
    const release = lifecycle.leaseBlob(reading.id, reading.blob);
    const selection = await f.purge.select(CUTOFF);
    expect(selection).toMatchObject({ items: 1, kept: 2 });
    expect(selection.ids).toEqual([later.id]);
    // A conversation takes the last one up after the preview: the table's guard keeps it.
    lifecycle.bind('message', 'message-2', 'session-1', lifecycle.prepare([{ file_id: later.id, media_class: 'document' }]));
    expect(await f.purge.purge(selection.ids)).toMatchObject({ deleted: 0, blocked: 1, bytes_freed: 0 });
    for (const kept of [retained, reading, later]) expect(f.files.get(kept.id)).not.toBeNull();
    expect(f.onDisk(later.blob)).toBe(true);
    release();
  });

  it("⛔ an older message's attachment is indexed before anything is counted, so it reads as retained", async () => {
    const f = fixture();
    const old = await f.ingest('mail_attachment', 'old-quote', 100);
    // A message from before attachments were bound: its files are only in its own column.
    f.db.prepare(`INSERT INTO chat_sessions (session_id, created_at, last_active_at, title) VALUES ('s-old', ?, ?, 'Old')`).run(NOW - 200 * DAY, NOW - 200 * DAY);
    f.db.prepare(`INSERT INTO chat_messages (message_id, session_id, role, ts, target_server, picker_at_send_blob, model_used_provider,
      model_used_model_id, content_encrypted, attachments_blob) VALUES ('m-old', 's-old', 'user', ?, 'local', '{}', 'none', 'none', ?, ?)`)
      .run(NOW - 100 * DAY, Buffer.from('x'), JSON.stringify([{ file_id: old.id, media_class: 'document' }]));
    expect(await f.purge.select(CUTOFF)).toMatchObject({ items: 0, kept: 1 });
    expect(f.files.get(old.id)).not.toBeNull();
  });

  it('⛔ a use that cannot be read refuses the purge: nothing reads as unused', async () => {
    const f = fixture();
    await f.ingest('messenger_media', 'voice-note', 100);
    f.unreadable(true);
    await expect(f.purge.select(CUTOFF)).rejects.toMatchObject({ code: 'not_checked',
      message: 'Could not check mail drafts, so no file was deleted. Try again in a moment.' });
  });

  it("waits while the chat history's attachments are still being indexed", async () => {
    const f = fixture();
    await f.ingest('messenger_media', 'voice-note', 100);
    f.db.exec("CREATE TABLE IF NOT EXISTS chat_turn_queue (turn_id TEXT PRIMARY KEY, status TEXT, attachments_indexed INTEGER NOT NULL DEFAULT 1)");
    f.db.prepare("INSERT INTO chat_turn_queue (turn_id, status, attachments_indexed) VALUES ('t1', 'queued', 0)").run();
    await expect(f.purge.select(CUTOFF)).rejects.toMatchObject({ code: 'not_ready' });
  });

  it("a mailbox's purge takes the attachments only its old emails link to; another email's link, or any other use, keeps one", async () => {
    const f = fixture();
    const annotations = createAnnotationStore({ db: f.db, blobs: createBlobStore(join(f.dir, 'annotation-blobs')), now: () => NOW });
    const work = createCollectionTable({ db: f.db, platform: 'mail', slug: 'work' });
    const home = createCollectionTable({ db: f.db, platform: 'mail', slug: 'home' });
    const email = (table: ReturnType<typeof createCollectionTable>, id: string, daysAgo: number) => {
      table.upsert({ record_id: id, received_at: NOW - daysAgo * DAY, modified_at: NOW, hot_fields: { subject: id }, size_bytes: 100, source_id: id });
      return id;
    };
    const OLD = email(work, 'mail-old', 200), NEW = email(work, 'mail-new', 5), ELSEWHERE = email(home, 'mail-home', 200);
    const only = await f.ingest('mail_attachment', 'only-the-old-email', 200);
    const alsoNewer = await f.ingest('mail_attachment', 'also-a-newer-email', 200);
    const alsoHome = await f.ingest('mail_attachment', 'also-another-mailbox', 200);
    const dish = await f.ingest('mail_attachment', 'a-dish-uses-it', 200);
    const upload = await f.ingest('webclient_upload', 'an-upload-it-carried', 200);
    const newerOnly = await f.ingest('mail_attachment', 'the-newer-emails-own', 5);
    const link = (mail: string, file: string) => annotations.link({ from_collection: 'mail', from_id: mail, to_collection: 'file', to_id: file,
      role: ATTACHMENT_LINK_ROLE, authored_by_recipe_id: ATTACH_FILE_AUTHOR_ID });
    for (const file of [only, alsoNewer, alsoHome, dish, upload]) await link(OLD, file.id);
    await link(NEW, alsoNewer.id); await link(NEW, newerOnly.id); await link(ELSEWHERE, alsoHome.id);
    // The real check over the real links, and a dish's use of one.
    const usage = createFileUsage({ sources: [linkFileUses({ db: f.db }),
      { what: 'dishes', kind: 'dish', scan: () => [{ file_id: dish.id, use: { kind: 'dish', label: 'Dish "Bills"' } }] }] });
    const purge = createReceivedFilesPurge({ db: f.db, files: () => f.files, blobs: f.blobs, usage: () => usage });

    const selection = await purge.selectAttachments('work', CUTOFF);
    expect(selection.ids).toEqual([only.id]);
    expect(selection).toMatchObject({ items: 1, bytes: Buffer.byteLength('bytes of only-the-old-email'), kept: 3, only_copy: 1 });
    // The email's copy goes first, as the mailbox's purge deletes it, then its attachment.
    work.delete(OLD);
    expect(await purge.purge(selection.ids)).toMatchObject({ deleted: 1, blocked: 0, bytes_freed: Buffer.byteLength('bytes of only-the-old-email') });
    expect(f.files.get(only.id)).toBeNull();
    expect(f.onDisk(only.blob)).toBe(false);
    for (const kept of [alsoNewer, alsoHome, dish, upload, newerOnly]) expect(f.files.get(kept.id)).not.toBeNull();
    // The other mailbox's old email is now the last to link its attachment: that mailbox's purge takes it.
    expect((await purge.selectAttachments('home', CUTOFF)).ids).toEqual([alsoHome.id]);
    expect(await purge.selectAttachments('no-such-mailbox', CUTOFF)).toMatchObject({ items: 0, kept: 0 });
  });

  it('is offered only with a live collection and the check of what uses a file', () => {
    const f = fixture();
    expect(f.purge.available()).toBe(true);
    expect(createReceivedFilesPurge({ db: f.db, files: () => undefined, usage: () => ({ usedFileIds: async () => new Set() }) }).available()).toBe(false);
    expect(createReceivedFilesPurge({ db: f.db, files: () => f.files, usage: () => undefined }).available()).toBe(false);
  });

  it('protects owner-managed library versions, uploads, recovered files, drops and tool outputs from bulk copy purges', () => {
    // `archive_recovery` (47886a88f5): a file the owner chose to bring back from one of Recued's own encrypted
    // backups. Like an upload, it is deleted one at a time, never by date. `reception_drop_version` (09f285c548): a
    // new version of a received file that a guest sent through Reception, so like the drop itself the only copy.
    expect(Object.entries(FILE_ORIGIN_COPY).filter(([, where]) => where === 'only_copy').map(([origin]) => origin).sort())
      .toEqual(['archive_recovery', 'mail_attachment_version', 'reception_drop', 'reception_drop_version', 'tool_output',
        'webclient_upload']);
  });
});
