import { createHash } from 'node:crypto';
import { MAIL_COMPOSE_MAX_ATTACHMENTS, MAIL_SEND_ATTACHMENT_MAX_BYTES, RpcError,
  readReminderMailReference, reminderMailReference, sameReminderMailReference,
  type MailAttachmentVersionRequest, type MailAttachmentVersionResult, type MailAttachmentVersionSource,
  type MailConversationAttachment, type MailConversationAttachmentsRequest, type MailConversationAttachmentsResult,
  type MailMessageAttachment, type MailMessageAttachmentsRequest, type MailMessageAttachmentsSnapshot } from '@recued/contracts';
import { createMailAttachmentReader } from '../../mail-attachment-evidence.js';
import type { AnnotationStore } from '../../storage/annotation-store.js';
import type { BlobStore } from '../../storage/blob-store.js';
import type { CollectionRegistry } from '../registry.js';
import { acceptsAttachmentVersion, isInboundFileRecordId, type InboundFileCollection } from '../file/inbound-file-collection.js';
import type { MailCollection } from './mail-collection.js';
import { getMailConversation } from './conversation-read.js';
import { legacyAttachmentsAmbiguousIn } from './mail-attachment-source-id.js';

const LIMIT = 100;
export interface MailMessageAttachmentDeps {
  registry: CollectionRegistry;
  annotations?: Pick<AnnotationStore, 'outboundLinksSync'>;
  blobs?: Pick<BlobStore, 'has'>;
  getIncarnation(slug: string): string | null;
}

const checkReference = (input: MailMessageAttachmentsRequest): void => {
  if (!input || typeof input.slug !== 'string' || !input.slug || input.slug.length > 256
    || typeof input.record_id !== 'string' || !input.record_id || input.record_id.length > 4096
    || input.expected_incarnation !== undefined && (typeof input.expected_incarnation !== 'string'
      || !input.expected_incarnation || input.expected_incarnation.length > 256)) {
    throw new RpcError('invalid_args', 'Choose an email to check its saved attachments.', 400);
  }
  const scope = input.conversation;
  if (scope !== undefined && (!scope || typeof scope.incarnation !== 'string' || !scope.incarnation || scope.incarnation.length > 256
    || scope.thread_id !== null && (typeof scope.thread_id !== 'string' || !scope.thread_id || scope.thread_id.length > 4096))) {
    throw new RpcError('invalid_args', 'Choose a valid conversation.', 400);
  }
};

const bindAttachments = (deps: MailMessageAttachmentDeps, input: MailMessageAttachmentsRequest) => {
  checkReference(input);
  const scope = input.conversation;
  const expected = readReminderMailReference(input.expected_reminder_ref);
  if (input.expected_reminder_ref !== undefined && !expected)
    throw new RpcError('invalid_args', 'Choose a valid saved email reference.', 400);
  const mailbox = deps.registry.get('mail', input.slug) as MailCollection | undefined;
  const record = mailbox?.get(input.record_id);
  if (!mailbox || !record) throw new RpcError('not_found', 'This email is no longer available. Refresh Mail.', 404);
  const incarnation = deps.getIncarnation(input.slug), sourceId = record.source_id, address = mailbox.accountEmail;
  const rfcId = record.hot_fields.rfc_message_id, receivedAt = record.received_at;
  if (!incarnation) throw new RpcError('not_configured', 'Saved email attachments are unavailable here.', 503);
  const changed = () => new RpcError('resource_changed', 'This email or mailbox changed. Reopen it from Mail to check attachments.', 409);
  const assertCurrent = () => {
    const current = mailbox.get(input.record_id);
    const currentRef = expected && current ? reminderMailReference(input.slug, current, incarnation) : undefined;
    if (deps.registry.get('mail', input.slug) !== mailbox || !current || current.source_id !== sourceId
      || current.hot_fields.rfc_message_id !== rfcId || current.received_at !== receivedAt || mailbox.accountEmail !== address
      || deps.getIncarnation(input.slug) !== incarnation
      || input.expected_incarnation !== undefined && input.expected_incarnation !== incarnation
      || expected && (!currentRef || !sameReminderMailReference(expected, currentRef))
      || scope && (scope.incarnation !== incarnation
        || (typeof current.hot_fields.thread_id === 'string' && current.hot_fields.thread_id.trim() ? current.hot_fields.thread_id : null) !== scope.thread_id)) throw changed();
    return current;
  };
  const readEvidence = createMailAttachmentReader(deps.registry, deps.annotations,
    legacyAttachmentsAmbiguousIn(deps.registry), { limit: LIMIT + 1 });
  return { incarnation, assertCurrent, evidence: () => readEvidence(assertCurrent(), input.slug) };
};

const retainedFiles = (deps: MailMessageAttachmentDeps): InboundFileCollection | undefined =>
  deps.registry.get('file', 'received') as InboundFileCollection | undefined;

/** Resolve only recorded links, with the existing cross-mailbox ambiguity checks. */
export const getMailMessageAttachments = async (
  deps: MailMessageAttachmentDeps, input: MailMessageAttachmentsRequest,
): Promise<MailMessageAttachmentsSnapshot> => {
  const binding = bindAttachments(deps, input);
  const evidence = binding.evidence();
  const files = retainedFiles(deps);
  const items: MailMessageAttachment[] = [], warnings = [...evidence.warnings];
  for (const item of evidence.attachments.slice(0, LIMIT)) {
    if (!/^file:[a-f0-9]{32}$/.test(item.file_ref)) { warnings.push('A saved attachment link could not be resolved.'); continue; }
    const entry: MailMessageAttachment = { file_id: item.file_ref, filename: item.filename, mime_type: item.mime_type, size: null };
    items.push(entry);
    if (!item.available) { entry.unavailable_reason = 'This linked attachment is no longer retained.'; continue; }
    try {
      const selected = files?.attachmentLifecycle?.selection(item.file_ref);
      if (!selected || !item.content_hash || !deps.blobs) {
        entry.unavailable_reason = 'This attachment has no readable retained copy.'; continue;
      }
      entry.filename = selected.filename; entry.mime_type = selected.mime_type; entry.size = selected.size;
      const contentHash = files?.get(item.file_ref)?.blob_hash;
      if (!contentHash || !/^[a-f0-9]{64}$/.test(contentHash)) { entry.unavailable_reason = 'This attachment has no readable retained copy.'; continue; }
      if (!await deps.blobs.has(contentHash)) { entry.unavailable_reason = 'The saved attachment bytes are missing.'; continue; }
      entry.content_hash = contentHash; entry.selection_revision = selected.selection_revision;
    } catch { entry.unavailable_reason = 'The saved attachment could not be checked. Refresh attachments to try again.'; }
  }
  // A later CAS check can outlive earlier files, links or mailbox ownership.
  // Recheck the whole offered set synchronously before returning any authority.
  if (deps.annotations?.outboundLinksSync && items.length) {
    const confirmed = new Map(binding.evidence().attachments.map(item => [item.file_ref, item]));
    for (const item of items) {
      if (!confirmed.has(item.file_id)) {
        item.unavailable_reason = 'This file is no longer confirmed for this email. Refresh attachments.';
      } else if (!item.unavailable_reason) {
        try {
          if (deps.registry.get('file', 'received') !== files
            || confirmed.get(item.file_id)?.content_hash !== item.content_hash
            || files?.attachmentLifecycle?.selection(item.file_id).selection_revision !== item.selection_revision) {
            item.unavailable_reason = 'This saved attachment changed. Refresh attachments before opening it.';
          }
        } catch { item.unavailable_reason = 'The saved attachment could not be checked. Refresh attachments to try again.'; }
      }
      if (item.unavailable_reason) { delete item.content_hash; delete item.selection_revision; }
    }
  }
  binding.assertCurrent();
  const truncated = evidence.truncated === true || evidence.attachments.length > LIMIT;
  return { slug: input.slug, record_id: input.record_id, incarnation: binding.incarnation, items, warnings,
    ...(deps.annotations?.outboundLinksSync && deps.blobs && files?.attachmentLifecycle && files.addLibraryVersionFromAttachment
      ? { can_save_as_version: true as const } : {}),
    truncated };
};

const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

const bindAttachmentSource = (deps: MailMessageAttachmentDeps, source: MailAttachmentVersionSource, files: InboundFileCollection) => {
  let binding: ReturnType<typeof bindAttachments> | undefined;
  return () => {
    const evidence = (binding ??= bindAttachments(deps, source)).evidence();
    const linked = evidence.attachments.slice(0, LIMIT).find(item => item.file_ref === source.file_id);
    const file = files.get(source.file_id);
    if (retainedFiles(deps) !== files || !linked?.available || linked.content_hash !== source.content_hash
      || !file || file.storage_ref.kind !== 'cas' || file.storage_ref.blob_hash !== source.content_hash
      || files.attachmentLifecycle?.selection(source.file_id).selection_revision !== source.selection_revision) {
      throw new RpcError('resource_changed', 'The saved email attachment changed. Refresh attachments and choose again.', 409);
    }
    return file;
  };
};

export const mailConversationAttachments = async (
  deps: MailMessageAttachmentDeps, input: MailConversationAttachmentsRequest,
): Promise<MailConversationAttachmentsResult> => {
  if (input?.action !== 'list' && input?.action !== 'retain')
    throw new RpcError('invalid_args', 'Choose a conversation attachment action.', 400);
  const { anchor } = input;
  const binding = bindAttachments(deps, anchor);
  binding.assertCurrent();
  const files = retainedFiles(deps), lifecycle = files?.attachmentLifecycle, blobs = deps.blobs;
  if (!files || !lifecycle || !blobs || !deps.annotations?.outboundLinksSync)
    throw new RpcError('not_configured', 'Saved email attachments are unavailable here.', 503);
  if (input.action === 'list') {
    const page = getMailConversation({
      getCollection: slug => deps.registry.get('mail', slug) as MailCollection | undefined,
      getIncarnation: deps.getIncarnation,
    }, { ...anchor, expected_incarnation: binding.incarnation, expected_thread_id: anchor.conversation?.thread_id, before: input.before });
    const scope = { incarnation: binding.incarnation, thread_id: page.thread_id };
    const messages = [...new Map([...page.messages, ...(!input.before ? [page.anchor] : [])]
      .map(message => [message.record_id, message])).values()];
    const snapshots = await Promise.all(messages.map(message => getMailMessageAttachments(deps, {
      slug: anchor.slug, record_id: message.record_id, conversation: scope,
    })));
    binding.assertCurrent();
    const items = snapshots.flatMap((snapshot, index): MailConversationAttachment[] => {
      const message = messages[index];
      return snapshot.items.map(item => {
        const row = { ...item, record_id: message.record_id, from: message.from, received_at: message.received_at };
        if (row.unavailable_reason || !row.content_hash || !row.selection_revision) return row;
        if (row.size !== null && row.size > MAIL_SEND_ATTACHMENT_MAX_BYTES)
          return { ...row, unavailable_reason: 'This attachment exceeds the mail attachment size limit.' };
        const file = files.get(row.file_id);
        const prepared = file && lifecycle.prepare([{ file_id: row.file_id, media_class: file.hot_fields.media_class,
          content_hash: row.content_hash, selection_revision: row.selection_revision }]);
        const version = prepared?.files[0]?.attachment.file_id;
        return version ? { ...row, version_id: version }
          : { ...row, unavailable_reason: 'This saved attachment changed. Refresh attachments and choose again.' };
      });
    });
    return { action: 'list', scope, items, incomplete: snapshots.some(snapshot => snapshot.truncated || snapshot.warnings.length > 0),
      ...(page.next_before ? { next_before: page.next_before } : {}) };
  }
  const scope = anchor.conversation;
  if (!scope || !Array.isArray(input.selections) || !input.selections.length || input.selections.length > MAIL_COMPOSE_MAX_ATTACHMENTS)
    throw new RpcError('invalid_args', 'Choose saved attachments from this conversation.', 400);
  const sources = input.selections.map(selection => {
    if (!selection || !isInboundFileRecordId(selection.file_id) || !isHash(selection.content_hash)
      || !isHash(selection.selection_revision) || (scope.thread_id === null && selection.record_id !== anchor.record_id))
      throw new RpcError('invalid_args', 'Choose saved attachments from this conversation.', 400);
    const { record_id, file_id, content_hash, selection_revision } = selection;
    const source = { record_id, file_id, content_hash, selection_revision, slug: anchor.slug,
      conversation: scope, expected_incarnation: scope.incarnation };
    checkReference(source);
    return { source, verify: bindAttachmentSource(deps, source, files) };
  });
  for (const { verify } of sources) verify();
  const available = await Promise.all(sources.map(({ source }) => blobs.has(source.content_hash)));
  if (available.some(retained => !retained))
    throw new RpcError('resource_changed', 'A saved attachment is unavailable. Refresh attachments and choose again.', 409);
  binding.assertCurrent();
  const prepared = sources.map(({ source, verify }) => {
    const file = verify();
    if (file.hot_fields.size > MAIL_SEND_ATTACHMENT_MAX_BYTES)
      throw new RpcError('invalid_args', 'A selected attachment exceeds the mail attachment size limit.', 400);
    return { file_id: source.file_id, media_class: file.hot_fields.media_class,
      content_hash: source.content_hash, selection_revision: source.selection_revision };
  });
  return { action: 'retain', files: lifecycle.retainForMail(prepared) };
};

export const mailAttachmentVersion = async (
  deps: MailMessageAttachmentDeps, input: MailAttachmentVersionRequest,
): Promise<MailAttachmentVersionResult> => {
  if (!input || (input.action !== 'review' && input.action !== 'save')
    || !input.source?.expected_incarnation || !isInboundFileRecordId(input.source.file_id)
    || !isHash(input.source.content_hash) || !isHash(input.source.selection_revision)
    || !isInboundFileRecordId(input.destination?.record_id)
    || input.source.file_id === input.destination.record_id
    || !isHash(input.action === 'review' ? input.destination.selection_revision : input.destination.revision)) {
    throw new RpcError('invalid_args', 'Choose a saved attachment and a different library file to review.', 400);
  }
  const { source, destination } = input;
  checkReference(source);
  const files = retainedFiles(deps), lifecycle = files?.attachmentLifecycle;
  if (!files?.addLibraryVersionFromAttachment || !lifecycle || !deps.blobs || !deps.annotations?.outboundLinksSync) {
    throw new RpcError('not_configured', 'Saving attachments as file versions is unavailable here.', 503);
  }
  const verifySource = bindAttachmentSource(deps, source, files);
  if (input.action === 'review') {
    verifySource();
    if (!await deps.blobs.has(source.content_hash))
      throw new RpcError('resource_changed', 'The saved attachment is unavailable. Refresh attachments and review again.', 409);
    verifySource();
    const id = destination.record_id;
    const file = files.get(id);
    if (!file || lifecycle.rootId(id) !== id || !acceptsAttachmentVersion(file))
      throw new RpcError('resource_changed', 'Choose an active file saved independently in your library.', 409);
    const history = lifecycle.preview(id).version_history;
    if (!history || history.current.selection_revision !== input.destination.selection_revision)
      throw new RpcError('resource_changed', 'The current library file changed. Choose it again to review the latest version.', 409);
    return { action: 'review', attachment: lifecycle.selection(source.file_id), destination: history.current, revision: history.revision };
  }
  const version_key = createHash('sha256').update(JSON.stringify([
    'mail-attachment-version', source.slug, source.record_id, source.expected_incarnation,
    source.conversation?.thread_id ?? null, source.file_id, source.content_hash, source.selection_revision,
    destination.record_id, input.destination.revision,
  ])).digest('hex');
  await files.addLibraryVersionFromAttachment(input.destination, {
    file_id: source.file_id, content_hash: source.content_hash, version_key, verify: verifySource,
  });
  return { action: 'save', record_id: destination.record_id, version_key };
};
