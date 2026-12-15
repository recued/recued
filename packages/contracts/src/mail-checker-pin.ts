/** D-410 ruling 28 — a mailbox read over IMAP, and the checker its receiving server stamps mail with: pinned by an email
 *  the owner sends it from another of their addresses, carrying a code Recued shows.
 *
 *  ⛔ WHY A PIN. A receiving server prepends its `Authentication-Results` stamp, and only the first is read; but nothing
 *  says whether an IMAP mailbox's server stamps at all, and on one that stamps nothing the first stamp is one the sender
 *  wrote. So until the owner pins its checker, a pass there proves nothing: its senders read `unknown`, and each AI
 *  automation's reply to their mail asks (`pinnedSenderCheck`; found by D-410 slice 11's forged senders, 2026-12-11).
 *  Gmail's and Microsoft's checkers are known, so their mailboxes need none. The owner's email is proof because only the
 *  owner sees the code, and the owner plants no stamp: the first stamp on it is the server's, or there is none. */

/** Why a code's email pinned nothing. */
export type MailCheckerPinFailure =
  /** Stamped only by its sending address's own provider, which says nothing of this mailbox's server. */
  | 'foreign_check'
  /** Sent from the mailbox's own address: mail to itself may never pass its server's check. */
  | 'own_address'
  /** The code ran out before its email came. */
  | 'expired'
  /** Too many emails came with a code that was not it. */
  | 'attempts';

/** A mailbox's pin, as it stands. */
export type MailCheckerPin =
  /** None pinned, and no code waiting: its senders read `unknown`. */
  | { readonly state: 'unpinned' }
  /** A code waits for the owner's email until `expires_at`; its senders read `unknown` meanwhile. */
  | { readonly state: 'waiting'; readonly code: string; readonly expires_at: number }
  /** Pinned: its server stamps as `checker` (an authserv-id), and a pass by that checker's organisation counts. */
  | { readonly state: 'pinned'; readonly checker: string; readonly pinned_at: number }
  /** The owner's email came with no stamp: its server adds none, so nothing can be pinned, and each reply there asks. */
  | { readonly state: 'no_stamp'; readonly at: number }
  /** The code's email pinned nothing, for this reason. */
  | { readonly state: 'failed'; readonly failure: MailCheckerPinFailure; readonly at: number };

/** One mailbox read over IMAP, and its pin. */
export interface MailCheckerPinMailbox {
  readonly slug: string;
  /** Its own address, bare and lower case. */
  readonly address: string;
  readonly pin: MailCheckerPin;
}

/** Digits in a pin's code. */
export const MAIL_CHECKER_PIN_CODE_LENGTH = 6;
/** How long a pin's code waits for its email. */
export const MAIL_CHECKER_PIN_CODE_TTL_MS = 30 * 60_000;
/** Emails with a code-shaped subject that is not the code, before the code is spent. */
export const MAIL_CHECKER_PIN_ATTEMPTS_MAX = 5;

const FAILURES: ReadonlySet<string> = new Set<MailCheckerPinFailure>(['foreign_check', 'own_address', 'expired', 'attempts']);

/** Whether a value is one of the reasons a pin failed. */
export const isMailCheckerPinFailure = (value: unknown): value is MailCheckerPinFailure =>
  typeof value === 'string' && FAILURES.has(value);
