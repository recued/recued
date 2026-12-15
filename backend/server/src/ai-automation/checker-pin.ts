/** D-410 ruling 28 — what one email to a mailbox read over IMAP comes to while a pin's code waits there: nothing (it
 *  carries no code), a try (a code-shaped subject that is not the code), or the pin's own email, which settles it. Pure:
 *  the store applies it (`mail-checker-pin-store.ts`).
 *
 *  The owner's email is the proof: only the owner sees the code, and the owner plants no stamp, so the first stamp on it
 *  is the receiving server's, or there is none. It must come from another address than the mailbox's (mail to itself may
 *  never pass the server's check), and its stamp must be by a checker that may stamp for this mailbox
 *  (`mailChatCheckerFits`, as the chat door enrols an address), not merely the sending address's own provider. */
import {
  aiAutomationAddressOf, aiAutomationDomainOf, MAIL_CHECKER_PIN_CODE_LENGTH, type MailCheckerPinFailure,
} from '@recued/contracts';

import { senderCheckFor } from '../collections/mail/authentication-results.js';
import type { CanonicalMessage } from '../collections/mail/provider.js';
import { mailChatCheckerFits } from '../mail-chat-door/enrolment.js';
import { mailChatHtmlToText } from '../mail-chat-door/html-text.js';

export type CheckerPinOutcome =
  /** It carries no code: mail like any other. */
  | { readonly kind: 'none' }
  /** A code-shaped subject that is not the code: a try. */
  | { readonly kind: 'try' }
  /** The pin's email, stamped by this checker: pinned. */
  | { readonly kind: 'pinned'; readonly checker: string }
  /** The pin's email, with no stamp: the server adds none. */
  | { readonly kind: 'no_stamp' }
  /** The pin's email, which pins nothing. */
  | { readonly kind: 'failed'; readonly failure: Extract<MailCheckerPinFailure, 'foreign_check' | 'own_address'> };

export type CheckerPinEmail = Pick<CanonicalMessage, 'from' | 'subject' | 'body_text' | 'body_html' | 'headers'>;

const CODE_SHAPED = new RegExp(`(?<!\\d)\\d{${String(MAIL_CHECKER_PIN_CODE_LENGTH)}}(?!\\d)`, 'u');

/** Does the text hold the code as a whole number? */
const holds = (text: string | undefined, code: string): boolean =>
  text !== undefined && text !== '' && new RegExp(`(?<!\\d)${code}(?!\\d)`, 'u').test(text);

export const checkerPinOutcome = (email: CheckerPinEmail, code: string, mailbox_address: string): CheckerPinOutcome => {
  const carries = holds(email.subject, code) || holds(email.body_text, code)
    || (email.body_html !== undefined && email.body_html !== '' && holds(mailChatHtmlToText(email.body_html), code));
  if (!carries) return CODE_SHAPED.test(email.subject) ? { kind: 'try' } : { kind: 'none' };
  const from = aiAutomationAddressOf(email.from);
  // No sender: nobody's proof.
  if (from === '') return { kind: 'try' };
  const mailbox = aiAutomationAddressOf(mailbox_address);
  if (from === mailbox) return { kind: 'failed', failure: 'own_address' };
  const domain = aiAutomationDomainOf(from);
  const check = senderCheckFor(email.headers?.['authentication-results'], domain);
  if (check.stamped_by === null) return { kind: 'no_stamp' };
  if (!mailChatCheckerFits(check.stamped_by, domain, { provider_kind: 'imap', address: mailbox })) {
    return { kind: 'failed', failure: 'foreign_check' };
  }
  return { kind: 'pinned', checker: check.stamped_by };
};
