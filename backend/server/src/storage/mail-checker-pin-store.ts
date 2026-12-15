/** D-410 ruling 28 — each IMAP mailbox's pinned checker, by the mailbox's own address: the authserv-id its server stamps
 *  mail with, as the owner's email carrying a code showed (`checkerPinOutcome`). Read for every message an IMAP mailbox
 *  stores (`pinnedSenderCheck`), by its primary key: nothing is kept in memory, so every store over one database agrees.
 *  A code past its time, or spent by tries, reads as failed, with nothing written. */
import { randomInt } from 'node:crypto';

import type Database from 'better-sqlite3';
import {
  isMailCheckerPinFailure,
  MAIL_CHECKER_PIN_ATTEMPTS_MAX,
  MAIL_CHECKER_PIN_CODE_LENGTH,
  MAIL_CHECKER_PIN_CODE_TTL_MS,
  type MailCheckerPin,
} from '@recued/contracts';

import { checkerPinOutcome, type CheckerPinEmail } from '../ai-automation/checker-pin.js';
import { normalizeRfcMessageId } from '../collections/mail/provider.js';

export interface MailCheckerPinStore {
  /** A mailbox's pin, by its own address. */
  get(address: string): MailCheckerPin;
  /** The checker pinned for a mailbox, or undefined. */
  checkerOf(address: string): string | undefined;
  /** A fresh code for a mailbox. What it had is replaced, so its senders read `unknown` until the code's email pins it
   *  again. */
  start(address: string, slug: string): MailCheckerPin;
  /** Forget a mailbox's pin: its senders read `unknown` again. */
  forget(address: string): void;
  /** Forget the pin of a mailbox that was deleted. */
  forgetMailbox(slug: string): void;
  /** An email that landed in a mailbox read over IMAP. While a code waits there, the email carrying it settles the pin.
   *  Whether it is that email: the owner's own, which nothing answers (`isPinEmail`). */
  arrived(email: CheckerPinEmail & { readonly rfc_message_id?: string }, mailbox_address: string): boolean;
  /** Whether a stored email, by its Message-ID as stored, is the one that settled its mailbox's pin. */
  isPinEmail(mailbox_address: string, rfc_message_id: string | undefined): boolean;
}

interface Row {
  readonly address: string;
  readonly slug: string;
  readonly state: string;
  readonly code: string | null;
  readonly expires_at: number | null;
  readonly attempts: number;
  readonly checker: string | null;
  readonly failure: string | null;
  readonly at: number;
  readonly message_id: string | null;
}

const bare = (address: string): string => address.trim().toLowerCase();

/** A row as it stands at `at`; one that does not parse pins nothing. */
const pinOf = (row: Row | undefined, at: number): MailCheckerPin => {
  if (row === undefined) return { state: 'unpinned' };
  switch (row.state) {
    case 'waiting':
      if (row.code === null || row.expires_at === null || row.expires_at <= at) {
        return { state: 'failed', failure: 'expired', at: row.expires_at ?? row.at };
      }
      if (row.attempts >= MAIL_CHECKER_PIN_ATTEMPTS_MAX) return { state: 'failed', failure: 'attempts', at: row.at };
      return { state: 'waiting', code: row.code, expires_at: row.expires_at };
    case 'pinned':
      return row.checker !== null && row.checker !== '' ? { state: 'pinned', checker: row.checker, pinned_at: row.at } : { state: 'unpinned' };
    case 'no_stamp':
      return { state: 'no_stamp', at: row.at };
    case 'failed':
      return isMailCheckerPinFailure(row.failure) ? { state: 'failed', failure: row.failure, at: row.at } : { state: 'unpinned' };
    default:
      return { state: 'unpinned' };
  }
};

export const createMailCheckerPinStore = (db: Database.Database, now: () => number = Date.now): MailCheckerPinStore => {
  db.exec(`CREATE TABLE IF NOT EXISTS mail_checker_pin (
    address TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    state TEXT NOT NULL,
    code TEXT,
    expires_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    checker TEXT,
    failure TEXT,
    at INTEGER NOT NULL,
    message_id TEXT
  )`);
  const read = db.prepare('SELECT * FROM mail_checker_pin WHERE address = ?');
  const write = db.prepare(`INSERT INTO mail_checker_pin
      (address, slug, state, code, expires_at, attempts, checker, failure, at, message_id)
    VALUES (@address, @slug, @state, @code, @expires_at, @attempts, @checker, @failure, @at, @message_id)
    ON CONFLICT(address) DO UPDATE SET slug = excluded.slug, state = excluded.state, code = excluded.code,
      expires_at = excluded.expires_at, attempts = excluded.attempts, checker = excluded.checker,
      failure = excluded.failure, at = excluded.at, message_id = excluded.message_id`);
  const tried = db.prepare(`UPDATE mail_checker_pin SET attempts = attempts + 1 WHERE address = ? AND state = 'waiting'`);
  const remove = db.prepare('DELETE FROM mail_checker_pin WHERE address = ?');
  const removeMailbox = db.prepare('DELETE FROM mail_checker_pin WHERE slug = ?');
  const rowOf = (address: string): Row | undefined => read.get(bare(address)) as Row | undefined;
  const newCode = (): string =>
    String(randomInt(10 ** MAIL_CHECKER_PIN_CODE_LENGTH)).padStart(MAIL_CHECKER_PIN_CODE_LENGTH, '0');
  const get = (address: string): MailCheckerPin => pinOf(rowOf(address), now());
  return {
    get,
    checkerOf: (address) => {
      const pin = get(address);
      return pin.state === 'pinned' ? pin.checker : undefined;
    },
    start: (address, slug) => {
      const at = now();
      write.run({
        address: bare(address), slug, state: 'waiting', code: newCode(), expires_at: at + MAIL_CHECKER_PIN_CODE_TTL_MS,
        attempts: 0, checker: null, failure: null, at, message_id: null,
      });
      return get(address);
    },
    forget: (address) => { remove.run(bare(address)); },
    forgetMailbox: (slug) => { removeMailbox.run(slug); },
    arrived: (email, mailbox_address) => {
      const row = rowOf(mailbox_address);
      const at = now();
      const pin = pinOf(row, at);
      if (row === undefined || pin.state !== 'waiting') return false;
      const outcome = checkerPinOutcome(email, pin.code, row.address);
      if (outcome.kind === 'none') return false;
      if (outcome.kind === 'try') {
        tried.run(row.address);
        return false;
      }
      write.run({
        address: row.address, slug: row.slug, state: outcome.kind, code: null, expires_at: null, attempts: 0,
        checker: outcome.kind === 'pinned' ? outcome.checker : null,
        failure: outcome.kind === 'failed' ? outcome.failure : null,
        at, message_id: normalizeRfcMessageId(email.rfc_message_id) ?? null,
      });
      return true;
    },
    isPinEmail: (mailbox_address, rfc_message_id) => {
      if (rfc_message_id === undefined) return false;
      const stored = rowOf(mailbox_address)?.message_id;
      return typeof stored === 'string' && stored === rfc_message_id;
    },
  };
};
