import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID } from '@recued/contracts';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { handleWorkEntityGet, handleWorkEntityUpsert, makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import type { WsClient } from '../ws-server.js';

const resources: Array<() => void> = [];
afterEach(() => { for (const close of resources.splice(0).reverse()) close(); });
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'note-conditional-')); resources.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Database(join(dir, 'notes.db')); db.pragma('journal_mode = WAL'); resources.push(() => db.close()); ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db); store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID('note'), top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Notes', write_capable: true });
  const other = new Database(join(dir, 'notes.db')); resources.push(() => other.close()); const peer = createWorkEntityStore(other);
  const resolver = createWorkEntityResolver(store), bus = createWarehouseEventBus(), events: unknown[] = []; bus.subscribe('**', event => { events.push(event); });
  const dispatchers = createWorkEntityDispatchers({ store, resolver, bus, now: () => 1000 });
  const deps = { store, resolver, dispatchers };
  const note = store.writeNote({ id: 'destination', title: 'Project research', body: 'Original text', source_id: RECUED_BUILTIN_SOURCE_ID('note') }, 1000);
  const read = () => handleWorkEntityGet(deps, { kind: 'note', id: note.id });
  return { db, deps, store, peer, note, read, events };
};

test('a guarded note Save keeps other fields and publishes a new editing revision', async () => {
  const f = setup(), opened = await f.read(); expect(opened.note_edit_revision).toMatch(/^[a-f0-9]{64}$/u);
  const result = await handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, body: 'Original text\n\n> Captured passage', expected_revision: opened.note_edit_revision! });
  expect(result.entity._kind === 'note' && result.entity.body).toBe('Original text\n\n> Captured passage');
  expect(f.store.readNote(f.note.id)?.title).toBe('Project research'); expect(f.events).toHaveLength(1);
  expect((await f.read()).note_edit_revision).not.toBe(opened.note_edit_revision);
});

test('local note saves keep changed text and restore it through the paired owner path', async () => {
  const f = setup();
  const id = 'handoff';
  f.store.writeNote({ id, source_id: RECUED_BUILTIN_SOURCE_ID('note'), body: 'Keep the signed copy.', related_project_ids: ['current-project'] }, 900);
  await handleWorkEntityUpsert(f.deps, { kind: 'note', id, title: 'Handoff', body: 'Edited handoff' });
  await f.deps.dispatchers.noteUpdate({ id, body: 'Approved rewrite' });
  await handleWorkEntityUpsert(f.deps, { kind: 'note', id, related_contact_ids: ['linked-after-edit'] });

  const handlers = makeWorkEntityCrudHandlers(f.deps)!.handlers;
  const browser = { instance_id: 'owner', client_kind: 'webclient' } as WsClient;
  const bridge = { ...browser, client_kind: 'bridge' } as WsClient;
  await expect(handlers['work_entity.note.versions.list']({ id }, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
  const { versions } = await handlers['work_entity.note.versions.list']({ id }, browser);
  expect(versions).toHaveLength(2);
  expect(versions.map(version => version.title)).toEqual(['Handoff', null]);
  const previous = { id, version: versions[1]!.version };
  const comparison = await handlers['work_entity.note.versions.preview'](previous, browser);
  expect(comparison.current.body).toBe('Approved rewrite');
  expect(comparison.saved.body).toBe('Keep the signed copy.');
  expect(comparison.attachment_changes).toBeUndefined();

  const request = { ...previous, expected_revision: comparison.expected_revision };
  await expect(handlers['work_entity.note.versions.restore']({ ...request, restore_attachments: true }, browser))
    .rejects.toMatchObject({ code: 'resource_changed' });
  const result = await handlers['work_entity.note.versions.restore'](request, browser);
  expect(result).toMatchObject({
    restored: true, entity: { id, body: 'Keep the signed copy.', related_project_ids: ['current-project'], related_contact_ids: ['linked-after-edit'] },
  });
  expect(f.store.readNote(id)?.title).toBeUndefined();
  const newest = f.store.listNoteVersions(id).versions[0]!;
  expect(f.store.previewNoteVersion(id, newest.version).saved.body).toBe('Approved rewrite');
  await expect(handlers['work_entity.note.versions.restore'](request, browser)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.events).toHaveLength(4);
});

test('a reviewed version expires after independent saves even if they put back the same text', async () => {
  const { store, peer, note, read } = setup();
  const current = store.writeNote({ ...note, body: 'Reviewed current text' }, 1000);
  const version = store.listNoteVersions(note.id).versions[0]!.version;
  const reviewed = store.previewNoteVersion(note.id, version);
  const editRevision = (await read()).note_edit_revision;
  peer.writeNote({ ...current, body: 'Intervening change' }, 1000);
  peer.writeNote(current, 1000);
  expect((await read()).note_edit_revision).toBe(editRevision);
  expect(() => store.restoreNoteVersion({ id: note.id, version, expected_revision: reviewed.expected_revision })).toThrow('This note changed.');
  expect(store.readNote(note.id)?.body).toBe(current.body);
});

test('note history stays bounded, follows soft deletion and is erased on permanent deletion', () => {
  const { db, store, note, deps } = setup();
  for (let save = 1; save <= 12; save++) store.writeNote({ ...note, body: `Edit ${save}`, updated_at: 1000 + save }, 1000 + save);
  const versions = store.listNoteVersions(note.id).versions;
  expect(versions).toHaveLength(10);
  expect(store.previewNoteVersion(note.id, versions[9]!.version).saved.body).toBe('Edit 2');
  const current = store.readNote(note.id)!;
  deps.dispatchers.moveWorkToDeleted('note', note.id, { created_at: current.created_at, updated_at: current.updated_at });
  expect(() => store.listNoteVersions(note.id)).toThrow('Version history is unavailable');
  const deleted = store.listDeletedWork(undefined, 1).items[0]!;
  deps.dispatchers.restoreDeletedWork({ kind: 'note', id: note.id, deletion_id: deleted.deletion_id });
  expect(store.listNoteVersions(note.id).versions).toEqual(versions);
  expect(store.deleteNote(note.id)).toBe(true);
  expect(db.prepare('SELECT COUNT(*) AS total FROM data_note_versions WHERE note_id = ?').get(note.id)).toEqual({ total: 0 });
});

test('another SQLite client changing the note in the same millisecond refuses an older draft', async () => {
  const f = setup(), opened = await f.read();
  f.peer.writeNote({ ...f.note, body: 'A colleague changed this', updated_at: f.note.updated_at }, 1000);
  await expect(handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, body: 'Older draft plus quotation', expected_revision: opened.note_edit_revision! })).rejects.toMatchObject({ code: 'conflict' });
  expect(f.store.readNote(f.note.id)?.body).toBe('A colleague changed this'); expect(f.events).toEqual([]);
});

test('a shared append waits for a fresh review and replays once after later edits', async () => {
  const f = setup();
  const append = makeWorkEntityCrudHandlers(f.deps)!.handlers['work_entity.note.shared_append'];
  const browser = { instance_id: 'owner', client_kind: 'webclient' } as WsClient;
  const request = { id: f.note.id, request_id: 'bd0aba65-a2c0-4567-a814-c3f8c7dca76e',
    body: 'Source: <https://example.test/reference>\n\nShared passage.',
    expected_revision: (await f.read()).note_edit_revision! };
  await expect(append(request, { ...browser, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  const edited = f.peer.writeNote({ ...f.note, body: 'Edited from another device.', related_project_ids: ['original-project'] }, 2000);
  expect(await append(request, browser)).toMatchObject({ state: 'note_changed' });
  expect(f.store.readNote(f.note.id)?.body).toBe(edited.body);
  expect(f.events).toHaveLength(0);

  const reviewed = { ...request, expected_revision: (await f.read()).note_edit_revision! };
  const applied = await append(reviewed, browser);
  expect(applied).toEqual({ state: 'appended', id: f.note.id, request_id: request.request_id });
  const saved = f.store.readNote(f.note.id)!;
  expect(saved).toMatchObject({ title: f.note.title, body: edited.body + '\n\n' + request.body, related_project_ids: edited.related_project_ids });
  expect(f.store.listNoteVersions(f.note.id).versions).toHaveLength(2);

  f.peer.writeNote({ ...saved, body: 'Later rewrite.' }, 3000);
  expect(await append(reviewed, browser)).toEqual(applied);
  await expect(append({ ...reviewed, body: 'Different content' }, browser)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.store.readNote(f.note.id)?.body).toBe('Later rewrite.');
  expect(f.events).toHaveLength(1);
  expect(f.store.deleteNote(f.note.id)).toBe(true);
  expect(await append(reviewed, browser)).toMatchObject({ state: 'note_unavailable' });
  expect(f.store.readNote(f.note.id)).toBeNull();
});

test('a peer edit during asynchronous write preparation is checked again inside the write transaction', async () => {
  const f = setup(), opened = await f.read();
  const saving = handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, body: 'Older draft plus quotation', expected_revision: opened.note_edit_revision! });
  f.peer.writeNote({ ...f.note, body: 'Won during preparation', updated_at: f.note.updated_at }, 1000);
  await expect(saving).rejects.toMatchObject({ code: 'conflict' });
  expect(f.store.readNote(f.note.id)?.body).toBe('Won during preparation'); expect(f.events).toEqual([]);
});

test('a conditional store write cannot resurrect a removed note or overwrite its replacement', async () => {
  const f = setup(), opened = await f.read(); f.peer.deleteNote(f.note.id);
  expect(() => f.store.writeNote({ ...f.note, body: 'Stale draft', expected_revision: opened.note_edit_revision! }, 1000)).toThrow('note changed');
  expect(f.store.readNote(f.note.id)).toBeNull();
  f.peer.writeNote({ ...f.note, body: 'Replacement record', created_at: 2000 }, 2000);
  expect(() => f.store.writeNote({ ...f.note, body: 'Stale draft', expected_revision: opened.note_edit_revision! }, 2000)).toThrow('note changed');
  expect(f.store.readNote(f.note.id)?.body).toBe('Replacement record');
});

test('malformed revision guards fail without writing while ordinary updates remain compatible', async () => {
  const f = setup(); await expect(handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, body: 'Rejected', expected_revision: '' })).rejects.toMatchObject({ code: 'bad_request' });
  expect(f.store.readNote(f.note.id)?.body).toBe('Original text'); expect(f.events).toEqual([]);
  await handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, body: 'Ordinary editor update' }); expect(f.store.readNote(f.note.id)?.body).toBe('Ordinary editor update');
});

test('a guarded relationship-only Save preserves exact content and all other relationship arrays', async () => {
  const f = setup();
  f.store.writeNote({ ...f.note, body: 'Exact quotation\r\n\r\n> α\n', related_project_ids: ['keep-project'],
    related_contact_ids: ['keep-contact'], related_calendar_event_ids: ['keep-event'], related_mail_thread_ids: ['keep-thread'] }, 1000);
  const opened = await f.read();
  await handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, expected_revision: opened.note_edit_revision!, related_project_ids: ['keep-project', 'target'] });
  expect(f.store.readNote(f.note.id)).toMatchObject({ title: 'Project research', body: 'Exact quotation\r\n\r\n> α\n',
    related_project_ids: ['keep-project', 'target'], related_contact_ids: ['keep-contact'], related_calendar_event_ids: ['keep-event'], related_mail_thread_ids: ['keep-thread'] });
  expect(f.events).toHaveLength(1);
});

test('a relationship edit during preparation refuses an older relationship patch without losing either array', async () => {
  const f = setup(), opened = await f.read();
  const saving = handleWorkEntityUpsert(f.deps, { kind: 'note', id: f.note.id, expected_revision: opened.note_edit_revision!, related_contact_ids: ['target-contact'] });
  f.peer.writeNote({ ...f.note, related_project_ids: ['peer-project'] }, 1000);
  await expect(saving).rejects.toMatchObject({ code: 'conflict' });
  expect(f.store.readNote(f.note.id)).toMatchObject({ body: 'Original text', related_project_ids: ['peer-project'], related_contact_ids: [] });
  expect(f.events).toEqual([]);
});
