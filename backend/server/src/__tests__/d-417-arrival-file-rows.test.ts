/** D-417 — a file a turn named, as the file that arrived (`arrival-file-rows.ts`), over the real library.
 *
 *  A message keeps a copy of each file attached to it, under an id of its own, and the turn's calls name that copy.
 *  Slice 0 looked files up by the id a call gave, so a file handled from Chat was one no page of the library lists,
 *  and the file that arrived one the owner left alone: three statements filed from Chat made no pattern. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatToolCall, ExecutionSource } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { createArrivalFileRows } from '../arrival-file-rows.js';
import { createArrivalMeasureTask } from '../arrival-measure.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createFolderFileAttachments } from '../folder-file-attachments.js';
import type { HousekeepingContext } from '../housekeeping/registry.js';
import { createArrivalMeasureStore } from '../storage/arrival-measure-store.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createMailFactStore } from '../storage/mail-fact-store.js';
import { startWatchedFolder } from './helpers/watched-folder.js';

const at = 1_800_000_000_000;
const SAVE = 'recued-core/save-file-to-folder';
const picker = { display_name: 'Self', signature: 'self' } as never;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

const world = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrival-file-rows-'));
  const db = new Database(':memory:');
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  ensureChatSchema(db);
  const bus = createWarehouseEventBus();
  const registry = createCollectionRegistry();
  const blobs = createBlobStore(join(dir, 'cas'));
  const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
    gate: createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' }) });
  registry.register(files);
  const chat = createChatStore(db, () => new Uint8Array(32).fill(7));
  chat.createSession({ id: 'app', now: at });
  const runs = new Map<string, unknown>();
  let ts = at;
  /** The owner attaches the file and asks for it to be filed: the turn's calls name the copy the message keeps. */
  const fileFromChat = async (name: string, file_id: string, alsoRead: readonly string[] = []): Promise<string> => {
    const turn_id = `t_${name}`;
    const source: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'app', user_id: 'local-owner', turn_id };
    const base = { session_id: 'app', turn_id, target_server: 'self' as const, picker_at_send: picker,
      model_used: { provider: 'test', model_id: 'test' }, execution_source: source, source_lifecycle: 'finalized' };
    const asked = await chat.appendMessage({ ...base, id: `${turn_id}-u`, role: 'user', content: 'File this one.', ts: ++ts,
      attachments: [{ file_id, media_class: 'document' }] } as never);
    const copy = asked.attachments![0]!.file_id;
    runs.set(`run_${name}`, { commit_status: 'succeeded', recipe_id: SAVE, config_snapshot: { file_id: copy, folder: 'Statements' } });
    const call = (tool_name: string, args: Record<string, unknown>, extra: Partial<ChatToolCall> = {}): ChatToolCall =>
      ({ tool_name, args, status: 'ok', ...extra }) as ChatToolCall;
    await chat.appendMessage({ ...base, id: `${turn_id}-a`, role: 'assistant', content: 'Filed.', ts: ++ts, tool_calls: [
      ...[copy, ...alsoRead].map(file_ref => call('document.read', { file_ref })),
      call(SAVE, { file_id: copy, folder: 'Statements' }, { run_id: `run_${name}` }),
    ] } as never);
    return copy;
  };
  const attachment = async (name: string, filename: string, received_at: number, mailbox = 'work/'): Promise<string> =>
    (await files.ingest({ bytes: Buffer.from(`%PDF ${name}`), filename, mime_type: 'application/pdf',
      origin: 'mail_attachment', source_id: `${mailbox}mail:${name}:2`, now: received_at } as never)).record_id;
  const rows = createArrivalFileRows({ db, registry });
  const count = async () => {
    const task = createArrivalMeasureTask({ db, chat: { scanOwnerTurnCalls: chat.scanOwnerTurnCalls! },
      audit: { get: async id => (runs.get(id) as never) ?? null }, facts: createMailFactStore(db), mailRow: () => null,
      knownDomains: () => [], ...rows, isVaultUnlocked: () => true, log: () => {} });
    expect(await task.step({ now: () => at + 3_600_000 } as HousekeepingContext, { kind: 'time', last_seen_at: 0 }, 60_000))
      .toMatchObject({ status: 'complete' });
    return createArrivalMeasureStore(db).read()!.counts;
  };
  return { dir, db, bus, registry, blobs, files, chat, rows, fileFromChat, attachment, count };
};

describe('D-417 — a file attached to a message is the file that arrived', () => {
  it('finds the original of the copy a message keeps, and none for a file deleted since', async () => {
    const w = await world();
    const original = await w.attachment('st1', 'Statement 2026-01.pdf', 1_000);
    const copy = await w.fileFromChat('st1', original);
    // The message's copy has an id of its own: what slice 0 looked up.
    expect(copy).not.toBe(original);
    expect(w.rows.fileRow(copy)).toMatchObject({ slug: 'received', record_id: original, source_id: 'work/mail:st1:2',
      hot_fields: { filename: 'Statement 2026-01.pdf', origin: 'mail_attachment' } });
    expect(w.rows.fileRow(copy)).toEqual(w.rows.fileRow(original));
    w.files.mutateLifecycle!({ record_id: original, action: 'delete', revision: w.files.attachmentLifecycle!.preview(original).revision });
    expect(w.rows.fileRow(copy)).toBeNull();
    expect(w.rows.fileRow(`file:${'0'.repeat(32)}`)).toBeNull();
  });

  it('counts three statements filed from Chat as a pattern, one of them archived since, and the fourth as left alone', async () => {
    const w = await world();
    const ids: string[] = [];
    for (const [i, month] of ['01', '02', '03', '04'].entries()) {
      ids.push(await w.attachment(`st${String(i)}`, `Statement 2026-${month}.pdf`, 1_000 * (i + 1)));
    }
    for (const [i, id] of ids.slice(0, 3).entries()) await w.fileFromChat(`st${String(i)}`, id);
    w.files.mutateLifecycle!({ record_id: ids[1]!, action: 'archive', revision: w.files.attachmentLifecycle!.preview(ids[1]!).revision });
    const { files } = await w.count();
    expect(files.handlings.one_file).toBe(3);
    expect(files.keys).toEqual({ handled: 1, reached_three: 1 });
    expect(files.patterns.path1).toBe(1);
    expect(files.next.path1).toEqual({ matched: 0, differed: 0, left_alone: 1, unclear: 0, stopped_by_floor: 0 });
    expect(files.by_where).toEqual({ mail_attachment: { handled: 3, reached_three: 1 } });
  });

  it('counts a Gmail attachment, whose source names no mailbox, for its email when that has a fact (F2)', async () => {
    const w = await world();
    // A Gmail mailbox holding both emails; only the first has a fact.
    w.registry.register({ platform: 'mail', slug: 'home', legacyAttachmentsAmbiguous: () => false,
      get: (id: string) => (['mail:bill1', 'mail:st1'].includes(id) ? { record_id: id, hot_fields: {} } : null) } as never);
    createMailFactStore(w.db).insertFact({ fact_id: 'mfact_1', type: 'bill', template_id: null, email: { slug: 'home', record_id: 'mail:bill1' },
      email_at: 1_000, position: 0, identity_keys: [], thing_id: null, variables: { issuer: 'Acme Power' }, passes: {}, data: null, missing: [],
      refused: [], complete: true, source_hash: 'h_1', revision: 1, created_at: 1 });
    await w.fileFromChat('bill1', await w.attachment('bill1', 'Bill 2026-01.pdf', 1_000, ''));
    await w.fileFromChat('st1', await w.attachment('st1', 'Statement 2026-01.pdf', 2_000, ''));
    expect((await w.count()).files.handlings).toEqual({ one_file: 1, more_turns_same_file: 0, for_its_email: 1 });
  });

  it('counts a turn that named one file by both its ids as handling that one file', async () => {
    const w = await world();
    const original = await w.attachment('st1', 'Statement 2026-01.pdf', 1_000);
    await w.fileFromChat('st1', original, [original]);
    const counts = await w.count();
    expect(counts.files.handlings.one_file).toBe(1);
    expect(counts.handlings.several_items).toBe(0);
  });

  it('counts a watched folder\'s file brought into Chat as the folder\'s own, also once it has gone from the folder', async () => {
    const w = await world();
    const root = join(w.dir, 'Scans');
    mkdirSync(root);
    for (const month of ['01', '02', '03']) writeFileSync(join(root, `Statement 2026-${month}.pdf`), `%PDF ${month}`);
    const folder = await startWatchedFolder({ db: w.db, bus: w.bus, registry: w.registry, slug: 'scans', root });
    cleanups.push(() => folder.close());
    const imports = createFolderFileAttachments(w.db, () => ({ registry: w.registry, blobs: w.blobs }));
    const own = (month: string): string => watchedFileRecordId('scans', `Statement 2026-${month}.pdf`);
    const bring = async (month: string): Promise<string> => {
      const { selection_revision } = imports.get({ record_id: own(month) });
      return (await imports.importFile({ record_id: own(month), selection_revision, import_id: randomUUID() })).file_id;
    };
    for (const month of ['01', '02', '03']) await w.fileFromChat(month, await bring(month));
    const copy = await w.fileFromChat('again', await bring('01'));
    expect(w.rows.fileRow(copy)).toEqual(w.rows.fileRow(own('01')));
    expect(w.rows.fileRow(copy)).toMatchObject({ slug: 'scans', record_id: own('01') });

    // Moved away in the meantime: the copy still says which folder it came from.
    w.db.prepare(`DELETE FROM ${tableOf(w.db, 'scans', own('01'))} WHERE record_id = ?`).run(own('01'));
    expect(w.registry.get('file', 'scans')!.get(own('01'))).toBeNull();
    expect(w.rows.fileRow(copy)).toMatchObject({ slug: 'scans', record_id: own('01'), hot_fields: { filename: 'Statement 2026-01.pdf' } });
    const { files } = await w.count();
    // Four turns, three files: the fourth came back to the first.
    expect(files.handlings).toEqual({ one_file: 4, more_turns_same_file: 1, for_its_email: 0 });
    expect(files.by_where).toEqual({ folder: { handled: 3, reached_three: 1 } });

    // Slice 3 — the folder is no longer connected: nothing arrives in it now, so its files are no reason to offer anything.
    w.registry.unregister('file', 'scans');
    expect(w.rows.fileRow(copy)).toBeNull();
    expect(w.rows.fileRow(own('02'))).toBeNull();
    expect(w.rows.fileRows('scans', { since: 0, limit: 10 })).toEqual([]);
  });

  /** Every email the owner sends is stored as any other, with its files (its Sent copy). */
  it('⛔ slice 3 — an attachment of an email the owner sent, or is writing, did not arrive: it is no file they left alone', async () => {
    const w = await world();
    const emails = new Map<string, Record<string, unknown>>([
      ['mail:st0', { direction: 'inbound', to: ['me@owner.example'] }],
      ['mail:out', { direction: 'outbound', to: ['books@accountant.example'] }],
      ['mail:out2', { direction: 'outbound', to: ['books@accountant.example'] }],
      ['mail:draft', { direction: 'draft', to: [] }],
      ['mail:scanner', { direction: 'outbound', to: ['Me@owner.example'] }],
    ]);
    w.registry.register({ platform: 'mail', slug: 'work', accountEmail: 'me@owner.example', legacyAttachmentsAmbiguous: () => false,
      get: (id: string) => (emails.has(id) ? { record_id: id, hot_fields: emails.get(id)! } : null) } as never);
    const name = (n: number) => `Statement 2026-0${n}.pdf`;
    const came = await w.attachment('st0', name(1), 1_000);
    const out = await w.attachment('out', name(2), 2_000);
    const draft = await w.attachment('draft', name(3), 3_000, '');
    const scanner = await w.attachment('scanner', name(4), 4_000);
    // Its email is gone, or never was here: as before.
    const unknown = await w.attachment('gone', name(5), 5_000);
    expect([came, out, draft, scanner, unknown].map((id) => w.rows.fileRow(id)!.sent ?? false)).toEqual([false, true, true, false, false]);
    expect(w.rows.fileRows('received', { since: 0, limit: 10 }).map((row) => [row.record_id, row.sent ?? false]))
      .toEqual([[unknown, false], [scanner, false], [draft, true], [out, true], [came, false]]);

    // Three filed the same way, then one sent on to the accountant, and one that came and was not handled: the one left alone.
    for (const n of [6, 7, 8]) await w.fileFromChat(`st${n}`, await w.attachment(`st${n}`, name(n), 1_000 * n));
    await w.attachment('out2', name(9), 9_000);
    await w.attachment('st10', 'Statement 2026-10.pdf', 10_000);
    const { files } = await w.count();
    expect(files.patterns.path1).toBe(1);
    expect(files.next.path1).toEqual({ matched: 0, differed: 0, left_alone: 1, unclear: 0, stopped_by_floor: 0 });
  });
});

/** The table of a file collection that holds this record. */
const tableOf = (db: Database.Database, slug: string, record_id: string): string => {
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'collection_file_%'").all() as { name: string }[])
    .map(row => row.name).filter(name => /^collection_file_[0-9a-f]{10}$/u.test(name));
  const found = names.find(name => db.prepare(`SELECT 1 FROM ${name} WHERE record_id = ?`).get(record_id) !== undefined);
  if (found === undefined) throw new Error(`no table of ${slug} holds the file`);
  return found;
};
