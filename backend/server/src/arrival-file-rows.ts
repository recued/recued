/** D-417 — the files the arrival scan reads (`arrival-measure.ts`), where each is stored now: the file a turn named,
 *  and a page of one file collection for the walk.
 *
 *  A turn names a file by the id it was given, which is not always the id of the file that arrived:
 *  - an attachment's is that of the copy its message keeps (`file-attachment-lifecycle.ts`): the file that arrived is
 *    the one the copy was made from;
 *  - a watched folder's file brought into Chat is a copy among the received files (`folder-file-attachments.ts`): the
 *    file that arrived is the folder's own.
 *  Counted by the copy's id, a file handled from Chat would be one no page lists, and the file that arrived one the
 *  owner left alone.
 *
 *  And the email an attachment came with, in its mailbox: a Gmail or Outlook attachment's source names the email only.
 *  An email the owner sent is stored too, with its files: those never arrived (`sent`). */

import type Database from 'better-sqlite3';
import type { CollectionRecord } from '@recued/contracts';

import { arrivalFileSlugOf, type ArrivalMeasureDeps, type ArrivalMeasureFileRow } from './arrival-measure.js';
import type { InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { parseWatchedFileRecordId } from './collections/file/watched-folder-collection.js';
import { mailAttachmentEmailIn } from './collections/mail/mail-attachment-source-id.js';
import { mailSentByOwner, type MailCollection } from './collections/mail/mail-collection.js';
import { createOwnSentFiles } from './collections/mail/own-sent-files.js';
import type { CollectionRegistry } from './collections/registry.js';
import { importedFolderFileOf } from './folder-file-attachments.js';

export interface ArrivalFileRowsDeps {
  readonly db: Database.Database;
  readonly registry: Pick<CollectionRegistry, 'get' | 'list'>;
}

export const createArrivalFileRows = ({ db, registry }: ArrivalFileRowsDeps):
  Pick<ArrivalMeasureDeps, 'fileRow' | 'fileRows' | 'attachmentEmail'> => {
  const attachmentEmail = mailAttachmentEmailIn(registry);
  const ownSentFiles = createOwnSentFiles({ db, registry });

  const sentWithOwnersEmail = (record: Pick<CollectionRecord, 'hot_fields' | 'source_id'>): boolean => {
    const source = record.hot_fields.origin === 'mail_attachment' ? attachmentEmail(record.source_id) : undefined;
    const mailbox = source === undefined || source.slug === null ? undefined : registry.get('mail', source.slug);
    const email = source === undefined ? undefined : mailbox?.get(source.record_id);
    return email !== undefined && email !== null
      && (mailSentByOwner(email.hot_fields, (mailbox as Partial<Pick<MailCollection, 'accountEmail'>>).accountEmail ?? '')
        || ownSentFiles.sent(email.hot_fields, () => record.hot_fields.content_hash));
  };

  const rowOf = (slug: string, record: Pick<CollectionRecord, 'record_id' | 'received_at' | 'hot_fields' | 'source_id'>):
    ArrivalMeasureFileRow => ({ slug, record_id: record.record_id, received_at: record.received_at,
    hot_fields: record.hot_fields, source_id: record.source_id, ...(sentWithOwnersEmail(record) ? { sent: true } : {}) });

  const fileRow: ArrivalMeasureDeps['fileRow'] = (file_ref) => {
    const slug = arrivalFileSlugOf(file_ref);
    const files = slug === undefined ? undefined : registry.get('file', slug);
    if (slug === undefined || files === undefined) return null;
    const original = (files as Partial<InboundFileCollection>).attachmentLifecycle?.rootId(file_ref) ?? file_ref;
    // Deleting a file deletes the copies messages keep of it, so one deleted since is gone however it was named.
    const record = files.get(original);
    if (record === null) return null;
    const folderFile = record.hot_fields.origin === 'watched_folder' ? importedFolderFileOf(db, original) : undefined;
    const folder = folderFile === undefined ? null : parseWatchedFileRecordId(folderFile);
    if (folderFile === undefined || folder === null) return { ...rowOf(slug, record), record_id: original };
    const folderFiles = registry.get('file', folder.slug);
    // Its folder is no longer connected: no other file arrives there.
    if (folderFiles === undefined) return null;
    const own = folderFiles.get(folderFile);
    // Gone from its folder since: the copy still says what it was.
    return own !== null ? rowOf(folder.slug, own) : { ...rowOf(folder.slug, record), record_id: folderFile };
  };

  return {
    attachmentEmail,
    fileRow,
    fileRows: (slug, page) => (registry.get('file', slug)?.list({
      platform: 'file', slug, since: page.since, limit: page.limit, ...(page.before !== undefined ? { before: page.before } : {}),
    }) ?? []).map(record => rowOf(slug, record)),
  };
};
