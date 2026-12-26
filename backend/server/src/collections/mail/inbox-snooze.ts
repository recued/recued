import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, type CollectionRecord, type MailInboxListRequest, type MailInboxListResult,
  type MailSnoozeChangeRequest, type MailSnoozeState,
} from '@recued/contracts';
import type { CollectionTable } from '../table.js';
import type { MailProvider } from './provider.js';

interface Snooze {
  revision: string;
  wake_at: number;
  returned_at: number | null;
}
interface InboxRow {
  record_id: string;
  sort_at: number;
  snoozed_until?: number;
  returned_at?: number;
  thread_id?: string;
  revision?: string;
}
const validId = (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 4096;
const validDate = (at: unknown): at is number =>
  typeof at === 'number' && Number.isSafeInteger(at) && Math.abs(at) <= 8.64e15;
const openAgain = () => new RpcError('resource_changed', 'The conversation changed. Refresh the conversation and try again.', 409);
const thread = (alias: 'm' | 'anchor') => `json_extract(${alias}.hot_fields, '$.thread_id')`;
const inInbox = (alias: 'm' | 'anchor') => `json_extract(${alias}.hot_fields, '$.folder') = @folder`;
const active = 's.returned_at IS NULL AND s.wake_at > @now';
const scope = 's.slug = @slug AND s.incarnation = @incarnation';

export const resolveMailInboxFolder = (
  provider: Pick<MailProvider, 'kind' | 'inboxFolderId'>, allowLookup: boolean,
): Promise<string | undefined> | string | undefined => provider.kind === 'gmail' ? 'INBOX'
  : provider.kind === 'graph' ? provider.inboxFolderId?.(allowLookup) : undefined;

/** Recued's mailbox view owns these rows. Provider labels and saved message dates stay source data. */
export const createMailInboxSnooze = (deps: {
  db: Database.Database;
  table: Pick<CollectionTable, 'get' | 'tableName'>;
  slug: string;
  incarnation: string;
  provider: 'gmail' | 'graph';
  getIncarnation(): string | null;
  now(): number;
}) => {
  const { db, table, slug, incarnation } = deps;
  const args = { slug, incarnation };
  const outlook = deps.provider === 'graph';
  const defaultFolder = outlook ? undefined : 'INBOX';
  // The table identifier comes from createCollectionTable, which hashes the mailbox slug.
  const name = table.tableName;
  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_inbox_snoozes (
      slug TEXT NOT NULL, incarnation TEXT NOT NULL, thread_id TEXT NOT NULL,
      anchor_id TEXT NOT NULL, revision TEXT NOT NULL, snoozed_at INTEGER NOT NULL,
      wake_at INTEGER NOT NULL, returned_at INTEGER, inbox_folder TEXT NOT NULL DEFAULT 'INBOX',
      PRIMARY KEY (slug, incarnation, thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_mail_inbox_snoozes_wake
      ON mail_inbox_snoozes (slug, incarnation, wake_at) WHERE returned_at IS NULL;
  `);
  // Record the verified Outlook folder with the snooze so sync can return a reply even after restart.
  const columns = db.pragma('table_info(mail_inbox_snoozes)') as { name: string }[];
  if (!columns.some(column => column.name === 'inbox_folder')) {
    db.exec("ALTER TABLE mail_inbox_snoozes ADD COLUMN inbox_folder TEXT NOT NULL DEFAULT 'INBOX'");
  }
  const available = () => deps.getIncarnation() === incarnation;
  const byThread = db.prepare(`SELECT revision, wake_at, returned_at FROM mail_inbox_snoozes
    WHERE slug = @slug AND incarnation = @incarnation AND thread_id = @threadId`);
  const messageInInbox = db.prepare(`SELECT record_id FROM ${name} m
    WHERE ${thread('m')} = @threadId AND ${inInbox('m')} ORDER BY received_at DESC, record_id DESC LIMIT 1`).pluck();
  const nextWake = db.prepare(`SELECT MIN(s.wake_at) FROM mail_inbox_snoozes s WHERE ${scope} AND ${active}`).pluck();
  const save = db.prepare(`INSERT INTO mail_inbox_snoozes (slug, incarnation, thread_id, anchor_id, revision, snoozed_at, wake_at, inbox_folder)
    VALUES (@slug, @incarnation, @threadId, @anchor, @revision, @now, @until, @folder)
    ON CONFLICT (slug, incarnation, thread_id) DO UPDATE SET
      anchor_id = excluded.anchor_id, revision = excluded.revision, snoozed_at = excluded.snoozed_at,
      wake_at = excluded.wake_at, inbox_folder = excluded.inbox_folder, returned_at = NULL`);
  const returnNow = db.prepare(`UPDATE mail_inbox_snoozes SET returned_at = @now, revision = @revision
    WHERE slug = @slug AND incarnation = @incarnation AND thread_id = @threadId`);
  const returnOnArrival = db.prepare(`UPDATE mail_inbox_snoozes SET returned_at = @now, revision = @revision,
      anchor_id = CASE WHEN @folder = inbox_folder THEN @recordId ELSE anchor_id END
    WHERE slug = @slug AND incarnation = @incarnation AND thread_id = @threadId
      AND returned_at IS NULL AND wake_at > @now AND snoozed_at <= @arrivedAt
      ${outlook ? 'AND inbox_folder = @folder' : ''}`);
  const current = (threadId: string) => byThread.get({ ...args, threadId }) as Snooze | undefined;
  const waiting = (row: Snooze | undefined, now: number): boolean =>
    row !== undefined && row.returned_at === null && row.wake_at > now;

  const read = (threadId: string | null, folder = defaultFolder): MailSnoozeState | undefined => {
    if (!available() || !validId(threadId)) return undefined;
    const row = current(threadId);
    if (row && waiting(row, deps.now())) return { revision: row.revision, until: row.wake_at };
    if (!validId(folder) || !messageInInbox.get({ threadId, folder })) return undefined;
    return { revision: row?.revision ?? null, until: null };
  };

  const inboxUnavailable = () => new RpcError('unavailable', 'The Outlook Inbox could not be verified. Refresh messages and try again.', 503);
  const change = db.transaction((request: MailSnoozeChangeRequest, folder = defaultFolder): MailSnoozeState => {
    if (!request || request.slug !== slug || !validId(request.record_id) || !validId(request.expected_thread_id)
      || !validId(request.expected_incarnation) || !(request.expected_revision === null || validId(request.expected_revision))
      || (request.action !== 'snooze' && request.action !== 'return')) {
      throw new RpcError('invalid_args', 'Choose a conversation and a snooze action.', 400);
    }
    if (!available() || request.expected_incarnation !== incarnation) throw openAgain();
    const message = table.get(request.record_id);
    const threadId = request.expected_thread_id;
    if (!message || message.hot_fields.thread_id !== threadId) throw openAgain();
    const row = current(threadId);
    if ((row?.revision ?? null) !== request.expected_revision) throw openAgain();
    const now = deps.now(), revision = randomUUID();
    if (request.action === 'return') {
      if (!waiting(row, now)) throw openAgain();
      returnNow.run({ ...args, threadId, now, revision });
      return { revision, until: null };
    }
    if (!validDate(request.until) || request.until <= now) {
      throw new RpcError('invalid_args', 'Choose a snooze time in the future.', 400);
    }
    if (!validId(folder)) throw inboxUnavailable();
    const anchor = messageInInbox.get({ threadId, folder });
    if (typeof anchor !== 'string') throw new RpcError('resource_changed', 'Move this conversation to the Inbox before snoozing it.', 409);
    save.run({ ...args, threadId, anchor, now, until: request.until, revision, folder });
    return { revision, until: request.until };
  });

  // A Graph move can change the source ID. Keep the representative inside the exact thread
  // and, for Inbox returns, choose only from rows still in the resolved Inbox.
  const outlookAnchor = (inInboxOnly: boolean): string => {
    const folder = inInboxOnly ? `AND ${inInbox('anchor')}` : '';
    const candidates = `FROM ${name} anchor WHERE ${thread('anchor')} = s.thread_id ${folder}`;
    return `COALESCE((SELECT anchor.record_id ${candidates} AND anchor.record_id = s.anchor_id),
      (SELECT anchor.record_id ${candidates} ORDER BY anchor.received_at DESC, anchor.record_id DESC LIMIT 1))`;
  };
  const returnedAnchor = outlook ? outlookAnchor(true) : 's.anchor_id';
  const anchored = (anchorId: string) => `mail_inbox_snoozes s JOIN ${name} m
    ON m.record_id = ${anchorId} AND ${thread('m')} = s.thread_id WHERE ${scope}`;
  const list = (query: MailInboxListRequest, folder = defaultFolder, receivedOrder?: { until?: number }): MailInboxListResult => {
    if (!query || query.slug !== slug || (query.view !== 'inbox' && query.view !== 'snoozed')
      || !['all', 'unread', 'starred'].includes(query.status) || !['all', 'received', 'sent'].includes(query.direction)
      || typeof query.attachments !== 'boolean' || !Number.isSafeInteger(query.limit) || query.limit < 1
      || query.before !== undefined && (!query.before || !validDate(query.before.sort_at) || !validId(query.before.record_id))) {
      throw new RpcError('invalid_args', 'Choose a valid mailbox view and page.', 400);
    }
    if (!available()) throw openAgain();
    if (query.view === 'inbox' && !validId(folder)) throw inboxUnavailable();
    const now = deps.now(), limit = Math.min(query.limit, 100);
    const filter = [
      query.status === 'starred' ? "json_extract(m.hot_fields, '$.is_flagged') = 1"
        : query.status === 'unread' ? "json_extract(m.hot_fields, '$.is_read') = 0" : '',
      query.direction === 'all' ? '' : "json_extract(m.hot_fields, '$.direction') = @direction",
      query.attachments ? "json_extract(m.hot_fields, '$.has_attachments') = 1" : '',
    ].filter(Boolean).map(value => `AND ${value}`).join(' ');
    const page = (fields: string, fromWhere: string, sort: string): InboxRow[] => {
      const cursor = query.before
        ? `AND ${sort} <= @beforeAt AND (${sort} < @beforeAt OR m.record_id < @beforeId)` : '';
      return db.prepare(`
        SELECT m.record_id, ${sort} AS sort_at${fields}
        FROM ${fromWhere} ${filter} ${cursor}
        ${receivedOrder?.until === undefined ? '' : 'AND m.received_at < @until'}
        ORDER BY sort_at DESC, m.record_id DESC LIMIT @limit
      `).all({ ...args, now, limit, folder: folder ?? null, until: receivedOrder?.until ?? null, direction: query.direction === 'sent' ? 'outbound' : 'inbound',
        beforeAt: query.before?.sort_at ?? null, beforeId: query.before?.record_id ?? null }) as InboxRow[];
    };
    let rows: InboxRow[];
    if (query.view === 'snoozed') {
      const snoozedAnchor = outlook ? outlookAnchor(false) : 's.anchor_id';
      rows = page(', s.wake_at AS snoozed_until, s.thread_id, s.revision', `${anchored(snoozedAnchor)} AND ${active}`, '-s.wake_at');
    } else {
      // Keep the normal received-date page indexed. Only the retained snooze anchors need a different sort key.
      const hidden = outlook ? `((${active}) OR ${returnedAnchor} = m.record_id)`
        : `(s.anchor_id = m.record_id OR ((${active}) AND EXISTS (
          SELECT 1 FROM ${name} anchor WHERE anchor.record_id = s.anchor_id AND ${thread('anchor')} = s.thread_id
        )))`;
      const normal = page('', `${name} m WHERE ${inInbox('m')} AND NOT EXISTS (
        SELECT 1 FROM mail_inbox_snoozes s WHERE ${scope} AND s.thread_id = ${thread('m')}
        AND ${hidden})`, 'm.received_at');
      const returned = page(', COALESCE(s.returned_at, s.wake_at) AS returned_at',
        `${anchored(returnedAnchor)} AND ${inInbox('m')} AND NOT (${active})`,
        receivedOrder ? 'm.received_at' : 'MAX(m.received_at, COALESCE(s.returned_at, s.wake_at))');
      rows = [...normal, ...returned].sort((a, b) => b.sort_at - a.sort_at
        || Buffer.compare(Buffer.from(b.record_id), Buffer.from(a.record_id))).slice(0, limit);
    }
    const upcoming = nextWake.get({ ...args, now }) as number | null;
    return {
      records: rows.flatMap(({ record_id, thread_id, revision, ...order }) => {
        const record = table.get(record_id);
        return record ? [{ ...record, ...order, ...(thread_id && revision ? { snooze_scope: {
          expected_incarnation: incarnation, expected_thread_id: thread_id, expected_revision: revision,
        } } : {}) }] : [];
      }),
      now,
      ...(outlook && query.view === 'inbox' && folder ? { inbox_folder: folder } : {}),
      ...(upcoming !== null ? { next_wake_at: upcoming } : {}),
    };
  };

  /** When a snoozed conversation comes back, for a list that keeps showing its emails; unlike `read`, no Inbox is looked up. */
  const until = (threadId: unknown): number | undefined => {
    const row = validId(threadId) ? current(threadId) : undefined;
    return row && waiting(row, deps.now()) ? row.wake_at : undefined;
  };

  return {
    available, read, list, until,
    change: (request: MailSnoozeChangeRequest, folder?: string) => change.immediate(request, folder),
    onArrival(record: CollectionRecord, arrivedAt: number | undefined): void {
      const threadId = record.hot_fields.thread_id;
      if (!available() || !validDate(arrivedAt) || !validId(threadId) || record.hot_fields.direction !== 'inbound'
        || !outlook && (record.hot_fields.folder === 'SPAM' || record.hot_fields.folder === 'TRASH')) return;
      const folder = record.hot_fields.folder;
      returnOnArrival.run({ ...args, threadId, arrivedAt, now: deps.now(), revision: randomUUID(),
        folder: typeof folder === 'string' ? folder : null, recordId: record.record_id });
    },
  };
};

export type MailInboxSnooze = ReturnType<typeof createMailInboxSnooze>;
