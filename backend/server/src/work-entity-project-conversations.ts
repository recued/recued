import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, type Project, type ProjectConversationAddress, type ProjectConversationLink,
  type ProjectConversationLinkRequest, type ProjectConversationsListRequest, type ProjectConversationsPage,
  type ProjectConversationUnlinkRequest,
} from '@recued/contracts';
import {
  getMailConversation, mailConversationItem, mailConversationThreadId, type MailConversationReadDeps,
} from './collections/mail/conversation-read.js';
import { mailThreadIdentity } from './storage/mail-work-store.js';
import { PROJECT_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';

const PAGE_SIZE = 30;
const validId = (value: unknown, max = 512): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value;
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const editable = (project: Project): boolean => project.sync_state === 'live' && !project.pending_write;

interface LinkedRow {
  link_id: string;
  linked_at: number;
  mailbox_slug: string;
  mailbox_incarnation: string;
  thread_id: string | null;
  seed_record_id: string;
  seed_source_id: string;
  seed_received_at: number;
}

export const createProjectConversations = (deps: MailConversationReadDeps & {
  db: Database.Database;
  work: Pick<WorkEntityStore, 'readProject'>;
  now?: () => number;
}) => {
  const { db } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_conversation_links (
      link_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      project_source_id TEXT NOT NULL,
      project_created_at INTEGER NOT NULL,
      linked_at INTEGER NOT NULL,
      mailbox_slug TEXT NOT NULL,
      mailbox_incarnation TEXT NOT NULL,
      thread_id TEXT,
      seed_record_id TEXT NOT NULL,
      seed_source_id TEXT NOT NULL,
      seed_received_at INTEGER NOT NULL,
      conversation_key TEXT NOT NULL,
      UNIQUE (project_id, project_source_id, project_created_at, mailbox_incarnation, conversation_key)
    );
    CREATE INDEX IF NOT EXISTS project_conversation_links_recent ON project_conversation_links
      (project_id, project_source_id, project_created_at, linked_at DESC, link_id DESC);
    CREATE TRIGGER IF NOT EXISTS unlink_mail_on_project_delete AFTER DELETE ON ${PROJECT_TABLE}
    BEGIN
      DELETE FROM project_conversation_links WHERE project_id = OLD.id;
    END;
  `);
  const scope = 'project_id = ? AND project_source_id = ? AND project_created_at = ?';
  const pageStart = db.prepare(`SELECT * FROM project_conversation_links WHERE ${scope}
    ORDER BY linked_at DESC, link_id DESC LIMIT ?`);
  const pageBefore = db.prepare(`SELECT * FROM project_conversation_links WHERE ${scope}
    AND (linked_at, link_id) < (?, ?) ORDER BY linked_at DESC, link_id DESC LIMIT ?`);
  const add = db.prepare(`INSERT INTO project_conversation_links
    (link_id, project_id, project_source_id, project_created_at, linked_at, mailbox_slug,
     mailbox_incarnation, thread_id, seed_record_id, seed_source_id, seed_received_at, conversation_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (project_id, project_source_id, project_created_at, mailbox_incarnation, conversation_key) DO NOTHING`);
  const existing = db.prepare(`SELECT link_id FROM project_conversation_links WHERE ${scope}
    AND mailbox_incarnation = ? AND conversation_key = ?`);
  const remove = db.prepare(`DELETE FROM project_conversation_links WHERE ${scope} AND link_id = ?`);

  const owner = (address: ProjectConversationAddress, write = false): Project => {
    if (!validId(address?.project_id) || !validId(address.project_source_id) || !timestamp(address.project_created_at)) {
      throw new RpcError('invalid_args', 'Open a project to manage its conversations.', 400);
    }
    const project = deps.work.readProject(address.project_id);
    if (!project || project.source_id !== address.project_source_id || project.created_at !== address.project_created_at
      || project.deleted_at != null || project.sync_state === 'orphaned' || project.sync_state === 'tombstoned') {
      throw new RpcError('not_found', 'This project is no longer available.', 404);
    }
    if (write && !editable(project)) throw new RpcError('resource_changed', 'Refresh this project before changing its conversations.', 409);
    return project;
  };
  const identity = (project: Project) => [project.id, project.source_id, project.created_at] as const;

  const describe = (row: LinkedRow): ProjectConversationLink => {
    const slug = row.mailbox_slug, thread_id = row.thread_id, incarnation = row.mailbox_incarnation;
    const link = { link_id: row.link_id, linked_at: row.linked_at, mailbox_slug: slug };
    const mailbox = deps.getCollection(slug);
    if (!mailbox || deps.getIncarnation(slug) !== incarnation) return { ...link, latest: null };
    const latest = thread_id === null ? mailbox.get(row.seed_record_id)
      : mailbox.list({ platform: 'mail', slug, filters: { thread_id }, limit: 1 })[0];
    const single = thread_id === null ? { source_id: row.seed_source_id, received_at: row.seed_received_at } : undefined;
    if (!latest || mailConversationThreadId(latest) !== thread_id
      || (single && (latest.source_id !== single.source_id || latest.received_at !== single.received_at))) {
      return { ...link, latest: null };
    }
    // Read flags across retained messages rather than only on the newest
    // message, which may be a sent reply or already read.
    const unread = thread_id === null ? latest : mailbox.list({
      platform: 'mail', slug, filters: { thread_id, is_read: false }, limit: 1,
    })[0];
    const { subject, from, sender_name, received_at, snippet, record_id } = mailConversationItem(latest);
    return { ...link, latest: {
      email: { slug, record_id, conversation: { thread_id, incarnation, ...(single ? { single_message: single } : {}) } },
      subject, from, ...(sender_name !== undefined ? { sender_name } : {}), received_at, snippet,
      unread: !!unread && mailConversationThreadId(unread) === thread_id && unread.hot_fields.is_read === false,
    } };
  };

  const link = db.transaction((input: ProjectConversationLinkRequest): { link_id: string } => {
    const project = owner(input, true);
    const email = input?.email, expected = email?.conversation, single = expected?.single_message;
    if (!email || !expected || !validId(expected.incarnation, 256)
      || (expected.thread_id === null ? !single || !validId(single.source_id, 4096) || !timestamp(single.received_at)
        : typeof expected.thread_id !== 'string' || !expected.thread_id.trim() || expected.thread_id.length > 4096 || single !== undefined)) {
      throw new RpcError('invalid_args', 'Open a saved mail conversation before linking it.', 400);
    }
    const conversation = getMailConversation(deps, {
      slug: email.slug, record_id: email.record_id, conversation: expected,
      expected_incarnation: expected.incarnation, expected_thread_id: expected.thread_id,
    });
    const { record_id, source_id, received_at } = conversation.anchor;
    const threadKey = mailThreadIdentity({ slug: conversation.slug, thread_id: conversation.thread_id, seed_record_id: record_id });
    const key = single ? JSON.stringify([threadKey, source_id, received_at]) : threadKey;
    const args = identity(project);
    const id = randomUUID();
    if (add.run(id, ...args, (deps.now ?? Date.now)(), conversation.slug, expected.incarnation,
      conversation.thread_id, record_id, source_id, received_at, key).changes) return { link_id: id };
    return existing.get(...args, expected.incarnation, key) as { link_id: string };
  });

  return {
    list(input: ProjectConversationsListRequest): ProjectConversationsPage {
      const project = owner(input);
      const before = input?.before;
      if (before !== undefined && (!before || !timestamp(before.linked_at) || !validId(before.link_id))) {
        throw new RpcError('invalid_args', 'Choose a valid conversation page.', 400);
      }
      const args = identity(project);
      const rows = (before === undefined ? pageStart.all(...args, PAGE_SIZE + 1)
        : pageBefore.all(...args, before.linked_at, before.link_id, PAGE_SIZE + 1)) as LinkedRow[];
      const page = rows.slice(0, PAGE_SIZE), cursor = page.at(-1);
      return {
        conversations: page.map(describe), can_edit: editable(project),
        ...(cursor && rows.length > PAGE_SIZE ? { next_cursor: { linked_at: cursor.linked_at, link_id: cursor.link_id } } : {}),
      };
    },
    link: link.immediate,
    unlink(input: ProjectConversationUnlinkRequest): { removed: boolean } {
      const project = owner(input, true);
      if (!validId(input.link_id)) throw new RpcError('invalid_args', 'Choose a linked conversation.', 400);
      return { removed: remove.run(...identity(project), input.link_id).changes > 0 };
    },
  };
};

export type ProjectConversations = ReturnType<typeof createProjectConversations>;
