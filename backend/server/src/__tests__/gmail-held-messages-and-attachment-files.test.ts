/** 2026-12-01 — the mail collection's side of a Gmail re-scan that reads less.
 *
 *  - What the mailbox holds (`storedMessages`): each stored message's labels, and whether it is whole (an email that
 *    showed attachments with none stored is not, so the provider reads it in full again: the retry a full listing was).
 *    Handed to the scan and to continuous sync, whose recovery lists the window again.
 *  - A Gmail attachment's file was named by Gmail's `attachmentId`, which changes from one read of a message to the
 *    next; it is now named by its part number. A file the email already links with the same bytes and name stands
 *    for a part read again, so the change stores no copy and unlinks no file. */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import type { AnnotationRpcDeps } from '../annotation-handler.js';
import { attachFile } from '../collections/file/attach-file.js';
import { createInboundFileCollection, inboundFileRecordId, type InboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createMailCollection, type MailCollection, type MailUpsertAttachment } from '../collections/mail/mail-collection.js';
import { legacyMailAttachmentSourceId } from '../collections/mail/mail-attachment-source-id.js';
import type {
  CanonicalMessage,
  InboundMailAttachmentPart,
  MailProvider,
  MailStoredMessages,
  ProviderSyncCallback,
  ProviderSyncEvent,
} from '../collections/mail/provider.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createAnnotationStore, type AnnotationStore } from '../storage/annotation-store.js';

const BIG_QUOTA = 100 * 1024 * 1024;
const NOW = 1_800_000_000_000;

const part = (source_part_id: string, bytes: Buffer, filename = 'contract.pdf', fail = false): InboundMailAttachmentPart => ({
  filename,
  mime_type: 'application/pdf',
  size: bytes.length,
  source_part_id,
  async fetchBytes() {
    if (fail) throw new Error('provider attachment fetch failed');
    return Buffer.from(bytes);
  },
});

const message = (source_id: string, overrides: Partial<CanonicalMessage> = {}): CanonicalMessage => ({
  source_id,
  from: 'alice@example.com',
  to: ['owner@example.com'],
  cc: [],
  subject: source_id,
  thread_id: `t-${source_id}`,
  folder_or_label: 'INBOX',
  is_read: false,
  is_flagged: false,
  has_attachments: false,
  received_at: NOW - 1_000,
  body_text: 'body',
  labels: ['INBOX', 'UNREAD'],
  ...overrides,
});

interface Harness {
  collection: MailCollection;
  files: InboundFileCollection;
  links: AnnotationStore;
  /** What the collection handed the provider. */
  scanLookup(): MailStoredMessages | undefined;
  syncLookup(): MailStoredMessages | undefined;
  push(event: ProviderSyncEvent): Promise<void>;
  upserted: Array<{ record_id: string; attachments: readonly MailUpsertAttachment[] }>;
  close(): Promise<void>;
}

const harnesses: Harness[] = [];
afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

const newHarness = (scan: CanonicalMessage[]): Harness => {
  const dir = mkdtempSync(join(tmpdir(), 'gmail-held-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  const db = new Database(join(dir, 'data', 'test.db'));
  db.pragma('journal_mode = WAL');
  const blobs = createBlobStore(join(dir, 'data', 'blobs'));
  const bus = createWarehouseEventBus();
  const registry = createCollectionRegistry();
  let id = 0;
  const links = createAnnotationStore({ db, blobs, now: () => NOW + id, newId: () => `held-link-${++id}` });
  const files = createInboundFileCollection({
    db, blobs, bus, slug: 'received', now: () => NOW,
    gate: createStorageGate({ quota: BIG_QUOTA, reservePct: 10, surface: 'collection:file:received' }),
  });
  registry.register(files);
  let scanLookup: MailStoredMessages | undefined;
  let syncLookup: MailStoredMessages | undefined;
  let syncCb: ProviderSyncCallback | null = null;
  const provider: MailProvider = {
    kind: 'gmail',
    slug: 'work',
    sendCapable: false,
    mutationCapable: false,
    accountEmail: 'owner@example.com',
    async connect() { /* no-op */ },
    async initialScan(opts) {
      scanLookup = opts.storedMessages;
      for (const msg of scan) if (!(await opts.onMessage(msg))) break;
    },
    async startSync(cb, syncOpts) {
      syncCb = cb;
      syncLookup = syncOpts?.storedMessages;
      return async () => { syncCb = null; };
    },
    async close() { /* no-op */ },
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
  };
  const upserted: Harness['upserted'] = [];
  const collection = createMailCollection({
    db, blobs, bus, slug: 'work', provider, now: () => NOW,
    gate: createStorageGate({ quota: BIG_QUOTA, reservePct: 10, surface: 'collection:mail:work' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: BIG_QUOTA }),
    inboundAttachmentDeps: () => ({
      fileIngestor: files,
      attach: attachFile,
      attachDeps: { annotationDeps: { store: links } as AnnotationRpcDeps, registry },
    }),
    onMessageUpserted: (_msg, ctx) => { upserted.push({ record_id: ctx.record_id, attachments: ctx.attachments }); },
  });
  registry.register(collection);
  const h: Harness = {
    collection, files, links, upserted,
    scanLookup: () => scanLookup,
    syncLookup: () => syncLookup,
    async push(event) {
      if (!syncCb) throw new Error('push called before startSync');
      await syncCb(event);
    },
    async close() {
      await collection.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  harnesses.push(h);
  return h;
};

const recordOf = (h: Harness, source_id: string) =>
  h.collection.list({ platform: 'mail', slug: 'work' }).find((r) => r.source_id === source_id)!;
const fileIds = (h: Harness) => h.files.list({ platform: 'file', slug: 'received' }).map((f) => f.record_id).sort();
const attachmentLinks = async (h: Harness, record_id: string) =>
  (await h.links.outboundLinks('mail', record_id)).filter((l) => l.role === 'attachment').map((l) => l.to_id).sort();

describe('the mail collection tells a Gmail re-scan what the mailbox holds', () => {
  it('answers each stored message’s labels, and calls one whose attachments were not stored not whole', async () => {
    const pdf = Buffer.from('%PDF-1.4 kept');
    const h = newHarness([
      message('plain', { labels: ['INBOX'] }),
      message('kept', { labels: ['INBOX', 'STARRED'], has_attachments: true, attachments: [part('1', pdf)] }),
      message('lost', { has_attachments: true, attachments: [part('1', pdf, 'lost.pdf', true)] }),
    ]);
    await h.collection.sync.start();
    const lookup = h.scanLookup();
    expect(lookup).toBeDefined();
    const held = await lookup!(['plain', 'kept', 'lost', 'never-seen']);
    // D-413 slice 1 — with each row's state, which an Outlook recovery compares by.
    const state = { is_read: false, is_flagged: false, folder: 'INBOX' };
    expect(Object.fromEntries(held)).toEqual({
      plain: { labels: ['INBOX'], complete: true, ...state },
      kept: { labels: ['INBOX', 'STARRED'], complete: true, ...state },
      lost: { labels: ['INBOX', 'UNREAD'], complete: false, ...state },
    });
    // Continuous sync gets the same answer, for the recovery that lists the window again.
    expect(Object.fromEntries(await h.syncLookup()!(['plain', 'lost']))).toEqual({
      plain: { labels: ['INBOX'], complete: true, ...state },
      lost: { labels: ['INBOX', 'UNREAD'], complete: false, ...state },
    });
  });
});

describe('a Gmail attachment read again keeps the file that stands for it', () => {
  it('a part read again under its part number lands on the file its old attachmentId named: no copy, no new link', async () => {
    const pdf = Buffer.from('%PDF-1.4 signed contract');
    const first = message('m1', { has_attachments: true, attachments: [part('ANGjdJ8-old-attachment-id', pdf)] });
    const h = newHarness([first]);
    await h.collection.sync.start();
    const record_id = recordOf(h, 'm1').record_id;
    const old = inboundFileRecordId('mail_attachment', legacyMailAttachmentSourceId(record_id, 'ANGjdJ8-old-attachment-id'));
    expect(fileIds(h)).toEqual([old]);
    expect(await attachmentLinks(h, record_id)).toEqual([old]);

    // A label change, read again now: Gmail's view built from the raw message, the PDF its part 1.
    await h.push({ kind: 'updated', source_id: 'm1', message: { ...first, labels: ['INBOX'], is_read: true, attachments: [part('1', pdf)] } });
    expect(fileIds(h)).toEqual([old]);
    expect(await attachmentLinks(h, record_id)).toEqual([old]);
    expect(h.upserted.at(-1)!.attachments.map((a) => a.file_id)).toEqual([old]);
  });

  it('stores a part whose bytes no file of the email holds, under its part number', async () => {
    const h = newHarness([message('m1', { has_attachments: true, attachments: [part('ANGjdJ8-old', Buffer.from('%PDF-1.4 v1'))] })]);
    await h.collection.sync.start();
    const record_id = recordOf(h, 'm1').record_id;
    await h.push({ kind: 'updated', source_id: 'm1', message: message('m1', {
      has_attachments: true, attachments: [part('1', Buffer.from('%PDF-1.4 another file'))] }) });
    const byPart = inboundFileRecordId('mail_attachment', legacyMailAttachmentSourceId(record_id, '1'));
    expect(fileIds(h)).toContain(byPart);
    expect(fileIds(h)).toHaveLength(2);
  });

  it('keeps one file each for two parts with the same bytes and name, one for one', async () => {
    const pdf = Buffer.from('%PDF-1.4 twice');
    const h = newHarness([message('m1', { has_attachments: true, attachments: [part('ANG-a', pdf), part('ANG-b', pdf)] })]);
    await h.collection.sync.start();
    const record_id = recordOf(h, 'm1').record_id;
    const before = fileIds(h);
    expect(before).toHaveLength(2);
    await h.push({ kind: 'updated', source_id: 'm1', message: message('m1', {
      has_attachments: true, attachments: [part('1', pdf), part('2', pdf)] }) });
    expect(fileIds(h)).toEqual(before);
    expect(new Set(h.upserted.at(-1)!.attachments.map((a) => a.file_id))).toEqual(new Set(before));
    expect(await attachmentLinks(h, record_id)).toEqual(before);
  });

  it('a part already named by its part number stays on its file when read again', async () => {
    const ics = Buffer.from('BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n');
    const invite = { ...part('1', ics, 'invite.ics'), mime_type: 'text/calendar' };
    const h = newHarness([message('inv', { has_attachments: true, attachments: [invite] })]);
    await h.collection.sync.start();
    const record_id = recordOf(h, 'inv').record_id;
    const byPart = inboundFileRecordId('mail_attachment', legacyMailAttachmentSourceId(record_id, '1'));
    expect(fileIds(h)).toEqual([byPart]);
    await h.push({ kind: 'updated', source_id: 'inv', message: message('inv', { labels: ['INBOX'], has_attachments: true, attachments: [invite] }) });
    expect(fileIds(h)).toEqual([byPart]);
    expect(await attachmentLinks(h, record_id)).toEqual([byPart]);
  });
});
