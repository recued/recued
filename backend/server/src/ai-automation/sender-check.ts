/** D-410 slice 3 — the sender's mail authentication, worked out as the mail arrives, with the checker pinned (§2).
 *
 *  Headers are not stored, so the floor's fact is read while the message is being stored (the mail collection's
 *  `senderCheck` hook) and kept on its row (`MAIL_SENDER_CHECK_FIELD`). The checker is pinned as the email chat door
 *  pins the one the owner's own mail showed (`mailChatCheckerFits`): Gmail's stamp is `mx.google.com`'s, Microsoft's
 *  carries no authserv-id, and an IMAP server's must be a checker other than the sender's own organisation, unless the
 *  mailbox is in it. A stamp from anyone else, a planted one included, is not the receiving server's, so it decides
 *  nothing: `unknown`, which sets no floor and is never answered on its own (§5).
 *
 *  ⛔ Ruling 28 — ON IMAP A PASS COUNTS ONLY BY THE CHECKER THE OWNER PINNED. On a server that stamps nothing, the first
 *  stamp is whatever the sender planted (`authentication-results.ts`), and nothing says whether a mailbox's server
 *  stamps: a pass in any checker's name but the sender's own organisation's used to count, so a sender planting one
 *  passed (found by slice 11's forged senders, 2026-12-11). Unpinned, an IMAP pass reads `unknown`, so each reply asks;
 *  a fail still counts, since a sender can fail only their own mail. Gmail's and Microsoft's are pinned already. */
import { aiAutomationAddressOf, aiAutomationDomainOf, type AiAutomationSenderCheck } from '@recued/contracts';
import { senderCheckFor } from '../collections/mail/authentication-results.js';
import type { CanonicalMessage } from '../collections/mail/provider.js';
import type { MailReceiver } from '../collections/mail/mail-collection.js';
import type { MailCheckerPinStore } from '../storage/mail-checker-pin-store.js';
import { mailChatCheckerFits, mailChatSameChecker } from '../mail-chat-door/enrolment.js';

/** The sender's check as the mailbox's receiving server stamped it. `pinned`: for a mailbox read over IMAP, the checker
 *  the owner pinned for it (ruling 28), the authserv-id of its server's stamp; absent, none is pinned. */
export const pinnedSenderCheck = (
  msg: Pick<CanonicalMessage, 'from' | 'headers'>,
  receiver: MailReceiver,
  pinned?: string,
): AiAutomationSenderCheck | undefined => {
  // The owner's own Sent copy, stored by the SMTP sender: nobody's mail to check.
  if (receiver.provider_kind === 'smtp') return undefined;
  const domain = aiAutomationDomainOf(aiAutomationAddressOf(msg.from));
  if (domain.length === 0) return 'unknown';
  const check = senderCheckFor(msg.headers?.['authentication-results'], domain);
  if (check.stamped_by === null) return 'unknown';
  const address = aiAutomationAddressOf(receiver.account_email);
  if (!mailChatCheckerFits(check.stamped_by, domain, { provider_kind: receiver.provider_kind, address })) {
    return 'unknown';
  }
  if (check.result === 'fail') return 'fail';
  if (check.result !== 'pass') return 'unknown';
  // Ruling 28 — an IMAP server's pass counts only by the checker the owner pinned for the mailbox.
  return receiver.provider_kind !== 'imap' || mailChatSameChecker(check.stamped_by, pinned ?? null) ? 'pass' : 'unknown';
};

/** D-410 ruling 28 — the mail collection's sender check, with each IMAP mailbox's pin: the email carrying a waiting
 *  pin's code settles it first, so the stamp it carries is read by the checker it pins. Without pins, every IMAP pass
 *  reads `unknown`. */
export const mailboxSenderCheck = (pins?: Pick<MailCheckerPinStore, 'arrived' | 'checkerOf'>) =>
  (msg: CanonicalMessage, receiver: MailReceiver): AiAutomationSenderCheck | undefined => {
    if (receiver.provider_kind !== 'imap') return pinnedSenderCheck(msg, receiver);
    pins?.arrived(msg, receiver.account_email);
    return pinnedSenderCheck(msg, receiver, pins?.checkerOf(receiver.account_email));
  };

/** D-410 ruling 28 — the mailboxes read over IMAP whose checker is not pinned, by address (else by name), as an
 *  automation's What it does names them: no sender there passes, so each reply to their mail asks. */
export const unpinnedImapMailboxes = (
  boxes: ReadonlyArray<{ readonly slug: string; readonly accountEmail: string; readonly provider: { readonly kind: string } }>,
  pins: Pick<MailCheckerPinStore, 'checkerOf'> | undefined,
): string[] => boxes
  .filter((box) => box.provider.kind === 'imap' && pins?.checkerOf(box.accountEmail) === undefined)
  .map((box) => (box.accountEmail.trim() !== '' ? box.accountEmail.trim() : box.slug));

