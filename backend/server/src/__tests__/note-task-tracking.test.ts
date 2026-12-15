import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readNoteChecklist, type NoteChecklistStartRequest, type NoteTaskTrackingApply } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';

const first = 1_800_000_000_000;
const address = { note_id: 'meeting/二', note_created_at: first };
const noteBody = [
  '# Meeting', '', '- [ ] Send revised scope  ', '- [ ] Send revised scope',
  '* [x] Already checked', '1. [ ] Confirm the date', '',
  '```markdown', '- [ ] In the example', '```', '> - [ ] In a quote', '',
  '- After the meeting', '    - [ ] Nested follow-up', '', '          - [ ] Indented code', '',
].join('\r\n');
const owner = { instance_id: 'browser', client_kind: 'webclient' } as never;
const bridge = { instance_id: 'bridge', client_kind: 'bridge' } as never;

const setup = () => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver });
  const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, now: () => first + 100 })!.handlers;
  for (const kind of ['note', 'task'] as const) {
    store.registerSource({ id: `recued.${kind}`, top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  }
  store.writeNote({ id: address.note_id, source_id: 'recued.note', title: 'Meeting', body: noteBody, related_project_ids: ['project-one'] }, first);
  const review = () => handlers['work_entity.note.task_tracking.review'](address, owner);
  return {
    db, store, handlers, dispatchers, review,
    apply: (args: NoteTaskTrackingApply) => handlers['work_entity.note.task_tracking.apply'](args, owner),
    start: (args: NoteChecklistStartRequest) => handlers['work_entity.note.task_tracking.start'](args, owner),
    note: () => store.readNote(address.note_id)!,
  };
};
let f: ReturnType<typeof setup>;
beforeEach(() => { f = setup(); });
afterEach(() => f.db.close());

it('tracks only the reviewed unchecked lines and reuses their task links after reordering', async () => {
  await expect(f.handlers['work_entity.note.task_tracking.review'](address, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
  const initial = await f.review();
  expect(initial.available).toEqual([
    { line: 2, title: 'Send revised scope' }, { line: 3, title: 'Send revised scope' }, { line: 5, title: 'Confirm the date' },
    { line: 13, title: 'Nested follow-up' },
  ]);
  const args = { ...address, revision: initial.revision, lines: [2, 5] };
  await expect(f.handlers['work_entity.note.task_tracking.apply'](args, bridge)).rejects.toMatchObject({ code: 'unauthorized' });
  const noteEvents = vi.spyOn(f.dispatchers, 'ownerNoteWritten');
  const taskEvents = vi.spyOn(f.dispatchers, 'ownerTaskWritten');
  const saved = await f.apply(args);
  const [scope, date] = readNoteChecklist(saved.note.body).filter(item => !!item.task_id);
  expect(saved.note.related_project_ids).toEqual(['project-one']);
  const originalLines = noteBody.split('\r\n');
  originalLines[2] = `- [ ] Send revised scope [Task](#data/task/${scope!.task_id})  `;
  originalLines[5] = `1. [ ] Confirm the date [Task](#data/task/${date!.task_id})`;
  expect(saved.note.body).toBe(originalLines.join('\r\n'));
  expect(f.store.listNoteVersions(address.note_id).versions).toHaveLength(1);
  expect(f.store.listTasks()).toHaveLength(2);
  expect(f.store.readTask(scope!.task_id!)).toMatchObject({
    title: 'Send revised scope', body: 'Note: #data/note/meeting%2F%E4%BA%8C', done: false,
  });
  expect(await f.apply(args)).toEqual(saved);

  f.store.writeNote({ ...f.note(), body: ['Intro', ...originalLines.slice(0, 2), originalLines[3]!, originalLines[2]!, ...originalLines.slice(4)].join('\r\n') }, first + 200);
  await f.handlers['work_entity.task.mark_done']({ id: scope!.task_id!, done: true }, owner);
  expect(await f.review()).toMatchObject({
    available: [{ line: 3, title: 'Send revised scope' }, { line: 14, title: 'Nested follow-up' }],
    tracked: { [scope!.task_id!]: 'done', [date!.task_id!]: 'open' },
  });
  expect(await f.apply(args)).toMatchObject({ note: { body: f.note().body }, task_count: 2 });
  expect(noteEvents).toHaveBeenCalledTimes(1);
  expect(taskEvents).toHaveBeenCalledTimes(2);
  expect(f.store.listTasks()).toHaveLength(2);
});

it('refuses stale or ineligible selections and rolls back a failed batch', async () => {
  const { revision } = await f.review();
  const args = { ...address, revision, lines: [2, 5] };
  await expect(f.apply({ ...args, lines: [2, 8] })).rejects.toMatchObject({ code: 'resource_changed' });
  await expect(f.apply({ ...args, lines: [4] })).rejects.toMatchObject({ code: 'resource_changed' });
  f.store.writeNote({ ...f.note(), body: noteBody.replace('Confirm the date', 'Choose a date') }, first);
  await expect(f.apply(args)).rejects.toMatchObject({ code: 'resource_changed' });
  await expect(f.apply({ ...args, note_created_at: first + 1 })).rejects.toMatchObject({ code: 'not_found' });
  expect(f.store.listTasks()).toEqual([]);
  const current = await f.review();
  f.db.exec(`CREATE TRIGGER reject_test_task BEFORE INSERT ON data_task
    WHEN new.title = 'Choose a date' BEGIN SELECT RAISE(ABORT, 'fixture task write failed'); END`);
  await expect(f.apply({ ...args, revision: current.revision })).rejects.toThrow('fixture task write failed');
  expect(f.store.listTasks()).toEqual([]);
  expect((await f.review()).tracked).toEqual({});
  expect(f.note().body).toContain('Choose a date');
});

it('starts independent checklists from previously tracked and checked steps', async () => {
  const initial = await f.review();
  const tracked = await f.apply({ ...address, revision: initial.revision, lines: [2] });
  const priorTask = readNoteChecklist(tracked.note.body)[0]!.task_id!;
  await f.handlers['work_entity.task.mark_done']({ id: priorTask, done: true }, owner);
  const { revision } = await f.review();
  const input = { ...address, revision, title: 'November inspection', lines: [2, 4], request_id: randomUUID() };
  await expect(f.handlers['work_entity.note.task_tracking.start'](input, bridge))
    .rejects.toMatchObject({ code: 'unauthorized' });

  const one = await f.start(input);
  const two = await f.start({ ...input, title: 'December inspection', request_id: randomUUID() });
  const steps = readNoteChecklist(one.note.body);
  expect(one.note.body).toContain('[Source checklist](#data/note/meeting%2F%E4%BA%8C)');
  expect(steps.map(item => [item.text, item.checked])).toEqual([
    ['Send revised scope', false], ['Send revised scope', false], ['Already checked', false],
    ['Confirm the date', false], ['Nested follow-up', false],
  ]);
  const firstTask = steps[0]!.task_id!, secondTask = readNoteChecklist(two.note.body)[0]!.task_id!;
  expect(firstTask).not.toBe(priorTask);
  expect(secondTask).not.toBe(firstTask);
  expect(f.store.readTask(steps[2]!.task_id!)?.title).toBe('Already checked');
  expect(f.store.readTask(firstTask)?.body).toBe(`Note: #data/note/${encodeURIComponent(one.note.id)}`);

  await f.handlers['work_entity.task.mark_done']({ id: firstTask, done: true }, owner);
  const inspect = (note: typeof one.note) => f.handlers['work_entity.note.task_tracking.review']({
    note_id: note.id, note_created_at: note.created_at,
  }, owner);
  expect((await inspect(one.note)).tracked[firstTask]).toBe('done');
  expect((await inspect(two.note)).tracked[secondTask]).toBe('open');
  expect(f.note()).toEqual(tracked.note);

  f.store.writeNote({ ...f.note(), body: noteBody }, first + 200);
  expect(await f.start(input)).toEqual(one);
  await expect(f.start({ ...input, title: 'Different checklist' })).rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.store.listNotes().map(note => note.id).sort()).toEqual([address.note_id, one.note.id, two.note.id].sort());
  expect(f.store.listTasks()).toHaveLength(5);

  f.store.deleteNote(one.note.id, { tombstone: false });
  await expect(f.start(input)).rejects.toMatchObject({ code: 'not_found' });
});

it('rejects a changed source and can retry an atomic checklist save after a task write fails', async () => {
  const input = { ...address, revision: (await f.review()).revision, title: 'Second inspection',
    lines: [2, 5], request_id: randomUUID() };
  f.store.writeNote({ ...f.note(), body: noteBody.replace('Confirm the date', 'Check the new date') }, first);
  await expect(f.start(input)).rejects.toMatchObject({ code: 'resource_changed' });
  const reviewed = { ...input, revision: (await f.review()).revision };
  f.db.exec(`CREATE TRIGGER reject_checklist_task BEFORE INSERT ON data_task
    WHEN new.title = 'Check the new date' BEGIN SELECT RAISE(ABORT, 'fixture task write failed'); END`);
  await expect(f.start(reviewed)).rejects.toThrow('fixture task write failed');
  expect(f.store.listNotes().map(note => note.id)).toEqual([address.note_id]);
  expect(f.store.listTasks()).toEqual([]);

  f.db.exec('DROP TRIGGER reject_checklist_task');
  expect(await f.start(reviewed)).toMatchObject({ task_count: 2 });
  f.store.registerSource({ ...f.store.getSource('recued.task')!, write_capable: false });
  const untracked = await f.start({ ...reviewed, request_id: randomUUID(), lines: [] });
  expect(untracked.task_count).toBe(0);
  expect(readNoteChecklist(untracked.note.body).every(step => !step.checked && !step.task_id)).toBe(true);
});
