/** D-417 slice 2 — the two reads of one stored file, over the real library, a real folder on disk and a cloud drive's
 *  mirror: what a file is by its id alone, and the email that carries it.
 *
 *  ⛔ What matters most is what goes. The email carries the whole file or is not written, and the file it carries is the
 *  one the owner approves, whatever lies at that name in the folder by then. */
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAIL_SEND_ATTACHMENT_MAX_BYTES, RpcError, classifyAutomationFailure, getKernelOp, isMailReconciliationId, remoteFileRecordId,
} from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import {
  FILE_QUIET_MS, FILE_RECENT_MS, FILE_SETTLE_MAX_MS, settleFolderFile,
} from '../collections/file/folder-file-settle.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import {
  FILE_GONE_REASON, FILE_SIZE_UNKNOWN_REASON, FILE_STILL_WRITTEN_REASON,
  FILE_TOO_BIG_TO_SEND_REASON, composeFileMail, describeStoredFile, type FileComposeDeps,
} from '../file-recipe-reads.js';
import { createFileViewResolverFromRegistry } from '../file-view-resolver.js';
import { createFolderFileAttachments } from '../folder-file-attachments.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createFileMetaStore, ensureFileMetaSchema, buildFileMetaSnapshot } from '../storage/file-meta-store.js';
import { createMailSendClaimStore } from '../storage/mail-send-claim-store.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';
import { startWatchedFolder } from './helpers/watched-folder.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

const SCAN = 'Invoices/scan.pdf';
const scan = watchedFileRecordId('scans', SCAN);

const world = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'file-recipe-reads-'));
  const db = new Database(':memory:');
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  ensureChatSchema(db);
  ensureFileMetaSchema(db);
  const bus = createWarehouseEventBus();
  const events: WarehouseEvent[] = [];
  bus.subscribe('data.file.**', (event) => { events.push(event); });
  const registry = createCollectionRegistry();
  const blobs = createBlobStore(join(dir, 'cas'));
  const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
    gate: createStorageGate({ quota: 100_000_000, reservePct: 1, surface: 'collection:file:received' }) });
  registry.register(files);
  const root = join(dir, 'Scans');
  mkdirSync(join(root, 'Invoices'), { recursive: true });
  writeFileSync(join(root, SCAN), '%PDF March');
  writeFileSync(join(root, 'top.txt'), 'top');
  const folder = await startWatchedFolder({ db, bus, registry, slug: 'scans', root });
  cleanups.push(() => folder.close());
  const meta = createFileMetaStore(db);
  const drive = (target_id: string, extra: Record<string, unknown>): string => {
    meta.upsert({ scope: 'src_dropbox_1', target_id, now: 9_000, meta: buildFileMetaSnapshot({
      filename: 'lease.pdf', path: 'Home/lease.pdf', provider: 'dropbox', remote_id: target_id,
      mime_type: 'application/pdf', mtime: 9_000, ...extra,
    } as never, 9_000) });
    return remoteFileRecordId('src_dropbox_1', target_id);
  };
  const claims = createMailSendClaimStore(db);
  const imports = createFolderFileAttachments(db, () => ({ registry, blobs }));
  const deps: FileComposeDeps = {
    views: createFileViewResolverFromRegistry(registry, meta),
    rootId: (id) => files.attachmentLifecycle!.rootId(id),
    claims,
    settle: async () => 'still',
    keepCopy: imports.keepCopy,
  };
  /** What the watch does with a file that changed on disk. */
  const changeOnDisk = async (text: string): Promise<void> => {
    writeFileSync(join(root, SCAN), text);
    await folder.collection.ingest({ type: 'change', path: join(root, SCAN) });
  };
  const receive = async (name: string, text: string): Promise<string> =>
    (await files.ingest({ bytes: Buffer.from(text), filename: name, mime_type: 'application/pdf',
      origin: 'mail_attachment', source_id: `work/mail:${name}:2`, now: 1_000 } as never)).record_id;
  const chat = createChatStore(db, () => new Uint8Array(32).fill(7));
  chat.createSession({ id: 'app', now: 1 });
  let messages = 0;
  /** The copy a message keeps of a file attached to it: the same file under an id of its own. */
  const attachToMessage = async (file_id: string): Promise<string> => {
    const id = `m${String(++messages)}`;
    const kept = await chat.appendMessage({ id, session_id: 'app', turn_id: id, role: 'user', content: 'This one.', ts: messages,
      target_server: 'self', picker_at_send: { display_name: 'Self', signature: 'self' }, model_used: { provider: 'test', model_id: 'test' },
      execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 'app', user_id: 'local-owner', turn_id: id },
      source_lifecycle: 'finalized', attachments: [{ file_id, media_class: 'document' }] } as never);
    return kept.attachments![0]!.file_id;
  };
  /** A send of it that went out. */
  const sent = (reconciliation_id: string): void => {
    const { claim } = claims.claim({ reconciliation_id, sender_slug: 'work', recipient: 'books@example.test', subject: 'x',
      proof_kind: 'envelope', now: 1 });
    claims.markSent({ reconciliation_id, expected_revision: claim.revision, provider_message_id: 'p1', sent_at: 2, now: 2 });
  };
  const copies = () => files.list({ platform: 'file', slug: 'received', limit: 50 }).filter((row) => row.hot_fields.origin === 'watched_folder');
  const text = async (file_id: string): Promise<string> => (await files.readBytes(file_id)).bytes.toString();
  return { root, db, registry, blobs, files, folder, events, deps, drive, claims, changeOnDisk, receive, attachToMessage, sent, copies, text };
};

describe('core.storage.file.describe', () => {
  it('describes a received file, a folder\'s and a cloud drive\'s by the id alone', async () => {
    const w = await world();
    const received = await w.receive('invoice.pdf', '%PDF invoice');
    expect(describeStoredFile(w.deps, { file_id: received })).toEqual({
      found: true, file_id: received, filename: 'invoice.pdf', mime_type: 'application/pdf', size: 12, folder: null,
      origin: 'mail_attachment', scan_status: 'unscanned', version: w.files.get(received)!.hot_fields.content_hash,
    });
    expect(describeStoredFile(w.deps, { file_id: scan })).toMatchObject({
      found: true, file_id: scan, filename: 'scan.pdf', size: 10, folder: 'scans/Invoices', origin: 'watched_folder', scan_status: 'unscanned',
    });
    expect(describeStoredFile(w.deps, { file_id: watchedFileRecordId('scans', 'top.txt') }).folder).toBe('scans');
    expect(describeStoredFile(w.deps, { file_id: w.drive('r1', { size: 5, revision: 'rev7' }) })).toMatchObject({
      found: true, filename: 'lease.pdf', size: 5, folder: null, origin: 'unknown', version: 'rev7',
    });
  });

  it('says a file is not there, without a name or a size', async () => {
    const w = await world();
    for (const file_id of [`file:${'0'.repeat(32)}`, watchedFileRecordId('scans', 'gone.pdf'), watchedFileRecordId('none', 'a.pdf'), 'nothing']) {
      expect(describeStoredFile(w.deps, { file_id })).toEqual({
        found: false, file_id, filename: '', mime_type: null, size: null, folder: null, origin: 'unknown', scan_status: 'unscanned', version: null,
      });
    }
  });

  it('knows the copy a message keeps as the file it was made from', async () => {
    const w = await world();
    const original = await w.receive('invoice.pdf', '%PDF invoice');
    const copy = await w.attachToMessage(original);
    expect(copy).not.toBe(original);
    expect(describeStoredFile(w.deps, { file_id: copy })).toEqual(describeStoredFile(w.deps, { file_id: original }));
  });

  it('gives another version to a file saved later under the same name, whose id is the same', async () => {
    const w = await world();
    const before = describeStoredFile(w.deps, { file_id: scan });
    await w.changeOnDisk('%PDF April, longer');
    const after = describeStoredFile(w.deps, { file_id: scan });
    expect(after.file_id).toBe(before.file_id);
    expect(after.version).not.toBe(before.version);
  });
});

describe('core.mail.file-compose — the words and the send\'s name', () => {
  it('takes the words given, else the file\'s name, and attaches the file by the id it was named with', async () => {
    const w = await world();
    const file_id = await w.attachToMessage(await w.receive('invoice.pdf', '%PDF invoice'));
    await expect(composeFileMail(w.deps, { file_id })).resolves.toEqual({
      subject: 'invoice.pdf', body: 'invoice.pdf', attachments: [file_id],
      file: { file_id, filename: 'invoice.pdf', mime_type: 'application/pdf', size: 12 },
      reconciliation_id: null, already_sent: false,
    });
    await expect(composeFileMail(w.deps, { file_id, subject: 'Invoice', message: 'Please pay.' }))
      .resolves.toMatchObject({ subject: 'Invoice', body: 'Please pay.' });
    expect(w.copies()).toEqual([]);
  });

  it('names one file\'s send to one address, however the file or the address is written', async () => {
    const w = await world();
    const original = await w.receive('invoice.pdf', '%PDF invoice');
    const name = async (file_id: string, recipient: string) => (await composeFileMail(w.deps, { file_id, recipient })).reconciliation_id;
    const first = await name(original, 'books@example.test');
    expect(isMailReconciliationId(first)).toBe(true);
    expect(await name(await w.attachToMessage(original), 'Books@Example.test')).toBe(first);
    expect(await name(original, 'other@example.test')).not.toBe(first);
    const march = await name(scan, 'books@example.test');
    await w.changeOnDisk('%PDF April, longer');
    expect(await name(scan, 'books@example.test')).not.toBe(march);
  });

  /** The email that carries it is stored too, once sent, with the file as one more received. */
  it('⛔ slice 3 — knows a received file by its name and content: as it comes back with the email that sent it, it went already', async () => {
    const w = await world();
    const again = async (from: string, name: string, text: string): Promise<string> =>
      (await w.files.ingest({ bytes: Buffer.from(text), filename: name, mime_type: 'application/pdf', origin: 'mail_attachment',
        source_id: `work/mail:${from}:2`, now: 2_000 } as never)).record_id;
    const to = async (file_id: string) => composeFileMail(w.deps, { file_id, recipient: 'books@example.test' });
    const { reconciliation_id: first } = await to(await w.receive('invoice.pdf', '%PDF March'));
    w.sent(first!);
    const back = await again('sent-copy', 'invoice.pdf', '%PDF March');
    await expect(to(back)).resolves.toMatchObject({ already_sent: true, reconciliation_id: first });
    // The next month's under the same name, and the same words under another name, are other files.
    await expect(to(await again('april', 'invoice.pdf', '%PDF April'))).resolves.toMatchObject({ already_sent: false });
    await expect(to(await again('renamed', 'reminder.pdf', '%PDF March'))).resolves.toMatchObject({ already_sent: false });
    // A folder's file is its path's: the same name, words and date in another folder is another file.
    const saved = new Date('2026-03-01T10:00:00Z');
    const name = async (path: string) => {
      mkdirSync(join(w.root, path, '..'), { recursive: true });
      writeFileSync(join(w.root, path), '%PDF scanned');
      utimesSync(join(w.root, path), saved, saved);
      await w.folder.collection.ingest({ type: 'change', path: join(w.root, path) });
      return (await to(watchedFileRecordId('scans', path))).reconciliation_id;
    };
    expect(await name('Bills/scan.pdf')).not.toBe(await name('Taxes/scan.pdf'));
  });

  it('says when it went there already, and then copies nothing', async () => {
    const w = await world();
    const input = { file_id: scan, recipient: 'books@example.test' };
    const id = (await composeFileMail(w.deps, input)).reconciliation_id!;
    for (const copy of w.copies()) {
      w.files.mutateLifecycle!({ record_id: copy.record_id, action: 'delete', revision: w.files.attachmentLifecycle!.preview(copy.record_id).revision });
    }
    w.sent(id);
    await expect(composeFileMail(w.deps, input)).resolves.toMatchObject({ already_sent: true, reconciliation_id: id });
    expect(w.copies()).toEqual([]);
    await expect(composeFileMail(w.deps, { ...input, recipient: 'other@example.test' })).resolves.toMatchObject({ already_sent: false });
  });

  it('does not take a send that never finished for one that went', async () => {
    const w = await world();
    const input = { file_id: scan, recipient: 'books@example.test' };
    const id = (await composeFileMail(w.deps, input)).reconciliation_id!;
    w.claims.claim({ reconciliation_id: id, sender_slug: 'work', recipient: 'books@example.test', subject: 'x', proof_kind: 'envelope', now: 1 });
    await expect(composeFileMail(w.deps, input)).resolves.toMatchObject({ already_sent: false, reconciliation_id: id });
  });
});

describe('core.mail.file-compose — a folder\'s file goes as a copy', () => {
  it('⛔ carries the file as it was, whatever is saved under its name before the owner says yes', async () => {
    const w = await world();
    const email = await composeFileMail(w.deps, { file_id: scan });
    expect(email.file).toMatchObject({ file_id: scan, filename: 'scan.pdf' });
    const [copy] = email.attachments;
    expect(copy).toMatch(/^file:[0-9a-f]{32}$/u);
    await w.changeOnDisk('%PDF April, longer');
    expect(await w.text(copy!)).toBe('%PDF March');
    expect(w.files.get(copy!)!.hot_fields).toMatchObject({ filename: 'scan.pdf', origin: 'watched_folder' });
    // The next one is another copy, of what lies there now.
    const next = (await composeFileMail(w.deps, { file_id: scan })).attachments[0]!;
    expect(next).not.toBe(copy);
    expect(await w.text(next)).toBe('%PDF April, longer');
  });

  it('keeps one copy of one file, however often it is asked for, and another once that one was deleted', async () => {
    const w = await world();
    const carried = async () => (await composeFileMail(w.deps, { file_id: scan })).attachments[0]!;
    const first = await carried();
    expect(await carried()).toBe(first);
    expect(await Promise.all([carried(), carried()])).toEqual([first, first]);
    expect(w.copies()).toHaveLength(1);
    w.files.mutateLifecycle!({ record_id: first, action: 'delete', revision: w.files.attachmentLifecycle!.preview(first).revision });
    const again = await carried();
    expect(again).not.toBe(first);
    expect(await w.text(again)).toBe('%PDF March');
    // The next file under the name is one copy too.
    await w.changeOnDisk('%PDF April, longer');
    const april = await carried();
    expect(await carried()).toBe(april);
    expect(await w.text(april)).toBe('%PDF April, longer');
  });

  it('⛔ starts no automation: a copy is not a file that arrived', async () => {
    const w = await world();
    w.events.length = 0;
    await composeFileMail(w.deps, { file_id: scan });
    const published = w.events.filter((event) => event.slug === 'received');
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ event_kind: 'created', in_drain: true });
    // An attachment that arrives does.
    await w.receive('invoice.pdf', '%PDF invoice');
    expect(w.events.at(-1)).toMatchObject({ slug: 'received', event_kind: 'created' });
    expect(w.events.at(-1)).not.toHaveProperty('in_drain');
  });

  it('waits its turn while other files are being copied', async () => {
    const w = await world();
    // Four copies at once are all a server makes: these four hold their places until released.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const blobs = { ...w.blobs, put: async (bytes: Uint8Array) => { await held; return w.blobs.put(bytes as never); } };
    const slow = createFolderFileAttachments(w.db, () => ({ registry: w.registry, blobs: blobs as never }));
    const top = watchedFileRecordId('scans', 'top.txt');
    const { selection_revision } = slow.get({ record_id: top });
    const others = Array.from({ length: 4 }, (_, i) =>
      slow.importFile({ record_id: top, selection_revision, import_id: `${String(i).repeat(8)}-0000-4000-8000-000000000000` }));
    const waiting = composeFileMail(w.deps, { file_id: scan });
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(w.copies()).toEqual([]);
    release();
    await Promise.all(others);
    expect(await w.text((await waiting).attachments[0]!)).toBe('%PDF March');
  });
});

describe('core.mail.file-compose — ⛔ the whole file, or no email', () => {
  const refused = async (deps: FileComposeDeps, file_id: string, reason: string): Promise<void> => {
    const error = await composeFileMail(deps, { file_id, recipient: 'books@example.test' }).then(() => null, (e: unknown) => e);
    expect(error).toMatchObject({ code: 'FILE_UNAVAILABLE', message: reason });
  };

  it('refuses a file gone, too big, or of a size nobody knows, and copies none', async () => {
    const w = await world();
    await refused(w.deps, `file:${'0'.repeat(32)}`, FILE_GONE_REASON);
    const received = await w.receive('invoice.pdf', '%PDF invoice');
    // What a virus scan said stops nothing here: only a recipe whose owner asked for the check asks it (2026-12-22).
    for (const said of ['flagged', 'pending', 'clean'] as const) {
      w.files.setScanStatus(received, said);
      await expect(composeFileMail(w.deps, { file_id: received })).resolves.toMatchObject({ attachments: [received] });
    }
    await refused(w.deps, w.drive('big', { size: MAIL_SEND_ATTACHMENT_MAX_BYTES + 1 }), FILE_TOO_BIG_TO_SEND_REASON);
    await expect(composeFileMail(w.deps, { file_id: w.drive('fits', { size: MAIL_SEND_ATTACHMENT_MAX_BYTES }) })).resolves.toBeTruthy();
    await refused(w.deps, w.drive('unsized', {}), FILE_SIZE_UNKNOWN_REASON);
    expect(w.copies()).toEqual([]);
  });

  it('refuses a folder\'s file still being written, before it is copied', async () => {
    const w = await world();
    await refused({ ...w.deps, settle: async () => 'changing' }, scan, FILE_STILL_WRITTEN_REASON);
    expect(w.copies()).toEqual([]);
  });

  it('refuses a folder\'s file gone from its disk while its record stands, and one that outgrew an email unreported', async () => {
    const w = await world();
    unlinkSync(join(w.root, SCAN));
    await refused(w.deps, scan, FILE_GONE_REASON);
    const grown = { file_id: `file:${'1'.repeat(32)}`, size: MAIL_SEND_ATTACHMENT_MAX_BYTES + 1 };
    await refused({ ...w.deps, keepCopy: async () => grown as never }, scan, FILE_TOO_BIG_TO_SEND_REASON);
  });

  it('says why a copy could not be kept, and leaves a folder that is away its own code', async () => {
    const w = await world();
    const failing = (error: Error): FileComposeDeps => ({ ...w.deps, keepCopy: async () => { throw error; } });
    await refused(failing(new RpcError('file_selection_changed', 'x', 409)), scan, FILE_STILL_WRITTEN_REASON);
    await refused(failing(new RpcError('file_too_large', 'There is not enough room left in your saved files for this file.', 413)), scan,
      'There is not enough room left in your saved files for this file. It was not sent.');
    const away = new RpcError('file_local_unavailable', 'the folder is not being watched right now', 503);
    await expect(composeFileMail(failing(away), { file_id: scan })).rejects.toBe(away);
    const bug = new Error('disk on fire');
    await expect(composeFileMail(failing(bug), { file_id: scan })).rejects.toBe(bug);
  });

  it('tells the owner of an automation, and keeps it on: the next file is another', () => {
    expect(classifyAutomationFailure({ code: 'FILE_UNAVAILABLE' })).toMatchObject({ kind: 'failure', stop: 'breaker' });
  });
});

describe('a folder\'s file still being written is waited for', () => {
  /** A disk whose file changes at the given times, seen by a clock that moves only by waiting. */
  const disk = (changes: readonly number[], options: { readonly clock_ahead?: number; readonly modified?: number; readonly gone_at?: number } = {}) => {
    const start = 1_800_000_000_000;
    let time = start;
    let looks = 0;
    const deps = {
      now: () => time,
      sleep: async (ms: number) => { time += ms; },
      stat: async () => {
        looks++;
        if (options.gone_at !== undefined && time - start >= options.gone_at) return { exists: false };
        const done = changes.filter((at) => at <= time - start);
        const changed = start + (done.at(-1) ?? 0) + (options.clock_ahead ?? 0);
        return { exists: true, size_bytes: done.length, changed_at_ms: changed, modified_at_ms: options.modified ?? changed };
      },
    };
    return { deps, settle: () => settleFolderFile(deps, scan), waited: () => time - start, looks: () => looks };
  };

  it('takes a file unchanged for ten minutes at the first look, and never looks for one that is not a folder\'s', async () => {
    const old = disk([-FILE_RECENT_MS - 1]);
    await expect(old.settle()).resolves.toBe('still');
    expect([old.waited(), old.looks()]).toEqual([0, 1]);
    const stat = vi.fn();
    await expect(settleFolderFile({ stat }, `file:${'a'.repeat(32)}`)).resolves.toBe('still');
    expect(stat).not.toHaveBeenCalled();
  });

  it('waits out pauses between pages, then for the file to stay the same', async () => {
    const pages = disk([0, 6_000, 12_000, 19_000]);
    await expect(pages.settle()).resolves.toBe('still');
    expect(pages.waited()).toBeGreaterThanOrEqual(19_000 + FILE_QUIET_MS);
    expect(pages.waited()).toBeLessThanOrEqual(19_000 + FILE_QUIET_MS + 1_000);
  });

  it('⛔ goes by when the disk changed it, not by the date it carries: a copy in progress may show 1984', async () => {
    const copying = disk([0, 4_000, 8_000], { modified: 443_779_200_000 });
    await expect(copying.settle()).resolves.toBe('still');
    expect(copying.waited()).toBeGreaterThanOrEqual(8_000 + FILE_QUIET_MS);
  });

  it('counts by its own clock, so a drive whose clock is minutes off neither ends the wait early nor makes it endless', async () => {
    for (const clock_ahead of [-5 * 60_000, 5 * 60_000]) {
      const off = disk([0, 5_000], { clock_ahead });
      await expect(off.settle()).resolves.toBe('still');
      expect(off.waited()).toBeGreaterThanOrEqual(5_000 + FILE_QUIET_MS);
      expect(off.waited()).toBeLessThanOrEqual(5_000 + FILE_QUIET_MS + 1_000);
    }
  });

  it('gives up on a file that never stops changing, and leaves one that goes away to the read', async () => {
    const endless = disk(Array.from({ length: 400 }, (_, i) => i * 1_000));
    await expect(endless.settle()).resolves.toBe('changing');
    expect(endless.waited()).toBe(FILE_SETTLE_MAX_MS);
    await expect(disk([0], { gone_at: 2_000 }).settle()).resolves.toBe('still');
    await expect(settleFolderFile({ stat: async () => { throw new Error('unplugged'); } }, scan)).resolves.toBe('still');
  });

  it('D-427 — waits no longer once the server stops: what follows is refused, and kept for its next start', async () => {
    const pages = disk([0, 6_000, 12_000]);
    await expect(settleFolderFile({ ...pages.deps, stopping: () => pages.waited() >= 2_000 }, scan)).resolves.toBe('still');
    expect(pages.waited()).toBe(2_000);
  });

  it('reads the change time off a real disk, whatever date the file was given', async () => {
    const w = await world();
    utimesSync(join(w.root, SCAN), new Date('1984-01-24T08:00:00Z'), new Date('1984-01-24T08:00:00Z'));
    const adapter = w.folder.stack.getLiveAdapter('scans') as never as { statRecord: (path: string) => Promise<Record<string, number>> };
    const stat = await adapter.statRecord(SCAN);
    expect(new Date(stat.modified_at_ms!).getUTCFullYear()).toBe(1984);
    expect(Date.now() - stat.changed_at_ms!).toBeLessThan(60_000);
  });
});

/** The step cache replays a read for a minute: a file sent, or a task made, a moment ago would read as not yet. */
describe('the recipes read afresh what decides their write', () => {
  it.each(['send-file-by-mail', 'make-task-from-file'] as const)('%s', (recipe_id) => {
    const reads = foundationRecipe(recipe_id).steps.filter((step) => 'op' in step && getKernelOp(String(step.op))?.risk === 'read');
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.map((step) => [step.id, (step as { cache?: string }).cache])).toEqual(reads.map((step) => [step.id, 'fresh']));
  });
});
