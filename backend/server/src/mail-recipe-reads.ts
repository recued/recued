/** D-348 slice 1 — the two reads a recipe forwards an email or saves its files with.
 *
 *  ⛔ NEITHER SAYS ANYTHING THE APP DOES NOT ALREADY SAY. A forward is the app's
 *  Forward: `getMailMessage` checks the original at its mailbox (the server's
 *  pause, whether the mailbox can send, the original itself, its whole text) and
 *  `deriveForwardValues` writes the subject and the quoted text. An email's files
 *  are the app's list of them: `getMailMessageAttachments` checks each file
 *  against the email's own mailbox, because two IMAP accounts hold the same
 *  message id and a link names no mailbox. A recipe that rebuilt either from
 *  `core.mail.get` and `core.memory.link.list` would forward what the app refuses
 *  and attach another account's files.
 *
 *  ⛔ AND A REFUSAL KEEPS WHAT IT IS ABOUT, BECAUSE AN AUTOMATION ACTS ON ITS CODE
 *  (`automation-failure-policy.ts`). An armed forward that fails on one email must
 *  tell the owner and keep running, since the next email may go; one whose mailbox
 *  cannot send must stop, since none will. So the app's reasons, which only say
 *  words, are read by name ({@link MAIL_MESSAGE_UNAVAILABLE}) into a code: this
 *  email's own (`MAIL_FORWARD_UNAVAILABLE`, kept running), the mailbox's setup
 *  (`MAIL_SEND_NOT_CAPABLE`, `NOT_CONFIGURED`: stopped at once) or a passing fault
 *  (`NETWORK_ERROR`, `CONFLICT`: retried). A `fail_on` in the recipe could do none
 *  of it: its stop is `not_a_failure`, so an armed forward that never went would
 *  never be heard of, and its words are fixed where the app's reason varies.
 *
 *  The attachment read is for a recipe that decides for itself, as one saving
 *  files does: an email the mailbox does not hold is `found: false` there, never
 *  a thrown "Refresh Mail". */

import { createHash } from 'node:crypto';

import {
  MAIL_SEND_ATTACHMENT_MAX_BYTES,
  RpcError,
  deriveForwardValues,
  isMailSendClaimDelivered,
  normalizeMailReplyMessageId,
  type MailAttachmentFile,
  type MailAttachmentUnavailable,
  type MailAttachmentsReadResult,
  type MailForwardComposeResult,
  type RecipeErrorCode,
} from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import { getMailMessage, MAIL_MESSAGE_UNAVAILABLE, type MailMessageReadDeps } from './collections/mail/message-read.js';
import { getMailMessageAttachments, type MailMessageAttachmentDeps } from './collections/mail/message-attachments.js';
import type { MailSendClaimStore } from './storage/mail-send-claim-store.js';

const isNotFound = (error: unknown): boolean => error instanceof RpcError && error.code === 'not_found';

/** What each of the app's reasons is about, as an automation must act on it. A
 *  `Record` over the reasons' names, so a reason added there is a compile error
 *  here, not a refusal that falls through to some default. */
const FORWARD_REFUSAL_CODE: Readonly<Record<keyof typeof MAIL_MESSAGE_UNAVAILABLE, RecipeErrorCode>> = {
  // The owner stopped everything; this email waits on no one, so say it was not sent.
  paused: 'MAIL_FORWARD_UNAVAILABLE',
  sending_off: 'MAIL_SEND_NOT_CAPABLE',
  sending_unchecked: 'NETWORK_ERROR',
  cannot_verify: 'NOT_CONFIGURED',
  original_unverified: 'MAIL_FORWARD_UNAVAILABLE',
  mailbox_changed: 'CONFLICT',
  unchecked: 'NETWORK_ERROR',
  too_long: 'MAIL_FORWARD_UNAVAILABLE',
  undated: 'MAIL_FORWARD_UNAVAILABLE',
};

const REFUSAL_BY_REASON: ReadonlyMap<string, RecipeErrorCode> = new Map(
  (Object.keys(MAIL_MESSAGE_UNAVAILABLE) as Array<keyof typeof MAIL_MESSAGE_UNAVAILABLE>)
    .map((name) => [MAIL_MESSAGE_UNAVAILABLE[name], FORWARD_REFUSAL_CODE[name]]),
);

/** The reason for an email no mailbox holds now. */
export const FORWARD_NOT_FOUND_REASON = 'That mailbox holds no such email now: it may have been deleted or moved.';
/** The reason for a refusal the app gave no words to. */
export const FORWARD_REFUSED_REASON = 'This email cannot be forwarded from Recued.';
/** The reason for an email whose files are not all on the server. */
export const FORWARD_FILES_MISSING_REASON =
  'Not every file of this email is saved on this server, so it was not forwarded without them.';
/** The reason for an email with a file the send would drop. */
export const FORWARD_FILE_TOO_BIG_REASON =
  `A file of this email is over ${MAIL_SEND_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB, more than one email carries, so it was not forwarded without it.`;

// A declaration, not an arrow: a call to it ends the path for the type checker too.
function refuse(code: RecipeErrorCode, reason: string, slug: string): never {
  throw new IngredientError(code, reason, { slug });
}

export interface MailForwardDeps {
  readonly message: MailMessageReadDeps;
  readonly attachments: MailMessageAttachmentDeps;
  /** Whether a forward already went. Absent, none is known to have: the send's own
   *  claim still sends it once, after asking. */
  readonly claims?: Pick<MailSendClaimStore, 'get'>;
}

/** Names a forward's send (`reconciliation_id`): none of the reserved prefixes
 *  (`recued-pa-`, `po_r_`) and a token the send accepts. */
const FORWARD_RECONCILIATION_PREFIX = 'forward:';

/** The send that delivers this forward to `recipient` once, and whether it went.
 *  The email is its Message-ID, which the app has just checked against the mailbox
 *  (else the record: an email with none is only ever the same record). */
const forwardDelivery = (
  deps: MailForwardDeps,
  input: { slug: string; record_id: string; recipient?: string },
): Pick<MailForwardComposeResult, 'reconciliation_id' | 'already_sent'> => {
  if (input.recipient === undefined) return { reconciliation_id: null, already_sent: false };
  const record = deps.message.getCollection(input.slug)?.get(input.record_id);
  const email = normalizeMailReplyMessageId(record?.hot_fields.rfc_message_id) ?? `record ${input.record_id}`;
  const digest = createHash('sha256').update([input.slug, email, input.recipient.toLowerCase()].join('\n')).digest('hex');
  const reconciliation_id = `${FORWARD_RECONCILIATION_PREFIX}${digest.slice(0, 40)}`;
  const claim = deps.claims?.get(reconciliation_id) ?? null;
  return { reconciliation_id, already_sent: claim !== null && isMailSendClaimDelivered(claim.status) };
};

/** `core.mail.forward-compose`. The note goes above the forwarded email, a blank
 *  line between; without one the forward opens on its header line, not on the
 *  two empty lines the app leaves the owner to type in. */
export const composeMailForward = async (
  deps: MailForwardDeps,
  input: { slug: string; record_id: string; note?: string; recipient?: string },
): Promise<MailForwardComposeResult> => {
  let snapshot: Awaited<ReturnType<typeof getMailMessage>>;
  try {
    snapshot = await getMailMessage(deps.message, { slug: input.slug, record_id: input.record_id });
  } catch (error) {
    if (isNotFound(error)) refuse('MAIL_FORWARD_UNAVAILABLE', FORWARD_NOT_FOUND_REASON, input.slug);
    throw error;
  }
  const values = snapshot.forward ? deriveForwardValues(snapshot.forward) : null;
  if (!snapshot.forward || !values) {
    const reason = snapshot.forward_unavailable_reason ?? FORWARD_REFUSED_REASON;
    refuse(REFUSAL_BY_REASON.get(reason) ?? 'MAIL_FORWARD_UNAVAILABLE', reason, input.slug);
  }
  const files = await readMailAttachmentFiles(deps.attachments, input);
  if (!files.found) refuse('MAIL_FORWARD_UNAVAILABLE', FORWARD_NOT_FOUND_REASON, input.slug);
  if (files.unavailable.length > 0 || files.warnings.length > 0 || files.truncated) {
    refuse('MAIL_FORWARD_UNAVAILABLE', FORWARD_FILES_MISSING_REASON, input.slug);
  }
  if (files.attachments.some((file) => file.size !== null && file.size > MAIL_SEND_ATTACHMENT_MAX_BYTES)) {
    refuse('MAIL_FORWARD_UNAVAILABLE', FORWARD_FILE_TOO_BIG_REASON, input.slug);
  }
  const quoted = values.body.replace(/^\n+/, '');
  const note = input.note?.trim();
  return {
    subject: values.subject,
    body: note ? `${note}\n\n${quoted}` : quoted,
    attachments: files.file_ids,
    files: files.attachments,
    ...forwardDelivery(deps, input),
  };
};

/** `core.mail.attachments-read`. */
export const readMailAttachmentFiles = async (
  deps: MailMessageAttachmentDeps,
  input: { slug: string; record_id: string },
): Promise<MailAttachmentsReadResult> => {
  let snapshot: Awaited<ReturnType<typeof getMailMessageAttachments>>;
  try {
    snapshot = await getMailMessageAttachments(deps, { slug: input.slug, record_id: input.record_id });
  } catch (error) {
    if (isNotFound(error)) {
      return { found: false, attachments: [], file_ids: [], unavailable: [], warnings: [], truncated: false };
    }
    throw error;
  }
  const attachments: MailAttachmentFile[] = [];
  const unavailable: MailAttachmentUnavailable[] = [];
  for (const item of snapshot.items) {
    if (item.unavailable_reason !== undefined) {
      unavailable.push({ file_id: item.file_id, filename: item.filename, reason: item.unavailable_reason });
    } else {
      attachments.push({ file_id: item.file_id, filename: item.filename, mime_type: item.mime_type, size: item.size });
    }
  }
  return {
    found: true,
    attachments,
    file_ids: attachments.map((file) => file.file_id),
    unavailable,
    warnings: [...snapshot.warnings],
    truncated: snapshot.truncated === true,
  };
};
