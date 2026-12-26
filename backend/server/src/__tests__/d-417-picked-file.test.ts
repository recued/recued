/** D-417 slice 1 (F3) — a file a message carries is looked up before the turn's first round: `file.search` by its id
 *  gives its details, never its contents, as a call of the turn's own. The model knows what the file is without a
 *  call, and the scan sees which file the turn was about (`d-348-arrival-measure.test.ts`). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebChatTab } from '@recued/contracts';
import { createQuotaTracker, type LLMAdapter, type LLMConfig } from '@recued/llm';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { PICKED_FILE_READS_MAX, pickedFileNote, pickedFileReads } from '../chat-picked-mail.js';
import { buildChatTier1Handlers } from '../chat-tool-handlers.js';
import { createInboundFileCollection, type FileOrigin } from '../collections/file/inbound-file-collection.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { composeChatOrchestrator, type ComposeChatOrchestratorDeps } from '../composition/bin/wire-chat-orchestrator.js';
import type { EventBus } from '../events/bus.js';
import { featuresSearchedWithNone } from '../next-steps/searched-features.js';
import { createBlobStore } from '../storage/blob-store.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

const ref = (n: number): string => `file:${n.toString(16).padStart(32, '0')}`;

describe('file.search by file_id', () => {
  const record = (record_id: string, origin: string, source_id: string) => ({ record_id, received_at: 1_700_000_000_000,
    size_bytes: 48_213, source_id, hot_fields: { filename: 'Statement 2026-03.pdf', mime_type: 'application/pdf',
      media_class: 'document', size: 48_213, origin, scan_status: 'unscanned' } });
  const stored = new Map([
    [ref(1), record(ref(1), 'mail_attachment', 'work/mail:st3:2')],
    [ref(2), record(ref(2), 'mail_attachment', 'mail:st3:2')],
    [ref(3), record(ref(3), 'webclient_upload', 'work/mail:st3:2')],
  ]);
  const local = watchedFileRecordId('scans', 'Bank/Statement 2026-03.pdf');
  /** `mailboxes`: those holding the email `mail:st3`; `ambiguous`, one whose ids another mailbox may share. */
  const search = async (args: Record<string, unknown>, mailboxes: ReadonlyArray<{ slug: string; ambiguous?: true }> = [], mayReadMail = true) => {
    const held = mailboxes.map(({ slug, ambiguous }) => ({ platform: 'mail', slug, legacyAttachmentsAmbiguous: () => ambiguous === true,
      get: (id: string) => (id === 'mail:st3' ? { record_id: id } : null) }));
    const handlers = buildChatTier1Handlers({
      getCollectionRegistry: () => ({ list: () => held, get: (platform: string, slug: string) => (platform === 'file' && slug === 'received'
        ? { get: (id: string) => stored.get(id) ?? null, list: () => [...stored.values()] }
        : held.find(box => platform === 'mail' && box.slug === slug)) }),
      getReadGrantResolver: () => ({ resolveForSource: () => ({ isCollectionReadGranted: (name: string) => name !== 'mail' || mayReadMail }) }),
      getFileViewResolver: () => ({ searchFileViews: () => [], getFileView: (id: string) => (id === local
        ? { record_id: local, posture: 'local', filename: 'Statement 2026-03.pdf', path: 'Bank/Statement 2026-03.pdf',
          mime_type: 'application/pdf', size: 12, folder: 'Scans', event_at: 5 } : null) }),
      getContactStore: () => undefined, getAuditLog: () => undefined, getEnrichmentStore: () => undefined,
      getRecipeStore: () => ({}), getExecutorConfig: () => ({}),
    } as unknown as Parameters<typeof buildChatTier1Handlers>[0]);
    // No conversation: a lookup by id reads none.
    return await handlers['file.search']!(args, { execution_source: { channel: 'chat', actor: 'user_self' } } as never) as
      { ok: boolean; result: Record<string, unknown> };
  };

  it('gives one file\'s details exactly, and the email an attachment came with; no other filter counts', async () => {
    const { ok, result } = await search({ file_id: ref(1), query: 'nothing like it', scope: 'session', limit: 0 });
    expect(ok).toBe(true);
    expect(result.files).toEqual([{ file_id: ref(1), filename: 'Statement 2026-03.pdf', media_class: 'document',
      mime_type: 'application/pdf', size_bytes: 48_213, origin: 'mail_attachment', scan_status: 'unscanned',
      received_at: 1_700_000_000_000, email: { slug: 'work', record_id: 'mail:st3' } }]);
    // The freshness verdict of the store it read, as every read of a collection gives.
    expect(result.source_freshness).toMatchObject([{ collection_slug: 'received' }]);
    expect(result).not.toHaveProperty('scope');
  });

  it('names the email of a Gmail or Outlook attachment, whose source names no mailbox, by the mailbox that holds it', async () => {
    const { result } = await search({ file_id: ref(2) }, [{ slug: 'home' }]);
    expect((result.files as object[])[0]).toMatchObject({ email: { slug: 'home', record_id: 'mail:st3' } });
  });

  it('⛔ names no email it cannot name exactly, none for an upload, and none to a caller who may not read mail', async () => {
    const shared = [{ slug: 'work', ambiguous: true as const }, { slug: 'home', ambiguous: true as const }];
    const cases: ReadonlyArray<Parameters<typeof search>> = [[{ file_id: ref(2) }, []], [{ file_id: ref(2) }, shared],
      [{ file_id: ref(3) }, [{ slug: 'work' }]], [{ file_id: ref(1) }, [{ slug: 'work' }], false], [{ file_id: ref(2) }, [{ slug: 'home' }], false]];
    for (const [asked, mailboxes, mayReadMail] of cases) {
      const { result } = await search(asked, mailboxes, mayReadMail);
      expect((result.files as object[])[0]).toMatchObject({ ...asked, mime_type: 'application/pdf' });
      expect((result.files as object[])[0]).not.toHaveProperty('email');
    }
  });

  it('finds a watched folder\'s file, and says so when no file has the id', async () => {
    expect((await search({ file_id: local })).result.files).toMatchObject([{ file_id: local, posture: 'local', folder: 'Scans',
      origin: 'watched_folder', mime_type: 'application/pdf' }]);
    const gone = await search({ file_id: ref(99) });
    expect(gone.ok).toBe(true);
    expect(gone.result).toMatchObject({ files: [], file_not_found: ref(99) });
    expect(String(gone.result.hint)).toContain('may have been deleted');
  });

  it('is no search for files: a server with no folder connected offers none after it', () => {
    const lookup = { tool_name: 'file.search', args: { file_id: ref(1) }, result: { ok: true, result: { files: [] } } };
    expect(featuresSearchedWithNone([lookup], { conversationHoldsFiles: false })).toEqual([]);
    expect(featuresSearchedWithNone([{ ...lookup, args: {} }], { conversationHoldsFiles: false })).toEqual(['file']);
  });
});

describe('which turns look up their message\'s files', () => {
  const file = (n: number, origin = 'mail_attachment') => ({ file_id: ref(n), origin });
  const turn = { picker_target: 'self', execution_source: { channel: 'chat', actor: 'user_self' }, attached_files: [file(1)] };

  it('the owner\'s own turn, by each file\'s id: in the app, and from a messenger\'s enrolled owner', () => {
    expect(pickedFileReads(turn)).toEqual([{ file_id: ref(1) }]);
    const messenger = { ...turn, execution_source: { channel: 'messenger', actor: 'user_self' } };
    expect(pickedFileReads(messenger)).toEqual([]);
    expect(pickedFileReads({ ...messenger, messenger_owner: true })).toEqual([{ file_id: ref(1) }]);
  });

  it('⛔ not the owner\'s own upload, whose name the message carries; every other way a file came counts', () => {
    expect(pickedFileReads({ ...turn, attached_files: [file(1, 'webclient_upload')] })).toEqual([]);
    const origins: FileOrigin[] = ['messenger_media', 'reception_drop', 'watched_folder', 'tool_output', 'connection_download'];
    for (const origin of origins) expect(pickedFileReads({ ...turn, attached_files: [file(1, origin)] }), origin).toHaveLength(1);
    expect(pickedFileReads({ ...turn, attached_files: [file(1, 'webclient_upload'), file(2)] })).toEqual([{ file_id: ref(2) }]);
  });

  it('at most three; none for another picker\'s model, a retry, a continuation or held results, as for a picked email', () => {
    expect(pickedFileReads({ ...turn, attached_files: [1, 2, 3, 4].map(n => file(n)) })).toHaveLength(PICKED_FILE_READS_MAX);
    for (const other of [{ picker_target: 'peer' }, { retry_of_plan_id: 'p' }, { continuation_of_turn_id: 't' }, { held_results: [] },
      { mail_work: {} }, { execution_source: { channel: 'schedule', actor: 'system', prompt_schedule: {} } }]) {
      expect(pickedFileReads({ ...turn, ...other }), JSON.stringify(other)).toEqual([]);
    }
  });

  it('the line says how many of the message\'s files were looked up, and that details are not contents', () => {
    expect(pickedFileNote(1, 1)).toMatch(/^The file attached to this request was looked up /);
    expect(pickedFileNote(2, 2)).toMatch(/^The 2 files attached to this request were looked up /);
    expect(pickedFileNote(1, 3)).toMatch(/^One of the 3 files attached to this request was looked up /);
    expect(pickedFileNote(3, 5)).toMatch(/^3 of the 5 files attached to this request were looked up /);
    for (const [count, attached] of [[1, 1], [2, 2], [1, 3], [3, 5]] as const) {
      const line = pickedFileNote(count, attached);
      expect(line).toContain('prior_tool_calls');
      expect(line).toMatch(/not (its|their) contents\. Read the contents with document\.read only if the request needs them\.$/);
      // ⛔ "Read" would say the model holds the contents.
      expect(line).not.toMatch(/was read|were read/);
    }
  });
});

describe('the composed chat', () => {
  const world = () => {
    const dir = mkdtempSync(join(tmpdir(), 'd417-picked-file-'));
    const db = new Database(':memory:');
    cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
    const packets: string[] = [];
    const adapter: LLMAdapter = { provider: 'openai', async complete(_slot, messages) {
      packets.push(JSON.stringify(messages));
      return { text: JSON.stringify({ response: 'It is a bank statement.', events: [], tool_calls: [] }),
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } };
    } };
    const llmConfig: LLMConfig = { slot_1: { provider: 'openai', model: 'test-model', api_key: 'test-key', speed: 'fast', supports_json: true } };
    const registry = createCollectionRegistry();
    const none = () => undefined;
    const bundle = composeChatOrchestrator({
      db, keys: undefined, auditLog: undefined, serverInstanceId: 'server-test', pairedInstances: undefined,
      eventBus: { cursor: () => 0, subscribe: vi.fn(), unsubscribe: vi.fn(), emit: (event: object) => ({ ...event, cursor: 1 }),
        replay: () => [], subscriberCount: () => 0 } as unknown as EventBus,
      recipeStore: { ids: () => [], get: () => null, getStored: () => null, listStored: () => [] } as never,
      llmConfig, getLlmConfig: () => llmConfig, llmQuota: createQuotaTracker(), llmAdapterRegistry: () => adapter,
      emptyTabProbe: async () => new Set<WebChatTab>(), getContactStore: none, getCollectionRegistry: () => registry,
      getEnrichmentStore: none, getConnectionStore: none, getExecutorConfig: none, getExecuteDeps: none, getScheduleDeps: none,
    } as unknown as ComposeChatOrchestratorDeps);
    cleanups.push(() => bundle.orchestrator.turnQueue?.close());
    const files = createInboundFileCollection({ db, blobs: createBlobStore(join(dir, 'cas')), slug: 'received', bus: createWarehouseEventBus(),
      gate: createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' }) });
    registry.register(files);
    bundle.chatStore.setDefaultModelSourceId('slot_1', 1);
    bundle.chatStore.setRollingBriefEnabled(false);
    bundle.chatStore.createSession({ id: 's', now: 1 });
    const store = async (filename: string, origin: FileOrigin, source_id: string): Promise<string> => (await files.ingest({
      bytes: Buffer.from(`%PDF ${filename}`), filename, mime_type: 'application/pdf', origin, source_id })).record_id;
    const ask = async (attached: readonly string[]) => {
      packets.length = 0;
      await bundle.orchestrator.runTurn({ session_id: 's', message: 'What is this?', picker_state: { current: 'self' },
        attachments: attached.map(file_id => ({ file_id, media_class: 'document' as const })) });
      const messages = await bundle.chatStore.listMessages('s');
      return { packet: packets[0]!, user: messages.filter(row => row.role === 'user').at(-1)!,
        answer: messages.filter(row => row.role === 'assistant').at(-1)! };
    };
    return { store, ask };
  };

  it('looks up the file a message carries, by the copy it keeps, before the model\'s first round', async () => {
    const w = world();
    const { packet, user, answer } = await w.ask([await w.store('Statement 2026-03.pdf', 'mail_attachment', 'work/mail:st3:2')]);
    const copy = user.attachments![0]!.file_id;
    // A call of the turn's own, on the answer, naming the copy the message keeps.
    expect(answer.tool_calls).toMatchObject([{ tool_name: 'file.search', args: { file_id: copy }, status: 'ok' }]);
    // The first round holds the line and the file's details.
    expect(packet).toContain(pickedFileNote(1, 1).slice(0, 60));
    for (const detail of ['mail_attachment', 'application/pdf', 'mail:st3']) expect(packet, detail).toContain(detail);
  });

  it('⛔ puts nothing in front of a turn whose file the owner uploaded with it', async () => {
    const w = world();
    const { packet, answer } = await w.ask([await w.store('notes.pdf', 'webclient_upload', 'up-1')]);
    expect(answer.tool_calls ?? []).toEqual([]);
    // The message still names it, as before.
    expect(packet).toContain('files attached to this message: notes.pdf');
    expect(packet).not.toContain('looked up for it');
  });

  it('counts every file of the message in the line, also the ones it did not look up', async () => {
    const w = world();
    const { packet, answer } = await w.ask([await w.store('notes.pdf', 'webclient_upload', 'up-1'),
      await w.store('Statement 2026-03.pdf', 'mail_attachment', 'work/mail:st3:2')]);
    expect(answer.tool_calls).toHaveLength(1);
    expect(packet).toContain(pickedFileNote(1, 2).slice(0, 60));
  });
});
