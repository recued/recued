/** D-348 slice 1 — one email as a recipe forwards it or saves its files.
 *
 *  Two reads back these, and both reuse what the app already does rather than
 *  saying it a second time: `core.mail.forward-compose` is the app's Forward
 *  (the original checked at its mailbox, then `deriveForwardValues`), and
 *  `core.mail.attachments-read` is the app's list of an email's saved files
 *  (`collection.mail.message.attachments`, which checks each file against the
 *  email's own mailbox: two IMAP accounts can hold the same message id). */

import { SEND_COMPOSED_MAIL_RECIPE_ID } from './dispatch.js';

/** The first-party recipe that forwards one email, its files with it. */
export const FORWARD_MAIL_RECIPE_ID = 'forward-mail';

/** D-417 slice 2 — the first-party recipe that emails one stored file, with the words it is given. */
export const SEND_FILE_BY_MAIL_RECIPE_ID = 'send-file-by-mail';

/** ⛔ THE RECIPES THAT SEND AN EMAIL THE CALLER ADDRESSES. Chat's guards key on a
 *  send by its recipe: one message per recipient in a turn (`chat-composed-mail.ts`),
 *  and no send while an automation's turn only drafts or reviews
 *  (`ai-automation/prepare-chat.ts`). A sending recipe left off this list passes
 *  both, so a new one is added here, not beside one of them. */
export const MAIL_SEND_RECIPE_IDS = [SEND_COMPOSED_MAIL_RECIPE_ID, FORWARD_MAIL_RECIPE_ID, SEND_FILE_BY_MAIL_RECIPE_ID] as const;

/** Whether a tool name (`recued-core/forward-mail`) or recipe id (`forward-mail`)
 *  is one of {@link MAIL_SEND_RECIPE_IDS}, whatever its publisher. */
export const isMailSendRecipe = (name: unknown): boolean =>
  typeof name === 'string'
  && (MAIL_SEND_RECIPE_IDS as readonly string[]).includes(name.slice(name.indexOf('/') + 1));

/** The longest note a forward carries above the forwarded email. */
export const MAIL_FORWARD_NOTE_MAX = 20_000;

/** `core.mail.forward-compose` — a forward of one email, whole and ready to send
 *  from the mailbox that holds it. Nothing is sent and nothing is marked read.
 *
 *  ⛔ WHOLE OR NOT AT ALL. Every file of the email rides in `attachments`, and an
 *  email the forward cannot carry whole is refused, never thinned: a file not saved
 *  on the server, one too big to send (the send would drop it with a warning), or a
 *  text too long to quote. A forward of an invoice without the invoice is the
 *  failure this guards against. A refusal about the email throws
 *  `MAIL_FORWARD_UNAVAILABLE`; one about its mailbox keeps the mailbox's code. */
export interface MailForwardComposeResult {
  /** `Fwd: <subject>`, unless the subject already starts with one. */
  readonly subject: string;
  /** The note, then the original's headers and its whole text. */
  readonly body: string;
  /** Every file of the email, by the id `core.mail.send` attaches. */
  readonly attachments: readonly string[];
  /** The same files, named. */
  readonly files: readonly MailAttachmentFile[];
  /** Given the one address the forward goes to (`recipient`): the `reconciliation_id`
   *  that makes `core.mail.send` send it once. It names this email in its mailbox by
   *  its Message-ID, so a copy read again or moved to another folder is the same
   *  forward, and names the address, so one sent to someone else is another. Null
   *  without a recipient: a send to several people cannot be proven sent once. */
  readonly reconciliation_id: string | null;
  /** That forward was already sent: a send now would answer `already_sent`, after
   *  asking the owner for nothing. False without a recipient. */
  readonly already_sent: boolean;
}

export interface MailAttachmentFile {
  /** `file:<32 hex>`: what `core.mail.send` attaches and `save-to-folder` saves. */
  readonly file_id: string;
  readonly filename: string;
  readonly mime_type: string;
  readonly size: number | null;
}

/** D-417 slice 2 — `core.mail.file-compose`: an email that carries one stored file, ready for `core.mail.send`.
 *  Nothing is sent.
 *
 *  ⛔ THE FILE OR NO EMAIL. The send drops a file over its size limit with a warning and sends the words without
 *  it, so a file too big to send, or of a size not known here, is refused (`FILE_UNAVAILABLE`), as are one gone from
 *  the server and one still being written. What a virus scan said of it is not looked at here: a recipe that must
 *  not send an unscanned file asks `core.storage.file.scan` about `attachments` before it sends.
 *
 *  A connected folder's file is attached as a copy, kept in the received files: a folder's file is known by its path,
 *  and by the time the owner approves the email another may lie there. */
export interface MailFileComposeResult {
  /** The subject given, else the file's name. */
  readonly subject: string;
  /** The words given, else the file's name: an email in no language the owner did not choose. */
  readonly body: string;
  /** What `core.mail.send` attaches: the file by the id it was named with, or a folder's file by its copy's. */
  readonly attachments: readonly string[];
  /** The file as it was named, wherever it is kept. */
  readonly file: MailAttachmentFile;
  /** Given the one address the email goes to (`recipient`): the `reconciliation_id` that makes `core.mail.send`
   *  send this file to it once. It names the file by its id and its version, so another file saved later under the
   *  same name is another send. Null without a recipient. */
  readonly reconciliation_id: string | null;
  /** That file already went to that address: a send now would answer `already_sent`, after asking the owner for
   *  nothing. False without a recipient. */
  readonly already_sent: boolean;
}

export interface MailAttachmentUnavailable {
  readonly file_id: string;
  readonly filename: string;
  readonly reason: string;
}

/** `core.mail.attachments-read` — the files saved from one email. An inline
 *  image is listed like an attached file: the mailbox keeps them alike. */
export interface MailAttachmentsReadResult {
  /** False when the mailbox holds no such email. */
  readonly found: boolean;
  /** Each file this server holds a readable copy of. */
  readonly attachments: readonly MailAttachmentFile[];
  /** `attachments`' ids, in order: a send's `attachments`, a `foreach`'s array. */
  readonly file_ids: readonly string[];
  /** Each linked file it holds no readable copy of, and why. */
  readonly unavailable: readonly MailAttachmentUnavailable[];
  /** Said about the email as a whole, as "it reports attachments, but none are
   *  saved yet". Empty when there is nothing to say. */
  readonly warnings: readonly string[];
  /** More files than one read lists (100). */
  readonly truncated: boolean;
}
