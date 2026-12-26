/** Two IMAP mailboxes, one email id: whose attachment is it?
 *
 *  An IMAP record id hashes `uid@folder`, which two accounts share — both have
 *  a UID 7 in INBOX. Each mailbox keeps its rows in its own table, but received
 *  attachments live in ONE `data.file.received` table, and were named by the
 *  bare record id: each account's re-ingest overwrote the other's file, and a
 *  reader of either got whichever wrote last. Proven here over the real mail,
 *  file and link stores; only the IMAP server is scripted. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import type { MailAttachmentVersionRequest, MailConversationAttachmentsRequest } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMailMessageAttachments, mailAttachmentVersion, mailConversationAttachments } from '../collections/mail/message-attachments.js';
import { composeMailForward, FORWARD_FILE_TOO_BIG_REASON, readMailAttachmentFiles } from '../mail-recipe-reads.js';
import { MAIL_SEND_ATTACHMENT_MAX_BYTES } from '@recued/contracts';
import { makeFileReadRpcHandlers } from '../file-read-rpc-handler.js';
import type { WsClient } from '../ws-server.js';

import type { AnnotationRpcDeps } from '../annotation-handler.js';
import { attachFile } from '../collections/file/attach-file.js';
import { createInboundFileCollection, inboundFileRecordId } from '../collections/file/inbound-file-collection.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { legacyAttachmentsAmbiguousIn, mailAttachmentEmailIn } from '../collections/mail/mail-attachment-source-id.js';
import { createMailCollection, type MailCollection } from '../collections/mail/mail-collection.js';
import type {
  CanonicalMessage,
  InboundMailAttachmentPart,
  MailProvider,
  OutgoingMessage,
  ProviderSyncCallback,
  ProviderSyncEvent,
} from '../collections/mail/provider.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { collectionTableName, setCollectionReaderExclusion } from '../collections/table.js';
import { createMailAttachmentReader } from '../mail-attachment-evidence.js';
import { storedAttachmentsOf } from '../mail-facts/stored-email.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createBackfillStateLookup } from '../triggers/backfill-state.js';
import { createEventTriggerDispatcher } from '../triggers/dispatcher.js';
import { createEventTriggersStore } from '../triggers/store.js';

const NOW = 1_800_000_000_000;
const QUOTA = 1 << 30;
const UID = '7@INBOX';

const part = (bytes: string, fails = false): InboundMailAttachmentPart => ({
  filename: 'invoice.pdf', mime_type: 'application/pdf', size: bytes.length, source_part_id: 'part-0',
  async fetchBytes() {
    if (fails) throw new Error('the IMAP server dropped the connection');
    return Buffer.from(bytes);
  },
});

const email = (attachments: InboundMailAttachmentPart[], over: Partial<CanonicalMessage> = {}): CanonicalMessage => ({
  source_id: UID, from: 'billing@vendor.example', to: ['me@example.com'], cc: [], subject: 'Invoice', thread_id: 't-7',
  folder_or_label: 'INBOX', is_read: false, is_flagged: false, has_attachments: attachments.length > 0,
  received_at: NOW - 60_000, body_text: 'Attached.', attachments, ...over,
});

/** The file an attachment's source id names — the on-disk forms, pinned. */
const legacyFile = (record_id: string): string => inboundFileRecordId('mail_attachment', `${record_id}:part-0`);
const scopedFile = (slug: string, record_id: string): string =>
  inboundFileRecordId('mail_attachment', `${slug}/${record_id}:part-0`);

const worlds: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (worlds.length > 0) await worlds.pop()!();
  vi.restoreAllMocks();
});

/** One server's stores, with IMAP mailboxes added by `mailbox`. `failUnlink`:
 *  the link store refuses to delete a link. */
const world = (options: { readonly failUnlink?: boolean } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'imap-attachment-scope-'));
  const db = new Database(join(dir, 'server.db'));
  const blobs = createBlobStore(join(dir, 'blobs'));
  const bus = createWarehouseEventBus();
  const registry = createCollectionRegistry();
  const instances = createInstanceStore({ db });
  let ids = 0;
  const annotations = createAnnotationStore({ db, blobs, now: () => NOW + ids, newId: () => `link-${(ids += 1)}` });
  const files = createInboundFileCollection({
    db, blobs, bus, slug: 'received', now: () => NOW,
    gate: createStorageGate({ quota: QUOTA, reservePct: 10, surface: 'collection:file:received' }),
  });
  registry.register(files);
  const linkStore = options.failUnlink
    ? { ...annotations, deleteLink: async (): Promise<boolean> => { throw new Error('database is locked'); } }
    : annotations;
  const attachDeps = { annotationDeps: { store: linkStore } as AnnotationRpcDeps, registry };
  const collections: MailCollection[] = [];
  worlds.push(async () => {
    for (const collection of collections) await collection.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** `fetchable`: the provider reads an email back from the mailbox, as Forward checks it (D-348). */
  const mailbox = (slug: string, scan: CanonicalMessage[] = [], sendCapable = false, fetchable = false,
    kind: 'imap' | 'gmail' = 'imap') => {
    /** The attachments each upsert handed its hook (D-315). */
    const upserted: string[][] = [];
    const sent: OutgoingMessage[] = [];
    instances.upsert({
      platform: 'mail', slug, adapter_type: kind, config: {}, caps: {}, auth_state: 'healthy', last_synced_at: null,
    } as never);
    let sync: ProviderSyncCallback | null = null;
    const provider: MailProvider = {
      kind, slug, sendCapable, mutationCapable: false, accountEmail: `${slug}@example.com`,
      async connect() {},
      async close() {},
      async initialScan(opts) { for (const message of scan) if (!(await opts.onMessage(message))) break; },
      async startSync(cb) {
        sync = cb;
        return async () => { sync = null; };
      },
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
      ...(fetchable ? { async fetchMessage(source_id: string) { return scan.find((message) => message.source_id === source_id) ?? null; } } : {}),
      ...(sendCapable ? { async send(message: OutgoingMessage) {
        sent.push(message);
        return { source_id: 'sent', message_id: '<sent@example.com>', sent_at: NOW, thread_id: 't-7' };
      } } : {}),
    };
    const collection = createMailCollection({
      db, blobs, bus, slug, provider, instances, now: () => NOW,
      gate: createStorageGate({ quota: QUOTA, reservePct: 10, surface: `collection:mail:${slug}` }),
      config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: QUOTA }),
      inboundAttachmentDeps: () => ({ fileIngestor: files, attach: attachFile, attachDeps }),
      ...(sendCapable ? { fileReadDeps: () => ({ registry, blobs }) } : {}),
      onMessageUpserted: (_message, ctx) => { upserted.push(ctx.attachments.map((attachment) => attachment.file_id)); },
    });
    registry.register(collection);
    collections.push(collection);
    return {
      collection,
      upserted,
      sent,
      /** A restart's re-scan or a flag change: the email listed again. */
      push: (event: ProviderSyncEvent) => sync!(event),
      row: () => collection.list({ platform: 'mail', slug, limit: 10 }).find((row) => row.source_id === UID)!,
    };
  };

  /** What an ingest before this fix left: the attachment named by the bare id, linked. */
  const legacyAttachment = async (record_id: string, bytes: string): Promise<string> => {
    const file = await files.ingest({
      bytes: Buffer.from(bytes), filename: 'invoice.pdf', mime_type: 'application/pdf',
      origin: 'mail_attachment', source_id: `${record_id}:part-0`, now: NOW,
    });
    await attachFile({ file_id: file.record_id, to_collection: 'mail', to_id: record_id }, attachDeps);
    return file.record_id;
  };

  const bytesOf = async (file_id: string): Promise<string> => (await files.readBytes(file_id)).bytes.toString();
  const linked = async (record_id: string): Promise<string[]> =>
    (await annotations.outboundLinks('mail', record_id)).filter((link) => link.role === 'attachment').map((link) => link.to_id).sort();
  const stored = (): string[] => files.list({ platform: 'file', slug: 'received', limit: 50 }).map((file) => file.record_id).sort();
  const reader = createMailAttachmentReader(registry, annotations, legacyAttachmentsAmbiguousIn(registry));

  return { db, bus, blobs, instances, registry, files, annotations, attachDeps, mailbox, legacyAttachment, bytesOf, linked, stored, reader };
};

describe('saved attachments in the owner mail reader', () => {
  const deps = (w: ReturnType<typeof world>) => ({ registry: w.registry, annotations: w.annotations, blobs: w.blobs,
    getIncarnation: (slug: string) => w.instances.getIncarnation!('mail', slug) });
  it('sends the selected older proposal even if the linked file has changed since it was attached', async () => {
    const w = world();
    const oldBytes = '%PDF-1.4 original proposal';
    const earlier = email([{ ...part(oldBytes), filename: 'proposal.pdf' }], { from: 'first@example.com', received_at: NOW - 120_000 });
    const later = email([{ ...part('%PDF-1.4 second proposal'), filename: 'proposal.pdf' }],
      { source_id: '8@INBOX', from: 'second@example.com' });
    const work = w.mailbox('work', [earlier, later], true);
    await work.collection.sync.start();
    const latest = work.collection.list({ platform: 'mail', slug: 'work', limit: 5 }).find(row => row.source_id === later.source_id)!;
    const anchor = { slug: 'work', record_id: latest.record_id };
    const call = (input: MailConversationAttachmentsRequest) => mailConversationAttachments(deps(w), input);
    const page = await call({ action: 'list', anchor });
    if (page.action !== 'list') throw new Error('Expected a conversation attachment page.');
    expect(page.items).toHaveLength(2);
    const selected = page.items.find(item => item.from === earlier.from)!;
    expect(selected).toMatchObject({ record_id: work.row().record_id, filename: 'proposal.pdf', received_at: earlier.received_at });
    expect(page.items.find(item => item.from === later.from)).toMatchObject({ filename: 'proposal.pdf', received_at: later.received_at });
    expect(w.files.get(selected.version_id!)).toBeNull();

    const pick: MailConversationAttachmentsRequest = { action: 'retain', anchor: { ...anchor, conversation: page.scope },
      selections: [{ record_id: selected.record_id, file_id: selected.file_id, content_hash: selected.content_hash!,
        selection_revision: selected.selection_revision! }] };
    const pinned = await call(pick);
    expect(await call(pick)).toEqual(pinned);
    if (pinned.action !== 'retain') throw new Error('Expected a retained file version.');
    const exact = pinned.files[0]!.file_id;
    expect(exact).toBe(selected.version_id);
    expect(exact).not.toBe(selected.file_id);

    const source = w.files.get(selected.file_id)!;
    const changed = await w.files.ingest({ bytes: Buffer.from('%PDF-1.4 replacement proposal'), filename: 'proposal.pdf',
      mime_type: 'application/pdf', origin: 'mail_attachment', source_id: source.source_id });
    expect(changed.record_id).toBe(source.record_id);
    expect(changed.blob_hash).not.toBe(source.blob_hash);
    const send = () => work.collection.send({ to: ['recipient@example.org'], subject: 'Re: Proposal', body_text: 'Here it is.',
      in_reply_to: '<later@example.com>', attachments: [exact] });
    await send();
    expect(work.sent[0]?.attachments).toEqual([expect.objectContaining({
      filename: 'proposal.pdf', mime_type: 'application/pdf', bytes_b64: Buffer.from(oldBytes).toString('base64'),
    })]);

    const delete_scope = { kind: 'version', version_id: exact } as const;
    const impact = w.files.attachmentLifecycle!.preview(source.record_id, delete_scope);
    expect(impact.retained_for_mail).toBe(true);
    w.files.mutateLifecycle!({ record_id: source.record_id, action: 'delete', revision: impact.revision, delete_scope });
    await expect(send()).rejects.toMatchObject({ code: 'MAIL_SEND_ATTACHMENT_UNRESOLVABLE' });
    expect(work.sent).toHaveLength(1);
  });

  it('refuses an attachment selected outside the conversation or changed during selection', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('selected proposal')]),
      email([part('other thread')], { source_id: '9@INBOX', thread_id: 'unrelated' })]);
    await work.collection.sync.start();
    const call = (input: MailConversationAttachmentsRequest) => mailConversationAttachments(deps(w), input);
    const anchor = { slug: 'work', record_id: work.row().record_id };
    const outside = work.collection.list({ platform: 'mail', slug: 'work', limit: 5 }).find(row => row.record_id !== anchor.record_id)!;
    const page = await call({ action: 'list', anchor });
    const other = await call({ action: 'list', anchor: { ...anchor, record_id: outside.record_id } });
    if (page.action !== 'list' || other.action !== 'list') throw new Error('Expected conversation attachment pages.');
    const [selected] = page.items, [unrelated] = other.items;
    const source = (item: typeof selected) => ({ record_id: item!.record_id, file_id: item!.file_id,
      content_hash: item!.content_hash!, selection_revision: item!.selection_revision! });
    const retain = (selections: ReturnType<typeof source>[]) =>
      call({ action: 'retain', anchor: { ...anchor, conversation: page.scope }, selections });
    await expect(retain([source(selected), source(unrelated)])).rejects.toMatchObject({ code: 'resource_changed' });
    const file = w.files.get(selected!.file_id)!;
    const link = w.annotations.outboundLinksSync!('mail', anchor.record_id).find(row => row.to_id === file.record_id)!;
    vi.spyOn(w.blobs, 'has').mockImplementationOnce(async () => { await w.annotations.deleteLink(link._id); return true; });
    await expect(retain([source(selected)])).rejects.toMatchObject({ code: 'resource_changed' });
    expect(w.files.get(selected!.version_id!)).toBeNull();
  });

  it('lists only this mailbox’s linked files and opens them through the existing preview without sending or fetching mail', async () => {
    const w = world(), work = w.mailbox('work', [email([part('%PDF-1.4 work')])]), home = w.mailbox('home', [email([part('%PDF-1.4 home')])]);
    await work.collection.sync.start(); await home.collection.sync.start();
    const id = work.row().record_id, get = vi.spyOn(w.blobs, 'get');
    const selected = await getMailMessageAttachments(deps(w), { slug: 'work', record_id: id });
    expect(selected.items).toHaveLength(1);
    expect(selected.items[0]).toMatchObject({ file_id: scopedFile('work', id), filename: 'invoice.pdf', size: 13,
      selection_revision: expect.stringMatching(/^[a-f0-9]{64}$/), content_hash: w.files.get(scopedFile('work', id))!.blob_hash });
    expect(selected.items[0]!.unavailable_reason).toBeUndefined(); expect(get).not.toHaveBeenCalled();
    const handlers = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry: w.registry, blobs: w.blobs }) })!.handlers;
    const item = selected.items[0]!;
    const preview = await handlers['data.file.attachments.preview']({ record_id: item.file_id, selection_revision: item.selection_revision },
      { ws: null, realm: 'test', instance_id: 'owner', display_name: 'Owner', connected_at: NOW } satisfies WsClient);
    expect(preview.content?.bytes_b64).toBe(Buffer.from('%PDF-1.4 work').toString('base64'));
  });
  it('keeps missing saved bytes and deleted links visible as unavailable files', async () => {
    const w = world(), work = w.mailbox('work', [email([part('invoice')])]); await work.collection.sync.start();
    const id = work.row().record_id, input = { slug: 'work', record_id: id };
    const has = vi.spyOn(w.blobs, 'has').mockResolvedValueOnce(false);
    const missing = await getMailMessageAttachments(deps(w), input);
    expect(missing.items[0]?.unavailable_reason).toContain('bytes are missing'); expect(missing.items[0]?.selection_revision).toBeUndefined();
    has.mockRestore();
    const file = scopedFile('work', id), lifecycle = w.files.attachmentLifecycle!;
    w.files.mutateLifecycle!({ record_id: file, action: 'delete', revision: lifecycle.preview(file).revision });
    const deleted = await getMailMessageAttachments(deps(w), input);
    expect(deleted.items[0]?.unavailable_reason).toContain('no longer retained');
  });
  it('refuses stale conversation or enrollment identities, including a replacement during the asynchronous metadata read', async () => {
    const w = world(), work = w.mailbox('work', [email([part('invoice')])]); await work.collection.sync.start();
    let incarnation = w.instances.getIncarnation!('mail', 'work')!;
    const read = { ...deps(w), getIncarnation: () => incarnation }, input = { slug: 'work', record_id: work.row().record_id };
    await expect(getMailMessageAttachments(read, { ...input, expected_incarnation: 'old' })).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(getMailMessageAttachments(read, { ...input, conversation: { incarnation, thread_id: 'other-thread' } })).rejects.toMatchObject({ code: 'resource_changed' });
    vi.spyOn(w.blobs, 'has').mockImplementationOnce(async () => { incarnation = 'replacement'; return true; });
    await expect(getMailMessageAttachments(read, input)).rejects.toMatchObject({ code: 'resource_changed' });
  });
  it('does not offer a selection whose file changed while checking its retained bytes', async () => {
    const w = world(), work = w.mailbox('work', [email([part('invoice')])]); await work.collection.sync.start();
    const input = { slug: 'work', record_id: work.row().record_id }, file = scopedFile('work', input.record_id);
    vi.spyOn(w.blobs, 'has').mockImplementationOnce(async () => {
      w.files.renameLifecycle!({ record_id: file, filename: 'Revised.pdf', revision: w.files.attachmentLifecycle!.preview(file).revision }); return true;
    });
    const value = await getMailMessageAttachments(deps(w), input);
    expect(value.items[0]?.unavailable_reason).toContain('changed'); expect(value.items[0]?.selection_revision).toBeUndefined();
    expect((await getMailMessageAttachments(deps(w), input)).items[0]).toMatchObject({ filename: 'Revised.pdf', selection_revision: expect.any(String) });
  });
  it('does not offer a file whose message link disappeared during the retained-byte check', async () => {
    const w = world(), work = w.mailbox('work', [email([part('invoice')])]); await work.collection.sync.start();
    const input = { slug: 'work', record_id: work.row().record_id }, file = scopedFile('work', input.record_id);
    vi.spyOn(w.blobs, 'has').mockImplementationOnce(async () => {
      const link = w.annotations.outboundLinksSync!('mail', input.record_id).find(link => link.to_id === file)!;
      await w.annotations.deleteLink(link._id); return true;
    });
    const value = await getMailMessageAttachments(deps(w), input);
    expect(value.items[0]?.unavailable_reason).toContain('no longer confirmed');
    expect(value.items[0]?.selection_revision).toBeUndefined(); expect(value.items[0]?.content_hash).toBeUndefined();
  });
  it('withdraws a legacy file when another mailbox makes its email id ambiguous during the retained-byte check', async () => {
    const w = world(), work = w.mailbox('work', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const input = { slug: 'work', record_id: work.row().record_id };
    const file = await w.legacyAttachment(input.record_id, 'legacy invoice');
    const home = w.mailbox('home', [email([], { has_attachments: true })]);
    vi.spyOn(w.blobs, 'has').mockImplementationOnce(async () => {
      await home.collection.sync.start(); return true;
    });
    const value = await getMailMessageAttachments(deps(w), input);
    expect(value.items).toEqual([expect.objectContaining({ file_id: file, unavailable_reason: expect.any(String) })]);
    expect(value.items[0]?.selection_revision).toBeUndefined(); expect(value.items[0]?.content_hash).toBeUndefined();
  });
  it('rechecks an earlier file after a later attachment finishes its retained-byte check', async () => {
    const w = world(), work = w.mailbox('work', [email([part('one'), { ...part('two'), source_part_id: 'part-1' }])]);
    await work.collection.sync.start();
    const input = { slug: 'work', record_id: work.row().record_id };
    const first = w.reader(work.row(), 'work').attachments[0]!.file_ref;
    let checks = 0;
    vi.spyOn(w.blobs, 'has').mockImplementation(async () => {
      if (++checks === 2) w.files.renameLifecycle!({ record_id: first, filename: 'Revised.pdf',
        revision: w.files.attachmentLifecycle!.preview(first).revision });
      return true;
    });
    const value = await getMailMessageAttachments(deps(w), input);
    const changed = value.items.find(item => item.file_id === first)!;
    expect(changed.unavailable_reason).toContain('changed');
    expect(changed.selection_revision).toBeUndefined(); expect(changed.content_hash).toBeUndefined();
    expect(value.items.find(item => item.file_id !== first)?.selection_revision).toEqual(expect.any(String));
  });
  it('bounds dense attachment sets and discloses missing attachment links', async () => {
    const w = world(), work = w.mailbox('work', [email(Array.from({ length: 102 }, (_, index) => ({ ...part('invoice'), source_part_id: `part-${index}` })))]);
    await work.collection.sync.start();
    const result = await getMailMessageAttachments(deps(w), { slug: 'work', record_id: work.row().record_id });
    expect(result.items).toHaveLength(100); expect(result.truncated).toBe(true);
    const withoutLinks = await getMailMessageAttachments({ ...deps(w), annotations: undefined }, { slug: 'work', record_id: work.row().record_id });
    expect(withoutLinks.items).toEqual([]); expect(withoutLinks.warnings).toContain('Attachment links could not be checked.');
  });

  const versionFixture = async () => {
    const w = world();
    const work = w.mailbox('work', [email([{ ...part('Revised terms'), filename: 'Agreement revised.pdf' }])]);
    const home = w.mailbox('home', [email([part('Other mailbox attachment')])]);
    await work.collection.sync.start();
    await home.collection.sync.start();
    const mail = await getMailMessageAttachments(deps(w), { slug: 'work', record_id: work.row().record_id });
    const attachment = mail.items[0]!;
    const destination = await w.files.ingest({ bytes: Buffer.from('Original terms'), filename: 'Agreement.pdf',
      mime_type: 'application/pdf', origin: 'webclient_upload', source_id: 'original-agreement' });
    const life = w.files.attachmentLifecycle!;
    const source = { slug: mail.slug, record_id: mail.record_id, expected_incarnation: mail.incarnation,
      file_id: attachment.file_id, content_hash: attachment.content_hash!, selection_revision: attachment.selection_revision! };
    const call = (input: MailAttachmentVersionRequest) => mailAttachmentVersion(deps(w), input);
    const reviewRequest = { action: 'review', source, destination: {
      record_id: destination.record_id, selection_revision: life.selection(destination.record_id).selection_revision,
    } } as const;
    const review = await call(reviewRequest);
    if (review.action !== 'review') throw new Error('Expected a version review.');
    const save = { action: 'save', source, destination: { record_id: destination.record_id, revision: review.revision } } as const;
    return { w, life, call, mail, review, reviewRequest, save, attachment, destination, home };
  };

  it('uses retained bytes for one new version, preserving the original mail and the previous library version', async () => {
    const { w, life, call, mail, review, reviewRequest, save, attachment, destination, home } = await versionFixture();
    expect(mail.can_save_as_version).toBe(true);
    expect(review).toMatchObject({ attachment: { filename: 'Agreement revised.pdf' },
      destination: { filename: 'Agreement.pdf' } });
    const other = life.selection(scopedFile('home', home.row().record_id));
    expect(life.listSelections({ version_destinations: true }).files.map(file => file.file_id)).toEqual([destination.record_id]);
    await expect(call({ ...reviewRequest, destination: { record_id: other.file_id, selection_revision: other.selection_revision } }))
      .rejects.toMatchObject({ code: 'resource_changed' });
    await expect(call({ ...reviewRequest, source: { ...save.source, file_id: other.file_id,
      content_hash: w.files.get(other.file_id)!.blob_hash!, selection_revision: other.selection_revision } }))
      .rejects.toMatchObject({ code: 'resource_changed' });

    const get = vi.spyOn(w.blobs, 'get'), put = vi.spyOn(w.blobs, 'put');
    const [first, repeated] = await Promise.all([call(save), call(save)]);
    expect(repeated).toEqual(first);
    expect(first).toMatchObject({ action: 'save', record_id: destination.record_id });
    const history = life.preview(destination.record_id).version_history!;
    expect(history.current_content_hash).toBe(attachment.content_hash);
    expect(history.current.filename).toBe(attachment.filename);
    expect(history.older).toHaveLength(1);
    expect(history.older[0]).toMatchObject({ filename: 'Agreement.pdf', can_restore: true });
    expect(get).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
    expect(await w.bytesOf(destination.record_id)).toBe('Revised terms');
    expect(await w.bytesOf(history.older[0]!.file_id)).toBe('Original terms');
    expect(await w.bytesOf(attachment.file_id)).toBe('Revised terms');
    expect((await getMailMessageAttachments(deps(w), { slug: mail.slug, record_id: mail.record_id })).items).toEqual(mail.items);
    expect(w.files.get(destination.record_id)?.hot_fields.origin).toBe('mail_attachment_version');
  });

  it.each(['attachment link', 'destination'] as const)('refuses a reviewed write if the %s changes during the byte check', async changed => {
    const { w, life, call, mail, save, attachment, destination } = await versionFixture();
    vi.spyOn(w.blobs, 'has').mockImplementationOnce(async () => {
      if (changed === 'attachment link') {
        const link = w.annotations.outboundLinksSync!('mail', mail.record_id).find(item => item.to_id === attachment.file_id)!;
        await w.annotations.deleteLink(link._id);
      } else {
        w.files.renameLifecycle!({ record_id: destination.record_id, filename: 'Agreement renamed.pdf',
          revision: life.preview(destination.record_id).revision });
      }
      return true;
    });
    await expect(call(save)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(await w.bytesOf(destination.record_id)).toBe('Original terms');
    expect(life.preview(destination.record_id).version_history?.older).toEqual([]);
    expect(w.db.prepare('SELECT count(*) FROM collection_file_attachment_leases').pluck().get()).toBe(0);
  });
});

describe('two IMAP mailboxes holding an email under one id', () => {
  it('keep one attachment file each, which neither re-ingest overwrites, and keep each verdict', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('%PDF-1.4 work invoice')])]);
    const home = w.mailbox('home', [email([part('%PDF-1.4 home letter')])]);
    await work.collection.sync.start();
    await home.collection.sync.start();
    const id = work.row().record_id;
    expect(home.row().record_id).toBe(id);

    expect(w.stored()).toEqual([scopedFile('home', id), scopedFile('work', id)].sort());
    expect(await w.bytesOf(scopedFile('work', id))).toBe('%PDF-1.4 work invoice');
    expect(await w.bytesOf(scopedFile('home', id))).toBe('%PDF-1.4 home letter');
    w.files.setScanStatus(scopedFile('work', id), 'clean');
    w.files.setScanStatus(scopedFile('home', id), 'flagged');

    // Every restart re-scans, and every flag change re-fetches: in turn.
    for (const [box, bytes] of [[home, 'home letter'], [work, 'work invoice'], [home, 'home letter']] as const) {
      await box.push({ kind: 'updated', source_id: UID, message: email([part(`%PDF-1.4 ${bytes}`)], { is_read: true }) });
    }

    expect(w.stored()).toEqual([scopedFile('home', id), scopedFile('work', id)].sort());
    expect(await w.bytesOf(scopedFile('work', id))).toBe('%PDF-1.4 work invoice');
    expect(await w.bytesOf(scopedFile('home', id))).toBe('%PDF-1.4 home letter');
    expect(w.files.get(scopedFile('work', id))?.hot_fields.scan_status).toBe('clean');
    expect(w.files.get(scopedFile('home', id))?.hot_fields.scan_status).toBe('flagged');
  });

  it('names a new email’s attachment with its mailbox', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('%PDF-1.4 new')])]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    expect(w.stored()).toEqual([scopedFile('work', id)]);
    expect(await w.linked(id)).toEqual([scopedFile('work', id)]);
  });

  it('keeps the legacy name of a single mailbox’s attachment: an upgrade renames nothing', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    const legacy = await w.legacyAttachment(id, '%PDF-1.4 work invoice');

    await work.push({ kind: 'updated', source_id: UID, message: email([part('%PDF-1.4 work invoice')], { is_read: true }) });

    expect(legacy).toBe(legacyFile(id));
    expect(w.stored()).toEqual([legacy]);
    expect(await w.linked(id)).toEqual([legacy]);
  });

  it('files an email under its mailbox once another mailbox holds its id: the legacy link goes, the file stays', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    // The other account's copy of the id, its attachment not re-read yet.
    const home = w.mailbox('home', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    const legacy = await w.legacyAttachment(id, '%PDF-1.4 work invoice');
    await home.collection.sync.start();

    await work.push({ kind: 'updated', source_id: UID, message: email([part('%PDF-1.4 work invoice')], { is_read: true }) });

    expect(await w.linked(id)).toEqual([scopedFile('work', id)]);
    expect(await w.bytesOf(scopedFile('work', id))).toBe('%PDF-1.4 work invoice');
    // Not deleted: a chat attachment or a mail fact may name it.
    expect(w.files.get(legacy)).not.toBeNull();
  });

  it('D-318 — counts the email chat door’s chat mailbox, which the owner’s mail readers leave out', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    const chat = w.mailbox('recued-chat', [email([], { has_attachments: true })]);
    setCollectionReaderExclusion(w.db, {
      tables: (platform, table) => platform === 'mail' && table === collectionTableName('mail', 'recued-chat'),
      rows: { mail: "json_extract(hot_fields, '$.mail_chat') IS NULL" },
    });
    await work.collection.sync.start();
    const id = work.row().record_id;
    await w.legacyAttachment(id, '%PDF-1.4 work invoice');
    await chat.collection.sync.start();

    await work.push({ kind: 'updated', source_id: UID, message: email([part('%PDF-1.4 work invoice')], { is_read: true }) });
    expect(await w.linked(id)).toEqual([scopedFile('work', id)]);
  });

  it('still hands the upsert hook the attachment when the legacy link cannot be removed', async () => {
    const w = world({ failUnlink: true });
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    const home = w.mailbox('home', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    const legacy = await w.legacyAttachment(id, '%PDF-1.4 work invoice');
    await home.collection.sync.start();
    const errors = work.collection.health().error_count_24h;

    await work.push({ kind: 'updated', source_id: UID, message: email([part('%PDF-1.4 work invoice')], { is_read: true }) });

    expect(work.upserted.at(-1)).toEqual([scopedFile('work', id)]);
    expect(await w.linked(id)).toEqual([legacy, scopedFile('work', id)].sort());
    expect(work.collection.health().error_count_24h).toBe(errors + 1);
  });
});

describe('D-417 — the email an attachment came with', () => {
  it('is in the mailbox that holds it when the file is named by the email alone, as every Gmail attachment is', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('%PDF-1.4 work invoice')])]);
    const home = w.mailbox('home', [email([part('%PDF-1.4 statement')], { source_id: '18f3a' })], false, false, 'gmail');
    await work.collection.sync.start();
    await home.collection.sync.start();
    const emailOf = mailAttachmentEmailIn(w.registry);
    const id = home.collection.list({ platform: 'mail', slug: 'home', limit: 10 })[0]!.record_id;
    const source = w.files.get(legacyFile(id))!.source_id;
    expect(source).toBe(`${id}:part-0`);
    expect(emailOf(source)).toEqual({ slug: 'home', record_id: id });
    // One named with its mailbox says it itself.
    const own = work.row().record_id;
    expect(emailOf(w.files.get(scopedFile('work', own))!.source_id)).toEqual({ slug: 'work', record_id: own });
  });

  it('⛔ names no mailbox once two IMAP accounts hold the id, or when none holds the email', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    const source = w.files.get(await w.legacyAttachment(id, '%PDF-1.4 work invoice'))!.source_id;
    const emailOf = mailAttachmentEmailIn(w.registry);
    expect(emailOf(source)).toEqual({ slug: 'work', record_id: id });
    await w.mailbox('home', [email([])]).collection.sync.start();
    expect(emailOf(source)).toEqual({ slug: null, record_id: id });
    expect(emailOf('mail:gone:part-0')).toEqual({ slug: null, record_id: 'mail:gone' });
    expect(emailOf('upload-1')).toBeUndefined();
  });
});

describe('reading an email’s attachments', () => {
  it('gives a shared id only this mailbox’s own files — never the legacy file, which may be the other account’s', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    const home = w.mailbox('home', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    await home.collection.sync.start();
    const id = work.row().record_id;
    // As the two accounts left it before this fix, and each since re-filed.
    const legacy = await w.legacyAttachment(id, '%PDF-1.4 whichever wrote last');
    for (const slug of ['work', 'home']) {
      const file = await w.files.ingest({
        bytes: Buffer.from(`%PDF-1.4 ${slug}`), filename: 'invoice.pdf', mime_type: 'application/pdf',
        origin: 'mail_attachment', source_id: `${slug}/${id}:part-0`, now: NOW,
      });
      await attachFile({ file_id: file.record_id, to_collection: 'mail', to_id: id }, w.attachDeps);
    }
    expect(await w.linked(id)).toEqual([legacy, scopedFile('home', id), scopedFile('work', id)].sort());

    expect(w.reader(work.row(), 'work').attachments.map((a) => a.file_ref)).toEqual([scopedFile('work', id)]);
    expect(w.reader(home.row(), 'home').attachments.map((a) => a.file_ref)).toEqual([scopedFile('home', id)]);
  });

  it('still gives a single mailbox’s email its legacy file', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const legacy = await w.legacyAttachment(work.row().record_id, '%PDF-1.4 work invoice');

    const read = w.reader(work.row(), 'work');
    expect(read.attachments).toEqual([expect.objectContaining({ file_ref: legacy, available: true })]);
    expect(read.warnings).toEqual([]);
  });
});

describe('a mail fact reading an email again', () => {
  it('finds the file named with the mailbox first, and one named by the bare id only where no other mailbox holds it', () => {
    const id = 'mail:0123456789abcdef0123456789abcdef';
    const message = email([part('%PDF-1.4 x')]);
    const offered = (files: string[], ambiguous?: boolean) => storedAttachmentsOf(message, 'work', id, {
      fileStored: (file_id) => files.includes(file_id),
      ...(ambiguous === undefined ? {} : { legacyAttachmentsAmbiguous: () => ambiguous }),
    }).map((attachment) => attachment.file_id);

    expect(offered([legacyFile(id), scopedFile('work', id)], false)).toEqual([scopedFile('work', id)]);
    expect(offered([legacyFile(id)], false)).toEqual([legacyFile(id)]);
    expect(offered([legacyFile(id)], true)).toEqual([]);
    // Unasked, a bare-id file could be another account's: not offered.
    expect(offered([legacyFile(id)])).toEqual([]);
    // Never another mailbox's.
    expect(offered([scopedFile('home', id)], false)).toEqual([]);
  });

  it('asks the mailbox, which reads every mail table', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    const ambiguous = legacyAttachmentsAmbiguousIn(w.registry);
    expect(ambiguous('work', id)).toBe(false);
    const home = w.mailbox('home', [email([], { has_attachments: true })]);
    await home.collection.sync.start();
    expect(ambiguous('work', id)).toBe(true);
    expect(ambiguous('gone', id)).toBe(true);
  });
});

describe('a received-file trigger, when an email’s attachment is filed again', () => {
  const triggered = (w: ReturnType<typeof world>) => {
    const store = createEventTriggersStore(w.db);
    store.create({
      trigger_id: 't-received', recipe_id: 'r-received', publisher_id: 'local', pattern: 'data.file.received.**',
      enabled: true, origin: 'user', created_at: 1, last_fired_at: null, last_error: null,
    } as never);
    const runs: string[] = [];
    const dispatcher = createEventTriggerDispatcher({
      bus: w.bus, store, backfillState: createBackfillStateLookup({ instances: w.instances }),
      runtime: {
        runRecipe: async (input) => {
          runs.push((input.context as { event: { payload: { record_id: string } } }).event.payload.record_id);
          return { run_id: `run-${runs.length}` };
        },
      },
    });
    dispatcher.rebuild();
    worlds.push(async () => { dispatcher.dispose(); });
    return { runs, drained: () => dispatcher.drained() };
  };

  it('is not told of an old email renamed with its mailbox; a new email’s attachment still tells it', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    const home = w.mailbox('home');
    await work.collection.sync.start();
    await home.collection.sync.start();
    const id = work.row().record_id;
    await w.legacyAttachment(id, '%PDF-1.4 work invoice');
    const trigger = triggered(w);

    // New mail for `home` under the same id: news.
    await home.push({ kind: 'created', source_id: UID, message: email([part('%PDF-1.4 home letter')]) });
    // `work`'s own email read again: its attachment filed anew, under `work`.
    await work.push({ kind: 'updated', source_id: UID, message: email([part('%PDF-1.4 work invoice')], { is_read: true }) });
    await trigger.drained();

    expect(w.files.get(scopedFile('work', id))).not.toBeNull();
    expect(trigger.runs).toEqual([scopedFile('home', id)]);
  });

  it('is told of an attachment first stored late for an email already here: no trigger has seen it', async () => {
    const w = world();
    // The first fetch failed: the email landed, its attachment did not.
    const work = w.mailbox('work', [email([part('%PDF-1.4 work invoice', true)])]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    expect(w.stored()).toEqual([]);
    const trigger = triggered(w);

    await work.push({ kind: 'updated', source_id: UID, message: email([part('%PDF-1.4 work invoice')], { is_read: true }) });
    await trigger.drained();

    expect(w.stored()).toEqual([scopedFile('work', id)]);
    expect(trigger.runs).toEqual([scopedFile('work', id)]);
  });
});

describe('D-348 slice 1 — a recipe reading an email’s files (core.mail.attachments-read)', () => {
  const deps = (w: ReturnType<typeof world>) => ({ registry: w.registry, annotations: w.annotations, blobs: w.blobs,
    getIncarnation: (slug: string) => w.instances.getIncarnation!('mail', slug) });

  it('gives only this mailbox’s own file, by the id a send attaches and a save takes', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('%PDF-1.4 work')])]);
    const home = w.mailbox('home', [email([part('%PDF-1.4 home')])]);
    await work.collection.sync.start();
    await home.collection.sync.start();
    const id = work.row().record_id;
    expect(home.row().record_id).toBe(id);

    await expect(readMailAttachmentFiles(deps(w), { slug: 'work', record_id: id })).resolves.toEqual({
      found: true,
      attachments: [{ file_id: scopedFile('work', id), filename: 'invoice.pdf', mime_type: 'application/pdf', size: 13 }],
      file_ids: [scopedFile('work', id)],
      unavailable: [],
      warnings: [],
      truncated: false,
    });
    await expect(readMailAttachmentFiles(deps(w), { slug: 'home', record_id: id })).resolves.toMatchObject({
      file_ids: [scopedFile('home', id)],
    });
  });

  it('lists a file it holds no copy of apart, never among those to send or save', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('invoice')])]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    vi.spyOn(w.blobs, 'has').mockResolvedValueOnce(false);
    await expect(readMailAttachmentFiles(deps(w), { slug: 'work', record_id: id })).resolves.toEqual({
      found: true,
      attachments: [],
      file_ids: [],
      unavailable: [{ file_id: scopedFile('work', id), filename: 'invoice.pdf', reason: expect.stringContaining('bytes are missing') }],
      warnings: [],
      truncated: false,
    });
  });

  it('warns of an email that reports files none of which are saved, and answers found: false for one it does not hold', async () => {
    const w = world();
    const work = w.mailbox('work', [email([], { has_attachments: true })]);
    await work.collection.sync.start();
    const id = work.row().record_id;
    await expect(readMailAttachmentFiles(deps(w), { slug: 'work', record_id: id })).resolves.toMatchObject({
      found: true, file_ids: [], warnings: ['This email reports attachments, but no attachment files are available yet.'],
    });
    await expect(readMailAttachmentFiles(deps(w), { slug: 'work', record_id: 'mail:0123456789abcdef0123456789abcdef' }))
      .resolves.toMatchObject({ found: false, file_ids: [], warnings: [] });
  });

  it('forwards an email with only this mailbox’s own file, and refuses one too big to send rather than drop it', async () => {
    const w = world();
    const work = w.mailbox('work', [email([part('%PDF-1.4 work')])], true, true);
    const home = w.mailbox('home', [email([part('%PDF-1.4 home')])]);
    await work.collection.sync.start();
    await home.collection.sync.start();
    const id = work.row().record_id;
    const forwardDeps = {
      message: {
        getCollection: (slug: string) => w.registry.get('mail', slug) as MailCollection | undefined,
        listMailInstances: async () => ({ instances: [{ slug: 'work', send_capable: true, auth_state: 'healthy' }] }),
      },
      attachments: deps(w),
    };
    const forward = await composeMailForward(forwardDeps, { slug: 'work', record_id: id });
    expect(forward).toMatchObject({
      subject: 'Fwd: Invoice',
      attachments: [scopedFile('work', id)],
      files: [{ file_id: scopedFile('work', id), filename: 'invoice.pdf', mime_type: 'application/pdf', size: 13 }],
    });
    expect(forward.body).toContain('From: billing@vendor.example');

    const lifecycle = w.files.attachmentLifecycle!;
    const selection = lifecycle.selection.bind(lifecycle);
    vi.spyOn(lifecycle, 'selection').mockImplementation((file_id) => ({ ...selection(file_id), size: MAIL_SEND_ATTACHMENT_MAX_BYTES + 1 }));
    await expect(composeMailForward(forwardDeps, { slug: 'work', record_id: id })).rejects.toMatchObject({
      code: 'MAIL_FORWARD_UNAVAILABLE', message: FORWARD_FILE_TOO_BIG_REASON,
    });
  });
});
