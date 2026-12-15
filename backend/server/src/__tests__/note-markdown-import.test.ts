import Database from 'better-sqlite3';
import { afterEach, expect, test } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, type NoteMarkdownImportPreviewRequest, type NoteMarkdownImportRequest, type NoteMarkdownImportUpdate } from '@recued/contracts';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import type { WsClient } from '../ws-server.js';

const resources: Array<() => void> = [];
afterEach(() => { for (const close of resources.splice(0).reverse()) close(); });

const setup = () => {
  const db = new Database(':memory:'); resources.push(() => db.close());
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db), bus = createWarehouseEventBus();
  resources.push(() => bus.dispose());
  store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID('note'), top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Notes', write_capable: true });
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, bus });
  const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers })!.handlers;
  const owner = { instance_id: 'owner', client_kind: 'webclient' } as WsClient;
  const eventSizes: number[] = [];
  bus.subscribe('**', () => { eventSizes.push(store.countNotes()); });
  return { db, store, dispatchers, handlers, owner, eventSizes,
    preview: (input: NoteMarkdownImportPreviewRequest) => handlers['work_entity.note.markdown_import.preview'](input, owner),
    apply: (input: NoteMarkdownImportRequest, revision: string, updates?: NoteMarkdownImportUpdate[]) =>
      handlers['work_entity.note.markdown_import.apply']({ ...input, revision, updates }, owner),
  };
};

const handoff: NoteMarkdownImportRequest = { folder: 'Team handbook', files: [
  { path: 'index.md', body: '# Handbook\r\n\r\n- [Decision](<decisions/Go live.md> "Decision record")\r\n- [Missing](./missing.md)\r\n\r\n'
    + '[Reference][go]\r\n\r\n[go]: decisions/Go%20live.md\r\n\r\n'
    + '`[Literal](decisions/Go%20live.md)`\r\n\r\n![Image](decisions/Go%20live.md)' },
  { path: 'decisions/Go live.md', body: '# Rollout\n\nKeep the allocation audit. [Handbook](../index.md) [Heading](../index.md#handbook)' },
] };

test('reviews an exact folder then saves linked, searchable notes together and reuses them after a lost reply', async () => {
  const f = setup();
  const bridge = { ...f.owner, client_kind: 'bridge' } as WsClient;
  await expect(f.handlers['work_entity.note.markdown_import.preview'](handoff, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
  const preview = await f.preview(handoff);
  expect(f.store.countNotes()).toBe(0);
  expect(preview.notes).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'index.md', state: 'new', linked_count: 2, unresolved_links: ['./missing.md'] }),
    expect.objectContaining({ path: 'decisions/Go live.md', state: 'new', linked_count: 1, unresolved_links: ['../index.md#handbook'] }),
  ]));
  await expect(f.handlers['work_entity.note.markdown_import.apply']({ ...handoff, revision: preview.revision }, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
  const result = await f.apply(handoff, preview.revision);
  expect(result.created_count).toBe(2);
  const handbook = result.notes.find(note => note.path === 'index.md')!.note_id!;
  const decision = result.notes.find(note => note.path === 'decisions/Go live.md')!.note_id!;
  const target = `#data/note/${decision}`;
  expect(f.store.readNote(handbook)?.body).toBe(handoff.files[0]!.body
    .replace('<decisions/Go live.md>', target).replace('[go]: decisions/Go%20live.md', `[go]: ${target}`));
  expect(f.store.readNote(decision)?.body).toBe(handoff.files[1]!.body.replace('(../index.md)', `(#data/note/${handbook})`));
  expect(f.eventSizes).toEqual([2, 2]);
  const { groups } = await f.handlers['work_entity.search']({ kind: 'note', query: 'allocation audit' }, f.owner);
  expect(groups[0]?.matches.map(match => match.id)).toEqual([decision]);
  expect(await f.apply(handoff, preview.revision)).toMatchObject({ created_count: 0 });
  expect(f.store.countNotes()).toBe(2);
  expect(f.eventSizes).toEqual([2, 2]);

  await f.dispatchers.noteUpdate({ id: decision, body: 'Owner edit' });
  const changed = { ...handoff, files: [handoff.files[0]!, { ...handoff.files[1]!, body: 'Revised file on disk' }] };
  const duplicate = await f.preview(changed);
  expect(duplicate.notes.map(note => note.state).sort()).toEqual(['changed', 'imported']);
  expect((await f.apply(changed, duplicate.revision)).created_count).toBe(0);
  expect(f.store.readNote(decision)?.body).toBe('Owner edit');
});

test('rejects a stale review and rolls back the folder when a note cannot be written', async () => {
  const f = setup();
  const review = await f.preview(handoff);
  const modified = { ...handoff, files: handoff.files.map(file => ({ ...file, body: `${file.body}\nNew file text` })) };
  await expect(f.apply(modified, review.revision)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.store.countNotes()).toBe(0);
  f.db.exec(`CREATE TRIGGER stop_handbook BEFORE INSERT ON data_note WHEN NEW.title = 'index'
    BEGIN SELECT RAISE(ABORT, 'simulated note write failure'); END`);
  await expect(f.apply(handoff, review.revision)).rejects.toThrow();
  expect(f.store.countNotes()).toBe(0);
  expect(f.store.searchIdsByText('note', 'allocation', 5)).toEqual([]);
  expect(f.eventSizes).toEqual([]);
});


test('updates only the selected note, keeps its links, and restores the local edit from Versions', async () => {
  const f = setup();
  const initial = await f.apply(handoff, (await f.preview(handoff)).revision);
  const handbook = initial.notes.find(note => note.path === 'index.md')!.note_id!;
  const decision = initial.notes.find(note => note.path === 'decisions/Go live.md')!.note_id!;
  const handbookBody = f.store.readNote(handbook)!.body;
  const localBody = 'Keep the signed approval in Recued.';
  const { note: local } = await f.dispatchers.noteUpdate({
    id: decision, body: localBody, title: 'Approval details', related_project_ids: ['existing-project'],
    source_extension_blob: { ...f.store.readNote(decision)!.source_extension_blob, local_label: 'preserve' },
  });
  const revised = { ...handoff, files: [
    { path: 'index.md', body: 'A second file changed on disk.' },
    { path: 'decisions/Go live.md', body: 'Use the supplier pilot. [Handbook](../index.md)' },
  ] };
  const reviewed = await f.preview({ ...revised, compare_path: revised.files[1]!.path });
  const comparison = reviewed.comparison!;
  expect(comparison).toMatchObject({
    saved_markdown: localBody,
    incoming_markdown: `Use the supplier pilot. [Handbook](#data/note/${handbook})`,
  });
  const update = [{ path: comparison.path, review_token: comparison.review_token }];
  const result = await f.apply(revised, reviewed.revision, update);
  expect(result).toMatchObject({ created_count: 0, updated_count: 1 });
  expect(f.store.readNote(decision)).toMatchObject({
    id: decision, title: local.title, body: comparison.incoming_markdown, created_at: local.created_at,
    related_project_ids: local.related_project_ids, source_extension_blob: { local_label: 'preserve' },
  });
  expect(f.store.readNote(handbook)?.body).toBe(handbookBody);
  expect(handbookBody).toContain(`#data/note/${decision}`);
  expect(f.store.searchIdsByText('note', 'supplier pilot', 5)).toEqual([decision]);

  const { versions: [latest] } = await f.handlers['work_entity.note.versions.list']({ id: decision }, f.owner);
  const versionRequest = { id: decision, version: latest!.version };
  const version = await f.handlers['work_entity.note.versions.preview'](versionRequest, f.owner);
  expect(version.saved.body).toBe(localBody);
  const restored = await f.handlers['work_entity.note.versions.restore']({
    ...versionRequest, expected_revision: version.expected_revision,
  }, f.owner);
  expect(restored).toMatchObject({ restored: true, entity: { id: decision, body: localBody } });
  // A late retry of the original import cannot overwrite the restored version.
  expect(await f.apply(revised, reviewed.revision, update)).toMatchObject({ created_count: 0, updated_count: 0 });
  expect(f.store.readNote(decision)?.body).toBe(localBody);
});

test('a changed local note invalidates its comparison before any folder writes', async () => {
  const f = setup();
  const initial = await f.apply(handoff, (await f.preview(handoff)).revision);
  const decision = initial.notes.find(note => note.path === 'decisions/Go live.md')!.note_id!;
  const revised = { ...handoff, files: [
    handoff.files[0]!, { ...handoff.files[1]!, body: 'Revised file on disk' }, { path: 'Follow-up.md', body: 'New follow-up' },
  ] };
  const reviewed = await f.preview({ ...revised, compare_path: revised.files[1]!.path });
  const { path, review_token } = reviewed.comparison!;
  await f.dispatchers.noteUpdate({ id: decision, body: 'Edit after the comparison' });
  await expect(f.apply(revised, reviewed.revision, [{ path, review_token }])).rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.store.countNotes()).toBe(2);
  expect(f.store.readNote(decision)?.body).toBe('Edit after the comparison');
});

test('relinks an exact rename to the same note and imports later edits at its new path', async () => {
  const f = setup();
  const imported = await f.apply(handoff, (await f.preview(handoff)).revision);
  const handbook = imported.notes.find(note => note.path === 'index.md')!.note_id!;
  const previousFile = handoff.files[1]!;
  const id = imported.notes.find(note => note.path === previousFile.path)!.note_id!;
  const movedFile = { ...previousFile, path: 'decisions/Release notes.md' };
  const renamed = { ...handoff, files: [handoff.files[0]!, movedFile] };

  await f.dispatchers.noteUpdate({ id, title: 'Release record', body: 'Signed by the project owner.', related_project_ids: ['launch'] });
  const before = await f.preview(renamed);
  expect(before.notes.find(item => item.path === movedFile.path)?.relink).toEqual({
    note_id: id, title: 'Release record', from_path: previousFile.path,
  });
  const relink = f.handlers['work_entity.note.markdown_import.relink'];
  const request = { ...renamed, path: movedFile.path, note_id: id, revision: before.revision };
  await expect(relink(request, { ...f.owner, client_kind: 'bridge' } as WsClient)).rejects.toMatchObject({ code: 'unauthorized' });
  const { note: local } = await f.dispatchers.noteUpdate({ id, body: 'Updated signature from the owner.' });
  await expect(relink(request, f.owner)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.store.readNote(id)?.source_extension_blob?.markdown_import).toMatchObject({ path: previousFile.path });

  const requestNow = { ...request, revision: (await f.preview(renamed)).revision };
  const { versions } = await f.handlers['work_entity.note.versions.list']({ id }, f.owner);
  const result = await relink(requestNow, f.owner);
  expect(result.notes.find(item => item.path === movedFile.path)).toMatchObject({ state: 'imported', note_id: id });
  expect(f.store.readNote(id)).toMatchObject({
    id, title: local.title, body: local.body, created_at: local.created_at, related_project_ids: local.related_project_ids,
    source_extension_blob: { markdown_import: { path: movedFile.path } },
  });
  expect((await f.handlers['work_entity.note.versions.list']({ id }, f.owner)).versions).toEqual(versions);
  const events = f.eventSizes.length;
  expect(await relink(requestNow, f.owner)).toEqual(result);
  expect(f.eventSizes).toHaveLength(events);
  expect(f.store.countNotes()).toBe(2);

  const later = { ...renamed, files: [
    renamed.files[0]!, { ...movedFile, body: 'The release is approved. [Handbook](../index.md)' },
    { ...previousFile, body: '[Current release](Release%20notes.md)' },
  ] };
  const reviewed = await f.preview({ ...later, compare_path: movedFile.path });
  const { path, review_token } = reviewed.comparison!;
  expect(reviewed.comparison?.saved_markdown).toBe(local.body);
  const applied = await f.apply(later, reviewed.revision, [{ path, review_token }]);
  const newId = applied.notes.find(item => item.path === previousFile.path)!.note_id!;
  expect(applied).toMatchObject({ created_count: 1, updated_count: 1 });
  expect(newId).not.toBe(id);
  expect(f.store.readNote(id)?.body).toBe(`The release is approved. [Handbook](#data/note/${handbook})`);
  expect(f.store.readNote(newId)?.body).toBe(`[Current release](#data/note/${id})`);
  expect(f.store.readNote(handbook)?.body).toContain(`#data/note/${id}`);
  expect(await f.apply(later, reviewed.revision, [{ path, review_token }])).toMatchObject({ created_count: 0, updated_count: 0 });
});

test('offers a relink only for a unique missing source and still allows a separate import', async () => {
  const f = setup();
  const old = { path: 'brief.md', body: 'The client brief.' };
  const next = { ...old, path: 'launch-brief.md' };
  const input = { folder: 'Project', files: [old] };
  const initial = await f.apply(input, (await f.preview(input)).revision);
  const id = initial.notes[0]!.note_id;
  const copy = await f.preview({ ...input, files: [old, next] });
  expect(copy.notes.find(note => note.path === next.path)?.relink).toBeUndefined();
  expect((await f.preview({ folder: 'Other project', files: [next] })).notes[0]?.relink).toBeUndefined();
  const many = await f.preview({ ...input, files: [next, { ...next, path: 'second-brief.md' }] });
  expect(many.notes.every(note => !note.relink)).toBe(true);

  const separate = { ...input, files: [next] };
  const review = await f.preview(separate);
  expect(review.notes[0]?.relink?.note_id).toBe(id);
  const added = await f.apply(separate, review.revision);
  expect(added.created_count).toBe(1);
  expect(added.notes[0]?.note_id).not.toBe(id);
  const twoMatches = await f.preview({ ...input, files: [{ ...old, path: 'another-brief.md' }] });
  expect(twoMatches.notes[0]?.relink).toBeUndefined();
});
