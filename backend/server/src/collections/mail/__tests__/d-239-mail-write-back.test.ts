/** D-239 — mail write-back.
 *
 *  The four properties worth testing here are the ones a plausible-looking
 *  implementation gets wrong while every other test stays green:
 *
 *   1. THE FLAG SURVIVES A SYNC. `mail-flag` writes `is_flagged`; if a
 *      provider's canonicalizer does not READ it, the write lands and the
 *      next sync silently reverts it. The round-trip is driven through each
 *      REAL canonicalizer, not through a fixture that already contains the
 *      field — a fixture would prove only that the type has a slot.
 *   2. AN AMBIGUOUS FAILURE LEAVES THE WAREHOUSE ALONE. `io_error` means the
 *      mutation may have landed; writing the row on it would make the mirror
 *      assert a state the provider never confirmed.
 *   3. A MOVE RE-KEYS, AND SOMETIMES CANNOT BE NAMED AT ALL. Both branches
 *      must leave the warehouse consistent — no row keyed to a dead id.
 *   4. A DELETE CASCADES. `bridgeEnrichmentCascade` filters `deleted` events
 *      away from mail, so a delete that only dropped the row would orphan
 *      every enrichment keyed to the message and nothing would report it.
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { MailAdapterError, type MailMessageMoveRequest } from '@recued/contracts';

import { createBlobStore } from '../../../storage/blob-store.js';
import { createAnnotationStore } from '../../../storage/annotation-store.js';
import { scopedMailAttachmentSourceId } from '../mail-attachment-source-id.js';
import { createMailCollection, mailRecordIdForSource } from '../mail-collection.js';
import { canonicalizeGmail, createGmailProvider } from '../gmail-provider.js';
import { canonicalizeGraph, createGraphProvider, GRAPH_MESSAGE_SELECT } from '../graph-provider.js';
import { canonicalizeImap } from '../imap-provider.js';
import {
  handleMailDelete,
  handleMailFlag,
  handleMailMark,
  handleMailMove,
} from '../mail-dispatcher.js';
import { moveOutlookMessage, readMailMessageState, updateMailMessageState } from '../message-state.js';
import type { CanonicalMessage, MailProvider } from '../provider.js';
import type { CollectionRegistry } from '../../registry.js';

// ════════════════════════════════════════════════════════════════
// 1 — the flag survives a sync, per provider
// ════════════════════════════════════════════════════════════════

const RFC822 = [
  'From: alice@example.com',
  'To: bob@example.com',
  'Subject: Q3 review',
  'Message-ID: <m1@example.com>',
  'Date: Tue, 14 Nov 2023 22:13:20 +0000',
  '',
  'body text',
].join('\r\n');

describe('D-239 — is_flagged is read back by every provider canonicalizer', () => {
  // ⛔ THIS IS THE TEST THE WHOLE `is_flagged` READ-SIDE EXISTS FOR. Ship
  // `mail-flag` without it and the write is real, provider-side, and then
  // reverted by the mailbox's own next sync — a bug that reproduces only
  // after a poll interval and looks like "the flag didn't stick sometimes".

  it('imap reads \\Flagged from the FETCH flag set', async () => {
    const flagged = await canonicalizeImap(Buffer.from(RFC822), {
      uid: 7,
      folder: 'INBOX',
      flags: new Set(['\\Seen', '\\Flagged']),
      internalDate: new Date(1_700_000_000_000),
    });
    const plain = await canonicalizeImap(Buffer.from(RFC822), {
      uid: 8,
      folder: 'INBOX',
      flags: new Set(['\\Seen']),
      internalDate: new Date(1_700_000_000_000),
    });
    expect(flagged.is_flagged).toBe(true);
    expect(plain.is_flagged).toBe(false);
  });

  it('gmail reads the STARRED system label', async () => {
    const raw = Buffer.from(RFC822, 'utf8').toString('base64url');
    const flagged = await canonicalizeGmail({
      id: 'g1',
      threadId: 't1',
      labelIds: ['INBOX', 'STARRED'],
      raw,
      internalDate: '1700000000000',
    });
    const plain = await canonicalizeGmail({
      id: 'g2',
      threadId: 't1',
      labelIds: ['INBOX'],
      raw,
      internalDate: '1700000000000',
    });
    expect(flagged.is_flagged).toBe(true);
    expect(plain.is_flagged).toBe(false);
    // The two bits have OPPOSITE polarity on Gmail (UNREAD present ⇒ unread,
    // STARRED present ⇒ flagged) and swapping them is the easy mistake.
    expect(flagged.is_read).toBe(true);
  });

  it('graph reads flag.flagStatis === "flagged", and treats "complete" as not flagged', () => {
    const base = {
      id: 'x1',
      subject: 's',
      from: { emailAddress: { address: 'a@example.com' } },
      receivedDateTime: '2023-11-14T22:13:20Z',
      body: { contentType: 'text' as const, content: 'b' },
    };
    expect(canonicalizeGraph({ ...base, flag: { flagStatus: 'flagged' } }).is_flagged)
      .toBe(true);
    expect(canonicalizeGraph({ ...base, flag: { flagStatus: 'notFlagged' } }).is_flagged)
      .toBe(false);
    // A `complete` follow-up is finished, not pending — reporting it as
    // flagged would resurface mail the user already dealt with.
    expect(canonicalizeGraph({ ...base, flag: { flagStatus: 'complete' } }).is_flagged)
      .toBe(false);
    // Absent `flag` (a message that was never flagged) is not flagged.
    expect(canonicalizeGraph(base).is_flagged).toBe(false);
  });

  it('graph REQUESTS the flag field in its projection', () => {
    // ⛔ The canonicalizer above passes with `flag` missing from `$select`,
    // because a fixture supplies the field the wire never would. That is
    // exactly the shape of a green test over a broken feature: Graph returns
    // 200 with `flag` absent, every message reads unflagged, and nothing
    // anywhere reports an error. Pin the projection itself.
    expect(GRAPH_MESSAGE_SELECT.split(',')).toContain('flag');
  });
});

// ════════════════════════════════════════════════════════════════
// Harness — a real collection over a real table, a scripted provider
// ════════════════════════════════════════════════════════════════

const BIG_QUOTA = 100 * 1024 * 1024;

const mkMessage = (o: Partial<CanonicalMessage> = {}): CanonicalMessage => ({
  source_id: 'msg-1',
  from: 'alice@example.com',
  to: ['bob@example.com'],
  cc: [],
  subject: 'Q3 review',
  thread_id: 'T-1',
  folder_or_label: 'INBOX',
  direction: 'inbound',
  is_read: false,
  is_flagged: false,
  has_attachments: false,
  received_at: 1_700_000_000_000,
  body_text: 'body text contents',
  ...o,
});

interface Harness {
  collection: ReturnType<typeof createMailCollection>;
  registry: CollectionRegistry;
  deleted: Array<{ slug: string; record_id: string }>;
  deleteLocalRecord: (slug: string, record_id: string) => Promise<void>;
  cleanup: () => void;
  attachmentLinks?: ReturnType<typeof createAnnotationStore>;
}

const makeHarness = (
  providerOverrides: Partial<MailProvider> & { mutationCapable?: boolean } = {},
  message: CanonicalMessage = mkMessage(),
  attachmentFiles?: ReadonlyMap<string, string>,
): Harness => {
  const dir = mkdtempSync(join(tmpdir(), 'd238-'));
  mkdirSync(join(dir, 'cas'), { recursive: true });
  const db = new Database(':memory:');
  const blobs = createBlobStore(join(dir, 'cas'));
  const attachmentLinks = attachmentFiles ? createAnnotationStore({ db, blobs }) : undefined;
  const gate = createStorageGate({
    quota: BIG_QUOTA,
    reservePct: 10,
    surface: 'collection:mail:inbox',
  });

  const provider: MailProvider = {
    kind: 'imap',
    slug: 'inbox',
    sendCapable: false,
    mutationCapable: true,
    accountEmail: 'owner@example.com',
    async connect() { /* no-op */ },
    async initialScan(opts) { await opts.onMessage(message); },
    async startSync() { return async () => {}; },
    async close() { /* no-op */ },
    health() {
      return { last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 };
    },
    ...providerOverrides,
  };

  const collection = createMailCollection({
    db,
    blobs,
    gate,
    bus: createWarehouseEventBus(),
    slug: 'inbox',
    provider,
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: BIG_QUOTA }),
    ...(attachmentLinks ? { inboundAttachmentDeps: () => ({
      fileIngestor: { ingest: async () => { throw new Error('This fixture uses saved attachments.'); } },
      attach: async () => { throw new Error('This fixture uses saved attachments.'); },
      attachDeps: { annotationDeps: { store: attachmentLinks }, registry },
    }) } : {}),
  });

  const deleted: Array<{ slug: string; record_id: string }> = [];
  const registry: CollectionRegistry = {
    get: (platform: string, slug: string) => {
      if (platform === 'mail' && slug === 'inbox') return collection;
      if (platform === 'file' && slug === 'received' && attachmentFiles) return {
        get: (id: string) => attachmentFiles.has(id)
          ? { source_id: attachmentFiles.get(id), hot_fields: { origin: 'mail_attachment' } } : null,
      };
    },
  } as unknown as CollectionRegistry;

  return {
    collection,
    registry,
    deleted,
    deleteLocalRecord: async (slug, record_id) => {
      deleted.push({ slug, record_id });
      // Mirrors what `handleCollectionDeleteRecord` does to the row, so the
      // assertions below see the same warehouse state production would.
      collection.delete(record_id);
    },
    ...(attachmentLinks ? { attachmentLinks } : {}),
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

/** Ingest the scripted message and return its warehouse record. */
const seed = async (h: Harness) => {
  await h.collection.sync.start();
  const rows = h.collection.list({ platform: 'mail', slug: 'inbox' });
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

it('archives and restores the same searchable Gmail message, including after a lost response', async () => {
  let labelFilter = ['INBOX'];
  let labels = ['INBOX', 'UNREAD', 'STARRED'];
  let loseReply = true;
  const writes: Array<{ addLabelIds?: string[]; removeLabelIds?: string[] }> = [];
  const message = () => ({
    id: 'a10', threadId: 'a11', labelIds: labels, raw: Buffer.from(RFC822).toString('base64url'),
  });
  const gmail = createGmailProvider({
    slug: 'inbox', config: () => ({ account_slug: 'inbox', backfill_days: 30, poll_seconds: 30, label_filter: labelFilter }),
    accountStore: { get: async () => null, set: async () => {}, delete: async () => {} },
    providerConfig: { tokenUrl: 'https://example.test/token', clientId: 'fixture' },
    managedMutationEnabled: true,
    managedFetcher: async (url, init) => {
      const path = new URL(url).pathname;
      let status = 200;
      if (path.endsWith('/a10/modify')) {
        const change = JSON.parse(String(init?.body)) as typeof writes[number];
        writes.push(change);
        labels = [...new Set([...labels.filter(label => !change.removeLabelIds?.includes(label)), ...(change.addLabelIds ?? [])])];
        if (loseReply) { loseReply = false; status = 500; }
      } else if (!path.endsWith('/a10')) {
        throw new Error(`Unexpected Gmail request ${path}`);
      }
      return { ok: status === 200, status, json: async () => message(), text: async () => '' };
    },
  });
  const h = makeHarness({
    kind: gmail.kind, fetchMessage: gmail.fetchMessage,
    moveMessage: gmail.moveMessage, canChangeInbox: gmail.canChangeInbox,
  }, await canonicalizeGmail(message()));
  try {
    const row = await seed(h);
    const query = { platform: 'mail' as const, slug: 'inbox' };
    const ref = { slug: query.slug, record_id: row.record_id, conversation: { thread_id: 'a11', incarnation: 'mailbox-1' } };
    const deps = { ...h, getCollection: () => h.collection, getIncarnation: () => 'mailbox-1' };
    const checked = (await readMailMessageState(deps, ref)).state;
    const change = (value: boolean) => ({
      ...ref, expected_identity: checked.identity!, change: { kind: 'inbox' as const, value },
    });
    expect(checked).toMatchObject({ folder: 'INBOX', can_change_inbox: false });
    await expect(updateMailMessageState(deps, change(false))).rejects.toMatchObject({ code: 'forbidden' });
    expect(writes).toEqual([]);

    labelFilter = [];
    expect((await readMailMessageState(deps, ref)).state.can_change_inbox).toBe(true);
    await expect(updateMailMessageState(deps, change(false))).rejects.toMatchObject({ code: 'upstream_error' });
    expect(h.collection.list({ ...query, filters: { folder: 'INBOX' } })).toHaveLength(1);
    const archived = (await readMailMessageState(deps, ref)).state;
    expect(archived).toMatchObject({ identity: checked.identity, folder: 'STARRED', is_read: false, is_flagged: true });
    expect(h.collection.list({ ...query, filters: { folder: 'INBOX' } })).toEqual([]);
    expect(h.collection.search({ ...query, query: 'review' }).map(hit => hit.record_id)).toEqual([row.record_id]);
    await updateMailMessageState(deps, change(false));
    const restored = await updateMailMessageState(deps, change(true));
    expect(restored.record).toMatchObject({ record_id: row.record_id, source_id: row.source_id, hot_fields: { folder: 'INBOX' } });
    expect(h.collection.list({ ...query, filters: { folder: 'INBOX' } }).map(hit => hit.record_id)).toEqual([row.record_id]);
    expect(writes).toEqual([{ removeLabelIds: ['INBOX'] }, { addLabelIds: ['INBOX'] }]);
    expect(h.deleted).toEqual([]);
  } finally {
    await h.collection.sync.stop();
    h.cleanup();
  }
});


it('files an Outlook message into a verified child folder and replays the new identity without a second move', async () => {
  let remoteId = 'graph-original';
  let remoteFolder = 'inbox-id';
  let paused = false, incarnation = 'work-v1', wrongDestination = true, refuseContinuation = false;
  const moves: Array<{ id: string; folder: string }> = [];
  const listReads: string[] = [];
  const graph = createGraphProvider({
    slug: 'inbox', config: () => ({ account_slug: 'inbox', account_email: 'owner@example.com', backfill_days: 30, poll_seconds: 30 }),
    accountStore: { get: async () => null, set: async () => {}, delete: async () => {} },
    providerConfig: { tokenUrl: 'https://example.test/token', clientId: 'fixture' },
    managedMutationEnabled: true,
    managedFetcher: async (url, init) => {
      const { pathname: path, searchParams } = new URL(url);
      const folder = (id: string, displayName: string, childFolderCount = 0) => ({ id, displayName, childFolderCount });
      const message = () => ({ id: remoteId, parentFolderId: remoteFolder, isRead: false, flag: { flagStatus: 'flagged' },
        internetMessageId: '<m1@example.com>', conversationId: 'graph-thread', receivedDateTime: '2023-11-14T22:13:20Z',
        subject: 'Q3 review', from: { emailAddress: { address: 'alice@example.com' } }, body: { content: 'body text contents' } });
      let data: unknown;
      if (path === '/v1.0/me/mailFolders') {
        listReads.push(path);
        data = searchParams.has('$skiptoken') ? { value: [folder('clients-id', 'Clients', 1)] } : {
          value: [folder('inbox-id', 'Inbox'), { ...folder('find-id', 'Unread search'), '@odata.type': '#microsoft.graph.mailSearchFolder' }],
          '@odata.nextLink': refuseContinuation ? 'https://example.test/v1.0/me/mailFolders?$skiptoken=p2'
            : 'https://graph.microsoft.com/v1.0/me/mailFolders?$skiptoken=p2',
        };
      } else if (path === '/v1.0/me/mailFolders/clients-id/childFolders') {
        listReads.push(path);
        data = { value: [folder('acme-id', 'Acme')] };
      } else if (path.startsWith('/v1.0/me/mailFolders/')) {
        const id = path.split('/').at(-1)!;
        if (id === 'inbox' || id === 'inbox-id') data = folder('inbox-id', 'Inbox');
        else if (id === 'acme-id') data = folder(id, 'Acme');
        else if (id !== 'missing-id') data = folder(id, id);
      } else if (path === '/v1.0/me/messages/' + remoteId && init?.method !== 'POST') {
        data = message();
      } else if (path === '/v1.0/me/messages/' + remoteId + '/move' && init?.method === 'POST') {
        const { destinationId } = JSON.parse(String(init.body)) as { destinationId: string };
        moves.push({ id: remoteId, folder: destinationId });
        if (wrongDestination) data = { ...message(), id: 'incorrect-id', parentFolderId: 'other-folder' };
        else {
          remoteId = 'graph-rekeyed'; remoteFolder = destinationId;
          data = message();
        }
      } else throw new Error('Unexpected Outlook request ' + path);
      const status = data === undefined ? 404 : 200;
      return { ok: status === 200, status, json: async () => data, text: async () => '' };
    },
  });
  const fileRef = 'file:own', otherFile = 'file:other';
  const files = new Map([
    [fileRef, scopedMailAttachmentSourceId('inbox', mailRecordIdForSource(remoteId), 'part-1')],
    [otherFile, scopedMailAttachmentSourceId('other-mailbox', mailRecordIdForSource(remoteId), 'part-1')],
  ]);
  const h = makeHarness({
    kind: graph.kind, fetchMessage: graph.fetchMessage, readMovePlacement: graph.readMovePlacement,
    listMoveFolders: graph.listMoveFolders, getMoveFolder: graph.getMoveFolder, moveMessage: graph.moveMessage,
  }, mkMessage({ source_id: remoteId, folder_or_label: remoteFolder, thread_id: 'graph-thread',
    rfc_message_id: 'm1@example.com', is_flagged: true }), files);
  try {
    const original = await seed(h);
    for (const to_id of [fileRef, otherFile]) await h.attachmentLinks!.link({
      from_collection: 'mail', from_id: original.record_id, to_collection: 'file', to_id, role: 'attachment', authored_by_recipe_id: 'fixture',
    });
    const deps = { ...h, getCollection: () => h.collection, getIncarnation: () => incarnation, isPaused: () => paused };
    const ref = { slug: 'inbox', record_id: original.record_id };
    const checked = (await readMailMessageState(deps, ref)).state;
    expect(checked.can_move_to_folder).toBe(true);
    const scope = { ...ref, expected_identity: checked.identity! };
    const root = { ...scope, action: 'folders' as const };
    const readOnlyCollection = { ...h.collection, mutationCapable: false };
    const readOnly = { ...deps, getCollection: () => readOnlyCollection };
    expect((await readMailMessageState(readOnly, ref)).state.can_move_to_folder).toBeUndefined();
    await expect(moveOutlookMessage(readOnly, root)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await moveOutlookMessage(deps, root)).toMatchObject({
      kind: 'folders', current_folder: { name: 'Inbox' },
      folders: [{ id: 'clients-id', name: 'Clients', has_children: true }, { id: 'inbox-id', name: 'Inbox' }],
    });
    expect(await moveOutlookMessage(deps, { ...root, parent_id: 'clients-id' })).toMatchObject({
      kind: 'folders', folders: [{ id: 'acme-id', name: 'Acme' }],
    });
    expect(listReads).toEqual(['/v1.0/me/mailFolders', '/v1.0/me/mailFolders', '/v1.0/me/mailFolders/clients-id/childFolders']);
    refuseContinuation = true;
    await expect(moveOutlookMessage(deps, root)).rejects.toMatchObject({ code: 'upstream_error' });

    const request: MailMessageMoveRequest = { ...scope, action: 'move', source_folder_id: 'inbox-id',
      destination_folder_id: 'acme-id', request_id: randomUUID() };
    paused = true;
    await expect(moveOutlookMessage(deps, request)).rejects.toMatchObject({ code: 'forbidden' });
    paused = false; incarnation = 'work-v2';
    await expect(moveOutlookMessage(deps, request)).rejects.toMatchObject({ code: 'resource_changed' });
    incarnation = 'work-v1';
    await expect(moveOutlookMessage(deps, { ...request, destination_folder_id: 'missing-id' })).rejects.toMatchObject({ code: 'resource_changed' });
    remoteFolder = 'externally-moved';
    await expect(moveOutlookMessage(deps, request)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(moves).toEqual([]);
    remoteFolder = 'inbox-id';
    await expect(moveOutlookMessage(deps, request)).rejects.toMatchObject({ code: 'upstream_error' });
    expect(h.collection.get(original.record_id)).toEqual(original);

    wrongDestination = false;
    const result = await moveOutlookMessage(deps, request);
    if (result.kind !== 'moved') throw new Error('Expected a confirmed move.');
    expect(result).toMatchObject({ previous_record_id: original.record_id, destination: { name: 'Acme' },
      record: { source_id: 'graph-rekeyed', hot_fields: { folder: 'acme-id', thread_id: 'graph-thread', is_flagged: true } } });
    expect(result.record.record_id).not.toBe(original.record_id);
    expect(h.collection.get(original.record_id)).toBeNull();
    expect(h.collection.get(result.record.record_id)?.body_inline).toBe(original.body_inline);
    expect(await moveOutlookMessage(deps, request)).toEqual(result);
    expect((await h.attachmentLinks!.outboundLinks('mail', result.record.record_id)).map(link => link.to_id)).toEqual([fileRef]);
    await expect(moveOutlookMessage(deps, { ...request, destination_folder_id: 'other-id' })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(moves).toEqual([{ id: 'graph-original', folder: 'acme-id' }, { id: 'graph-original', folder: 'acme-id' }]);
  } finally {
    await h.collection.sync.stop();
    h.cleanup();
  }
});

// ════════════════════════════════════════════════════════════════
// 2 — verified-then-reflected
// ════════════════════════════════════════════════════════════════

describe('D-239 — the warehouse moves only on a verified provider answer', () => {
  it('reflects a confirmed mark into the row', async () => {
    const h = makeHarness({
      markMessage: async ({ source_id }) => ({
        source_id,
        is_read: true,
        is_flagged: false,
        folder_or_label: 'INBOX',
      }),
    });
    try {
      const row = await seed(h);
      expect(row.hot_fields.is_read).toBe(false);

      const out = await handleMailMark(
        { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
        { slug: 'inbox', record_id: row.record_id, read: true },
      );

      expect(out.is_read).toBe(true);
      expect(h.collection.get(row.record_id)!.hot_fields.is_read).toBe(true);
    } finally {
      h.cleanup();
    }
  });

  it('leaves the row UNTOUCHED when the outcome is unknown (io_error)', async () => {
    const h = makeHarness({
      markMessage: async () => {
        throw new MailAdapterError('io_error', 'connection reset mid-command');
      },
    });
    try {
      const row = await seed(h);
      const before = JSON.stringify(h.collection.get(row.record_id));

      await expect(
        handleMailMark(
          { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
          { slug: 'inbox', record_id: row.record_id, read: true },
        ),
      ).rejects.toThrow(/MAIL_IO_ERROR/);

      // ⛔ Byte-identical, not merely "still unread". An `io_error` must not
      // move `modified_at` either — a mirror that stamps a fresh modified
      // time for a change it never confirmed makes the row look freshly
      // synced to everything downstream that reads that field.
      expect(JSON.stringify(h.collection.get(row.record_id))).toBe(before);
    } finally {
      h.cleanup();
    }
  });

  it('reflects a flag without rewriting the message body', async () => {
    // A 100 KB body spills to CAS. Marking it flagged must not re-write that
    // blob — the whole reason the mutation result is narrow rather than a
    // full CanonicalMessage.
    const big = 'x'.repeat(100 * 1024);
    const h = makeHarness(
      {
        flagMessage: async ({ source_id }) => ({
          source_id,
          is_read: false,
          is_flagged: true,
          folder_or_label: 'INBOX',
        }),
      },
      mkMessage({ body_text: big }),
    );
    try {
      const row = await seed(h);
      expect(row.blob_hash).toBeTruthy();
      expect(row.body_inline).toBeUndefined();

      await handleMailFlag(
        { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
        { slug: 'inbox', record_id: row.record_id, flagged: true },
      );

      const after = h.collection.get(row.record_id)!;
      expect(after.hot_fields.is_flagged).toBe(true);
      expect(after.blob_hash).toBe(row.blob_hash);
      expect(after.size_bytes).toBe(row.size_bytes);
      expect(after.received_at).toBe(row.received_at);
    } finally {
      h.cleanup();
    }
  });

  it('refuses on a read-only enrollment instead of pretending to write', async () => {
    const mark = vi.fn();
    const h = makeHarness({ mutationCapable: false, markMessage: mark as never });
    try {
      const row = await seed(h);
      await expect(
        handleMailMark(
          { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
          { slug: 'inbox', record_id: row.record_id, read: true },
        ),
      ).rejects.toThrow(/MAIL_MUTATION_UNSUPPORTED/);
      expect(mark).not.toHaveBeenCalled();
    } finally {
      h.cleanup();
    }
  });
});

// ════════════════════════════════════════════════════════════════
// 3 — move
// ════════════════════════════════════════════════════════════════

describe('D-239 — a move never leaves a row keyed to a dead id', () => {
  it('re-keys the row when the provider names the new identity', async () => {
    const h = makeHarness({
      moveMessage: async () => ({
        // IMAP re-keys: new UID, new folder.
        source_id: '99@INBOX/Archive',
        is_read: false,
        is_flagged: false,
        folder_or_label: 'INBOX/Archive',
      }),
    });
    try {
      const row = await seed(h);

      const out = await handleMailMove(
        { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
        { slug: 'inbox', record_id: row.record_id, destination: { folder: 'INBOX/Archive' } },
      );

      expect(out.rekeyed).toBe(true);
      expect(out.record_id).not.toBe(row.record_id);
      // The OLD id must be gone — a row under a UID the provider no longer
      // has would 404 every later mutation on that message.
      expect(h.collection.get(row.record_id)).toBeNull();
      const moved = h.collection.get(out.record_id)!;
      expect(moved.hot_fields.folder).toBe('INBOX/Archive');
      expect(moved.source_id).toBe('99@INBOX/Archive');
      // Exactly one row survives — a re-key that forgot to drop the old row
      // would leave the message duplicated in every list query.
      expect(h.collection.list({ platform: 'mail', slug: 'inbox' })).toHaveLength(1);
    } finally {
      h.cleanup();
    }
  });

  it('drops the row when the move is confirmed but unnameable (no UIDPLUS)', async () => {
    const h = makeHarness({ moveMessage: async () => null });
    try {
      const row = await seed(h);

      const out = await handleMailMove(
        { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
        { slug: 'inbox', record_id: row.record_id, destination: { folder: 'INBOX/Archive' } },
      );

      // A success, not a failure: the move happened.
      expect(out.rekeyed).toBe(true);
      expect(out.record_id).toBe('');
      expect(out.folder).toBe('INBOX/Archive');
      // It goes through the SAME cascade-firing removal a delete uses,
      // because from this collection's view the record really is gone.
      expect(h.deleted).toEqual([{ slug: 'inbox', record_id: row.record_id }]);
      expect(h.collection.get(row.record_id)).toBeNull();
    } finally {
      h.cleanup();
    }
  });

  it('reports the PRE-move flags, read before the row was dropped', async () => {
    // Regression guard: reading them after `deleteLocalRecord` queries a row
    // this handler just deleted and yields `false` for everything — a lie
    // shaped exactly like a real reading.
    const h = makeHarness(
      { moveMessage: async () => null },
      mkMessage({ is_read: true, is_flagged: true }),
    );
    try {
      const row = await seed(h);
      const out = await handleMailMove(
        { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
        { slug: 'inbox', record_id: row.record_id, destination: { folder: 'Archive' } },
      );
      expect(out.is_read).toBe(true);
      expect(out.is_flagged).toBe(true);
    } finally {
      h.cleanup();
    }
  });
});

// ════════════════════════════════════════════════════════════════
// 4 — delete
// ════════════════════════════════════════════════════════════════

describe('D-239 — delete goes to the provider first and cascades locally', () => {
  it('removes the row through the cascade-firing path', async () => {
    const h = makeHarness({ deleteMessage: async () => { /* confirmed */ } });
    try {
      const row = await seed(h);

      const out = await handleMailDelete(
        { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
        { slug: 'inbox', record_id: row.record_id },
      );

      expect(out).toEqual({ deleted: true, record_id: row.record_id });
      // ⛔ NOT `collection.delete(...)` directly. `bridgeEnrichmentCascade`
      // filters `deleted` events away from mail, so the ONLY thing that runs
      // the annotation + enrichment cascades for a mail row is this path.
      // Asserting the row is gone would pass either way; asserting WHICH
      // path removed it is what pins the cascade.
      expect(h.deleted).toEqual([{ slug: 'inbox', record_id: row.record_id }]);
      expect(h.collection.get(row.record_id)).toBeNull();
    } finally {
      h.cleanup();
    }
  });

  it('keeps the row when the provider refuses', async () => {
    const h = makeHarness({
      deleteMessage: async () => {
        throw new MailAdapterError('permission_denied', 'mailbox is read-only');
      },
    });
    try {
      const row = await seed(h);

      await expect(
        handleMailDelete(
          { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
          { slug: 'inbox', record_id: row.record_id },
        ),
      ).rejects.toThrow(/MAIL_PERMISSION_DENIED/);

      // A local row dropped ahead of a failed provider delete would make the
      // message invisible to every recipe AND re-ingest as new on the next
      // sync, re-firing any watcher on that folder.
      expect(h.deleted).toEqual([]);
      expect(h.collection.get(row.record_id)).not.toBeNull();
    } finally {
      h.cleanup();
    }
  });

  it('surfaces a missing record without calling the provider', async () => {
    const remove = vi.fn();
    const h = makeHarness({ deleteMessage: remove as never });
    try {
      await seed(h);
      await expect(
        handleMailDelete(
          { registry: h.registry, deleteLocalRecord: h.deleteLocalRecord },
          { slug: 'inbox', record_id: 'mail:does-not-exist' },
        ),
      ).rejects.toThrow(/MAIL_RECORD_NOT_FOUND/);
      expect(remove).not.toHaveBeenCalled();
    } finally {
      h.cleanup();
    }
  });
});
