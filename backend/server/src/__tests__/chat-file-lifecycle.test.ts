import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { encodeUploadChunkFrame, FILE_DOWNLOAD_LINK_LIFETIMES, MCP_RESERVED_RPC_PREFIXES, RpcError, type ChatMessageAttachment, type FileLifecycleMutation, type FileOlderVersionScope, type FileVersionUpdateTarget } from '@recued/contracts';
import { createChatStore, encodeChatContentForStorage, ensureChatSchema } from '../storage/chat-store.js';
import { createChatTurnQueueStore, type QueuedChatCommand } from '../storage/chat-turn-queue-store.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createEncryptedBlobStore } from '../storage/blob-store.js';
import { listCollectionReferencedBlobHashes } from '../storage/collection-blob-refs.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { makeFileReadRpcHandlers } from '../file-read-rpc-handler.js';
import { handleCollectionDeleteRecord } from '../collections/collection-handler.js';
import { registerPreapprovalInvalidator } from '../storage/preapproval-lifecycle.js';
import { createMessengerAttachmentSource } from '../chat-messenger-attachments.js';
import { createWebclientUploadService } from '../upload/webclient-upload-service.js';
import { makeChatHandlers } from '../chat-handler.js';
import { buildChatTail, type ChatOrchestrator } from '../chat-orchestrator.js';
import { sourceCitation } from '../chat-source-citations.js';
import { createFileDownloadLinks } from '../file-download-links.js';
import { computeBearerHmac } from '../ports/reception/server-secret-pepper.js';
import type { ReceptionRecipientMailer } from '../reception-recipient-verification.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createNoteFiles, createProjectFiles } from '../work-entity-files.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createFileUsage, downloadLinkFileUses, linkFileUses } from '../storage/file-usage.js';
import type { WsClient } from '../ws-server.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close(); });
const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'file-lifecycle' };
const worker = { id: 'worker', pid: process.pid, started_at: Date.now() - Math.round(process.uptime() * 1000) };
const fixture = (path?: string, directory?: string) => {
  const dir = directory ?? mkdtempSync(join(tmpdir(), 'file-lifecycle-'));
  if (!directory) cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Database(path ?? ':memory:'); ensureChatSchema(db);
  cleanups.push(() => { if (db.open) db.close(); });
  const key = () => new Uint8Array(32).fill(31);
  const blobs = createEncryptedBlobStore(join(dir, 'cas'), key);
  const bus = createWarehouseEventBus(); cleanups.push(() => bus.dispose());
  const files = createInboundFileCollection({ db, blobs, slug: 'received', bus,
    gate: createStorageGate({ quota: 100_000_000, reservePct: 10, surface: 'collection:file:received' }) });
  const store = createChatStore(db, key); if (!store.getSession('s')) store.createSession({ id: 's', title: 'A conversation' });
  const queue = createChatTurnQueueStore(db, key);
  const lifecycle = files.attachmentLifecycle!;
  const registry = createCollectionRegistry(); registry.register(files);
  const changes = vi.fn();
  const handlers = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry, blobs }), changed: changes })!.handlers;
  const ingest = (text = 'original bytes', filename = 'Original.txt') => files.ingest({ bytes: Buffer.from(text), filename,
    mime_type: 'text/plain', origin: 'webclient_upload', source_id: 'same-upload', scan_status: 'clean' });
  const command = (file_id: string, message = 'Read this file', session_id = 's'): QueuedChatCommand => ({ family: 'chat', session_id, message,
    input: { session_id, message, picker_state: { current: 'self' }, attachments: [{ file_id, media_class: 'document' }] } });
  const append = (id: string, attachments: ChatMessageAttachment[], session_id = 's', turn_id?: string, ts?: number) => store.appendMessage({ id, session_id,
    role: 'user', content: 'Original immutable message', attachments, target_server: 'self',
    picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' },
    ...(turn_id ? { turn_id } : {}), ...(ts !== undefined ? { ts } : {}) });
  const mutate = (id: string, action: FileLifecycleMutation['action']) => files.mutateLifecycle!({ record_id: id, action, revision: lifecycle.preview(id).revision });
  return { db, dir, key, store, blobs, files, bus, lifecycle, queue, handlers, registry, ingest, command, append, mutate, changes };
};
const client = { instance_id: 'paired' } as WsClient;

const publicDownloads = async (f: ReturnType<typeof fixture>, notes?: Parameters<typeof createFileDownloadLinks>[0]['notes'],
  recipientMailer?: ReceptionRecipientMailer) => {
  ensureReceptionSchema(f.db);
  const store = createPublicEndpointRegistryStore(f.db);
  const rateLimiter = createReceptionRateLimiter({ db: f.db });
  const cache = createReceptionRegistryCache();
  let time = Date.now();
  let base: string | undefined;
  const now = () => time;
  const getPepper = () => Buffer.alloc(32, 4);
  const activities = new Map<string, string>();
  const links = createFileDownloadLinks({
    db: f.db, blobs: f.blobs, getFiles: () => f.lifecycle, getPepper, now, notes, recipientMailer,
    auditLog: { logActivity: async entry => { activities.set(entry.activity_id, entry.action); } },
    getShareBaseUrl: () => {
      if (!base) throw new RpcError('not_configured', 'Set a public Reception URL.', 503);
      return base;
    },
  });
  const handle = createReceptionPortHandler({
    fileDownloadLinks: links, now, getPepper,
    getStore: () => store, getCache: () => cache, getRateLimiter: () => rateLimiter,
  });
  const server = createServer((req, res) => {
    void handle(req, res).catch(error => res.destroy(error instanceof Error ? error : undefined));
  });
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test listener');
  const origin = `http://127.0.0.1:${address.port}`;
  const handlers = makeFileReadRpcHandlers({ downloadLinks: links,
    getFileReadDeps: () => ({ registry: f.registry, blobs: f.blobs }),
  })!.handlers;
  return {
    handlers,
    links,
    server,
    now,
    configure: () => { base = origin; },
    advance: (ms: number) => { time += ms; },
    activities,
    revokeAll: links.revokeAll,
  };
};

const noDownloads = { completed_count: 0, last_completed_at: null };

describe('saved file versions', () => {
  const stage = async (f: ReturnType<typeof fixture>, id: string, mode: FileVersionUpdateTarget['mode'], name: string, body: string) => {
    const service = createWebclientUploadService({ db: f.db, blobs: f.blobs, uploadsRoot: join(f.dir, 'uploads'), inboundFileCollection: f.files });
    const bytes = Buffer.from(body);
    const created = await service.create({ scope_key: 'owner', filename: name, declared_size: bytes.length, mime_reported: 'text/plain',
      file_update: { record_id: id, revision: f.lifecycle.preview(id).version_history!.revision, mode } });
    if (created.status !== 'created') throw new Error('Upload was not created.');
    const frame = encodeUploadChunkFrame({ req_id: '1', upload_id: created.upload_id, offset: 0 }, bytes);
    expect(await service.handleChunkFrame('owner', frame)).toMatchObject({ type: 'upload_ack', ok: true, complete: true });
    return (scope_key = 'owner') => service.finalize({ upload_id: created.upload_id, scope_key });
  };
  const deleteOlder = async (f: ReturnType<typeof fixture>, id: string, delete_scope: FileOlderVersionScope) => {
    const review = await f.handlers['data.file.usage']({ record_id: id, delete_scope }, client);
    return f.handlers['data.file.mutate']({ record_id: id, action: 'delete', revision: review.revision, delete_scope }, client);
  };

  // 2026-12-25 — a photo cleaned for a customer has the owner's own file name; only the list can tell them apart.
  it('⛔ the list says which files Recued made', async () => {
    const f = fixture();
    const yours = await f.ingest('with the place', 'IMG_0412.jpg');
    const cleaned = await f.files.ingest({ bytes: Buffer.from('without'), filename: 'IMG_0412.jpg', mime_type: 'text/plain', origin: 'tool_output',
      source_id: 'run:keep', scan_status: 'clean' });
    const { files } = f.lifecycle.listSelections({});
    expect(Object.fromEntries(files.map((file) => [file.file_id, [file.filename, file.made_here]]))).toEqual({
      [yours.record_id]: ['IMG_0412.jpg', undefined], [cleaned.record_id]: ['IMG_0412.jpg', true] });
    expect(await f.handlers['data.file.attachments.preview']!({ record_id: cleaned.record_id }, client as never)).toMatchObject({ origin: { label: 'Made by Recued' } });
  });

  it('retains project attachments independently and rechecks exact-version usage before deletion', async () => {
    const f = fixture();
    ensureWorkEntitySchema(f.db);
    const work = createWorkEntityStore(f.db);
    const annotations = createAnnotationStore({ db: f.db, blobs: f.blobs });
    const projectFiles = createProjectFiles({ db: f.db, store: work, links: annotations, files: f.lifecycle })!;
    work.registerSource({ id: 'recued.project', top_tier_kind: 'project', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    const create = (id: string, now: number) => {
      const project = work.writeProject({ id, source_id: 'recued.project', title: id }, now);
      return { project_id: project.id, project_created_at: project.created_at };
    };
    const first = create('first-project', 1000);
    const second = create('second-project', 1001);
    const { record_id } = await f.ingest('signed scope', 'Signed scope.txt');
    const selected = f.lifecycle.selection(record_id);
    const request = { ...first, file_id: selected.file_id, selection_revision: selected.selection_revision };
    const attached = projectFiles.attach(request);
    expect(projectFiles.attach(request)).toEqual(attached);
    const version = attached.file!;
    expect(version.record_id).not.toBe(record_id);
    const replace = await stage(f, record_id, 'replace_current', 'Revised terms.txt', 'new terms');
    expect(await replace()).toMatchObject({ status: 'finalized', record_id });
    expect(() => projectFiles.attach(request)).toThrow('The file changed');
    expect((await f.files.readBytes(version.record_id)).bytes.toString()).toBe('signed scope');

    const delete_scope = { kind: 'version', version_id: version.record_id } as const;
    const review = f.lifecycle.preview(record_id, delete_scope);
    expect(review.project_attachment_count).toBe(1);
    const retained = projectFiles.attach({ ...second, file_id: version.record_id, selection_revision: version.selection_revision });
    await expect(f.handlers['data.file.mutate']({ record_id, action: 'delete', revision: review.revision, delete_scope }, client))
      .rejects.toThrow('File usage changed');
    expect(projectFiles.detach({ ...second, link_id: attached.link_id })).toEqual({ removed: false });
    expect(projectFiles.detach({ ...first, link_id: attached.link_id })).toEqual({ removed: true });
    expect(projectFiles.list(second).attachments).toEqual([retained]);
    expect((await f.files.readBytes(version.record_id)).bytes.toString()).toBe('signed scope');

    work.deleteProject(second.project_id);
    expect(await annotations.outboundLinks('project', second.project_id)).toEqual([]);
    expect(f.lifecycle.getVersion(version.record_id)).toBeNull();
    create(second.project_id, 2000);
    expect(() => projectFiles.list(second)).toThrow('This project is no longer available');
    expect((await f.files.readBytes(record_id)).bytes.toString()).toBe('new terms');
  });

  it('names notes that retain each exact file version and releases their attachment when detached', async () => {
    const f = fixture();
    ensureWorkEntitySchema(f.db);
    const work = createWorkEntityStore(f.db);
    const links = createAnnotationStore({ db: f.db, blobs: f.blobs });
    const noteFiles = createNoteFiles({ db: f.db, store: work, links, files: f.lifecycle })!;
    const fileUsage = createFileUsage({ sources: [linkFileUses({ db: f.db })], rootId: f.lifecycle.rootId });
    const { handlers } = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry: f.registry, blobs: f.blobs }), fileUsage })!;
    work.registerSource({ id: 'recued.note', top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    const create = (id: string, title: string, now: number) => {
      const note = work.writeNote({ id, source_id: 'recued.note', title, body: 'Visit notes.' }, now);
      return { note_id: note.id, note_created_at: note.created_at };
    };
    const first = create('visit-1', 'First visit', 1000);
    const second = create('visit-2', 'Second visit', 1001);
    const { record_id } = await f.ingest('signed original', 'Inspection.txt');
    const selected = f.lifecycle.selection(record_id);
    const request = { ...first, file_id: record_id, selection_revision: selected.selection_revision };
    const attached = noteFiles.attach(request);
    expect(noteFiles.attach(request)).toEqual(attached);
    expect(await handlers['data.file.usage']({ record_id }, client)).toMatchObject({
      note_attachment_count: 1, held_by: [{ kind: 'note_attachment', note_id: first.note_id, label: 'Note "First visit"' }],
    });
    expect(await fileUsage.usedFileIds()).toEqual(new Set([record_id]));

    const replace = await stage(f, record_id, 'replace_current', 'Revised inspection.txt', 'revised');
    expect(await replace()).toMatchObject({ status: 'finalized', record_id });
    expect(() => noteFiles.attach(request)).toThrow('The file changed');
    const version = attached.file!;
    expect((await f.files.readBytes(version.record_id)).bytes.toString()).toBe('signed original');
    const current = f.lifecycle.selection(record_id);
    noteFiles.attach({ ...second, file_id: current.file_id, selection_revision: current.selection_revision });
    const scope = { kind: 'version', version_id: version.record_id } as const;
    const review = await handlers['data.file.usage']({ record_id, delete_scope: scope }, client);
    expect(review.held_by?.map(use => use.note_id)).toEqual([first.note_id]);
    noteFiles.attach({ ...second, file_id: version.record_id, selection_revision: version.selection_revision });
    await expect(handlers['data.file.mutate']({
      record_id, action: 'delete', revision: review.revision, delete_scope: scope,
    }, client)).rejects.toThrow('File usage changed');
    expect(noteFiles.detach({ ...second, link_id: attached.link_id })).toEqual({ removed: false });
    expect(noteFiles.detach({ ...first, link_id: attached.link_id })).toEqual({ removed: true });
    expect(noteFiles.list(first).attachments).toEqual([]);

    work.deleteNote(second.note_id, { tombstone: true });
    expect(f.lifecycle.preview(record_id, scope).held_by).toEqual([{ kind: 'note_attachment', label: 'Deleted note "Second visit"' }]);
    expect((await f.files.readBytes(version.record_id)).bytes.toString()).toBe('signed original');
    await deleteOlder(f, record_id, scope);
    expect(f.lifecycle.getVersion(version.record_id)).toBeNull();
    work.deleteNote(second.note_id);
    expect(await links.outboundLinks('note', second.note_id)).toEqual([]);
    expect(f.lifecycle.preview(record_id).note_attachment_count).toBeUndefined();
    create(second.note_id, 'New note', 2000);
    expect(() => noteFiles.list(second)).toThrow('This note is no longer available');
    expect(noteFiles.list({ note_id: second.note_id, note_created_at: 2000 }).attachments).toEqual([]);
    expect((await f.files.readBytes(record_id)).bytes.toString()).toBe('revised');
  });

  const noteAppendFixture = () => {
    const f = fixture();
    const now = () => 1000;
    ensureWorkEntitySchema(f.db);
    const store = createWorkEntityStore(f.db);
    const source_id = 'recued.note';
    store.registerSource({ id: source_id, top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Notes', write_capable: true });
    const makeNote = (id: string, title: string, body: string) => {
      const note = store.writeNote({ id, source_id, title, body }, now());
      return { note_id: note.id, note_created_at: note.created_at };
    };
    const source = makeNote('shift-notes', 'Shift notes', 'Check the signed handover.');
    const destination = makeNote('handover', 'Handover', 'Next shift.');
    const links = createAnnotationStore({ db: f.db, blobs: f.blobs });
    const noteFiles = createNoteFiles({ db: f.db, store, links, files: f.lifecycle })!;
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver, bus: f.bus, now });
    const written = vi.spyOn(dispatchers, 'ownerNoteWritten');
    const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, noteFiles, now })!.handlers;
    const owner = { ...client, client_kind: 'webclient' } as WsClient;
    const attach = (address: typeof source, file_id: string) => noteFiles.attach({
      ...address, file_id, selection_revision: f.lifecycle.selection(file_id).selection_revision,
    });
    const ingestNoteFile = (text: string, filename: string) => f.files.ingest({ bytes: Buffer.from(text), filename, mime_type: 'text/plain',
      origin: 'webclient_upload', source_id: filename, scan_status: 'clean' });
    return { ...f, ingestNoteFile, work: store, noteFiles, links, written, source, destination, attach, now, resolver, dispatchers, owner,
      review: () => handlers['work_entity.note.append.review']({ source, destination }, owner),
      request: (review_id: string, attachment_link_ids: string[]) =>
        ({ source, destination, review_id, attachment_link_ids, request_id: randomUUID() }),
      apply: (input: Parameters<typeof handlers['work_entity.note.append.apply']>[0]) => handlers['work_entity.note.append.apply'](input, owner),
    };
  };

  it('serves the reviewed note and its selected attachment version, then revokes both URLs', async () => {
    const f = noteAppendFixture();
    const publication = await publicDownloads(f, { read: f.work.readNote, listFiles: f.noteFiles.list });
    publication.configure();
    const rpc = makeWorkEntityCrudHandlers({ store: f.work, resolver: f.resolver, dispatchers: f.dispatchers,
      noteShares: publication.links })!.handlers;

    await expect(rpc['work_entity.note.share.review'](f.source, { ...f.owner, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    const signed = (await f.ingestNoteFile('Signed scope v1', 'Scope & terms.txt')).record_id;
    const attached = f.attach(f.source, signed);
    f.attach(f.source, (await f.ingestNoteFile('Internal notes', 'Internal notes.txt')).record_id);
    const revised = await stage(f, signed, 'replace_current', 'New scope.txt', 'Signed scope v2');
    await revised();

    const before = await rpc['work_entity.note.share.review'](f.source, f.owner);
    expect(before.attachments).toContainEqual(expect.objectContaining({ link_id: attached.link_id,
      filename: 'Scope & terms.txt', available: true }));
    const changedBody = 'Reviewed scope.\n\nUse the <approved> terms.';
    f.work.writeNote({ ...f.work.readNote(f.source.note_id)!, body: changedBody }, 2000);
    const request = { ...f.source, request_id: randomUUID(), expected_revision: before.revision,
      attachment_ids: [attached.link_id], lifetime: 'day' as const };
    await expect(rpc['work_entity.note.share.create'](request, f.owner)).rejects.toMatchObject({ code: 'resource_changed' });
    const latest = await rpc['work_entity.note.share.review'](f.source, f.owner);
    expect(latest.active_links).toEqual([]);
    await expect(rpc['work_entity.note.share.create']({ ...request, expected_revision: latest.revision,
      attachment_ids: ['a file outside the reviewed note'] }, f.owner)).rejects.toMatchObject({ code: 'bad_request' });
    const save = { ...request, expected_revision: latest.revision };
    const created = await rpc['work_entity.note.share.create'](save, f.owner);
    expect(await rpc['work_entity.note.share.create'](save, f.owner)).toEqual(created);
    const compare = rpc['work_entity.note.share.review'];
    const compare_link_id = created.link.link_id;
    const list = publication.handlers['data.file.download_links.list_active'];
    await expect(list({ include_notes: true }, { ...f.owner, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(compare({ ...f.destination, compare_link_id }, f.owner)).rejects.toMatchObject({ code: 'not_found' });
    expect((await compare({ ...f.source, compare_link_id }, f.owner)).comparison?.files).toMatchObject([
      { filename: 'Scope & terms.txt', attachment: 'same', version_status: 'older', library_filename: 'New scope.txt' },
    ]);

    f.work.writeNote({ ...f.work.readNote(f.source.note_id)!, title: 'Private revision', body: 'Changed after sharing.' }, 3000);
    f.noteFiles.detach({ ...f.source, link_id: attached.link_id });
    expect(await list({ include_notes: true, include_sets: true }, f.owner)).toEqual({ links: [],
      notes: [{ ...f.source, ...created.link, text_status: 'changed', file_count: 1, files_to_review: 1 }] });
    const reviewed = await compare({ ...f.source, compare_link_id }, f.owner);
    expect(reviewed.body).toBe('Changed after sharing.');
    expect(reviewed.comparison).toMatchObject({ link: created.link, body: changedBody,
      files: [{ filename: 'Scope & terms.txt', attachment: 'detached', version_status: 'older',
        older_version: { record_id: signed, version_key: f.lifecycle.preview(signed).version_history!.older[0]!.version_key } }] });
    const page = await fetch(created.share_url);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('no-store');
    const html = await page.text();
    expect(html).toContain('Shift notes');
    expect(html).toContain('Use the &lt;approved&gt; terms.');
    expect(html).toContain('Scope &amp; terms.txt');
    expect(html).not.toMatch(/Changed after sharing|Private revision|Internal notes|New scope/);
    const downloads = [...html.matchAll(/href="(\/reception\/download\/set\/[^"]+)"/gu)];
    expect(downloads).toHaveLength(1);
    const fileLink = new URL(downloads[0]![1]!, created.share_url);
    expect(await (await fetch(fileLink)).text()).toBe('Signed scope v1');
    expect((await publication.links.listActive({ include_sets: true })).sets).toBeUndefined();
    const currentFile = f.lifecycle.selection(signed);
    await expect(publication.links.replaceSetVersion({ link_id: created.link.link_id, file_index: 0, expected_revision: '',
      request_id: randomUUID(), record_id: signed, version_id: currentFile.file_id, selection_revision: currentFile.selection_revision }))
      .rejects.toMatchObject({ code: 'not_found' });

    const revoke = { ...f.source, link_id: created.link.link_id };
    await expect(rpc['work_entity.note.share.revoke']({ ...f.destination, link_id: revoke.link_id }, f.owner))
      .rejects.toMatchObject({ code: 'not_found' });
    await rpc['work_entity.note.share.revoke'](revoke, f.owner);
    await rpc['work_entity.note.share.revoke'](revoke, f.owner);
    expect((await fetch(created.share_url)).status).toBe(404);
    expect((await fetch(fileLink)).status).toBe(404);
    expect((await rpc['work_entity.note.share.review'](f.source, f.owner)).active_links).toEqual([]);
    await expect(compare({ ...f.source, compare_link_id }, f.owner)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('pages note copies together with file grants and excludes unshared attachments, expired copies and revoked copies', async () => {
    const f = noteAppendFixture();
    const { links, handlers, configure, advance } = await publicDownloads(f, { read: f.work.readNote, listFiles: f.noteFiles.list });
    configure();
    const record_id = (await f.ingestNoteFile('Private', 'Internal notes.txt')).record_id;
    f.attach(f.source, record_id);
    const expected_revision = links.reviewNote(f.source).revision;
    const share = (lifetime: 'hour' | 'week') => links.shareNote({ ...f.source, expected_revision,
      request_id: randomUUID(), attachment_ids: [], lifetime });
    const first = await share('hour');
    const last = await share('week');
    const file = await links.create({ request_id: randomUUID(), record_id, version_id: record_id,
      selection_revision: f.lifecycle.selection(record_id).selection_revision, lifetime: 'day' });
    const list = handlers['data.file.download_links.list_active'];
    const options = { include_sets: true, include_notes: true, limit: 1 } as const;
    const a = await list(options, f.owner);
    expect(a.notes).toEqual([{ ...f.source, ...first.link, text_status: 'same', file_count: 0, files_to_review: 0 }]);
    const b = await list({ ...options, cursor: a.next_cursor! }, f.owner);
    expect(b.links.map(row => row.link_id)).toEqual([file.link.link_id]);
    const c = await list({ ...options, cursor: b.next_cursor! }, f.owner);
    expect(c.notes?.map(row => row.link_id)).toEqual([last.link.link_id]);
    expect(c.next_cursor).toBeUndefined();
    advance(FILE_DOWNLOAD_LINK_LIFETIMES.hour);
    expect(() => links.reviewNote({ ...f.source, compare_link_id: first.link.link_id })).toThrow(/expired/);
    await links.revokeNote({ ...f.source, link_id: last.link.link_id });
    expect((await list({ include_notes: true }, f.owner)).notes).toEqual([]);
  });

  it('supports text-only note links and removes their copies when the original is trashed', async () => {
    const f = noteAppendFixture();
    const publication = await publicDownloads(f, { read: f.work.readNote, listFiles: f.noteFiles.list });
    publication.configure();
    const review = publication.links.reviewNote(f.source);
    const { share_url, link } = await publication.links.shareNote({ ...f.source, request_id: randomUUID(),
      expected_revision: review.revision, attachment_ids: [], lifetime: 'hour' });
    expect(await (await fetch(share_url)).text()).toContain('Check the signed handover.');
    expect(publication.links.reviewNote(f.source).active_links).toEqual([link]);
    f.work.deleteNote(f.source.note_id, { tombstone: true, now: f.now() + 1 });
    expect((await fetch(share_url)).status).toBe(404);
    expect(publication.links.sharedNote(link.link_id)).toBeUndefined();
  });

  it('refreshes a note restore after its pins change and preserves current pins when a saved file was deleted', async () => {
    const f = noteAppendFixture();
    const { record_id } = await f.ingestNoteFile('signed handover bytes', 'Signed handover.txt');
    const original = f.attach(f.destination, record_id);
    const note = f.work.readNote(f.destination.note_id)!;
    f.work.writeNote({ ...note, body: 'Revised handover.' }, f.now());
    const { version } = f.work.listNoteVersions(note.id).versions[0]!;
    const request = { id: note.id, version, restore_attachments: true as const };
    await (await stage(f, record_id, 'add_version', 'Revised handover.txt', 'revised bytes'))();
    f.noteFiles.detach({ ...f.destination, link_id: original.link_id });
    const review = f.work.previewNoteVersion(note.id, version);
    expect(review.attachment_changes).toMatchObject([{ filename: 'Signed handover.txt', state: 'add' }]);

    const current = f.attach(f.destination, record_id);
    expect(() => f.work.restoreNoteVersion({ ...request, expected_revision: review.expected_revision })).toThrow('This note changed.');
    expect(f.work.readNote(note.id)?.body).toBe('Revised handover.');
    expect(f.noteFiles.list(f.destination).attachments).toEqual([current]);

    await deleteOlder(f, record_id, { kind: 'older' });
    const afterDeletion = f.work.previewNoteVersion(note.id, version);
    expect(afterDeletion.attachment_changes).toMatchObject([
      { filename: 'Signed handover.txt', state: 'unavailable' }, { filename: 'Revised handover.txt', state: 'remove' },
    ]);
    expect(() => f.work.restoreNoteVersion({ ...request, expected_revision: afterDeletion.expected_revision })).toThrow('unavailable');
    expect(f.work.readNote(note.id)?.body).toBe('Revised handover.');

    const restored = f.work.restoreNoteVersion({ id: note.id, version, expected_revision: afterDeletion.expected_revision });
    expect(restored.note.body).toBe('Next shift.');
    expect(f.noteFiles.list(f.destination).attachments).toEqual([current]);
  });

  it('appends a source backlink and selected pinned file versions once even after a lost reply', async () => {
    const f = noteAppendFixture();
    const { record_id } = await f.ingestNoteFile('signed handover bytes', 'Signed handover.txt');
    const original = f.attach(f.source, record_id);
    const omitted = f.attach(f.source, (await f.ingestNoteFile('private working notes', 'Working notes.txt')).record_id);
    const existingFile = (await f.ingestNoteFile('shift schedule', 'Schedule.txt')).record_id;
    const existing = f.attach(f.destination, existingFile);
    const reused = f.attach(f.source, existingFile);
    const missing = f.links.linkSync!({
      from_collection: 'note', from_id: f.source.note_id, to_collection: 'file', to_id: 'file:' + 'a'.repeat(32),
      role: 'attachment', authored_by_recipe_id: 'recued/note-file', origin_actor: 'user_self', origin_surface: 'client_rpc',
    });
    await (await stage(f, record_id, 'replace_current', 'Revised handover.txt', 'later revision'))();

    const review = await f.review();
    expect(review.section).toBe('## From Shift notes\n\n[Open source note](#data/note/shift-notes)\n\nCheck the signed handover.');
    expect(review.attachments).toEqual(expect.arrayContaining([
      expect.objectContaining({ link_id: original.link_id, filename: 'Signed handover.txt', state: 'available' }),
      expect.objectContaining({ link_id: reused.link_id, state: 'already_attached' }),
      expect.objectContaining({ link_id: omitted.link_id, state: 'available' }),
      expect.objectContaining({ link_id: missing._id, state: 'unavailable' }),
    ]));
    const input = f.request(review.review_id, [original.link_id, reused.link_id]);
    const result = await f.apply(input);
    expect(result).toEqual({ note_id: f.destination.note_id, request_id: input.request_id });
    const appended = 'Next shift.\n\n' + review.section;
    expect(f.work.readNote(f.destination.note_id)?.body).toBe(appended);
    expect(f.work.readNote(f.source.note_id)?.body).toBe('Check the signed handover.');
    const destinationFiles = f.noteFiles.list(f.destination).attachments;
    expect(destinationFiles).toHaveLength(2);
    expect(destinationFiles).toContainEqual(existing);
    const copied = destinationFiles.find(file => file.link_id !== existing.link_id)!;
    expect(copied.file).toEqual(original.file);
    expect((await f.files.readBytes(copied.file!.record_id)).bytes.toString()).toBe('signed handover bytes');

    f.work.deleteNote(f.source.note_id);
    expect(await f.apply(input)).toEqual(result);
    await expect(f.apply({ ...input, attachment_link_ids: [] })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(f.noteFiles.list(f.destination).attachments).toEqual(destinationFiles);
    expect(f.work.readNote(f.destination.note_id)?.body).toBe(appended);
    expect(f.written).toHaveBeenCalledTimes(1);
  });

  it('requires a fresh review of both notes and their attachments and rolls back a partial append', async () => {
    const f = noteAppendFixture();
    const firstId = (await f.ingestNoteFile('first attachment', 'First.txt')).record_id;
    const secondId = (await f.ingestNoteFile('second attachment', 'Second.txt')).record_id;
    const first = f.attach(f.source, firstId);
    let review = await f.review();
    const rejectStale = () => expect(f.apply(f.request(review.review_id, [first.link_id]))).rejects.toMatchObject({ code: 'resource_changed' });
    f.work.writeNote({ ...f.work.readNote(f.source.note_id)!, body: 'A later handover.' }, f.now());
    await rejectStale();
    review = await f.review();
    f.work.writeNote({ ...f.work.readNote(f.destination.note_id)!, body: 'Updated shift.' }, f.now());
    await rejectStale();
    review = await f.review();
    const second = f.attach(f.source, secondId);
    await rejectStale();
    review = await f.review();
    const previouslyAttached = f.attach(f.destination, (await f.ingestNoteFile('destination file', 'Destination.txt')).record_id);
    await rejectStale();
    expect(f.work.readNote(f.destination.note_id)?.body).toBe('Updated shift.');

    review = await f.review();
    const input = f.request(review.review_id, [first.link_id, second.link_id]);
    const beforeVersions = f.work.listNoteVersions(f.destination.note_id);
    f.db.exec(`CREATE TRIGGER stop_note_append BEFORE INSERT ON file_attachment_bindings
      WHEN NEW.kind = 'note_file' AND (SELECT COUNT(*) FROM file_attachment_bindings WHERE kind = 'note_file') = 4
      BEGIN SELECT RAISE(ABORT, 'second file binding failed'); END`);
    await expect(f.apply(input)).rejects.toThrow('second file binding failed');
    expect(f.work.readNote(f.destination.note_id)?.body).toBe('Updated shift.');
    expect(f.work.listNoteVersions(f.destination.note_id)).toEqual(beforeVersions);
    expect(f.noteFiles.list(f.destination).attachments).toEqual([previouslyAttached]);
    expect(f.written).not.toHaveBeenCalled();

    f.db.exec('DROP TRIGGER stop_note_append');
    await f.apply(input);
    expect(f.work.readNote(f.destination.note_id)?.body).toBe('Updated shift.\n\n' + review.section);
    expect(f.noteFiles.list(f.destination).attachments).toHaveLength(3);
    expect(f.written).toHaveBeenCalledTimes(1);
  });

  it('shares one version anonymously and stops serving it on expiry, revocation or deletion', async () => {
    const f = fixture();
    const publishing = await publicDownloads(f);
    const create = publishing.handlers['data.file.download_links.create'];
    const list = publishing.handlers['data.file.download_links.list'];
    const revoke = publishing.handlers['data.file.download_links.revoke'];
    const { record_id } = await f.ingest('approved price sheet', 'Tarifs été.txt');
    const selected = f.lifecycle.selection(record_id);
    const input = {
      record_id, version_id: selected.file_id, selection_revision: selected.selection_revision,
      request_id: randomUUID(), lifetime: 'week' as const,
    };
    await expect(create(input, { ...client, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(create(input, client)).rejects.toMatchObject({ code: 'not_configured' });
    expect(await list({ record_id }, client)).toEqual([]);
    publishing.configure();
    const original = await create(input, client);
    f.db.exec(`ALTER TABLE reception_file_download_link DROP COLUMN completed_count;
      ALTER TABLE reception_file_download_link DROP COLUMN last_completed_at;`);
    ensureReceptionSchema(f.db);

    const upload = await stage(f, record_id, 'add_version', 'Price sheet updated.txt', 'new prices');
    expect(await upload()).toMatchObject({ status: 'finalized' });
    await expect(create({ ...input, request_id: randomUUID() }, client)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(await create(input, client)).toEqual(original);
    expect(await list({ record_id }, client)).toEqual([{ ...original.link, download_activity: noDownloads }]);
    const completedAt = publishing.now();
    const response = await fetch(original.share_url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain("filename*=UTF-8''Tarifs%20%C3%A9t%C3%A9.txt");
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.text()).toBe('approved price sheet');
    const bad = new URL(original.share_url);
    bad.searchParams.set('t', 'a'.repeat(43));
    expect((await fetch(bad)).status).toBe(404);

    const older = f.lifecycle.preview(record_id).version_history!.older[0]!;
    const historyInput = { ...input, version_id: older.file_id, selection_revision: older.selection_revision };
    const short = await create({ ...historyInput, request_id: randomUUID(), lifetime: 'hour' }, client);
    const revocable = await create({ ...historyInput, request_id: randomUUID() }, client);
    await revoke({ record_id, link_id: revocable.link.link_id }, client);
    expect((await fetch(revocable.share_url)).status).toBe(404);
    publishing.advance(FILE_DOWNLOAD_LINK_LIFETIMES.hour);
    expect((await fetch(short.share_url)).status).toBe(404);
    await vi.waitFor(async () => expect(await list({ record_id }, client)).toEqual([
      { ...original.link, download_activity: { completed_count: 1, last_completed_at: completedAt } },
    ]));
    expect([...publishing.activities.values()].sort()).toEqual([
      'endpoint.created', 'endpoint.created', 'endpoint.created', 'endpoint.revoked',
    ]);
    await vi.waitFor(() => expect(f.lifecycle.preview(record_id).in_use).toBe(false));
    await deleteOlder(f, record_id, { kind: 'version', version_id: older.file_id });
    expect((await fetch(original.share_url)).status).toBe(404);
    expect(await list({ record_id }, client)).toEqual([]);
    expect((await f.files.readBytes(record_id)).bytes.toString()).toBe('new prices');
    const current = f.lifecycle.selection(record_id);
    const latest = await create({ ...input, selection_revision: current.selection_revision, request_id: randomUUID() }, client);
    publishing.revokeAll();
    expect((await fetch(latest.share_url)).status).toBe(404);
  });

  it('requires the named inbox and requesting browser to download a pinned version', async () => {
    const f = fixture();
    const sendCode = vi.fn<ReceptionRecipientMailer['sendCode']>(async (_recipient, _code, beforeDispatch) => beforeDispatch());
    const publishing = await publicDownloads(f, undefined, {
      senderIdentity: slug => slug === 'work' ? 'mailbox-one' : null,
      sendCode,
    });
    publishing.configure();
    const { handlers } = publishing;
    const create = handlers['data.file.download_links.create_recipient'];
    const { record_id } = await f.ingest('reviewed terms', 'Reviewed terms.txt');
    const selected = f.lifecycle.selection(record_id);
    const input = {
      record_id, version_id: selected.file_id, selection_revision: selected.selection_revision,
      request_id: randomUUID(), lifetime: 'hour' as const, recipient_email: 'Client@example.test', sender: 'work',
    };
    await expect(create(input, { ...client, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(create({ ...input, recipient_email: 'fake@example.test, client@example.test' }, client))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(create({ ...input, sender: 'read-only' }, client)).rejects.toMatchObject({ code: 'not_configured' });
    const grant = await create(input, client);
    expect(grant.link).toMatchObject({ recipient_email: 'client@example.test', recipient_verified_at: null });
    expect(await create(input, client)).toEqual(grant);
    await expect(handlers['data.file.download_links.create'](input, client)).rejects.toMatchObject({ code: 'resource_changed' });
    const stored = f.db.prepare('SELECT recipient_sealed, bearer_hmac FROM reception_file_download_link WHERE link_id=?')
      .get(grant.link.link_id) as { recipient_sealed: string; bearer_hmac: Buffer };
    expect(stored.recipient_sealed).not.toContain('client@example.test');
    const bearer = new URL(grant.share_url).searchParams.get('t')!;
    const legacyVerifier = computeBearerHmac(bearer, Buffer.alloc(32, 4));
    expect(stored.bearer_hmac.equals(legacyVerifier)).toBe(false);

    const download = `${grant.share_url}&download=1`;
    const open = async () => {
      const response = await fetch(download);
      expect(response.headers.has('content-disposition')).toBe(false);
      const html = await response.text();
      expect(html).not.toContain(grant.link.filename);
      expect(html).not.toContain('client@example.test');
      const cookie = response.headers.get('set-cookie')!.split(';', 1)[0]!;
      return { cookie, form_token: cookie.split('=')[1]! };
    };
    const original = await open();
    const forwarded = await open();
    expect(sendCode).not.toHaveBeenCalled();
    const post = (browser: Awaited<ReturnType<typeof open>>, action: string, code = '', origin = new URL(grant.share_url).origin) =>
      fetch(grant.share_url, { method: 'POST', redirect: 'manual', headers: { cookie: browser.cookie, origin },
        body: new URLSearchParams({ action, code, form_token: browser.form_token, recipient_email: 'attacker@example.test' }) });
    expect((await post(original, 'send', '', 'https://other.example.test')).status).toBe(403);
    expect((await post(original, 'send')).status).toBe(200);
    expect((await post(forwarded, 'send')).status).toBe(429);
    expect(sendCode).toHaveBeenCalledTimes(1);
    const [recipient, code] = sendCode.mock.calls[0]!;
    expect(recipient).toEqual({ email: 'client@example.test', sender: 'work', sender_identity: 'mailbox-one' });
    expect((await post(forwarded, 'verify', code)).status).toBe(422);
    const verified = await post(original, 'verify', code);
    expect(verified.status).toBe(303);
    expect(verified.headers.get('set-cookie')).toMatch(/Secure; HttpOnly; SameSite=Strict/);
    const cookie = verified.headers.get('set-cookie')!.split(';', 1)[0]!;
    expect(cookie).not.toBe(original.cookie);
    expect(await handlers['data.file.download_links.list']({ record_id }, client)).toMatchObject([
      { recipient_verified_at: publishing.now(), download_activity: noDownloads },
    ]);
    expect((await post(original, 'verify', code)).status).toBe(422);

    const newVersion = await stage(f, record_id, 'add_version', 'New terms.txt', 'updated terms');
    expect(await newVersion()).toMatchObject({ status: 'finalized' });
    const response = await fetch(download, { headers: { cookie } });
    expect(response.headers.get('content-disposition')).toContain('Reviewed%20terms.txt');
    expect(await response.text()).toBe('reviewed terms');
    await vi.waitFor(async () => {
      const result = await handlers['data.file.download_links.list_active']({}, client);
      expect(result.links).toMatchObject([{
        recipient_email: 'client@example.test', version_status: 'older', download_activity: { completed_count: 1 },
      }]);
    });
    publishing.advance(15 * 60_000);
    expect(await (await fetch(download, { headers: { cookie } })).text()).toContain('Email a code');
    await handlers['data.file.download_links.revoke']({ record_id, link_id: grant.link.link_id }, client);
    expect((await fetch(download, { headers: { cookie } })).status).toBe(404);
  });

  it('limits code guesses and expires a replacement code before the link ends', async () => {
    const f = fixture();
    const sendCode = vi.fn<ReceptionRecipientMailer['sendCode']>(async (_recipient, _code, beforeDispatch) => beforeDispatch());
    const publishing = await publicDownloads(f, undefined, { senderIdentity: () => 'work', sendCode });
    publishing.configure();
    const { record_id } = await f.ingest();
    const selected = f.lifecycle.selection(record_id);
    const { link, share_url } = await publishing.links.createRecipient({
      record_id, version_id: selected.file_id, selection_revision: selected.selection_revision,
      request_id: randomUUID(), lifetime: 'hour', recipient_email: 'client@example.test', sender: 'work',
    });
    const bearer = new URL(share_url).searchParams.get('t')!;
    const browser = 'z'.repeat(43);
    const request = () => publishing.links.requestRecipientCode(link.link_id, bearer, browser, () => false);
    const verify = (code: string) => publishing.links.verifyRecipientCode(link.link_id, bearer, browser, code);
    expect(await request()).toEqual({ deliveryConfirmed: true });
    const code = sendCode.mock.calls[0]![1];
    const wrong = code === '000000' ? '000001' : '000000';
    for (let attempt = 0; attempt < 5; attempt++) expect(verify(wrong)).toBeUndefined();
    expect(verify(code)).toBeUndefined();
    expect(await request()).toEqual({ retryAfter: 60 });
    publishing.advance(60_000);
    expect(await request()).toEqual({ deliveryConfirmed: true });
    publishing.advance(10 * 60_000);
    expect(verify(sendCode.mock.calls[1]![1])).toBeUndefined();
    expect(publishing.links.list(record_id)[0]?.recipient_verified_at).toBeNull();
  });

  it('pages through the owner library links by expiry and keeps unavailable versions revocable', async () => {
    const f = fixture();
    const publishing = await publicDownloads(f);
    publishing.configure();
    const create = publishing.handlers['data.file.download_links.create'];
    const list = publishing.handlers['data.file.download_links.list_active'];
    const revoke = publishing.handlers['data.file.download_links.revoke'];
    const first = (await f.ingest('shared original', 'Original.txt')).record_id;
    const second = (await f.files.ingest({
      bytes: Buffer.from('another file'), filename: 'Another.txt', mime_type: 'text/plain',
      origin: 'webclient_upload', source_id: 'another-upload', scan_status: 'clean',
    })).record_id;
    const share = (record_id: string, lifetime: 'hour' | 'week') => create({
      record_id, version_id: record_id, selection_revision: f.lifecycle.selection(record_id).selection_revision,
      request_id: randomUUID(), lifetime,
    }, client);
    const original = await share(first, 'week');
    const other = await share(second, 'week');
    await share(second, 'hour');
    const revoked = await share(second, 'week');
    await revoke({ record_id: second, link_id: revoked.link.link_id }, client);
    const upload = await stage(f, first, 'add_version', 'Updated.txt', 'updated version');
    expect(await upload()).toMatchObject({ status: 'finalized' });
    publishing.advance(FILE_DOWNLOAD_LINK_LIFETIMES.hour);

    await expect(list({}, { ...client, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(list({ cursor: { expires_at: 1, link_id: 'bad' } }, client)).rejects.toMatchObject({ code: 'bad_request' });
    const firstPage = await list({ limit: 1 }, client);
    expect(firstPage.links).toHaveLength(1);
    expect(firstPage.next_cursor).toBeDefined();
    const secondPage = await list({ limit: 1, cursor: firstPage.next_cursor! }, client);
    expect(secondPage.links).toHaveLength(1);
    expect(secondPage.next_cursor).toBeUndefined();
    const { older } = f.lifecycle.preview(first).version_history!;
    expect([...firstPage.links, ...secondPage.links]).toEqual(expect.arrayContaining([
      { ...original.link, record_id: first, current_filename: 'Updated.txt', version_status: 'older',
        version_key: older[0]!.version_key, download_activity: noDownloads },
      { ...other.link, record_id: second, current_filename: 'Another.txt', version_status: 'current', download_activity: noDownloads },
    ]));

    await deleteOlder(f, first, { kind: 'version', version_id: older[0]!.file_id });
    expect((await list({}, client)).links.find(link => link.link_id === original.link.link_id)).toMatchObject({
      current_filename: 'Updated.txt', version_status: 'unavailable',
    });
    await revoke({ record_id: first, link_id: original.link.link_id }, client);
    expect((await list({}, client)).links.map(link => link.link_id)).toEqual([other.link.link_id]);
  });

  it('checks the grant again after staging the encrypted file', async () => {
    const f = fixture();
    const publishing = await publicDownloads(f);
    publishing.configure();
    const { record_id } = await f.ingest('private bytes');
    const selected = f.lifecycle.selection(record_id);
    const grant = await publishing.handlers['data.file.download_links.create']({
      record_id, version_id: selected.file_id, selection_revision: selected.selection_revision,
      request_id: randomUUID(), lifetime: 'hour',
    }, client);
    let stagingStarted!: () => void;
    let continueStaging!: () => void;
    const started = new Promise<void>(resolve => { stagingStarted = resolve; });
    const proceed = new Promise<void>(resolve => { continueStaging = resolve; });
    const decrypt = f.blobs.decryptToFile!.bind(f.blobs);
    vi.spyOn(f.blobs, 'decryptToFile').mockImplementationOnce(async (...args) => {
      stagingStarted();
      await proceed;
      await decrypt(...args);
    });
    const pending = fetch(grant.share_url);
    try {
      await started;
      await publishing.handlers['data.file.download_links.revoke']({ record_id, link_id: grant.link.link_id }, client);
    } finally { continueStaging(); }
    const response = await pending;
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('This download link is no longer available.');
    await vi.waitFor(() => expect(f.lifecycle.preview(record_id).in_use).toBe(false));
  });

  it('shares a set atomically, preserves the reviewed versions and revokes every member with the same grant', async () => {
    const f = fixture();
    const publishing = await publicDownloads(f);
    publishing.configure();
    const create = publishing.handlers['data.file.download_links.create_set'];
    const list = publishing.handlers['data.file.download_links.list_active'];
    const revoke = publishing.handlers['data.file.download_links.revoke_set'];
    const first = (await f.ingest('reviewed terms', 'Terms & scope.txt')).record_id;
    const second = (await f.files.ingest({
      bytes: Buffer.from('reviewed appendix'), filename: 'Appendix.txt', mime_type: 'text/plain',
      origin: 'webclient_upload', source_id: 'appendix', scan_status: 'clean',
    })).record_id;
    const files = [first, second].map(record_id => ({
      record_id, version_id: record_id, selection_revision: f.lifecycle.selection(record_id).selection_revision,
    }));
    const input = { request_id: randomUUID(), files, lifetime: 'week' as const };
    await expect(create(input, { ...client, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(create({ ...input, files: [files[0]!, { ...files[1]!, selection_revision: '0'.repeat(64) }] }, client))
      .rejects.toMatchObject({ code: 'resource_changed' });
    const uses = downloadLinkFileUses({ db: f.db });
    expect(await uses.scan()).toEqual([]);
    expect(await list({ include_sets: true }, client)).toEqual({ links: [] });

    const grant = await create(input, client);
    expect(await create(input, client)).toEqual(grant);
    expect(Array.from(await uses.scan(), use => use.file_id)).toEqual([first, second]);
    const single = await publishing.handlers['data.file.download_links.create']({
      ...files[1]!, request_id: randomUUID(), lifetime: 'hour',
    }, client);
    const firstPage = await list({ include_sets: true, limit: 1 }, client);
    expect(firstPage.links[0]?.link_id).toBe(single.link.link_id);
    expect(firstPage.next_cursor).toBeDefined();
    expect(await list({ include_sets: true, limit: 1, cursor: firstPage.next_cursor! }, client)).toEqual({ links: [], sets: [grant.link] });

    const replacement = await stage(f, first, 'replace_current', 'New terms.txt', 'updated terms');
    expect(await replacement()).toMatchObject({ status: 'finalized' });
    expect((await f.files.readBytes(first)).bytes.toString()).toBe('updated terms');
    expect((await list({ include_sets: true }, client)).sets?.[0]?.files.map(file => file.version_status)).toEqual(['older', 'current']);

    const page = await fetch(grant.share_url);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await page.text();
    expect(html).toContain('Terms &amp; scope.txt');
    expect(html).toContain('Appendix.txt');
    expect(html).not.toContain('New terms.txt');
    const downloads = [...html.matchAll(/href="(\/reception\/download\/set\/[^"]+)"/g)]
      .map(match => new URL(match[1]!, grant.share_url));
    expect(downloads).toHaveLength(2);
    const [terms, appendix] = downloads as [URL, URL];
    const response = await fetch(terms);
    expect(response.headers.get('content-disposition')).toContain("filename*=UTF-8''Terms%20%26%20scope.txt");
    expect(await response.text()).toBe('reviewed terms');
    expect(await (await fetch(appendix)).text()).toBe('reviewed appendix');
    const invalidBearer = new URL(appendix);
    invalidBearer.searchParams.set('t', new URL(single.share_url).searchParams.get('t')!);
    expect((await fetch(invalidBearer)).status).toBe(404);
    const invalidMember = new URL(appendix);
    invalidMember.pathname = invalidMember.pathname.replace(/\/1$/, '/2');
    expect((await fetch(invalidMember)).status).toBe(404);

    f.files.setScanStatus!(second, 'flagged');
    const partial = await (await fetch(grant.share_url)).text();
    expect(partial).toContain('Some shared files are unavailable.');
    expect(partial).not.toContain('Appendix.txt');
    expect((await fetch(appendix)).status).toBe(404);

    let stagingStarted!: () => void;
    let continueStaging!: () => void;
    const started = new Promise<void>(resolve => { stagingStarted = resolve; });
    const proceed = new Promise<void>(resolve => { continueStaging = resolve; });
    const decrypt = f.blobs.decryptToFile!.bind(f.blobs);
    vi.spyOn(f.blobs, 'decryptToFile').mockImplementationOnce(async (...args) => {
      stagingStarted();
      await proceed;
      await decrypt(...args);
    });
    const pending = fetch(terms);
    try {
      await Promise.race([started, pending.then(() => { throw new Error('The staged download did not start.'); })]);
      await revoke({ link_id: grant.link.link_id }, client);
    } finally { continueStaging(); }
    expect((await pending).status).toBe(404);
    expect((await fetch(grant.share_url)).status).toBe(404);
    expect((await fetch(appendix)).status).toBe(404);
    expect((await list({ include_sets: true }, client)).sets).toBeUndefined();
    expect(Array.from(await uses.scan(), use => use.file_id)).toEqual([second]);
  });

  it('replaces one set member and rejects its old download even while staging is in flight', async () => {
    const f = fixture();
    const publishing = await publicDownloads(f);
    publishing.configure();
    const { handlers } = publishing;
    const create = handlers['data.file.download_links.create_set'];
    const replace = handlers['data.file.download_links.replace_set_version'];
    const first = (await f.ingest('original quote', 'Quote.txt')).record_id;
    const second = (await f.files.ingest({
      bytes: Buffer.from('site plan'), filename: 'Site plan.txt', mime_type: 'text/plain',
      origin: 'webclient_upload', source_id: 'site-plan', scan_status: 'clean',
    })).record_id;
    const selection = (record_id: string) => {
      const selected = f.lifecycle.selection(record_id);
      return { record_id, version_id: selected.file_id, selection_revision: selected.selection_revision };
    };
    const original = { files: [selection(first), selection(second)], lifetime: 'week' as const, request_id: randomUUID() };
    const grant = await create(original, client);
    // Start the download from a set saved before member revisions existed.
    f.db.exec(`ALTER TABLE reception_file_download_set_member DROP COLUMN revision_at;
      ALTER TABLE reception_file_download_set_member DROP COLUMN revision;`);
    ensureReceptionSchema(f.db);
    const page = new URL(grant.share_url);
    const direct = (index: number) => new URL(`${page.pathname}/${index}${page.search}`, page);
    const prior = direct(0);
    const upload = await stage(f, first, 'add_version', 'Quote revised.txt', 'corrected quote');
    expect(await upload()).toMatchObject({ status: 'finalized' });
    const member = grant.link.files[0]!.member!;
    const input = { ...selection(first), link_id: grant.link.link_id, file_index: member.file_index,
      expected_revision: member.revision, request_id: randomUUID() };
    await expect(replace(input, { ...client, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(replace({ ...input, ...selection(second) }, client)).rejects.toMatchObject({ code: 'resource_changed' });

    let stagingStarted!: () => void;
    let continueStaging!: () => void;
    const started = new Promise<void>(resolve => { stagingStarted = resolve; });
    const proceed = new Promise<void>(resolve => { continueStaging = resolve; });
    const decrypt = f.blobs.decryptToFile!.bind(f.blobs);
    vi.spyOn(f.blobs, 'decryptToFile').mockImplementationOnce(async (...args) => {
      stagingStarted(); await proceed; await decrypt(...args);
    });
    const pending = fetch(prior);
    let updated: Awaited<ReturnType<typeof replace>>;
    try {
      await Promise.race([started, pending.then(() => { throw new Error('The staged download did not start.'); })]);
      updated = await replace(input, client);
    } finally { continueStaging(); }
    const stale = await pending;
    expect(stale.status).toBe(410);
    expect(await stale.text()).toContain('Reopen the shared page');
    expect((await fetch(prior)).status).toBe(410);
    expect(updated).toMatchObject({ link_id: grant.link.link_id, expires_at: grant.link.expires_at,
      files: [{ filename: 'Quote revised.txt', version_status: 'current' }, grant.link.files[1]] });

    publishing.advance(1_000);
    expect(await replace(input, client)).toEqual(updated);
    await expect(replace({ ...input, request_id: randomUUID() }, client)).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(create(original, client)).rejects.toMatchObject({ code: 'resource_changed' });
    expect([...publishing.activities.values()].filter(action => action === 'endpoint.file_version_replaced')).toHaveLength(1);
    const html = await (await fetch(page)).text();
    const revisedHref = html.match(/href="([^"]+\/0\?[^"]+)"/)?.[1];
    expect(revisedHref).toBeDefined();
    const revised = await fetch(new URL(revisedHref!.replace('&amp;', '&'), page));
    expect(revised.status).toBe(200);
    expect(await revised.text()).toBe('corrected quote');
    expect(await (await fetch(direct(1))).text()).toBe('site plan');

    const invalid = new URL(prior);
    invalid.searchParams.set('t', 'a'.repeat(43));
    expect((await fetch(invalid)).status).toBe(404);
  });

  it('counts the version streamed across a replacement and ignores an interrupted transfer', async () => {
    const f = fixture();
    const publishing = await publicDownloads(f);
    publishing.configure();
    const original = 'original'.repeat(40_000);
    const revised = 'revised'.repeat(45_000);
    const quote = await f.ingest(original, 'Quote.txt');
    const plan = await f.files.ingest({
      bytes: Buffer.from('site plan'), filename: 'Site plan.txt', mime_type: 'text/plain',
      origin: 'webclient_upload', source_id: 'site-plan', scan_status: 'clean',
    });
    const select = (record_id: string) => {
      const selected = f.lifecycle.selection(record_id);
      return { record_id, version_id: selected.file_id, selection_revision: selected.selection_revision };
    };
    const { handlers, links } = publishing;
    const grant = await handlers['data.file.download_links.create_set']({
      files: [select(quote.record_id), select(plan.record_id)], lifetime: 'week', request_id: randomUUID(),
    }, client);
    const activity = async () => (await handlers['data.file.download_links.list_active']({ include_sets: true }, client))
      .sets?.[0]?.files[0];
    expect(await (await fetch(grant.share_url)).text()).toContain('Quote.txt');
    expect((await activity())?.download_activity).toEqual(noDownloads);

    const upload = await stage(f, quote.record_id, 'add_version', 'Quote revised.txt', revised);
    expect(await upload()).toMatchObject({ status: 'finalized' });
    const prior = new URL(grant.share_url);
    prior.pathname += '/0';
    const prepare = links.prepare.bind(links);
    const spy = vi.spyOn(links, 'prepare');
    const holdAfterFirstChunk = () => {
      let reached!: () => void, resume!: () => void;
      const reachedSecondRead = new Promise<void>(resolve => { reached = resolve; });
      const release = new Promise<void>(resolve => { resume = resolve; });
      spy.mockImplementationOnce(async row => {
        const staged = await prepare(row);
        if (!staged) return staged;
        return {
          ...staged,
          file: { ...staged.file, async read(offset, length) {
            if (offset > 0) { reached(); await release; }
            return staged.file.read(offset, length);
          } },
        };
      });
      return { reachedSecondRead, resume };
    };

    const beforeReplacement = holdAfterFirstChunk();
    const after = new URL(prior);
    const bytes = fetch(prior).then(response => {
      expect(response.ok).toBe(true);
      return response.text();
    });
    try {
      await Promise.race([beforeReplacement.reachedSecondRead, bytes.then(() => { throw new Error('The download finished before replacement.'); })]);
      const member = grant.link.files[0]!.member!;
      const updated = await handlers['data.file.download_links.replace_set_version']({
        ...select(quote.record_id), link_id: grant.link.link_id,
        file_index: member.file_index, expected_revision: member.revision, request_id: randomUUID(),
      }, client);
      expect(updated.files[0]?.download_activity).toEqual(noDownloads);
      expect(updated.files[0]?.earlier_download_activity).toBeUndefined();
      after.searchParams.set('v', updated.files[0]!.member!.revision);
    } finally { beforeReplacement.resume(); }
    expect(await bytes).toBe(original);
    const originalActivity = { filename: 'Quote.txt', version_saved_at: grant.link.files[0]!.version_saved_at,
      completed_count: 1, last_completed_at: publishing.now() };
    await vi.waitFor(async () => expect(await activity()).toMatchObject({
      filename: 'Quote revised.txt', download_activity: noDownloads, earlier_download_activity: [originalActivity],
    }));

    publishing.advance(1_000);
    const completedAt = publishing.now();
    expect(await (await fetch(after)).text()).toBe(revised);
    await vi.waitFor(async () => expect((await activity())?.download_activity)
      .toEqual({ completed_count: 1, last_completed_at: completedAt }));

    const interrupted = holdAfterFirstChunk();
    const abort = new AbortController();
    const closed = new Promise<boolean>(resolve => {
      publishing.server.once('request', (_req, response) => response.once('close', () => resolve(response.writableFinished)));
    });
    publishing.advance(1_000);
    try {
      const response = await fetch(after, { signal: abort.signal });
      await interrupted.reachedSecondRead;
      abort.abort();
      await expect(response.arrayBuffer()).rejects.toMatchObject({ name: 'AbortError' });
      expect(await closed).toBe(false);
    } finally { interrupted.resume(); }
    await vi.waitFor(() => expect(f.lifecycle.preview(quote.record_id).in_use).toBe(false));
    expect(await activity()).toMatchObject({
      download_activity: { completed_count: 1, last_completed_at: completedAt },
      earlier_download_activity: [originalActivity],
    });
  });

  it('branches at the saved answer with its quotes, sources and exact file version', async () => {
    const f = fixture();
    const { record_id } = await f.ingest('v1 evidence');
    const request = await f.append('a-question', [{ file_id: record_id, media_class: 'document' }], 's', undefined, 200);
    const retained = request.attachments![0]!.file_id;
    const saveNewVersion = await stage(f, record_id, 'add_version', 'Updated.txt', 'v2 changes');
    expect(await saveNewVersion()).toMatchObject({ status: 'finalized' });
    const citation = sourceCitation({ kind: 'file', collection_slug: 'received', file_ref: retained,
      content_hash: f.files.get(retained)!.hot_fields.content_hash }, 'Original.txt', 'a'.repeat(64), 200);
    const common = { session_id: 's', ts: 200, target_server: 'self' as const,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' } };
    await f.store.appendMessage({ ...common, id: 'b-tool', role: 'tool', content: 'Original execution details' });
    await f.store.appendMessage({ ...common, id: 'c-answer', role: 'assistant', content: 'Answer using v1',
      source_citations: [citation], reply_to: { message_id: request.id } });
    // Same timestamp as the anchor. The history cursor must break the tie.
    await f.store.appendMessage({ ...common, id: 'd-later', role: 'user', content: 'A later decision using v2' });
    await f.store.writeSessionBrief('s', JSON.stringify({ intent: 'Later decision' }));
    f.db.prepare(`INSERT INTO chat_plans (plan_id,session_id,turn_id,message_id,tool,tier,classification,
      args_encrypted,args_hash,status,created_at) VALUES ('original-plan','s','turn','c-answer','test.write',1,
      'C','','hash','proposed',200)`).run();

    const command = { session_id: 's', message_id: 'c-answer', creation_id: randomUUID() };
    const [created, retried] = await Promise.all([
      f.store.branchSession!(command, 300), f.store.branchSession!(command, 301),
    ]);
    const branch = created.session_id;
    expect(branch).not.toBe('s');
    expect(retried.session_id).toBe(branch);
    expect([created.created, retried.created].filter(Boolean)).toHaveLength(1);
    expect(f.store.getSession(branch)?.branch_origin).toEqual({ session_id: 's', message_id: 'c-answer' });
    const copied = await f.store.listMessages(branch);
    expect(copied.map(row => [row.role, row.content])).toEqual([
      ['user', request.content], ['assistant', 'Answer using v1'],
    ]);
    expect(copied[0]).toMatchObject({ session_id: branch, attachments: [{ file_id: retained, filename: 'Original.txt' }] });
    expect(copied[0]!.id).not.toBe(request.id);
    expect(copied[1]).toMatchObject({ session_id: branch, source_citations: [citation],
      reply_to: { message_id: copied[0]!.id } });
    expect((await buildChatTail(f.store, branch)).item_ids).toEqual(copied.map(row => row.id));
    expect(await f.store.readSessionBrief(branch)).toBeNull();
    expect(f.db.prepare('SELECT session_id FROM chat_plans').all()).toEqual([{ session_id: 's' }]);
    expect((await f.store.listMessages('s')).map(row => row.id)).toEqual(['a-question', 'b-tool', 'c-answer', 'd-later']);
    expect(f.store.deleteSession('s')).toBe(true);
    expect((await f.files.readBytes(retained)).bytes.toString()).toBe('v1 evidence');
    expect((await f.files.readBytes(record_id)).bytes.toString()).toBe('v2 changes');
    expect((await f.store.listMessages(branch)).map(row => row.id)).toEqual(copied.map(row => row.id));
    expect(f.store.deleteSession(branch)).toBe(true);
    await expect(f.store.branchSession!(command)).rejects.toMatchObject({ code: 'not_found' });
    expect(f.store.listSessions()).toEqual([]);
  });

  it('reopens a sent question before its own turn with only the file versions that can still be selected', async () => {
    const f = fixture();
    const { record_id: kept } = await f.ingest('Original evidence');
    const { record_id: removed } = await f.files.ingest({ bytes: Buffer.from('Discarded evidence'), filename: 'Discarded.txt',
      mime_type: 'text/plain', origin: 'webclient_upload', source_id: 'discarded-upload', scan_status: 'clean' });
    const common = { session_id: 's', target_server: 'self' as const,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' } };
    await f.store.appendMessage({ ...common, id: 'earlier-question', ts: 100, role: 'user', content: 'First question' });
    await f.store.appendMessage({ ...common, id: 'earlier-answer', ts: 101, role: 'assistant', content: 'Earlier answer' });
    const target = await f.store.appendMessage({ ...common, id: 'revision-question', ts: 200, role: 'user', turn_id: 'revision-turn',
      read_only: true, content: 'Compare the submitted files.',
      execution_source: { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 's', turn_id: 'revision-turn' },
      attachments: [kept, removed].map(file_id => ({ file_id, media_class: 'document' as const })) });
    const originalVersion = target.attachments![0]!.file_id;
    await f.store.appendMessage({ ...common, id: 'answer-at-same-time', ts: 201, role: 'assistant', turn_id: 'revision-turn',
      content: 'The answer to the original question' });
    // Simulate a message saved before append enforced timestamp ordering within a turn.
    f.db.prepare('UPDATE chat_messages SET ts = 200 WHERE message_id = ?').run('answer-at-same-time');
    await f.store.appendMessage({ ...common, id: 'later-question', ts: 300, role: 'user', content: 'A later question' });
    const replace = await stage(f, kept, 'add_version', 'Updated.txt', 'New evidence');
    expect(await replace()).toMatchObject({ status: 'finalized' });
    f.mutate(removed, 'delete');

    const request = { session_id: 's', message_id: target.id, kind: 'question' as const, creation_id: randomUUID() };
    await expect(f.store.branchSession!(request)).rejects.toMatchObject({ code: 'conflict' });
    expect(await f.store.finalizeMessageSource!({ session_id: 's', message_id: target.id, candidates: [] })).toBe(true);
    const created = await f.store.branchSession!(request);
    const { session_id } = created;
    expect(created.created).toBe(true);
    expect(f.store.getSession(session_id)?.branch_origin).toEqual({ session_id: 's', message_id: target.id, kind: 'question' });
    expect((await f.store.listMessages(session_id)).map(row => row.content)).toEqual(['First question', 'Earlier answer']);
    expect(created.question_draft).toEqual({
      content: target.content, read_only: true, unavailable_attachments: 1,
      attachments: [{ file_id: originalVersion, media_class: 'document', filename: 'Original.txt',
        selection_revision: f.lifecycle.selection(originalVersion).selection_revision }],
    });
    expect((await f.files.readBytes(originalVersion)).bytes.toString()).toBe('Original evidence');
    expect(await f.store.branchSession!(request)).toEqual({ ...created, created: false });
    await expect(f.store.branchSession!({ ...request, kind: undefined })).rejects.toMatchObject({ code: 'conflict' });
    expect((await f.store.listMessages('s')).map(row => row.id)).toEqual([
      'earlier-question', 'earlier-answer', 'answer-at-same-time', target.id, 'later-question',
    ]);
  });

  it('allows only a paired webclient to branch from a finished answer in the given chat', async () => {
    const f = fixture();
    const deps = { store: f.store, selfSignature: signature, orchestrator: {} as ChatOrchestrator };
    const { handlers } = makeChatHandlers(deps)!;
    const { record_id } = await f.ingest();
    const turn = await f.queue.admit(f.command(record_id), 'queued');
    await f.store.appendMessage({ id: 'selected', session_id: 's', turn_id: turn.turn_id, role: 'assistant',
      content: 'Still settling', target_server: 'self', picker_at_send: { display_name: 'Self', signature },
      model_used: { provider: 'fixture', model_id: 'fixture' } });
    f.store.createSession({ id: 'different' });
    const command = { session_id: 's', message_id: 'selected', creation_id: randomUUID() };
    const paired = { instance_id: 'paired', client_kind: 'webclient' } as WsClient;
    expect(MCP_RESERVED_RPC_PREFIXES.some(prefix => 'chat.session.branch'.startsWith(prefix))).toBe(true);
    await expect(handlers['chat.session.branch'](command, client)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(handlers['chat.session.branch']({ ...command, session_id: 'different' }, paired))
      .rejects.toMatchObject({ code: 'not_found' });
    await expect(handlers['chat.session.branch'](command, paired)).rejects.toMatchObject({ code: 'conflict' });
    expect(f.store.listSessions().map(session => session.id).sort()).toEqual(['different', 's']);
  });

  it('reads the exact selected version after an upload and binds the hash to its library', async () => {
    const f = fixture();
    const { record_id } = await f.ingest('First scope');
    const other = await f.files.ingest({ bytes: Buffer.from('A different file'), filename: 'Other.txt',
      mime_type: 'text/plain', origin: 'webclient_upload', source_id: 'other-upload', scan_status: 'clean' });
    const original = f.lifecycle.preview(record_id).version_history!;
    const input = { record_id, version_key: original.current_version_key, content_hash: original.current_content_hash, request_id: randomUUID() };
    const read = f.handlers['data.file.versions.text'];
    expect(MCP_RESERVED_RPC_PREFIXES.some(prefix => 'data.file.versions.text'.startsWith(prefix))).toBe(true);
    await expect(read(input, { ...client, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    const replace = await stage(f, record_id, 'add_version', 'Second.txt', 'Later scope');
    expect(await replace()).toMatchObject({ status: 'finalized', record_id });
    const current = f.lifecycle.preview(record_id).version_history!;
    expect(current.older[0]).toMatchObject({ version_key: input.version_key, content_hash: input.content_hash });
    expect(await read(input, client)).toEqual({ kind: 'text', version_key: input.version_key,
      content_hash: input.content_hash, text: 'First scope', truncated: false });
    await expect(read({ ...input, content_hash: current.current_content_hash }, client)).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(read({ ...input, record_id: other.record_id }, client)).rejects.toMatchObject({ code: 'resource_changed' });
  });

  it('keeps a stable library link, restores saved bytes and deletes only the selected versions and their Chat uses', async () => {
    const f = fixture();
    const { record_id: id } = await f.ingest('first');
    const old = (await f.append('first', [{ file_id: id, media_class: 'document' }])).attachments![0]!.file_id;
    const add = await stage(f, id, 'add_version', 'Next.txt', 'second');
    const firstAck = await add();
    expect(firstAck).toMatchObject({ status: 'finalized', record_id: id });
    expect(await add()).toEqual(firstAck);
    expect(await add('other')).toEqual({ status: 'gone', reason: 'not_found' });
    expect(f.files.countRecords?.()).toBe(1);
    expect((await f.files.readBytes(id)).bytes.toString()).toBe('second');
    expect((await f.files.readBytes(old)).bytes.toString()).toBe('first');
    const original = f.lifecycle.preview(id).version_history!.older[0]!;
    expect(original).toMatchObject({ can_restore: true, filename: 'Original.txt' });

    const second = (await f.append('second', [{ file_id: id, media_class: 'document' }])).attachments![0]!.file_id;
    const queuedSecond = await f.queue.admit(f.command(id, 'Needs second version'), 'second-version');
    const replace = await stage(f, id, 'replace_current', 'Replacement.txt', 'third');
    expect(await replace()).toMatchObject({ status: 'finalized', record_id: id });
    const versions = f.lifecycle.preview(id).version_history!;
    expect(versions.older.map(row => [row.filename, row.can_restore])).toEqual([['Next.txt', false], ['Original.txt', true]]);
    expect(await f.handlers['data.file.versions.restore']({ record_id: id, version_id: original.file_id, revision: versions.revision }, client))
      .toMatchObject({ record_id: id, version_history: { current_version_key: original.version_key } });
    expect((await f.files.readBytes(id)).bytes.toString()).toBe('first');
    const queuedCurrent = await f.queue.admit(f.command(id, 'Needs current version'), 'current-version');
    const scope = { kind: 'version', version_id: second } as const;
    const olderReview = await f.handlers['data.file.usage']({ record_id: id, delete_scope: scope }, client);
    await f.append('late-second-use', [{ file_id: second, media_class: 'document' }]);
    await expect(f.handlers['data.file.mutate']({ record_id: id, action: 'delete', revision: olderReview.revision, delete_scope: scope }, client))
      .rejects.toThrow('File usage changed');

    const release = f.lifecycle.lease(id);
    let updated;
    try { updated = await deleteOlder(f, id, scope); }
    finally { release(); }
    expect(updated.version_history?.older).toEqual([expect.objectContaining({ filename: 'Replacement.txt', can_restore: true })]);
    expect(f.changes).toHaveBeenCalledWith('s', second, true);
    expect(f.changes).not.toHaveBeenCalledWith('s', id, true);
    expect(f.queue.get(queuedSecond.turn_id)?.status).toBe('failed');
    expect(f.queue.get(queuedCurrent.turn_id)?.status).toBe('queued');
    expect(f.lifecycle.describe({ file_id: second, media_class: 'document' }).availability).toBe('deleted');
    expect((await f.files.readBytes(old)).bytes.toString()).toBe('first');

    const third = updated.version_history!.older[0]!;
    expect((await f.files.readBytes(third.file_id)).bytes.toString()).toBe('third');
    const thirdHash = f.files.get(third.file_id)!.hot_fields.content_hash;
    expect(listCollectionReferencedBlobHashes(f.db).has(thirdHash)).toBe(true);
    expect((await deleteOlder(f, id, { kind: 'older' })).version_history?.older).toEqual([]);
    expect(listCollectionReferencedBlobHashes(f.db).has(thirdHash)).toBe(false);
    expect((await f.files.readBytes(id)).bytes.toString()).toBe('first');
    await (await stage(f, id, 'add_version', 'Last.txt', 'last'))();
    const whole = f.lifecycle.preview(id);
    expect(whole.version_count).toBe(2);
    const preservedId = whole.version_history!.older[0]!.file_id;
    expect(await f.handlers['data.file.mutate']({ record_id: id, action: 'delete', revision: whole.revision }, client)).toMatchObject({ deleted: true });
    expect(f.files.get(id)).toBeNull();
    expect(f.files.get(preservedId)).toBeNull();
    expect(f.lifecycle.describe({ file_id: old, media_class: 'document' }).availability).toBe('deleted');
  });

  it('keeps saved history after Chat releases it and refuses uploads staged against stale library state', async () => {
    const f = fixture();
    const { record_id: id } = await f.ingest('first');
    await f.append('first', [{ file_id: id, media_class: 'document' }]);
    const stale = await stage(f, id, 'add_version', 'Stale.txt', 'stale');
    const good = await stage(f, id, 'add_version', 'Current.txt', 'current');
    await good();
    await expect(stale()).rejects.toMatchObject({ code: 'resource_changed' });
    f.store.deleteSession('s');
    const versions = f.lifecycle.preview(id).version_history!;
    expect(versions.older).toEqual([expect.objectContaining({ filename: 'Original.txt', can_restore: true })]);
    expect((await f.files.readBytes(versions.older[0]!.file_id)).bytes.toString()).toBe('first');
    await f.ingest('first');
    expect((await f.files.readBytes(id)).bytes.toString()).toBe('current');
    expect(f.files.countRecords?.()).toBe(1);
  });
});

describe('conversation files', () => {
  it('groups shared immutable versions, excludes drafts and other conversations, and reuses exact historical bytes', async () => {
    const f = fixture(); f.store.createSession({ id: 'other', title: 'Other' });
    const original = await f.ingest();
    const first = await f.append('first', [{ file_id: original.record_id, media_class: 'document' }], 's', undefined, 1);
    const old = first.attachments![0]!;
    await f.append('latest-original', [old], 's', undefined, 5);
    await f.append('outside', [old], 'other', undefined, 10);
    await f.ingest('replacement bytes', 'Replacement.txt');
    const replaced = await f.append('replacement', [{ file_id: original.record_id, media_class: 'document' }], 's', undefined, 3);
    const draft = await f.files.ingest({ bytes: Buffer.from('draft'), filename: 'Unsent.txt', mime_type: 'text/plain',
      source_id: 'unsent', origin: 'webclient_upload', scan_status: 'clean' });
    await f.queue.admit(f.command(draft.record_id), 'draft');
    const result = await f.handlers['data.file.attachments.conversation']({ session_id: 's' }, client);
    expect(result.files).toEqual([
      expect.objectContaining({ file_id: old.file_id, source_file_id: original.record_id, filename: 'Original.txt', message_count: 2,
        last_message_id: 'latest-original', last_message_at: 5, version_number: 1, version_count: 2, availability: 'available', legacy_capture: false }),
      expect.objectContaining({ file_id: replaced.attachments![0]!.file_id, filename: 'Replacement.txt', message_count: 1,
        last_message_id: 'replacement', version_number: 2, version_count: 2 }),
    ]);
    expect(JSON.stringify(result)).not.toContain('Original immutable message');
    expect(JSON.stringify(result)).not.toContain('bytes_b64');
    const selection = await f.handlers['data.file.attachments.get']({ record_id: result.files[0]!.file_id }, client);
    const reuse = f.command(selection.file_id, 'Read the old version'); reuse.input.attachments = [selection];
    const ack = await f.queue.admit(reuse, 'reuse');
    expect((await f.queue.read(f.queue.get(ack.turn_id)!)).input.attachments).toEqual([expect.objectContaining({ file_id: old.file_id })]);
    expect(await f.handlers['data.file.read']({ record_id: selection.file_id }, client)).toMatchObject({ bytes_b64: Buffer.from('original bytes').toString('base64') });
  });

  it('filters the full retained history before paging with stable tie ordering and session-scoped cursors', async () => {
    const f = fixture(); f.store.createSession({ id: 'other', title: 'Other' });
    for (let i = 0; i < 37; i++) {
      const file = await f.files.ingest({ bytes: Buffer.from(`file ${i}`), filename: `${i < 7 ? 'Older MATCH' : 'Recent'} ${i}.txt`,
        mime_type: i % 2 ? 'image/png' : 'text/plain', origin: 'messenger_media', source_id: `messenger:${i}`, scan_status: 'clean' });
      await f.append(`m${i}`, [{ file_id: file.record_id, media_class: i % 2 ? 'image' : 'document' }], 's', undefined, i < 7 ? 1 : i);
    }
    const args = { session_id: 's', query: 'older match', media_class: 'document' as const, limit: 2 };
    const first = await f.handlers['data.file.attachments.conversation'](args, client);
    const next = await f.handlers['data.file.attachments.conversation']({ ...args, cursor: first.next_cursor! }, client);
    expect(first.files).toHaveLength(2); expect(first.next_cursor).toBeTruthy();
    expect(next.files).toHaveLength(2); expect(next.next_cursor).toBeUndefined();
    const ids = [...first.files, ...next.files].map(file => file.file_id);
    expect(new Set(ids).size).toBe(4); expect(ids).toEqual([...ids].sort());
    for (const change of [{ session_id: 'other' }, { query: 'Recent' }, { media_class: 'image' as const }]) {
      await expect(f.handlers['data.file.attachments.conversation']({ ...args, ...change, cursor: first.next_cursor! }, client)).rejects.toThrow('file search changed');
    }
    expect((await f.handlers['data.file.attachments.conversation']({ session_id: 'other' }, client)).files).toEqual([]);
  });

  it('keeps archived and deleted references visible and removes entries when their last message is removed', async () => {
    const f = fixture(); const file = await f.ingest(); const message = await f.append('m', [{ file_id: file.record_id, media_class: 'document' }]);
    const list = () => f.handlers['data.file.attachments.conversation']({ session_id: 's' }, client);
    f.mutate(file.record_id, 'archive'); expect((await list()).files[0]).toMatchObject({ archived: true, availability: 'available' });
    f.mutate(file.record_id, 'restore'); expect((await list()).files[0]).toMatchObject({ archived: false, availability: 'available' });
    f.mutate(file.record_id, 'archive');
    f.mutate(file.record_id, 'delete'); expect((await list()).files[0]).toMatchObject({ filename: 'Original.txt', availability: 'deleted', last_message_id: 'm' });
    await expect(f.handlers['data.file.attachments.get']({ record_id: message.attachments![0]!.file_id }, client)).rejects.toThrow('no longer available');
    f.db.prepare('DELETE FROM chat_messages WHERE message_id=?').run('m'); expect((await list()).files).toEqual([]);
  });

  it('shows missing legacy references truthfully without reading message bodies or inventing bytes', async () => {
    const f = fixture(); await f.append('legacy', []);
    f.store.createSession({ id: 'other', title: 'Other' }); await f.append('outside-legacy', [], 'other');
    f.db.prepare('UPDATE chat_messages SET attachments_blob=? WHERE message_id=?').run(JSON.stringify([
      { file_id: 'file:abcdef0123456789abcdef0123456789', media_class: 'document' },
    ]), 'outside-legacy');
    f.db.prepare('UPDATE chat_messages SET attachments_blob=? WHERE message_id=?').run(JSON.stringify([
      { file_id: 'file:0123456789abcdef0123456789abcdef', media_class: 'document' },
    ]), 'legacy');
    const list = await f.handlers['data.file.attachments.conversation']({ session_id: 's' }, client);
    expect(list.files).toEqual([expect.objectContaining({ availability: 'missing', legacy_capture: true, filename: 'Attachment', last_message_id: 'legacy' })]);
    expect(f.db.prepare("SELECT * FROM file_attachment_bindings WHERE session_id='other'").all()).toEqual([]);
  });

  it('requires paired authority and rejects invalid requests, stale sessions and malformed cursors', async () => {
    const f = fixture(); const list = f.handlers['data.file.attachments.conversation'];
    await expect(list({ session_id: 's' }, {} as WsClient)).rejects.toThrow('registered paired client');
    await expect(list({ session_id: 'gone' }, client)).rejects.toThrow('conversation no longer exists');
    for (const bad of [{ session_id: '' }, { limit: 0 }, { limit: 101 }, { limit: 1.1 }, { query: 'a'.repeat(201) }, { cursor: 'bad' }]) {
      await expect(list({ session_id: 's', ...bad }, client)).rejects.toThrow();
    }
  });
});

describe('choose retained files for Chat', () => {
  it('lists a full metadata page without per-file database reads or writes and preserves selection identities', async () => {
    const f = fixture();
    for (let i = 0; i < 31; i++) await f.files.ingest({ bytes: Buffer.from(`file ${i}`), filename: `File ${i}.txt`,
      mime_type: 'text/plain', source_id: `source-${i}`, origin: 'webclient_upload', scan_status: 'clean' });
    const changesBefore = f.db.prepare('SELECT total_changes() AS count').get();
    const prepare = vi.spyOn(f.db, 'prepare');
    let page: ReturnType<typeof f.lifecycle.listSelections>;
    try {
      expect(f.lifecycle.listSelections({ limit: 1 }).files).toHaveLength(1);
      const readsForOne = prepare.mock.calls.filter(([sql]) => /^\s*SELECT\b/i.test(sql)).length;
      prepare.mockClear();
      page = f.lifecycle.listSelections({ limit: 30 });
      const readsForPage = prepare.mock.calls.filter(([sql]) => /^\s*SELECT\b/i.test(sql)).length;
      expect(readsForPage).toBe(readsForOne);
      expect(readsForPage).toBeLessThanOrEqual(3);
    } finally { prepare.mockRestore(); }
    expect(f.db.prepare('SELECT total_changes() AS count').get()).toEqual(changesBefore);
    expect(page.files).toHaveLength(30);
    expect(page.next_cursor).toBeTruthy();
    expect(page.files).toEqual(page.files.map(file => f.lifecycle.selection(file.file_id)));
    const last = f.lifecycle.listSelections({ limit: 30, cursor: page.next_cursor });
    expect(last.files).toHaveLength(1);
    expect(new Set([...page.files, ...last.files].map(file => file.file_id)).size).toBe(31);
  });

  it('searches before limiting, pages without repeats, and keeps archived files selectable', async () => {
    const f = fixture();
    for (let i = 0; i < 36; i++) await f.files.ingest({ bytes: Buffer.from(`file ${i}`), filename: `${i < 3 ? 'Older match' : 'Other'} ${i}.txt`,
      mime_type: 'text/plain', source_id: `source-${i}`, origin: 'webclient_upload', scan_status: 'clean' });
    const search = await f.handlers['data.file.attachments.list']({ query: 'older MATCH', limit: 2 }, client);
    expect(search.files).toHaveLength(2); expect(search.next_cursor).toBeTruthy();
    const more = await f.handlers['data.file.attachments.list']({ query: 'older MATCH', limit: 2, cursor: search.next_cursor! }, client);
    expect(more.files).toHaveLength(1); expect(more.next_cursor).toBeUndefined();
    expect(new Set([...search.files, ...more.files].map(file => file.file_id)).size).toBe(3);
    await expect(f.handlers['data.file.attachments.list']({ query: 'Other', cursor: search.next_cursor! }, client)).rejects.toThrow('Search again');
    const file = search.files[0]!; f.mutate(file.file_id, 'archive');
    expect((await f.handlers['data.file.attachments.list']({ query: 'Older match' }, client)).files).toHaveLength(2);
    expect((await f.handlers['data.file.attachments.list']({ archived: true }, client)).files).toEqual([file]);
    expect(await f.handlers['data.file.attachments.get']({ record_id: file.file_id }, client)).toEqual(file);
    expect(f.db.prepare('SELECT * FROM collection_file_attachment_versions').all()).toHaveLength(0);
    expect(file).not.toHaveProperty('bytes_b64');
  });

  it('requires a paired client and validates list inputs and retained identities', async () => {
    const f = fixture();
    await expect(f.handlers['data.file.attachments.list']({}, {} as WsClient)).rejects.toThrow('registered paired client');
    await expect(f.handlers['data.file.attachments.get']({ record_id: 'file:remote:test' }, client)).rejects.toThrow('retained file');
    for (const args of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { query: 'a'.repeat(201) }, { cursor: 'invalid' }]) {
      await expect(f.handlers['data.file.attachments.list'](args, client)).rejects.toThrow();
    }
  });

  it('rejects a replaced selection before admitting a turn and can select the replacement explicitly', async () => {
    const f = fixture(); const original = await f.ingest();
    const selected = f.lifecycle.selection(original.record_id);
    const command = f.command(original.record_id); command.input.attachments = [selected];
    await f.ingest('new bytes', 'Replacement.txt');
    await expect(f.queue.admit(command, 'changed-selection')).rejects.toThrow('selected file changed');
    expect(f.db.prepare('SELECT * FROM chat_turn_queue').all()).toHaveLength(0);
    expect(f.db.prepare('SELECT * FROM file_attachment_bindings').all()).toHaveLength(0);
    command.input.attachments = [f.lifecycle.selection(original.record_id)];
    await expect(f.queue.admit(command, 'changed-selection')).resolves.toHaveProperty('turn_id');
  });

  it('rejects a deleted selection without creating a message or queue entry', async () => {
    const f = fixture(); const original = await f.ingest(); const command = f.command(original.record_id);
    command.input.attachments = [f.lifecycle.selection(original.record_id)]; f.mutate(original.record_id, 'delete');
    await expect(f.queue.admit(command, 'deleted-selection')).rejects.toThrow('no longer available');
    expect(f.db.prepare('SELECT * FROM chat_turn_queue').all()).toHaveLength(0);
    expect(await f.store.listMessages('s')).toHaveLength(0);
  });

  it('reuses immutable bytes across conversations and restores names on withdrawal', async () => {
    const f = fixture(); const original = await f.ingest(); const command = f.command(original.record_id);
    command.input.attachments = [f.lifecycle.selection(original.record_id)];
    const ack = await f.queue.admit(command, 'selected'); const draft = await f.queue.withdraw('s', ack.turn_id);
    expect(draft.attachments?.[0]).toMatchObject({ filename: 'Original.txt', source_file_id: original.record_id });
    expect(draft.attachments?.[0]).not.toHaveProperty('selection_revision');
    await f.ingest('replacement', 'Replacement.txt');
    const historical = f.lifecycle.selection(draft.attachments![0]!.file_id);
    f.store.createSession({ id: 'other', title: 'Other' });
    const other = f.command(historical.file_id, 'Use the original', 'other'); other.input.attachments = [historical];
    const second = await f.queue.admit(other, 'other'); const frozen = await f.queue.read(f.queue.get(second.turn_id)!);
    expect((frozen.input.attachments as ChatMessageAttachment[])[0]!.file_id).toBe(historical.file_id);
    expect(await f.handlers['data.file.read']({ record_id: historical.file_id }, client)).toMatchObject({ filename: 'Original.txt', bytes_b64: Buffer.from('original bytes').toString('base64') });
    expect(f.lifecycle.listSelections({}).files.map(file => file.filename)).toEqual(['Replacement.txt']);
  });

  it('replays a selected submission after deletion without creating another turn', async () => {
    const f = fixture(); const original = await f.ingest(); const command = f.command(original.record_id);
    command.input.attachments = [f.lifecycle.selection(original.record_id)];
    const ack = await f.queue.admit(command, 'lost-ack'); f.mutate(original.record_id, 'delete');
    expect((await f.queue.admit(command, 'lost-ack')).turn_id).toBe(ack.turn_id);
    expect(f.db.prepare('SELECT * FROM chat_turn_queue').all()).toHaveLength(1);
  });
});

describe('retained file lifecycle', () => {
  it('pins accepted bytes and metadata across library replacement, archive, execution and Messenger materialization', async () => {
    const f = fixture(); const original = await f.ingest();
    const ack = await f.queue.admit(f.command(original.record_id), 'submission');
    const frozen = await f.queue.read(f.queue.get(ack.turn_id)!);
    const attachments = frozen.input.attachments as ChatMessageAttachment[];
    expect(attachments[0]!.file_id).not.toBe(original.record_id);
    await f.ingest('replacement', 'Renamed.txt');
    expect(f.lifecycle.preview(original.record_id)).toMatchObject({ queued_count: 1, in_use: false });
    f.mutate(original.record_id, 'archive');
    expect(f.files.get(original.record_id)?.hot_fields.archived).toBe(1);
    expect(f.files.list({ platform: 'file', slug: 'received' })).toHaveLength(0);
    const read = await f.handlers['data.file.read']({ record_id: attachments[0]!.file_id }, client);
    expect(read).toMatchObject({ filename: 'Original.txt', bytes_b64: Buffer.from('original bytes').toString('base64') });
    f.queue.claim('chat', worker);
    const message = await f.append('m', attachments, 's', ack.turn_id);
    expect(message.attachments?.[0]).toMatchObject({ filename: 'Original.txt', source_file_id: original.record_id, availability: 'available' });
    const source = createMessengerAttachmentSource(f.files, join(f.dir, 'scratch'));
    const plan = source.snapshot(attachments[0]!.file_id); const opened = await source.open(plan);
    expect(f.lifecycle.preview(original.record_id).in_use).toBe(true);
    await opened.dispose(); f.queue.settle(ack.turn_id, worker.id, 'completed');
    expect(listCollectionReferencedBlobHashes(f.db).has(original.hot_fields.content_hash)).toBe(true);
  });

  it('uses the shared delete guard and SQL guard, then tombstones history without changing its text', async () => {
    const f = fixture(); const file = await f.ingest();
    const message = await f.append('m', [{ file_id: file.record_id, media_class: 'document' }]);
    await expect(handleCollectionDeleteRecord({ registry: f.registry } as Parameters<typeof handleCollectionDeleteRecord>[0],
      { platform: 'file', slug: 'received', record_id: file.record_id })).rejects.toThrow('retained');
    const table = (f.db.prepare('SELECT table_name FROM file_attachment_sources WHERE slug=?').get('received') as { table_name: string }).table_name;
    expect(() => f.db.prepare(`DELETE FROM "${table}" WHERE record_id=?`).run(file.record_id)).toThrow('retained');
    f.mutate(file.record_id, 'delete');
    expect((await f.store.listMessages('s'))[0]).toMatchObject({ content: 'Original immutable message',
      attachments: [{ file_id: message.attachments![0]!.file_id, filename: 'Original.txt', availability: 'deleted' }] });
    await expect(f.handlers['data.file.read']({ record_id: message.attachments![0]!.file_id }, client)).rejects.toMatchObject({ code: 'file_not_found' });
    expect(listCollectionReferencedBlobHashes(f.db).has(file.hot_fields.content_hash)).toBe(false);
  });

  it('rejects stale impact after another database client attaches, and handles both claim/delete orderings', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'file-clients-'));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const first = fixture(join(directory, 'db.sqlite'), directory); const second = fixture(join(directory, 'db.sqlite'), directory);
    const file = await first.ingest(); const preview = first.lifecycle.preview(file.record_id);
    const ack = await second.queue.admit(second.command(file.record_id), 'second-client');
    expect(() => first.files.mutateLifecycle!({ record_id: file.record_id, action: 'delete', revision: preview.revision })).toThrow('usage changed');
    const queuedPreview = first.lifecycle.preview(file.record_id);
    second.queue.claim('chat', worker);
    expect(() => first.files.mutateLifecycle!({ record_id: file.record_id, action: 'delete', revision: queuedPreview.revision })).toThrow('usage changed');
    expect(() => first.mutate(file.record_id, 'delete')).toThrow('currently in use');
    second.queue.settle(ack.turn_id, worker.id, 'completed');
    const next = await second.queue.admit(second.command(file.record_id, 'Next'), 'next');
    first.mutate(file.record_id, 'delete');
    expect(second.queue.claim('chat', worker)).toBeUndefined();
    expect((await second.queue.snapshot('s')).turns.find(t => t.turn_id === next.turn_id)).toMatchObject({ status: 'failed', failure_reason: 'attachment_deleted' });
    expect(await second.queue.admit(second.command(file.record_id, 'Next'), 'next')).toMatchObject({ turn_id: next.turn_id, disposition: 'replayed' });
  });

  it('deduplicates identical accepted versions and treats replacement bytes as a different command', async () => {
    const f = fixture(); const file = await f.ingest();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => f.queue.admit(f.command(file.record_id), `same-${i}`)));
    expect(new Set(results.map(r => r.turn_id)).size).toBe(1);
    await f.ingest('new bytes');
    const next = await f.queue.admit(f.command(file.record_id), 'new-version');
    expect(next.turn_id).not.toBe(results[0]!.turn_id);
    expect(await f.queue.admit(f.command(file.record_id), 'same-0')).toMatchObject({ turn_id: results[0]!.turn_id, disposition: 'replayed' });
  });

  it('keeps shared attachment bytes until the last conversation releases its reference', async () => {
    const f = fixture(); const file = await f.ingest(); f.store.createSession({ id: 'other' });
    const first = await f.append('first', [{ file_id: file.record_id, media_class: 'document' }]);
    await f.append('second', first.attachments!, 'other');
    f.mutate(file.record_id, 'archive'); f.store.deleteSession('s');
    expect(f.files.get(first.attachments![0]!.file_id)).not.toBeNull();
    expect(f.lifecycle.preview(first.attachments![0]!.file_id)).toMatchObject({ message_count: 1, conversation_count: 1 });
    f.store.deleteSession('other');
    // Archiving preserves the library's own copy even without a conversation.
    expect(listCollectionReferencedBlobHashes(f.db).has(file.hot_fields.content_hash)).toBe(true);
    f.mutate(file.record_id, 'delete');
    expect(listCollectionReferencedBlobHashes(f.db).has(file.hot_fields.content_hash)).toBe(false);
  });

  it('preserves unreferenced archived files and encrypted attachment versions across restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'file-restart-'));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const path = join(directory, 'db.sqlite'); const first = fixture(path, directory);
    const file = await first.ingest();
    const message = await first.append('restart', [{ file_id: file.record_id, media_class: 'document' }]);
    await first.ingest('new library bytes', 'New.txt'); first.mutate(file.record_id, 'archive');
    first.db.close();
    const restarted = fixture(path, directory);
    expect(restarted.files.list({ platform: 'file', slug: 'received' })).toEqual([]);
    expect(restarted.files.list({ platform: 'file', slug: 'received', filters: { archived: 1 } }))
      .toMatchObject([{ hot_fields: { filename: 'New.txt' } }]);
    expect((await restarted.files.readBytes(message.attachments![0]!.file_id)).bytes.toString()).toBe('original bytes');
    restarted.mutate(file.record_id, 'restore');
    expect(restarted.files.list({ platform: 'file', slug: 'received' })).toMatchObject([{ record_id: file.record_id, hot_fields: { archived: 0 } }]);
    restarted.store.deleteSession('s');
    expect((await restarted.files.readBytes(file.record_id)).bytes.toString()).toBe('new library bytes');
    expect(listCollectionReferencedBlobHashes(restarted.db).has(file.hot_fields.content_hash)).toBe(false);
  });

  it('does not purge a newer upload or repeat cascades when a lost deletion acknowledgement is replayed', async () => {
    const f = fixture(); const file = await f.ingest();
    const changes: string[] = [];
    const handlers = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry: f.registry, blobs: f.blobs }),
      deleted: id => { changes.push(id); } })!.handlers;
    const input = { record_id: file.record_id, action: 'delete' as const, revision: f.lifecycle.preview(file.record_id).revision };
    await handlers['data.file.mutate'](input, client);
    await f.ingest('New upload');
    await handlers['data.file.mutate'](input, client);
    expect(changes).toEqual([file.record_id]);
    expect((await f.files.readBytes(file.record_id)).bytes.toString()).toBe('New upload');
  });

  it('restores the same library file with fresh revisions and never repeats an acknowledged restore over a later archive', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const f = fixture(); const file = await f.ingest();
      const message = await f.append('restore', [{ file_id: file.record_id, media_class: 'document' }]);
      const changed = vi.fn(), deleted = vi.fn();
      const handlers = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry: f.registry, blobs: f.blobs }), changed, deleted })!.handlers;
      const initial = f.lifecycle.preview(file.record_id);
      f.mutate(file.record_id, 'archive');
      const archived = f.lifecycle.preview(file.record_id);
      expect(archived).toMatchObject({ archived: true, can_restore: true });
      const request = { record_id: file.record_id, action: 'restore' as const, revision: archived.revision };
      const restored = await handlers['data.file.mutate'](request, client);
      expect(restored).toMatchObject({ record_id: file.record_id, archived: false, deleted: false, can_restore: false, message_count: 1 });
      expect(new Set([initial.revision, archived.revision, restored.revision]).size).toBe(3);
      expect(f.files.list({ platform: 'file', slug: 'received' }).map(row => row.record_id)).toEqual([file.record_id]);
      expect(f.files.list({ platform: 'file', slug: 'received', filters: { archived: 1 } })).toEqual([]);
      expect(changed).toHaveBeenCalledExactlyOnceWith('s', file.record_id, false);
      expect(deleted).not.toHaveBeenCalled();
      expect((await f.files.readBytes(file.record_id)).bytes.toString()).toBe('original bytes');
      expect((await f.files.readBytes(message.attachments![0]!.file_id)).bytes.toString()).toBe('original bytes');
      f.mutate(file.record_id, 'archive');
      expect(f.lifecycle.preview(file.record_id)).toMatchObject({ archived: true, can_restore: true });
      await handlers['data.file.mutate'](request, client);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(f.files.get(file.record_id)?.hot_fields.archived).toBe(1);
      f.mutate(file.record_id, 'restore');
      expect(f.files.get(file.record_id)?.hot_fields.archived).toBe(0);
      expect((await f.store.listMessages('s'))[0]).toMatchObject({ content: message.content,
        attachments: [{ file_id: message.attachments![0]!.file_id }] });
    } finally { clock.mockRestore(); }
  });

  it('refuses a stale restore and cannot restore a permanently deleted file', async () => {
    const f = fixture(); const file = await f.ingest();
    await f.append('deleted', [{ file_id: file.record_id, media_class: 'document' }]);
    f.mutate(file.record_id, 'archive');
    const stale = f.lifecycle.preview(file.record_id);
    await f.ingest('new library content', 'New.txt'); f.mutate(file.record_id, 'archive');
    await expect(f.handlers['data.file.mutate']({ record_id: file.record_id, action: 'restore', revision: stale.revision }, client)).rejects.toThrow('usage changed');
    expect(f.files.get(file.record_id)?.hot_fields.archived).toBe(1);
    f.mutate(file.record_id, 'delete');
    const removed = f.lifecycle.preview(file.record_id);
    expect(removed).toMatchObject({ deleted: true, can_restore: false });
    await expect(f.handlers['data.file.mutate']({ record_id: file.record_id, action: 'restore', revision: removed.revision }, client)).rejects.toThrow('permanently deleted');
    expect(f.files.get(file.record_id)).toBeNull();
  });

  it('does not purge identical bytes retained by a different file and rejects released or changed read identities', async () => {
    const f = fixture(); const first = await f.ingest();
    const second = await f.files.ingest({ bytes: Buffer.from('original bytes'), filename: 'Other.txt',
      mime_type: 'text/plain', origin: 'webclient_upload', source_id: 'independent-upload' });
    const message = await f.append('release', [{ file_id: first.record_id, media_class: 'document' }]);
    const prepared = f.lifecycle.prepare(message.attachments!);
    f.store.deleteSession('s');
    expect(() => f.lifecycle.bind('message', 'late', 's', prepared)).toThrow('released');
    await f.ingest('replacement');
    expect(() => f.lifecycle.lease(first.record_id, first.hot_fields.content_hash)).toThrow('changed');
    f.mutate(first.record_id, 'delete');
    expect(listCollectionReferencedBlobHashes(f.db).has(second.hot_fields.content_hash)).toBe(true);
    expect((await f.files.readBytes(second.record_id)).bytes.toString()).toBe('original bytes');
  });

  it('opens legacy Messenger plans from the retained version after replacement but never revives an explicit purged version', async () => {
    const f = fixture(); const file = await f.ingest();
    const source = createMessengerAttachmentSource(f.files, join(f.dir, 'scratch'));
    const legacyPlan = source.snapshot(file.record_id);
    const message = await f.append('version', [{ file_id: file.record_id, media_class: 'document' }]);
    const exactPlan = source.snapshot(message.attachments![0]!.file_id);
    await f.ingest('replacement'); f.mutate(file.record_id, 'archive');
    const opened = await source.open(legacyPlan); await opened.dispose();
    f.mutate(file.record_id, 'delete');
    await f.ingest();
    await expect(source.open(exactPlan)).rejects.toMatchObject({ code: 'attachment_unavailable' });
  });

  it('holds read leases across database clients and releases them on errors', async () => {
    const f = fixture(); const file = await f.ingest();
    const release = f.lifecycle.lease(file.record_id);
    f.mutate(file.record_id, 'archive'); f.mutate(file.record_id, 'restore');
    expect(f.lifecycle.preview(file.record_id).in_use).toBe(true);
    expect(() => f.mutate(file.record_id, 'delete')).toThrow('currently in use'); release();
    const get = f.blobs.get; f.blobs.get = async () => { throw new Error('read failed'); };
    await expect(f.handlers['data.file.read']({ record_id: file.record_id }, client)).rejects.toThrow('read failed');
    f.blobs.get = get; expect(f.lifecycle.preview(file.record_id).in_use).toBe(false);
    f.mutate(file.record_id, 'delete');
  });

  it('migrates legacy message and encrypted queue references honestly, blocking deletion until queue indexing finishes', async () => {
    const f = fixture(); const file = await f.ingest();
    const first = await f.append('old', [{ file_id: file.record_id, media_class: 'document' }]);
    const ack = await f.queue.admit(f.command(file.record_id), 'legacy');
    // Simulate a pre-version database while preserving the actual encrypted command.
    f.db.prepare('UPDATE chat_messages SET attachments_blob=? WHERE message_id=?')
      .run(JSON.stringify([{ file_id: file.record_id, media_class: 'document' }]), first.id);
    f.db.prepare("DELETE FROM file_attachment_bindings WHERE kind='message'").run();
    const legacyPayload = await encodeChatContentForStorage(JSON.stringify(f.command(file.record_id)),
      { session_id: 's', message_id: `queue:${ack.turn_id}` }, f.key);
    f.db.prepare('UPDATE chat_turn_queue SET attachments_indexed=0,payload=? WHERE turn_id=?').run(legacyPayload, ack.turn_id);
    expect(() => f.lifecycle.preview(file.record_id)).toThrow('indexed');
    await f.queue.indexLegacyAttachments();
    expect((await f.store.listMessages('s'))[0]!.attachments?.[0]).toMatchObject({ legacy_capture: true, availability: 'available' });
    expect(f.lifecycle.preview(file.record_id)).toMatchObject({ message_count: 1, queued_count: 1 });
    expect(await f.queue.admit(f.command(file.record_id), 'after-upgrade')).toMatchObject({ turn_id: ack.turn_id, disposition: 'duplicate' });
    expect(await f.queue.admit(f.command(file.record_id), 'legacy')).toMatchObject({ turn_id: ack.turn_id, disposition: 'replayed' });
  });

  it('blocks deletion and preserves FIFO while allowing indexed conversations past unrelated legacy history', async () => {
    const f = fixture(); const file = await f.ingest();
    const old = await f.queue.admit(f.command(file.record_id), 'old');
    f.db.prepare('UPDATE chat_turn_queue SET attachments_indexed=0 WHERE turn_id=?').run(old.turn_id);
    await f.queue.admit(f.command(file.record_id, 'Same conversation waits'), 'later');
    f.store.createSession({ id: 'other' });
    const independent = await f.queue.admit(f.command(file.record_id, 'Other conversation', 'other'), 'other');
    expect(f.queue.claim('chat', worker)?.turn_id).toBe(independent.turn_id);
    expect(f.queue.claim('chat', worker)).toBeUndefined();
    expect(() => f.lifecycle.preview(file.record_id)).toThrow('indexed');
    await f.queue.indexLegacyAttachments();
    expect(f.queue.claim('chat', worker)?.turn_id).toBe(old.turn_id);
  });

  it('requires a paired client for impact and mutation and validates action/revision', async () => {
    const f = fixture(); const file = await f.ingest();
    for (const method of ['data.file.usage', 'data.file.mutate'] as const) {
      await expect(f.handlers[method]({ record_id: file.record_id, action: 'delete', revision: 'x' }, {} as WsClient))
        .rejects.toMatchObject({ code: 'unauthorized' });
    }
    await expect(f.handlers['data.file.mutate']({ record_id: file.record_id, action: 'restore', revision: 'x' }, { ...client, instance_id: null }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(f.handlers['data.file.usage']({ record_id: 'file:remote:any' }, client)).rejects.toMatchObject({ code: 'bad_request' });
    const preview = await f.handlers['data.file.usage']({ record_id: file.record_id }, client);
    expect(await f.handlers['data.file.mutate']({ record_id: file.record_id, revision: preview.revision, action: 'delete' }, client)).toMatchObject({ deleted: true });
  });
});


it('retains an output by its verified hash and preserves its metadata on reload', async () => {
  const f = fixture(); const saved = await f.ingest('a,b\n1,2\n', 'Export.csv');
  const hash = f.files.get(saved.record_id)!.hot_fields.content_hash;
  await expect(f.append('changed-output', [{ file_id: saved.record_id, media_class: 'document', content_hash: '0'.repeat(64) }])).rejects.toThrow(/changed before delivery/);
  const message = await f.store.appendMessage({ id: 'answer', session_id: 's', role: 'assistant', content: 'Attached.',
    target_server: 'self', picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' },
    attachments: [{ file_id: saved.record_id, media_class: 'document', content_hash: hash }] });
  const attached = message.attachments![0]!;
  expect(attached).toMatchObject({ filename: 'Export.csv', content_hash: hash, source_file_id: saved.record_id, availability: 'available' });
  expect(attached.file_id).not.toBe(saved.record_id);
  const reloaded = (await f.store.listMessages('s')).find(row => row.id === 'answer')!;
  expect(reloaded.attachments).toEqual(message.attachments);
  const read = await f.handlers['data.file.read']({ record_id: attached.file_id }, client);
  expect(Buffer.from(read.bytes_b64, 'base64').toString()).toBe('a,b\n1,2\n');
});


describe('rename a saved file', () => {
  it('changes only library metadata; historical and queued names, bytes and cloud provenance stay frozen', async () => {
    const f = fixture(); const original = await f.ingest();
    const cloud_capture = { remote_record_id: 'file:remote:captured', source_id: 'drive.work', provider: 'google', source_label: 'Work drive',
      remote_id: 'one', filename: 'Cloud original.txt', path: '/Clients/Cloud original.txt', observed_revision: 'v1',
      captured_at: 1, content_hash: original.hot_fields.content_hash };
    f.files.upsert({ ...original, hot_fields: { ...original.hot_fields, cloud_capture } });
    const before = f.files.get(original.record_id)!;
    const message = await f.append('past', [{ file_id: original.record_id, media_class: 'document' }]);
    const ack = await f.queue.admit(f.command(original.record_id), 'queued');
    const queued = await f.queue.read(f.queue.get(ack.turn_id)!);
    const selection = f.lifecycle.selection(original.record_id);
    const result = await f.handlers['data.file.rename']({ record_id: original.record_id, filename: 'Client notes.txt',
      revision: f.lifecycle.preview(original.record_id).revision }, client);
    expect(result).toMatchObject({ record_id: original.record_id, filename: 'Client notes.txt', can_rename: true, queued_count: 1, message_count: 1 });
    const after = f.files.get(original.record_id)!;
    expect(after).toEqual({ ...before, modified_at: expect.any(Number), hot_fields: { ...before.hot_fields, filename: 'Client notes.txt' } });
    expect(after.modified_at).toBeGreaterThan(before.modified_at);
    expect(result.modified_at).toBe(after.modified_at);
    expect(f.lifecycle.listSelections({ query: 'client notes' }).files).toEqual([expect.objectContaining({ filename: 'Client notes.txt', file_id: original.record_id })]);
    expect(f.lifecycle.listSelections({ query: 'Original' }).files).toEqual([]);
    expect(f.lifecycle.selection(original.record_id).selection_revision).not.toBe(selection.selection_revision);
    await expect(f.handlers['data.file.read']({ record_id: original.record_id }, client)).resolves.toMatchObject({ filename: 'Client notes.txt', bytes_b64: Buffer.from('original bytes').toString('base64') });
    await expect(f.handlers['data.file.read']({ record_id: message.attachments![0]!.file_id }, client)).resolves.toMatchObject({ filename: 'Original.txt', bytes_b64: Buffer.from('original bytes').toString('base64') });
    expect(await f.queue.read(f.queue.get(ack.turn_id)!)).toEqual(queued);
    expect((await f.store.listMessages('s')).find(row => row.id === 'past')!.attachments).toEqual(message.attachments);
    const future = await f.append('future', [{ file_id: original.record_id, media_class: 'document' }]);
    expect(future.attachments![0]).toMatchObject({ filename: 'Client notes.txt' });
    expect(future.attachments![0]!.file_id).not.toBe(message.attachments![0]!.file_id);
    expect(f.files.get(future.attachments![0]!.file_id)!.hot_fields.cloud_capture).toEqual(cloud_capture);
    const stale = f.command(original.record_id); stale.input.attachments = [selection];
    await expect(f.queue.admit(stale, 'stale-selection')).rejects.toThrow('changed');
  });

  it('requires a paired owner, rejects stale reviews and immutable or removed records, and keeps archive/restore usable', async () => {
    const f = fixture(); const file = await f.ingest();
    const message = await f.append('old', [{ file_id: file.record_id, media_class: 'document' }]);
    const args = { record_id: file.record_id, filename: 'Renamed.txt', revision: f.lifecycle.preview(file.record_id).revision };
    await expect(f.handlers['data.file.rename'](args, { ...client, instance_id: null })).rejects.toThrow('registered paired client');
    f.mutate(file.record_id, 'archive');
    await expect(f.handlers['data.file.rename'](args, client)).rejects.toThrow('changed');
    const archived = await f.handlers['data.file.rename']({ ...args, revision: f.lifecycle.preview(file.record_id).revision }, client);
    expect(archived).toMatchObject({ filename: 'Renamed.txt', archived: true, can_restore: true });
    expect(f.mutate(file.record_id, 'restore')).toMatchObject({ filename: 'Renamed.txt', archived: false });
    const version = message.attachments![0]!.file_id;
    expect(f.lifecycle.preview(version).can_rename).toBe(false);
    await expect(f.handlers['data.file.rename']({ ...args, record_id: version, revision: f.lifecycle.preview(version).revision }, client)).rejects.toThrow('Only a saved library');
    f.mutate(file.record_id, 'delete');
    await expect(f.handlers['data.file.rename']({ ...args, revision: f.lifecycle.preview(file.record_id).revision }, client)).rejects.toThrow('Only a saved library');
  });

  it('binds retries to the requested name and returns fresh state without rewriting a later name', async () => {
    const f = fixture(); const file = await f.ingest();
    const identity = () => f.db.prepare("SELECT revision FROM preapproval_resource_identity WHERE kind='file_source' AND key=?").get(`received:${file.record_id}`) as { revision: number };
    const start = identity().revision;
    const args = { record_id: file.record_id, filename: 'First.txt', revision: f.lifecycle.preview(file.record_id).revision };
    const first = await f.handlers['data.file.rename'](args, client);
    await expect(f.handlers['data.file.rename']({ ...args, filename: 'Different.txt' }, client)).rejects.toThrow('changed');
    await f.handlers['data.file.rename']({ ...args, filename: 'Original.txt', revision: first.revision }, client);
    const final = f.files.get(file.record_id);
    const replay = await f.handlers['data.file.rename'](args, client);
    expect(replay).toMatchObject({ filename: 'Original.txt', revision: f.lifecycle.preview(file.record_id).revision });
    expect(f.files.get(file.record_id)).toEqual(final);
    expect(identity().revision).toBe(start + 2); // Renaming back cannot resurrect an older approval identity.
    expect(f.db.prepare('SELECT count(*) AS n FROM file_lifecycle_receipts').get()).toEqual({ n: 2 });
  });

  it('rejects unsafe or oversized names without changing the record, and accepts a normalized Unicode name', async () => {
    const f = fixture(); const file = await f.ingest();
    const args = { record_id: file.record_id, revision: f.lifecycle.preview(file.record_id).revision };
    for (const filename of ['', '  ', '.', '..', '../secret', 'one/two', 'one\\two', '\nname', 'bad\u0000name', 'a'.repeat(256), '😀'.repeat(64)]) {
      await expect(f.handlers['data.file.rename']({ ...args, filename }, client)).rejects.toThrow('filename');
      expect(f.files.get(file.record_id)).toEqual(file);
    }
    const result = await f.handlers['data.file.rename']({ ...args, filename: '  Cafe\u0301.txt  ' }, client);
    expect(result.filename).toBe('Café.txt');
  });
  it('rolls back metadata and receipts when approval invalidation fails, then emits the committed change only once', async () => {
    const f = fixture(); const file = await f.ingest(); const before = f.lifecycle.preview(file.record_id);
    const events = vi.fn(); f.bus.subscribe('data.file.**', events);
    const identity = () => f.db.prepare("SELECT * FROM preapproval_resource_identity WHERE kind='file_source' AND key=?").get(`received:${file.record_id}`);
    const priorIdentity = identity();
    const invalidate = vi.fn(() => { throw new Error('Approval invalidation failed.'); });
    registerPreapprovalInvalidator(f.db, invalidate);
    const args = { record_id: file.record_id, filename: 'After review.txt', revision: before.revision };
    await expect(f.handlers['data.file.rename'](args, client)).rejects.toThrow('Approval invalidation failed');
    expect(f.files.get(file.record_id)).toEqual(file); expect(identity()).toEqual(priorIdentity);
    expect(f.lifecycle.preview(file.record_id)).toEqual(before);
    expect(f.db.prepare('SELECT count(*) AS n FROM file_lifecycle_receipts').get()).toEqual({ n: 0 });
    expect(events).not.toHaveBeenCalled();
    const accept = vi.fn(() => 1); registerPreapprovalInvalidator(f.db, accept);
    const result = await f.handlers['data.file.rename'](args, client);
    const renamed = f.files.get(file.record_id);
    expect(result.filename).toBe('After review.txt');
    expect(accept).toHaveBeenCalledWith('file_source', `received:${file.record_id}`, expect.any(String));
    expect(events).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ event_kind: 'updated', record_id: file.record_id,
      prev: expect.objectContaining({ filename: 'Original.txt' }), changed_fields: ['filename'],
      record: expect.objectContaining({ filename: 'After review.txt' }) }));
    await f.handlers['data.file.rename'](args, client);
    await f.handlers['data.file.rename']({ ...args, revision: result.revision }, client); // An explicit no-op is quiet too.
    expect(f.files.get(file.record_id)).toEqual(renamed); expect(events).toHaveBeenCalledTimes(1); expect(accept).toHaveBeenCalledTimes(1);
  });

});
