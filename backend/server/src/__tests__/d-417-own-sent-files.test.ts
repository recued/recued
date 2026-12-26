/** D-417 — whether a file that came in an email arrived, or is one the owner sent (`record.sent`), over two mailboxes of
 *  the owner's, their real file store and Recued's real record of each send. No automation on received files starts on one
 *  the owner sent, so both mistakes cost: a stranger's file taken for the owner's skips their virus scan, and a copy of
 *  what an automation sent taken for a new file starts it again, and sends it again. */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { createAuditLogStore, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';
import { afterEach, describe, expect, it } from 'vitest';

import type { AnnotationRpcDeps } from '../annotation-handler.js';
import { createArrivalFileRows } from '../arrival-file-rows.js';
import { attachFile } from '../collections/file/attach-file.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createMailCollection, type MailSendInput } from '../collections/mail/mail-collection.js';
import { createOwnSentFiles } from '../collections/mail/own-sent-files.js';
import type { CanonicalMessage, MailProvider, ProviderSyncCallback } from '../collections/mail/provider.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createBlobStore } from '../storage/blob-store.js';

const NOW = 1_790_000_000_000;
const OWNER = 'me@owner.example';
const HOME = 'me@home.example';
const BOOKS = 'books@accountant.example';
const closing: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });

const world = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'd417-own-sent-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  const db = new Database(join(dir, 'data', 'test.db'));
  closing.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const blobs = createBlobStore(join(dir, 'data', 'blobs'));
  const bus = createWarehouseEventBus();
  const registry = createCollectionRegistry();
  const auditLog = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'audit_entries'),
    createSQLiteCollection<ActivityEntry>(db, 'audit_activities'));
  let links = 0;
  const annotations = createAnnotationStore({ db, blobs, now: () => 1, newId: () => `link-${links += 1}` });
  const files = createInboundFileCollection({ db, blobs, bus, slug: 'received', now: () => NOW,
    gate: createStorageGate({ quota: 1e8, reservePct: 10, surface: 'collection:file:received' }) });
  registry.register(files);
  const instances = createInstanceStore({ db });
  let ownSentFiles = createOwnSentFiles({ db, registry, now: () => NOW });
  let emails = 0;

  const mailbox = async (slug: string, accountEmail: string) => {
    let push: ProviderSyncCallback | null = null;
    let whileSending: (() => Promise<void>) | undefined;
    let out = 0;
    const provider: MailProvider = {
      kind: 'imap', slug, sendCapable: true, mutationCapable: false, accountEmail,
      async connect() {}, async initialScan() {}, async close() {},
      async startSync(cb) { push = cb; return async () => { push = null; }; },
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
      async send() {
        await whileSending?.();
        return { source_id: `${slug}-out-${out += 1}`, message_id: `<${slug}-${out}@mail.example>`, sent_at: NOW, thread_id: `t-${out}` };
      },
    };
    instances.upsert({ platform: 'mail', slug, adapter_type: 'imap', config: { account_email: accountEmail }, caps: {}, auth_state: 'healthy',
      last_synced_at: null } as never);
    const collection = createMailCollection({
      db, blobs, bus, slug, provider, instances, auditLog, now: () => NOW,
      gate: createStorageGate({ quota: 1e8, reservePct: 10, surface: `collection:mail:${slug}` }),
      config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1e8 }),
      fileReadDeps: () => ({ registry, blobs }),
      inboundAttachmentDeps: () => ({ fileIngestor: files, attach: attachFile, ownSentFiles,
        attachDeps: { annotationDeps: { store: annotations } as AnnotationRpcDeps, registry } }),
    } as never);
    registry.register(collection);
    await collection.sync.start();
    closing.push(() => collection.close());
    /** An email with one file comes in, or is found in a folder; whether its file's event says the owner sent it. */
    const receive = async (email: Partial<CanonicalMessage>, content: string): Promise<{ sent: unknown; file_id: string; email_id: string }> => {
      const source_id = `${slug}-${emails += 1}`;
      const seen: WarehouseEvent[] = [];
      const stop = bus.subscribe('data.file.received.file.created', (event) => { seen.push(event); });
      await push!({ kind: 'created', source_id, message: {
        source_id, from: 'billing@acme.example', to: [accountEmail], cc: [], subject: 'Your statement', thread_id: `t-${source_id}`,
        folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false, has_attachments: true, received_at: NOW,
        rfc_message_id: `<${source_id}@elsewhere.example>`, body_text: 'Attached.', ...email,
        attachments: [{ filename: 'statement.pdf', mime_type: 'application/pdf', size: content.length, source_part_id: 'p1',
          fetchBytes: async () => Buffer.from(content) }],
      } });
      stop();
      expect(seen).toHaveLength(1);
      return { sent: seen[0]!.record?.sent, file_id: seen[0]!.record_id, email_id: String(collection.list({ platform: 'mail', slug, limit: 1 })[0]!.record_id) };
    };
    const send = (input: Partial<MailSendInput>, during?: () => Promise<void>) => {
      whileSending = during;
      return collection.send({ to: [BOOKS], subject: 'Passed on', body_text: 'See the file.', ...input } as MailSendInput);
    };
    return { collection, receive, send };
  };
  return { db, registry, mailbox, restart: () => { ownSentFiles = createOwnSentFiles({ db, registry, now: () => NOW }); } };
};

const STATEMENT = '%PDF-1.4 March statement';

describe('D-417 — a file that came in an email the owner did not send', () => {
  it('⛔ arrived, whoever its sender line names: only the mailbox\'s own record says the owner sent one', async () => {
    const work = await (await world()).mailbox('work', OWNER);
    const from = { from: OWNER, to: [OWNER, BOOKS] };
    expect((await work.receive({}, 'one')).sent).toBe(false);
    // Filed as incoming; or found in a folder that says nothing, with the line of the server that handed it on.
    expect((await work.receive({ ...from, direction: 'inbound' }, 'two')).sent).toBe(false);
    expect((await work.receive({ ...from, direction: 'unknown', headers: { received: 'from mx.stranger.example' } }, 'three')).sent).toBe(false);
    // The mailbox's Sent folder and its drafts, and a Sent email the owner filed elsewhere, which no server handed on.
    expect((await work.receive({ ...from, direction: 'outbound', headers: { received: 'by smtp.owner.example' } }, 'four')).sent).toBe(true);
    expect((await work.receive({ ...from, direction: 'draft' }, 'five')).sent).toBe(true);
    expect((await work.receive({ ...from, direction: 'unknown', headers: { subject: 'x' } }, 'six')).sent).toBe(true);
  });
});

describe('D-417 — a copy of an email Recued sent', () => {
  it('did not arrive: neither back in the mailbox it left, nor in another of the owner\'s, also after a restart', async () => {
    const w = await world();
    const work = await w.mailbox('work', OWNER);
    const home = await w.mailbox('home', HOME);
    const { file_id } = await work.receive({}, STATEMENT);
    await work.send({ cc: [OWNER, HOME], attachments: [file_id] });
    w.restart();
    const copy = { from: OWNER, to: [BOOKS], cc: [OWNER, HOME], subject: 'Passed on', rfc_message_id: '<work-1@mail.example>' };
    const marks = [
      await work.receive(copy, STATEMENT),
      await home.receive(copy, STATEMENT),
      // A gateway's tag before the subject, a relay's own Message-ID.
      await home.receive({ ...copy, subject: '[EXTERNAL]  Passed on', rfc_message_id: '<relay@ses.example>' }, STATEMENT),
      await home.receive({ ...copy, subject: 'Rewritten by a list' }, STATEMENT),
    ];
    expect(marks.map(({ sent }) => sent)).toEqual([true, true, true, true]);
  });

  it('⛔ nor when it comes in before the send is written down', async () => {
    const w = await world();
    const work = await w.mailbox('work', OWNER);
    const home = await w.mailbox('home', HOME);
    const { file_id } = await work.receive({}, STATEMENT);
    let early: unknown;
    await work.send({ to: [HOME], attachments: [file_id] }, async () => {
      early = (await home.receive({ from: OWNER, to: [HOME], subject: 'Passed on' }, STATEMENT)).sent;
    });
    expect(early).toBe(true);
  });

  it('⛔ is told by its file too: under its very Message-ID and subject, another file is a stranger\'s', async () => {
    const w = await world();
    const work = await w.mailbox('work', OWNER);
    const { file_id } = await work.receive({}, STATEMENT);
    await work.send({ cc: [OWNER], attachments: [file_id] });
    const copy = { from: OWNER, to: [BOOKS], cc: [OWNER], subject: 'Passed on', rfc_message_id: '<work-1@mail.example>' };
    expect((await work.receive(copy, 'MZ not a statement')).sent).toBe(false);
    // And by its sender: the accountant answers with the file unchanged, or it is from the mailbox that did not send it.
    expect((await work.receive({ ...copy, from: BOOKS }, STATEMENT)).sent).toBe(false);
    await w.mailbox('home', HOME);
    expect((await work.receive({ ...copy, from: HOME }, STATEMENT)).sent).toBe(false);
  });

  /** Trying an automation: the first try sent this very file on, from the mailbox the second comes from. */
  it('⛔ is told by its email too: a file Recued sent before, emailed by the owner to themself, arrives', async () => {
    const w = await world();
    const work = await w.mailbox('work', OWNER);
    const home = await w.mailbox('home', HOME);
    const { file_id } = await work.receive({}, STATEMENT);
    for (const box of [work, home]) await box.send({ attachments: [file_id] });
    expect((await work.receive({ from: OWNER, to: [OWNER], subject: 'try again', direction: 'outbound' }, STATEMENT)).sent).toBe(false);
    expect((await work.receive({ from: HOME, to: [OWNER], subject: 'try again' }, STATEMENT)).sent).toBe(false);
    expect((await work.receive({ from: HOME, to: [OWNER], subject: '' }, STATEMENT)).sent).toBe(false);
    // With no subject of its own, only an email with none is its copy.
    await home.send({ subject: '', attachments: [file_id] });
    expect((await work.receive({ from: HOME, to: [OWNER], subject: 'try again' }, STATEMENT)).sent).toBe(false);
    expect((await work.receive({ from: HOME, to: [OWNER], subject: '' }, STATEMENT)).sent).toBe(true);
  });
});

it('D-417 — the scan of past files says of each what its event said', async () => {
  const w = await world();
  const work = await w.mailbox('work', OWNER);
  const home = await w.mailbox('home', HOME);
  const first = await work.receive({}, STATEMENT);
  await work.send({ cc: [HOME], attachments: [first.file_id] });
  const copy = { from: OWNER, to: [BOOKS], cc: [HOME], subject: 'Passed on' };
  const said = [first,
    await work.receive({ ...copy, direction: 'outbound' }, STATEMENT),
    await home.receive(copy, STATEMENT),
    await work.receive({ from: OWNER, to: [OWNER, BOOKS] }, 'forged'),
    await work.receive({ from: OWNER, to: [OWNER], direction: 'outbound' }, 'scanned')];
  expect(said.map(({ sent }) => sent)).toEqual([false, true, true, false, false]);
  const rows = createArrivalFileRows({ db: w.db, registry: w.registry });
  expect(said.map(({ file_id }) => rows.fileRow(file_id)!.sent ?? false)).toEqual([false, true, true, false, false]);
});
