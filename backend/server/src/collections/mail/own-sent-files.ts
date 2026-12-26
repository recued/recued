/** D-417 — the files Recued itself sent by email.
 *
 *  A copy of such an email can come back to the owner: they were in its cc, or it went to another mailbox of theirs. It
 *  is delivered like any other, so its files would count as arrived, and an automation that sends on the file it starts
 *  on would start again on the copy, and send it again, without end. Its sender line proves nothing (`mailSentByOwner`).
 *
 *  So an email is such a copy only by Recued's own record of the send: from this address, with a file of these very bytes,
 *  under the same Message-ID or subject. No new file can be made to fit one. ⛔ And never by the bytes alone: the owner who
 *  tries an automation by emailing themself one file twice sends, the second time, a file Recued has sent before. */

import type Database from 'better-sqlite3';

import type { Collection } from '../types.js';
import { normalizeRfcMessageId } from './provider.js';

export interface OwnSentFiles {
  /** An email is leaving with these files, by SHA-256: its copy can be here before its record is written. */
  sending(slug: string, subject: string, content_hashes: readonly string[]): void;
  /** Whether this email is a copy of one Recued sent with this file. The file's SHA-256 is asked for only if it could be. */
  sent(
    email: { readonly from?: unknown; readonly subject?: unknown; readonly rfc_message_id?: unknown },
    content_hash: () => unknown,
  ): boolean;
}

/** How long a send stays in mind while its record may not be written: an upload to a slow server's Sent folder included. */
const LEAVING_MS = 60 * 60_000;

const textOf = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** A gateway may put a tag before the subject ("[EXTERNAL] …"), and a relay may give the email a Message-ID of its own. */
const isCopyOf = (send: { readonly subject: string; readonly message_id?: string }, subject: string, message_id: string | undefined): boolean =>
  (message_id !== undefined && send.message_id === message_id)
  || (send.subject === '' ? subject === '' : subject.endsWith(send.subject));

export const createOwnSentFiles = ({ db, registry, now = Date.now }: {
  readonly db: Database.Database;
  readonly registry: { list(): readonly Collection[] };
  readonly now?: () => number;
}): OwnSentFiles => {
  let leaving: { readonly slug: string; readonly subject: string; readonly content_hash: string; readonly at: number }[] = [];

  /** The sends of one mailbox that carried this file, as `mail_send` activities record them (their index: `audit_activities_coverage_op_idx`). */
  const recorded = (slug: string, content_hash: string): { readonly subject: string; readonly message_id?: string }[] => {
    if (db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_activities'`).get() === undefined) return [];
    const rows = db.prepare(`SELECT json_extract(data, '$.detail') FROM audit_activities
      WHERE json_extract(data, '$.action') = 'mail_send' AND json_extract(data, '$.target') = ? AND instr(data, ?) > 0`)
      .pluck().all(`mail:${slug}`, content_hash) as unknown[];
    return rows.flatMap((detail) => {
      try {
        const { subject, message_id } = JSON.parse(String(detail)) as { subject?: unknown; message_id?: unknown };
        const id = normalizeRfcMessageId(typeof message_id === 'string' ? message_id : undefined);
        return [{ subject: textOf(subject), ...(id !== undefined ? { message_id: id } : {}) }];
      } catch {
        return []; // Not a record of a send that can be read: it names no email.
      }
    });
  };

  return {
    sending(slug, subject, content_hashes) {
      const at = now();
      leaving = [...leaving.filter((send) => send.at > at - LEAVING_MS),
        ...content_hashes.map((content_hash) => ({ slug, subject: textOf(subject), content_hash, at }))];
    },
    sent(email, content_hash) {
      const from = textOf(email.from).toLowerCase();
      const mailboxes = from === '' ? [] : registry.list().filter((collection) => collection.platform === 'mail'
        && textOf((collection as { readonly accountEmail?: unknown }).accountEmail).toLowerCase() === from);
      if (mailboxes.length === 0) return false;
      const hash = content_hash();
      if (typeof hash !== 'string' || hash === '') return false;
      const subject = textOf(email.subject);
      const message_id = normalizeRfcMessageId(typeof email.rfc_message_id === 'string' ? email.rfc_message_id : undefined);
      return mailboxes.some(({ slug }) => [
        ...leaving.filter((send) => send.slug === slug && send.content_hash === hash),
        ...recorded(slug, hash),
      ].some((send) => isCopyOf(send, subject, message_id)));
    },
  };
};
