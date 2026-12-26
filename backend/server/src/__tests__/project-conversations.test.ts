import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ProjectConversationAddress, ProjectConversationMailRef } from '@recued/contracts';
import { createCollectionTable } from '../collections/table.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createProjectConversations } from '../work-entity-project-conversations.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const first = 1_800_000_000_000;
const project: ProjectConversationAddress = {
  project_id: 'launch', project_source_id: 'recued.project', project_created_at: first,
};
const other = { ...project, project_id: 'support' };
let db: Database.Database;
let store: ReturnType<typeof createWorkEntityStore>;
let collections: Map<string, ReturnType<typeof createCollectionTable>>;
let enrollments: Map<string, string>;
let service: ReturnType<typeof createProjectConversations>;

beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  store = createWorkEntityStore(db);
  store.registerSource({ id: project.project_source_id, top_tier_kind: 'project', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  for (const address of [project, other]) {
    store.writeProject({ id: address.project_id, source_id: address.project_source_id, title: address.project_id }, first);
  }
  collections = new Map(['work', 'other'].map(slug => [slug, createCollectionTable({ db, platform: 'mail', slug })]));
  enrollments = new Map([['work', 'work-v1'], ['other', 'other-v1']]);
  service = createProjectConversations({
    db, work: store, now: () => first + 100,
    getCollection: slug => {
      const table = collections.get(slug);
      return table && { get: table.get, list: table.list, accountEmail: slug + '@example.test' };
    },
    getIncarnation: slug => enrollments.get(slug) ?? null,
  });
});
afterEach(() => db.close());

const arrive = (slug: string, id: string, received_at: number, is_read: boolean, thread_id: string | null = 'quote', named: { sender_name?: string } = {}): ProjectConversationMailRef => {
  collections.get(slug)!.upsert({
    record_id: id, source_id: `native-${id}`, received_at, modified_at: received_at, size_bytes: 100,
    hot_fields: { subject: 'Quote ' + id, from: 'alex@example.test', ...named, is_read, thread_id },
    body_inline: 'Retained reply.',
  });
  return { slug, record_id: id, conversation: { thread_id, incarnation: enrollments.get(slug)!,
    ...(thread_id === null ? { single_message: { source_id: `native-${id}`, received_at } } : {}) } };
};

it('links a thread once per mailbox and projects new synced replies and unread messages', async () => {
  const firstMail = arrive('work', '1', first, false);
  const secondMail = arrive('work', '2', first + 1, true);
  const otherMail = arrive('other', '1', first, true);
  const resolver = createWorkEntityResolver(store);
  const handlers = makeWorkEntityCrudHandlers({ store, resolver, dispatchers: createWorkEntityDispatchers({ store, resolver }), projectConversations: service })!.handlers;
  const web = { instance_id: 'web', client_kind: 'webclient' } as never;
  await expect(handlers['work_entity.project.conversations.link']({ ...project, email: firstMail },
    { instance_id: 'bridge', client_kind: 'bridge' } as never)).rejects.toMatchObject({ code: 'unauthorized' });
  const work = await handlers['work_entity.project.conversations.link']({ ...project, email: firstMail }, web);
  expect(service.link({ ...project, email: secondMail })).toEqual(work);
  const separate = service.link({ ...project, email: otherMail });
  expect(separate.link_id).not.toBe(work.link_id);

  const reply = arrive('work', '3', first + 2, true, 'quote', { sender_name: 'Alex Reed' });
  const page = await handlers['work_entity.project.conversations.list'](project, web);
  expect(page.can_edit).toBe(true);
  expect(page.conversations).toHaveLength(2);
  expect(page.conversations.find(row => row.link_id === work.link_id)).toMatchObject({
    mailbox_slug: 'work', latest: { email: reply, subject: 'Quote 3', from: 'alex@example.test', sender_name: 'Alex Reed', snippet: 'Retained reply.', unread: true },
  });
  expect(page.conversations.find(row => row.link_id === separate.link_id)?.latest).not.toHaveProperty('sender_name');
  expect(page.conversations.find(row => row.link_id === separate.link_id)).toMatchObject({
    mailbox_slug: 'other', latest: { email: otherMail, unread: false },
  });

  collections.get('work')!.delete(firstMail.record_id);
  expect(service.list(project).conversations.find(row => row.link_id === work.link_id)?.latest)
    .toMatchObject({ email: reply, unread: false });
  expect(service.unlink({ ...other, ...work }).removed).toBe(false);
  expect(service.unlink({ ...project, ...work }).removed).toBe(true);
  expect(service.unlink({ ...project, ...work }).removed).toBe(false);
  expect(collections.get('work')!.get(reply.record_id)).toMatchObject({ hot_fields: { is_read: true } });
  expect(service.list(project).conversations.map(row => row.link_id)).toEqual([separate.link_id]);
});

it('keeps replaced mailboxes and recreated projects separate from their former links', () => {
  const email = arrive('work', '1', first, true);
  const original = service.link({ ...project, email });
  expect(() => service.link({ ...project, email: { ...email, conversation: { ...email.conversation, thread_id: 'another' } } }))
    .toThrow(expect.objectContaining({ code: 'resource_changed' }));
  enrollments.set('work', 'work-v2');
  const newMail = arrive('work', email.record_id, first + 1, false);
  expect(service.list(project).conversations).toMatchObject([{ ...original, latest: null }]);
  expect(() => service.link({ ...project, email })).toThrow(expect.objectContaining({ code: 'resource_changed' }));
  const newLink = service.link({ ...project, email: newMail });
  expect(newLink.link_id).not.toBe(original.link_id);
  store.deleteProject(project.project_id, { tombstone: true });
  expect(() => service.list(project)).toThrow(expect.objectContaining({ code: 'not_found' }));
  store.deleteProject(project.project_id);
  store.writeProject({ id: project.project_id, source_id: project.project_source_id, title: 'New launch' }, first + 1);
  expect(() => service.list(project)).toThrow(expect.objectContaining({ code: 'not_found' }));
  expect(service.list({ ...project, project_created_at: first + 1 }).conversations).toEqual([]);
  expect(collections.get('work')!.get(newMail.record_id)).not.toBeNull();
});

it('keeps links to messages without a thread scoped to the selected message', () => {
  const a = arrive('work', 'a', first, true, null);
  const b = arrive('work', 'b', first + 1, false, null);
  const link = service.link({ ...project, email: a });
  expect(service.list(project).conversations).toMatchObject([
    { ...link, latest: { email: a, unread: false } },
  ]);
  service.link({ ...project, email: b });
  expect(service.list(project).conversations).toHaveLength(2);
  const replacement = arrive('work', a.record_id, first + 2, true, null);
  expect(service.list(project).conversations.find(row => row.link_id === link.link_id)?.latest).toBeNull();
  expect(() => service.link({ ...project, email: a })).toThrow(expect.objectContaining({ code: 'resource_changed' }));
  expect(service.link({ ...project, email: replacement }).link_id).not.toBe(link.link_id);
});
