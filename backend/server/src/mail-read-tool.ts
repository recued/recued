import { createHash } from 'node:crypto';
import { aiAutomationOf, collectionSourceFreshnessFanOut, isOwnersOwnCall, PII_ENTITY_MARKER_KEY, type CollectionRecord } from '@recued/contracts';
import type { Tier1Handler } from '@recued/middleware/internal-tool-registry/index.js';
import { isCollectionReadGrantedForDispatch, type ChatToolHandlerDeps } from './chat-tool-handlers.js';
import { collectionReadFencedHint, ownerSwitchFix } from './read-grant-checker.js';
import { signInMailNote } from './mail-sign-in-line.js';
import { mailEvidenceFor, mailSourceGuidance } from './chat-source-citations.js';
import { readerPage } from './document-read-tool.js';
import { isMirroredCollection } from './collections/mirrored-collection.js';
import type { Collection } from './collections/types.js';
import type { MailCollection } from './collections/mail/mail-collection.js';
import { mailFieldsForAi, mailReplyParentId, normalizeRfcMessageId } from './collections/mail/provider.js';

/** What a reading of a message depends on: its identity and the headers the
 * model reads and cites. Read and flag state, labels, folder and direction
 * change with ordinary mailbox use and do not change what is read. */
const stableMessage = (record: CollectionRecord): unknown[] => {
  const fields = record.hot_fields;
  return [record.record_id, fields.rfc_message_id ?? null, fields.from ?? null, fields.to ?? null, fields.cc ?? null,
    fields.subject ?? null, fields.has_attachments ?? null, record.received_at,
    ...(typeof fields.in_reply_to === 'string' ? [fields.in_reply_to] : [])];
};
const messageSource = (record: CollectionRecord): string =>
  JSON.stringify([...stableMessage(record), record.body_inline ?? null, record.blob_hash ?? null]);

/** What a read tells an AI beside the email: what it may do next with it. */
const READ_NEXT = {
  date: " received_at_iso is the message date as stored, usually the sender's Date header: not proof of receipt or of an agreed work date.",
  rest: ' Continue with next_offset and read_version for the rest of the body.',
  attachments: ' Read relevant attachments with document.read using these file references. File metadata and mail previews do not establish attachment contents.',
  thread: " thread is this message's place in its own thread, by thread_id (index of total, oldest first): at 1 of 1 no other message of that thread is stored. mail.search with filters.thread_id lists that thread; near_id also returns other mail between the same people, so call a result part of this thread only when its thread_id matches. A reply can come as a new email outside the thread, so being last in it does not mean nobody replied.",
  parent: ' reply_parent comes from In-Reply-To. Read its slug and record_id with mail.read if needed.',
  unresolved: ' An RFC Message-ID alone means the parent is unresolved in this mailbox.',
} as const;

/** …and an AI automation's turn, which reads its case's emails and no attachment, and searches nothing (D-410 §6): it is
 *  pointed at nothing it would then be refused. */
const CASE_READ_NEXT = {
  attachments: ' Attachments cannot be opened in this case: when the answer is in one, say so to the owner.',
  thread: " thread is this message's place in its own thread, by thread_id (index of total, oldest first).",
  closed: ' This email answers an earlier one that you cannot open here. Do not guess what that one said: when your answer depends on it and this email does not quote it, say so to the owner.',
} as const;

/** Exact mailbox + record lookup, with paged body and explicit attachment coverage. */
export const createMailReadHandler = (deps: ChatToolHandlerDeps): Tier1Handler => async (raw, ctx) => {
  const args = raw !== null && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  if (typeof args.slug !== 'string' || typeof args.record_id !== 'string'
    || (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || Number(args.offset) < 0))
    || (args.read_version !== undefined && (typeof args.read_version !== 'string' || !/^[0-9a-f]{64}$/.test(args.read_version)))
    || (args.resolve_reply_parent !== undefined && typeof args.resolve_reply_parent !== 'boolean')
    || (Number(args.offset ?? 0) > 0 && args.read_version === undefined)) {
    return { ok: true, result: { status: 'invalid_arguments', hint: 'Pass the exact slug and record_id; offset must be a nonnegative character offset. Continue with both next_offset and read_version from the previous page.' } };
  }
  const collection = deps.getCollectionRegistry()?.get('mail', args.slug) as
    (Collection & Partial<Pick<MailCollection, 'threadPlace' | 'findReplyOriginal' | 'provider'>>) | undefined;
  const record = collection?.get(args.record_id);
  if (!collection || !record) return { ok: true, result: { status: 'unavailable', hint: 'This message is not available in that mailbox. Do not infer its contents.' } };
  const body = deps.readMailBody ? await deps.readMailBody(record) : record.body_inline ?? null;
  const ownId = typeof record.hot_fields.rfc_message_id === 'string'
    ? normalizeRfcMessageId(record.hot_fields.rfc_message_id) : undefined;
  let parentId = mailReplyParentId(record.hot_fields.in_reply_to);
  const provider = collection.provider;
  const fetchMessage = ctx.channel === 'internal_function_call' && ctx.execution_source?.channel === 'chat'
    && isOwnersOwnCall(ctx.execution_source) ? provider?.fetchMessage : undefined;
  const readProvider = parentId === undefined && args.resolve_reply_parent === true && fetchMessage !== undefined;
  if (readProvider && deps.getCollectionRegistry()?.get('mail', args.slug) === collection
    && isCollectionReadGrantedForDispatch(deps, ctx, 'mail')) {
    // Older rows may have been indexed before the normalized header was retained.
    const message = await fetchMessage.call(provider, record.source_id, { includeReplyParent: true }).catch(() => null);
    if (message?.source_id === record.source_id && (ownId === undefined || ownId === normalizeRfcMessageId(message.rfc_message_id))) {
      parentId = mailReplyParentId(message.in_reply_to ?? message.headers?.['in-reply-to']);
    }
  }
  const current = collection.get(args.record_id);
  if (!isCollectionReadGrantedForDispatch(deps, ctx, 'mail')) {
    return {
      ok: true,
      result: { status: 'unavailable', hint: collectionReadFencedHint('mail', isOwnersOwnCall(ctx.execution_source)) },
      ...ownerSwitchFix('data.mail', ctx.execution_source),
    };
  }
  if (!current || messageSource(current) !== messageSource(record)
    || (readProvider && deps.getCollectionRegistry()?.get('mail', args.slug) !== collection)) {
    return { ok: true, result: { status: 'changed', hint: 'This message changed while being read. Read it again before using it.' } };
  }
  const content_hash = createHash('sha256').update(JSON.stringify([...stableMessage(record), body])).digest('hex');
  if (args.read_version !== undefined && args.read_version !== content_hash) {
    return { ok: true, result: { status: 'changed', hint: 'This email changed between pages. Restart at offset 0; do not combine these versions.' } };
  }
  const offset = Number(args.offset ?? 0);
  const page = body === null ? null : readerPage(body, offset);
  // D-406 (P4, Q3) — the message's place in its thread in its own mailbox, on every read: whether there is more
  // of its thread, and where this message sits in it. A collection that cannot say leaves it out.
  // ⚠ The hint names it a THREAD, never "its conversation": mail.search's `near_id` follows a conversation (the two
  // correspondents, across threads), and a hint that called the thread a conversation and pointed at `near_id` had
  // the model call another thread's email "the previous message in this conversation"; and `thread` alone had it answer
  // "they haven't replied" from "2 of 2" without searching, which the hint's last sentence answers (both measured live
  // 2026-11-19, `chat-prompt-optimization-log.md`).
  const thread = collection.threadPlace?.(args.record_id) ?? null;
  const exactParentId = parentId === ownId ? undefined : parentId;
  const parent = exactParentId === undefined ? null : collection.findReplyOriginal?.(exactParentId);
  const parentRef = parent && parent.record_id !== record.record_id ? { slug: args.slug, record_id: parent.record_id } : undefined;
  // D-410 §6 — a case's AI is shown the earlier email this one answers only when its turn may open it, by the rule its
  // dispatch reads. Until 2026-12-25 it was shown each and refused each, so it answered "Tuesday is fine" without
  // knowing what had been proposed.
  const inCase = aiAutomationOf(ctx.execution_source) !== undefined;
  // …and what it writes goes to somebody outside, who opens no address of the app's: it names an email in words.
  const reader = inCase ? 'mcp_wire' : ctx.channel;
  const caseMail = ctx.ai_automation_mail ?? [];
  const parentOpens = !inCase || (parentRef !== undefined
    && (caseMail.some((ref) => ref.slug === parentRef.slug && ref.record_id === parentRef.record_id)
      || deps.aiAutomationReadsEarlier?.(caseMail, parentRef) === true));
  const fileGranted = isCollectionReadGrantedForDispatch(deps, ctx, 'file');
  const attached = fileGranted ? deps.mailAttachments?.(record, args.slug) : undefined;
  return { ok: true, result: { status: body === null ? 'unavailable_body' : page === null ? 'invalid_offset' : 'read',
    slug: args.slug, record_id: args.record_id,
    ...mailEvidenceFor(reader, args.slug, args.record_id, record.received_at, ctx?.time_zone),
    // Mail privacy fields are relative to the headers, not this result envelope.
    hot_fields: { ...mailFieldsForAi(record.hot_fields), [PII_ENTITY_MARKER_KEY]: 'mail' }, received_at: record.received_at,
    ...(thread !== null ? { thread } : {}),
    ...(exactParentId !== undefined && parentOpens ? { reply_parent: { rfc_message_id: exactParentId, slug: args.slug,
      ...(parentRef !== undefined ? { record_id: parentRef.record_id } : {}) } } : {}),
    content_hash, read_version: content_hash,
    body: page?.body ?? '',
    // D-423 — Recued's own line, right below the email and never in it.
    ...signInMailNote(deps.tellsOfSignInMail, ctx.execution_source, record.hot_fields.subject, body, record.hot_fields.from),
    offset, next_offset: page?.next_offset ?? null,
    body_incomplete: page === null || page.next_offset !== null,
    attachments: attached?.attachments ?? [], attachment_metadata_checked: attached !== undefined,
    attachment_contents_read: false,
    warnings: !fileGranted ? [collectionReadFencedHint('file', isOwnersOwnCall(ctx.execution_source))] : attached?.warnings ?? ['Attachment links could not be checked.'],
    hint: mailSourceGuidance.one(reader) + '; keep owner context and other messages separately attributed.'
      + READ_NEXT.date + (inCase ? CASE_READ_NEXT.attachments : READ_NEXT.attachments) + READ_NEXT.rest
      + (inCase ? CASE_READ_NEXT.thread : READ_NEXT.thread)
      + (exactParentId !== undefined
        ? parentOpens ? READ_NEXT.parent + (inCase ? '' : READ_NEXT.unresolved) : CASE_READ_NEXT.closed
        : fetchMessage && args.resolve_reply_parent !== true
          ? " If the exact reply parent matters, repeat this read with resolve_reply_parent: true to check the provider."
          : args.resolve_reply_parent === true ? " An exact reply parent could not be established." : ''),
    // An SMTP-only account's copy has no mailbox behind it to be behind.
    source_freshness: collectionSourceFreshnessFanOut([collection].filter(isMirroredCollection), (deps.now ?? Date.now)()),
  } };
};
