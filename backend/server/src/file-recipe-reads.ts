/** D-417 slice 2 — the two reads a recipe takes one stored file with, whether the owner names it or the file's own
 *  arrival starts the run.
 *
 *  - `core.storage.file.describe`: what the file is, by its id alone, wherever it is kept. The server already has one
 *    view of every file (`file-view-resolver.ts`); this is that view in a recipe's words, its contents left out.
 *  - `core.mail.file-compose`: an email that carries the file, ready for `core.mail.send`.
 *
 *  ⛔ A CONNECTED FOLDER'S FILE IS EMAILED AS A COPY, taken here. The send reads its files when the owner says yes,
 *  which may be days later, and a folder's file is known by its path alone: sent by that id, a scanner's next `scan.pdf`
 *  would go under the name of the one they approved. The copy lands in the received files, as one brought into Chat does,
 *  and starts no automation. A received file cannot change under its id, and no arrival starts a run on a cloud drive's.
 *
 *  ⛔ AN EMAIL WITHOUT ITS FILE IS NEVER COMPOSED. The send drops a file over its limit with a warning and sends the
 *  words alone, which the owner's own compose window shows them and an automation shows nobody.
 *
 *  What a virus scan said of the file stops nothing here (the owner, 2026-12-22: a check is optional, for "those wanted
 *  more security"): a recipe whose owner asked for one puts `core.storage.file.scan` between this and the send.
 *
 *  ⛔ AND A REFUSAL IS ABOUT THIS FILE (`FILE_UNAVAILABLE`), so an automation a file starts tells the owner and keeps
 *  running: the next file is another (`automation-failure-policy.ts`), as `mail-recipe-reads.ts` does for an email. A
 *  recipe's own `fail_on` could not: its stop is `not_a_failure`, never heard of. */

import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import {
  MAIL_SEND_ATTACHMENT_MAX_BYTES,
  RpcError,
  isMailSendClaimDelivered,
  type FileAttachmentSelection,
  type MailFileComposeResult,
  type StoredFileDescription,
} from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import { FILE_SETTLE_MAX_MS, type FolderFileSettled } from './collections/file/folder-file-settle.js';
import { folderWords } from './collections/file/folder-save.js';
import type { DataFileView, FileViewResolver } from './file-view-resolver.js';
import type { MailSendClaimStore } from './storage/mail-send-claim-store.js';

export interface StoredFileDeps {
  readonly views: Pick<FileViewResolver, 'getFileView'>;
  /** The file a message's copy was made from (`attachmentLifecycle.rootId`); any other id is its own. */
  readonly rootId?: (file_id: string) => string;
}

/** What tells a file from another saved later under its id. A received file's id is its arrival's, so its content
 *  does; a folder's file is known by its path, which the next month's `scan.pdf` takes over, so its date and size do. */
const versionOf = (view: DataFileView): string | null => {
  if (view.content_hash !== undefined && view.content_hash.length > 0) return view.content_hash;
  if (view.revision !== undefined && view.revision.length > 0) return view.revision;
  return view.mtime !== undefined ? `${view.mtime}:${view.size ?? ''}` : null;
};

/** The folder a watched folder's file lies in, as saving to a folder takes it. */
const folderOf = (view: DataFileView): string | null => {
  if (view.folder === undefined) return null;
  const dir = posix.dirname(view.path ?? '');
  return folderWords(view.folder, dir === '.' ? '' : dir);
};

/** `core.storage.file.describe`. */
export const describeStoredFile = (deps: StoredFileDeps, input: { file_id: string }): StoredFileDescription => {
  const view = deps.views.getFileView(input.file_id);
  if (view === null) {
    return {
      found: false, file_id: input.file_id, filename: '', mime_type: null, size: null, folder: null,
      origin: 'unknown', scan_status: 'unscanned', version: null,
    };
  }
  return {
    found: true,
    file_id: deps.rootId?.(input.file_id) ?? input.file_id,
    filename: view.filename,
    mime_type: view.mime_type ?? null,
    size: view.size ?? null,
    folder: folderOf(view),
    origin: view.origin ?? (view.posture === 'local' ? 'watched_folder' : 'unknown'),
    scan_status: view.scan_status ?? 'unscanned',
    version: versionOf(view),
  };
};

/** The reason for a file the server no longer holds. */
export const FILE_GONE_REASON = 'No such file is on this server now: it may have been deleted, moved or renamed. Nothing was sent.';
/** The reason for a file the send would drop. */
export const FILE_TOO_BIG_TO_SEND_REASON =
  `This file is over ${MAIL_SEND_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB, more than one email carries, so it was not sent.`;
/** The reason for a file the send might drop. */
export const FILE_SIZE_UNKNOWN_REASON =
  'Recued cannot tell how big this file is, so an email might have gone without it. Nothing was sent. Attach it in Mail to send it yourself.';

/** The reason for a folder's file whose bytes kept changing for as long as it was waited for. */
export const FILE_STILL_WRITTEN_REASON =
  `This file was still being written after ${FILE_SETTLE_MAX_MS / 1000} seconds, so it was not sent. Send it again once it is whole.`;

// A declaration, not an arrow: a call to it ends the path for the type checker too.
function refuse(reason: string, file_id: string): never {
  throw new IngredientError('FILE_UNAVAILABLE', reason, { file_id });
}

export interface FileComposeDeps extends StoredFileDeps {
  /** Whether this file already went to that address. */
  readonly claims: Pick<MailSendClaimStore, 'get'>;
  /** Waits for a folder's file that is still being written (`folder-file-settle.ts`). */
  readonly settle: (file_id: string) => Promise<FolderFileSettled>;
  /** Copies a folder's file into the received files (`folder-file-attachments.ts`): one copy of the file as it is. */
  readonly keepCopy: (file_id: string) => Promise<FileAttachmentSelection>;
}

/** Names a file's send (`reconciliation_id`): none of the reserved prefixes, and a token the send accepts. */
const FILE_RECONCILIATION_PREFIX = 'send-file:';

/** What tells the file sent from any other. ⛔ A received one by its name and content, not its id: the email that carries
 *  it comes back as its Sent copy, and into another mailbox of the owner's, each with the file as one more received,
 *  which would start the automation again, each round. A folder's file is known by its path, as everywhere. */
const sentAs = (file: StoredFileDescription): string =>
  (file.folder === null && file.version !== null ? file.filename.normalize('NFC') : file.file_id);

const fileDelivery = (
  deps: FileComposeDeps, file: StoredFileDescription, recipient: string | undefined,
): Pick<MailFileComposeResult, 'reconciliation_id' | 'already_sent'> => {
  if (recipient === undefined) return { reconciliation_id: null, already_sent: false };
  const digest = createHash('sha256').update([sentAs(file), file.version ?? '', recipient.toLowerCase()].join('\n')).digest('hex');
  const reconciliation_id = `${FILE_RECONCILIATION_PREFIX}${digest.slice(0, 40)}`;
  const claim = deps.claims.get(reconciliation_id);
  return { reconciliation_id, already_sent: claim !== null && isMailSendClaimDelivered(claim.status) };
};

const refuseUnsendable = (file_id: string, size: number | null): void => {
  if (size === null) refuse(FILE_SIZE_UNKNOWN_REASON, file_id);
  if (size > MAIL_SEND_ATTACHMENT_MAX_BYTES) refuse(FILE_TOO_BIG_TO_SEND_REASON, file_id);
};

/** The copy of a folder's file the email carries. A refusal about the folder or the file store keeps its own code. */
const copyToSend = async (deps: FileComposeDeps, file_id: string): Promise<string> => {
  const copy = await deps.keepCopy(file_id).catch((error: unknown) => {
    if (!(error instanceof RpcError)) throw error;
    if (error.code === 'file_not_found') refuse(FILE_GONE_REASON, file_id);
    if (error.code === 'file_selection_changed') refuse(FILE_STILL_WRITTEN_REASON, file_id);
    if (error.code === 'file_too_large') refuse(`${error.message} It was not sent.`, file_id);
    throw error;
  });
  // What was copied is what goes, and the watch may not have reported its last write yet.
  refuseUnsendable(file_id, copy.size);
  return copy.file_id;
};

/** `core.mail.file-compose`. A received file goes by the id it was named with: a chat's copy is the file as the owner
 *  sent it, whatever the library holds since. */
export const composeFileMail = async (
  deps: FileComposeDeps,
  input: { file_id: string; subject?: string; message?: string; recipient?: string },
): Promise<MailFileComposeResult> => {
  if (await deps.settle(input.file_id) === 'changing') refuse(FILE_STILL_WRITTEN_REASON, input.file_id);
  const file = describeStoredFile(deps, input);
  if (!file.found) refuse(FILE_GONE_REASON, input.file_id);
  refuseUnsendable(input.file_id, file.size);
  const delivery = fileDelivery(deps, file, input.recipient);
  const copied = file.folder !== null && !delivery.already_sent;
  return {
    subject: input.subject?.trim() || file.filename,
    body: input.message?.trim() || file.filename,
    attachments: [copied ? await copyToSend(deps, input.file_id) : input.file_id],
    file: {
      file_id: input.file_id, filename: file.filename, mime_type: file.mime_type ?? 'application/octet-stream', size: file.size ?? 0,
    },
    ...delivery,
  };
};
