import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, isReservedLocalRpc, reminderMailReference, type TaskMailUpdateRequest } from '@recued/contracts';
import { createCollectionTable } from '../collections/table.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createTaskUpdates } from '../work-entity-task-updates.js';
import type { WsClient } from '../ws-server.js';

const now = Date.parse('2026-12-04T15:00:00Z');
const own = RECUED_BUILTIN_SOURCE_ID('task');
const web = { client_kind: 'webclient', instance_id: 'owner' } as WsClient;
let db: Database.Database;
let fixture: ReturnType<typeof setup>;

const setup = () => {
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db), resolver = createWorkEntityResolver(work);
  work.registerSource({ id: own, top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  work.registerSource({ id: 'other.task', top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Other', write_capable: true });
  const task = work.writeTask({ id: 'delivery', source_id: own, title: 'Confirm delivery date', body: 'Ask about dispatch.' }, now);
  const other = work.writeTask({ id: 'other', source_id: 'other.task', title: 'Delivery in another source' }, now);
  const mail = createCollectionTable({ db, platform: 'mail', slug: 'work' });
  const message = { record_id: 'mail-friday', source_id: 'supplier-friday', received_at: now - 1000, modified_at: now, size_bytes: 100,
    hot_fields: { subject: 'Friday delivery', thread_id: 'delivery' }, body_inline: 'Friday works.' };
  mail.upsert(message);
  let incarnation = 'first-mailbox';
  const ref = reminderMailReference('work', message, incarnation)!;
  const taskUpdates = createTaskUpdates({ db, work, getIncarnation: () => incarnation, now: () => now,
    getMail: (slug, id) => slug === 'work' ? mail.get(id) : null });
  const handlers = makeWorkEntityCrudHandlers({ store: work, resolver,
    dispatchers: createWorkEntityDispatchers({ store: work, resolver }), taskUpdates })!.handlers;
  const request: TaskMailUpdateRequest = { task_id: task.id, task_created_at: task.created_at, request_id: randomUUID(),
    note: 'Supplier confirmed Friday.', email: ref };
  return { work, task, other, mail, handlers, request, updates: taskUpdates, replaceMailbox() { incarnation = 'replacement'; } };
};

beforeEach(() => { db = new Database(':memory:'); fixture = setup(); });
afterEach(() => db.close());

it('appends one dated update per request through the paired webclient and reads it back on the selected task', async () => {
  const { task, other, work, handlers, request } = fixture;
  const add = handlers['work_entity.task.updates.add'];
  expect(isReservedLocalRpc('work_entity.task.updates.add')).toBe(true);
  await expect(add(request, { ...web, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(add({ ...request, task_id: other.id }, web)).rejects.toMatchObject({ code: 'resource_changed' });
  const [saved, replay] = await Promise.all([add(request, web), add(request, web)]);
  expect(replay).toEqual(saved);
  expect(saved).toEqual({ task_id: task.id, task_created_at: task.created_at,
    entry: { id: request.request_id, recorded_at: now, note: request.note, email: { ref: request.email, subject: 'Friday delivery' } } });
  await expect(add({ ...request, note: 'A different note.' }, web)).rejects.toMatchObject({ code: 'conflict' });
  expect(work.readTask(task.id)).toEqual(task);
  const view = await handlers['work_entity.get']({ kind: 'task', id: task.id }, web);
  expect(view.entity).toMatchObject({ id: task.id, updates: { entries: [saved.entry] } });
});

it('keeps the saved note when the email becomes unavailable and fences mailbox and task replacements', async () => {
  const { task, work, handlers, request, updates, replaceMailbox } = fixture;
  const add = handlers['work_entity.task.updates.add'];
  const saved = await add(request, web);
  replaceMailbox();
  expect(updates.read(task)?.entries).toEqual([{ ...saved.entry, email: null }]);
  await expect(add(request, web)).resolves.toEqual({ ...saved, entry: { ...saved.entry, email: null } });
  await expect(add({ ...request, request_id: randomUUID() }, web)).rejects.toMatchObject({ code: 'resource_changed' });

  expect(work.deleteTask(task.id, { tombstone: false })).toBe(true);
  const replacement = work.writeTask({ id: task.id, source_id: own, title: 'Replacement task' }, now + 1);
  expect(updates.read(replacement)).toEqual({ entries: [] });
  await expect(add(request, web)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(db.prepare('SELECT count(*) AS n FROM task_mail_updates').get()).toEqual({ n: 0 });
});

it('pages a task’s updates in append order even when their recorded times tie', () => {
  const { task, request, updates } = fixture;
  const saved = Array.from({ length: 21 }, (_, index) => updates.add({ ...request, request_id: randomUUID(), note: 'Update ' + index }).entry);
  const page = updates.read(task)!;
  expect(page.entries).toEqual(saved.slice(1).reverse());
  expect(updates.read(task, page.next_before)).toEqual({ entries: [saved[0]] });
});
