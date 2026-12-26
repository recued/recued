import { createHash } from 'node:crypto';
import {
  aiAutomationAddressOf, deriveCollectionSourceFreshness, RpcError,
  type CollectionRecord, type ExpectedFileExample, type ExpectedFilePage,
} from '@recued/contracts';
import { arrivalFileKeyOf, arrivalFileNameOf, arrivalFolderShapeOf } from './arrival-file-key.js';
import { isWatchedFolderCollection as folder } from './collections/file/watched-folder-collection.js';
import { mailAttachmentEmailIn } from './collections/mail/mail-attachment-source-id.js';
import type { CollectionRegistry } from './collections/registry.js';
import type { Collection } from './collections/types.js';

type Registry = Pick<CollectionRegistry, 'list' | 'get'>;
const hash = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const eligible = (c: Collection) => c.platform === 'file' && (folder(c) || c.slug === 'received');
const beforeOf = ({ received_at, record_id }: CollectionRecord) => ({ received_at, record_id });
const pageSize = 100;

export interface ExpectedSource {
  slug: string;
  key: string;
  location: string;
  mail?: { slug: string; shape: string };
}
interface Example {
  source: ExpectedSource;
  example: ExpectedFileExample;
  at: number;
}

export const createExpectedFileSources = (registry: Registry) => {
  const emailOf = mailAttachmentEmailIn(registry);
  const get = (slug: string) => {
    const c = registry.get('file', slug);
    return c && eligible(c) ? c : undefined;
  };

  const account = (box: Collection) => 'accountEmail' in box && typeof box.accountEmail === 'string' && box.accountEmail
    ? hash(box.slug, box.accountEmail) : undefined;

  // Never infer absence from a possible attachment whose parent cannot be
  // identified. Skip unrelated names before looking up any mail records.
  const describe = (c: Collection, row: CollectionRecord, target?: ExpectedSource): Example | 'unknown' | undefined => {
    const h = row.hot_fields;
    const filename = h.filename;
    const name = arrivalFileNameOf(filename);
    if (typeof filename !== 'string' || !name) return;
    const { slug } = c;
    let at = row.received_at;
    let mail: ExpectedSource['mail'];
    let location: string | undefined;
    let source: string;
    let key: string | undefined;
    if (folder(c)) {
      if (typeof h.path !== 'string') return;
      const inside = arrivalFolderShapeOf(h.path);
      key = arrivalFileKeyOf({ folder: slug, inside }, filename, h.mime_type);
      if (!key || (target && key !== target.key)) return;
      location = target?.location ?? c.rootFingerprint();
      source = inside ? slug + '/' + inside : slug;
    } else {
      if (h.origin !== 'mail_attachment') return;
      const shape = arrivalFileKeyOf({ origin: 'mail_attachment' }, filename, h.mime_type);
      if (!shape || (target && target.mail?.shape !== shape)) return;
      const ref = emailOf(row.source_id);
      if (!ref?.slug) return 'unknown';
      if (target && ref.slug !== target.mail?.slug) return;
      const box = registry.get('mail', ref.slug);
      const message = box?.get(ref.record_id);
      if (!box || !message) return 'unknown';
      if (message.hot_fields.direction !== 'inbound') return;
      const from = aiAutomationAddressOf(message.hot_fields.from);
      if (!/^[^\s@<>]+@[^\s@<>]+$/.test(from)) return 'unknown';
      location = account(box);
      mail = { slug: ref.slug, shape };
      key = hash(shape, location, from);
      source = from + ' · ' + ref.slug;
      // A past email imported today is still a past email.
      at = message.received_at;
    }
    if (!key || !location) return;
    return { source: { slug, key, location, ...(mail ? { mail } : {}) }, at,
      example: { record_id: row.record_id, filename, source, pattern: name.shape,
        version: hash(key, location, row.record_id, filename, row.received_at, row.modified_at) } };
  };

  const examples = ({ slug, before }: ExpectedFilePage) => {
    const c = get(slug);
    if (!c) throw new RpcError('bad_request', 'Choose a connected folder or email attachments.', 400);
    const rows = c.list({ platform: 'file', slug, ...(before ? { before } : {}), limit: pageSize });
    const examples: ExpectedFileExample[] = [];
    for (const row of rows) {
      const found = describe(c, row);
      if (found && found !== 'unknown') examples.push(found.example);
    }
    return { examples, ...(rows.length === pageSize ? { before: beforeOf(rows[rows.length - 1]!) } : {}) };
  };

  /** Positives need a real arrival. A negative also needs a healthy source
   * through the deadline and an exhaustive read. Keep the next check cheap
   * when a long catch-up or a stalled cursor would otherwise block the server. */
  const check = (source: ExpectedSource, after: number, due: number, now: number, latest = false): Example | 'checking' | 'missing' => {
    let match: Example | undefined;
    const c = get(source.slug);
    if (!c) return 'checking';
    const health = c.health();
    let complete = health.state === 'connected' && !health.error_count_24h && !health.pending_queue_size;
    if (source.mail) {
      const box = registry.get('mail', source.mail.slug);
      if (!box || account(box) !== source.location) return 'checking';
      const mailbox = box.health();
      const fresh = deriveCollectionSourceFreshness(mailbox, now);
      complete &&= mailbox.state === 'connected' && !fresh.stale
        && 'lastInboundSyncAt' in box && typeof box.lastInboundSyncAt === 'number'
        && box.lastInboundSyncAt >= due && 'firstRead' in box && typeof box.firstRead === 'function' && !box.firstRead();
    } else {
      if (!folder(c) || c.rootFingerprint() !== source.location) return 'checking';
      complete &&= !deriveCollectionSourceFreshness(health, now).stale
        && c.verifiedSince() >= due;
    }
    // Newly created files can have an old modification time. An overwrite
    // retains its original received_at, so check both indices on a folder.
    for (const modified of folder(c) ? [false, true] : [false]) {
      let before: ExpectedFilePage['before'];
      for (let n = 0; ; n++) {
        if (n >= 50) return 'checking';
        const rows = c.list({ platform: 'file', slug: source.slug, limit: pageSize, ...(before ? { before } : {}),
          ...(modified ? { modified_since: after + 1 } : { since: after + 1 }) });
        for (const row of rows) {
          const found = describe(c, row, source);
          if (found === 'unknown') { complete = false; continue; }
          if (found?.source.key !== source.key) continue;
          const at = modified ? row.modified_at : found.at;
          if (at > after && at <= now && (!match || at > match.at)) {
            match = { ...found, at };
            if (!latest) return match;
          }
        }
        if (rows.length < pageSize) break;
        const last = beforeOf(rows[rows.length - 1]!);
        if (before && last.received_at === before.received_at && last.record_id === before.record_id) return 'checking';
        before = last;
      }
    }
    return match ?? (complete ? 'missing' : 'checking');
  };

  return { examples, check,
    sources: () => registry.list().filter(eligible).map(c => ({ slug: c.slug, label: folder(c) ? c.slug : 'Email attachments' })),
    example: (slug: string, id: string) => {
      const c = get(slug);
      const row = c?.get(id);
      const found = c && row ? describe(c, row) : undefined;
      return found === 'unknown' ? undefined : found;
    },
  };
};
