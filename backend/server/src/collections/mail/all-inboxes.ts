import { createHash } from 'node:crypto';
import {
  collectionSourceFreshnessOf, RpcError, type CollectionListQuery, type MailAllInboxesCursor,
  type MailAllInboxesRequest, type MailAllInboxesResult, type MailAllInboxesRow, type MailAllInboxesSource,
} from '@recued/contracts';
import type { CollectionInstanceStore } from '../instance-store.js';
import type { MailCollection } from './mail-collection.js';
import { resolveMailInboxFolder } from './inbox-snooze.js';

const PAGE_SIZE = 30;
export const supportsAllInboxes = (adapter: string): boolean => adapter === 'gmail' || adapter === 'graph';

type Mailbox = Pick<MailCollection, 'accountEmail' | 'list' | 'health' | 'inboxSnooze'> & {
  provider: Pick<MailCollection['provider'], 'kind' | 'inboxFolderId'>;
};
const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const compareRows = (a: MailAllInboxesRow, b: MailAllInboxesRow) =>
  b.received_at - a.received_at || compareId(a.slug, b.slug)
  || Buffer.compare(Buffer.from(b.record_id), Buffer.from(a.record_id));

const validKey = (key: unknown): key is string => typeof key === 'string' && key.length > 0 && key.length <= 4096;
const validCursor = (before: MailAllInboxesCursor) => before !== null
  && validKey(before.slug) && validKey(before.record_id)
  && Number.isSafeInteger(before.received_at) && Math.abs(before.received_at) <= 8.64e15
  && typeof before.scope === 'string' && /^[a-f0-9]{64}$/.test(before.scope);

const pageWindow = (slug: string, before: MailAllInboxesCursor | undefined): Pick<CollectionListQuery, 'before' | 'until'> => {
  if (before === undefined) return {};
  if (slug === before.slug) return { before: { received_at: before.received_at, record_id: before.record_id } };
  // At the cursor's millisecond, only the current and later mailboxes can still have rows.
  return { until: before.received_at + Number(compareId(slug, before.slug) > 0) };
};

export async function listAllMailInboxes(
  deps: {
    instances: CollectionInstanceStore;
    mailbox(slug: string): Mailbox | undefined;
    isChatOnly(slug: string): boolean;
    isPaused(): boolean;
    now(): number;
  },
  input: MailAllInboxesRequest,
): Promise<MailAllInboxesResult> {
  if (!input || typeof input.unread !== 'boolean' || (input.before !== undefined && !validCursor(input.before))) {
    throw new RpcError('invalid_args', 'Choose a valid All inboxes filter and page.', 400);
  }
  const getIncarnation = (slug: string) => deps.instances.getIncarnation?.('mail', slug) ?? null;
  const supported = () => deps.instances.list('mail')
    .filter(instance => supportsAllInboxes(instance.adapter_type) && !deps.isChatOnly(instance.slug))
    .sort((a, b) => compareId(a.slug, b.slug));
  const roster = (instances: ReturnType<typeof supported>) => instances.map(({ slug, adapter_type }) => [slug, adapter_type, getIncarnation(slug)]);
  const instances = supported();
  const accounts = roster(instances);
  const loaded = await Promise.all(instances.map(async instance => {
    const { slug } = instance;
    const mailbox = deps.mailbox(slug);
    const incarnation = getIncarnation(slug);
    const account = mailbox?.accountEmail || (typeof instance.config.account_email === 'string' && instance.config.account_email) || slug;
    const source: MailAllInboxesSource = { slug, account, status: 'unavailable' };
    try {
      if (!mailbox || mailbox.provider.kind !== instance.adapter_type) return { source };
      const gmail = instance.adapter_type === 'gmail';
      const folder = await resolveMailInboxFolder(mailbox.provider, !deps.isPaused() && instance.auth_state === 'healthy');
      if (!folder || deps.mailbox(slug) !== mailbox || getIncarnation(slug) !== incarnation || deps.isChatOnly(slug)) return { source };

      const window = pageWindow(slug, input.before);
      const inbox = mailbox.inboxSnooze;
      const inboxPage = inbox?.available()
        ? inbox.list({
          slug, view: 'inbox', status: input.unread ? 'unread' : 'all', direction: 'all', attachments: false,
          limit: PAGE_SIZE + 1,
          ...(window.before ? { before: { sort_at: window.before.received_at, record_id: window.before.record_id } } : {}),
        }, folder, window.until === undefined ? {} : { until: window.until })
        : undefined;
      const records = inboxPage?.records ?? mailbox.list({
        platform: 'mail', slug, limit: PAGE_SIZE + 1, ...window,
        filters: { folder, ...(input.unread ? { is_read: false } : {}) },
      });

      const filter = gmail ? instance.config.label_filter : instance.config.folder_filter;
      const limited = Array.isArray(filter) && filter.length > 0 && !filter.includes(folder)
        && (gmail || !filter.some(item => typeof item === 'string' && item.toLowerCase() === 'inbox'));
      const health = collectionSourceFreshnessOf(() => {
        const status = mailbox.health();
        return { ...status, auth_state: instance.auth_state,
          state: status.state === 'disconnected' ? 'error' : status.state };
      }, deps.now());
      source.status = limited ? 'limited'
        : deps.isPaused() || !instance.backfill_complete || health.stale ? 'behind' : 'current';
      return {
        source, folder, nextWakeAt: inboxPage?.next_wake_at, rows: records.map(({ record_id, received_at, hot_fields }): MailAllInboxesRow => ({
          slug, record_id, received_at,
          from: typeof hot_fields.from === 'string' ? hot_fields.from : '',
          ...(typeof hot_fields.sender_name === 'string' ? { sender_name: hot_fields.sender_name } : {}),
          subject: typeof hot_fields.subject === 'string' ? hot_fields.subject : '',
          is_read: hot_fields.is_read === false || hot_fields.is_read === 0 ? false
            : hot_fields.is_read === true || hot_fields.is_read === 1 ? true : null,
        })),
      };
    } catch {
      return { source };
    }
  }));
  if (JSON.stringify(accounts) !== JSON.stringify(roster(supported()))) {
    throw new RpcError('resource_changed', 'The mailbox list changed. Refresh All inboxes to continue.', 409);
  }
  const scope = createHash('sha256').update(JSON.stringify([
    input.unread, accounts, loaded.map(({ folder }) => folder ?? null),
  ])).digest('hex');
  if (input.before !== undefined && input.before.scope !== scope) {
    throw new RpcError('resource_changed', 'An inbox or filter changed. Refresh All inboxes to continue.', 409);
  }
  const rows = loaded.flatMap(entry => entry.rows ?? []).sort(compareRows);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  const nextWakeAt = Math.min(...loaded.map(entry => entry.nextWakeAt ?? Infinity));
  return {
    rows: page,
    sources: loaded.map(entry => entry.source),
    ...(Number.isFinite(nextWakeAt) ? { next_wake_at: nextWakeAt, now: deps.now() } : {}),
    ...(rows.length > PAGE_SIZE && last ? {
      next: { slug: last.slug, record_id: last.record_id, received_at: last.received_at, scope },
    } : {}),
  };
}
