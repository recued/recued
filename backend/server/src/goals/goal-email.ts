/** D-419 slice 3 — the email a goal writes for its owner (D-419 §5.7, §5.8): whom it goes to, which of their
 *  mailboxes it leaves from and what it answers are settled before they read it, and it goes only on their yes.
 *
 *  ⛔ IT GOES ONCE. Its `reconciliation_id` is made of the goal and of exactly what it says to whom, and the mailbox
 *  claims it before it sends: a server that stopped in between, or a turn that forgot, does not send it again. */

import { createHash } from 'node:crypto';

import {
  GOAL_EMAIL_SUBJECT_MAX, GOAL_EMAIL_TEXT_MAX, aiAutomationAddressOf, aiAutomationPlaceholdersIn, isMailSendClaimDelivered,
  type AiAutomationAskRow, type ChatDispatchResult, type MailSendClaimStatus,
} from '@recued/contracts';

import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { mailChatAnswerReferences, mailChatAnswerSubject } from '../mail-chat-door/answers.js';
import { ownIdsIn } from './goal-codes.js';
import { amountsReadNowhere, amountsToCheck } from './goal-figures.js';

export interface GoalMailbox {
  readonly slug: string;
  readonly address: string;
  /** It can send, not only read. */
  readonly sends: boolean;
}
/** One stored email, as much of it as an answer to it needs. */
export interface GoalStoredEmail {
  readonly subject: string;
  /** Everybody in it, by address, whoever wrote it first. Absent where it asks for its answers somewhere else, or may. */
  readonly people?: readonly string[];
  readonly rfc_message_id?: string;
  readonly in_reply_to?: string;
  readonly thread_id?: string;
}
/** An email somebody sent the owner, as a goal's turn is pointed to it. */
export interface GoalReceivedEmail {
  readonly slug: string;
  readonly record_id: string;
  /** The address it came from. */
  readonly from: string;
  readonly subject: string;
  readonly received_at: number;
}
/** An email the goal sent, by what the mailbox knows it by. `at`: when its end was noted, for one the mailbox forgot. */
export interface GoalSentEmail { readonly to: string; readonly reconciliation_id: string; readonly at: number }
/** What came back to it: somebody's answer, or `undelivered`, the news that it did not arrive. `answers_it`: an answer in its
 *  conversation, which nobody else answers while the goal works. */
export interface GoalCameBack extends GoalReceivedEmail { readonly undelivered?: true; readonly answers_it?: true }
export interface GoalMail {
  readonly mailboxes: () => readonly GoalMailbox[];
  readonly email: (ref: { readonly slug: string; readonly record_id: string }) => GoalStoredEmail | undefined;
  /** The newest email this address sent the owner, in any of their mailboxes. */
  readonly newestFrom: (address: string) => GoalReceivedEmail | undefined;
  /** The newest that came back to an email the goal sent (`goal-replies.ts`). */
  readonly cameBack: (sent: GoalSentEmail) => GoalCameBack | undefined;
  /** Whether an email the owner got came back to one the goal sent: an answer to it, or a report on it. */
  readonly answers: (sent: GoalSentEmail, ref: { readonly slug: string; readonly record_id: string }) => boolean;
  /** Since when one the goal sent has had no answer; nothing once anything at all came from there. */
  readonly silentSince: (sent: GoalSentEmail) => number | undefined;
  /** A person's name in the owner's contacts. */
  readonly nameOf: (address: string) => string | undefined;
  readonly send: (slug: string, mail: MailSendInput) => Promise<MailSendResult>;
  /** What is known of an email sent before under this id. */
  readonly claim: (reconciliation_id: string) => MailSendClaimStatus | null;
  /** Asks the owner whether one went out that nothing can tell. */
  readonly unsure: (reconciliation_id: string) => Promise<void>;
}

const ADDRESS = /^[^\s<>"'(),;:@]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const listed = (addresses: readonly string[]): string => addresses.join(', ');

/** The same correction for a goal's and Chat's unfinished email. */
export const unfinishedEmailAdvice = (gaps: readonly string[]): string =>
  `The email goes as it is, and nobody fills in ${listed(gaps.slice(0, 5))}. Write what belongs there, or leave it out: a sign-off needs no name.`;

export interface GoalEmailArgs extends Record<string, unknown> {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /** The mailbox it leaves from, by its address. */
  readonly from: string;
  readonly answers?: { readonly slug: string; readonly record_id: string };
  readonly reconciliation_id: string;
}

/** Whether this address stands in a text, and not as a part of another one. */
export const namesAddress = (said: string, address: string): boolean => {
  const all = said.toLowerCase(); const one = address.toLowerCase();
  for (let from = all.indexOf(one); one !== '' && from >= 0; from = all.indexOf(one, from + 1)) {
    if (!/[\p{L}\p{N}._%+-]$/u.test(all.slice(0, from)) && !/^(?:[\p{L}\p{N}-]|\.[\p{L}\p{N}])/u.test(all.slice(from + one.length))) return true;
  }
  return false;
};

/** Exactly what an email says and to whom: the same again is the same email. */
export const goalEmailDigest = (args: Pick<GoalEmailArgs, 'to' | 'subject' | 'text'>): string =>
  createHash('sha256').update(JSON.stringify([args.to, args.subject, args.text])).digest('hex');

/** What the mailbox claims an email under before it sends it. */
export const goalEmailId = (goal_id: string, digest: string): string => `goal:${createHash('sha256').update(`${goal_id}\n${digest}`).digest('hex')}`;

const NAME_SHOWN = 60;

/** The email as its owner is asked about it, or what the goal's turn has to put right first. `foundBy`: who found an address
 *  for the goal that its owner has neither had an email from nor has among their contacts (§5.13). `read`: what its AI read before it
 *  wrote, so that an amount which stands in none of it is named above the email (§5.8). */
export const prepareGoalEmail = async (mail: GoalMail, goal_id: string, raw: Record<string, unknown>, foundBy?: (address: string) => Promise<string | undefined>, read?: readonly unknown[]):
Promise<{ readonly args: GoalEmailArgs; readonly rows: readonly AiAutomationAskRow[] } | { readonly problem: string }> => {
  const to = aiAutomationAddressOf(raw.to); const subject = text(raw.subject).replace(/\s+/gu, ' '); const body = text(raw.text);
  if (!ADDRESS.test(to)) return { problem: 'Give the one address it goes to, such as name@example.com.' };
  if (subject === '' || subject.length > GOAL_EMAIL_SUBJECT_MAX) return { problem: `Give its subject, up to ${String(GOAL_EMAIL_SUBJECT_MAX)} characters.` };
  if (body === '' || body.length > GOAL_EMAIL_TEXT_MAX) return { problem: `Give its whole text, up to ${String(GOAL_EMAIL_TEXT_MAX)} characters.` };
  const boxes = mail.mailboxes();
  if (boxes.some((box) => aiAutomationAddressOf(box.address) === to)) {
    return { problem: 'That is the user\'s own address. Keep it as a result on the goal instead.' };
  }
  const pinned = raw.answers !== null && typeof raw.answers === 'object' && !Array.isArray(raw.answers) ? raw.answers as Record<string, unknown> : undefined;
  const answers = pinned !== undefined && typeof pinned.slug === 'string' && typeof pinned.record_id === 'string'
    ? { slug: pinned.slug, record_id: pinned.record_id } : undefined;
  const answered = answers === undefined ? undefined : mail.email(answers);
  if (pinned !== undefined && answered === undefined) {
    return { problem: 'The email it answers is not there. Give the slug and record_id that mail.search or mail.read gave, or leave answers out.' };
  }
  // Live, an answer to somebody who had written from a new address went to the old one in the owner's books, and came back.
  if (answered?.people !== undefined && !answered.people.includes(to)) {
    const own = new Set(boxes.map((box) => aiAutomationAddressOf(box.address))); const there = answered.people.filter((one) => !own.has(one));
    return { problem: `${to} has no part in the email it answers${there.length === 0 ? '' : `, which is with ${listed(there.slice(0, 5))}`}. Answer whoever is in it, or leave answers out to write to ${to} anew.` };
  }
  // Live, 58 of 186 emails had one, most of them "[Your Name]". What stands in the subject it answers is no gap.
  const gaps = [...new Set(aiAutomationPlaceholdersIn(`${subject}\n${body}`))].filter((gap) => answered?.subject.includes(gap) !== true);
  if (gaps.length > 0) {
    return { problem: unfinishedEmailAdvice(gaps) };
  }
  const ids = ownIdsIn(`${subject}\n${body}`, false);
  if (ids.length > 0) return { problem: `Whoever gets it can do nothing with ${listed(ids.slice(0, 5))}. Say in words what it is, or leave it out.` };
  const sending = boxes.filter((box) => box.sends); const from = aiAutomationAddressOf(raw.from);
  if (sending.length === 0) return { problem: 'None of the user\'s mailboxes can send. Keep the email as a result on the goal, or give them a task.' };
  const box = from !== '' ? sending.find((one) => aiAutomationAddressOf(one.address) === from)
    : answers !== undefined ? sending.find((one) => one.slug === answers.slug) ?? (sending.length === 1 ? sending[0] : undefined)
      : sending.length === 1 ? sending[0] : undefined;
  if (box === undefined) {
    const all = listed(sending.map((one) => one.address));
    return { problem: from !== '' ? `No mailbox of the user's sends as ${from}. Those that can send: ${all}.` : `Say in from which mailbox it leaves from: ${all}.` };
  }
  const made = { to, subject, text: body };
  const reconciliation_id = goalEmailId(goal_id, goalEmailDigest(made));
  const before = mail.claim(reconciliation_id);
  if (before !== null && isMailSendClaimDelivered(before)) {
    return { problem: 'This very email was sent to them already. Do not send it again; if they should hear more, write something new.' };
  }
  if (before === 'claimed' || before === 'unknown' || before === 'ambiguous') {
    await mail.unsure(reconciliation_id).catch(() => undefined);
    return { problem: 'Recued does not know yet whether this very email went out, and asked the user. Go on without it.' };
  }
  // Its address first, and whole: a contact can carry any name a stranger gave themselves, another address too.
  const name = (mail.nameOf(to) ?? '').replace(/\s+/gu, ' ').trim(); const known = name !== '' && !name.includes('@');
  const found = name !== '' || answered !== undefined || mail.newestFrom(to) !== undefined ? undefined : await foundBy?.(to);
  const check = read === undefined ? undefined : amountsToCheck(amountsReadNowhere(`${subject}\n${body}`, read));
  return {
    args: { ...made, from: box.address, ...(answers !== undefined ? { answers } : {}), reconciliation_id },
    rows: [
      { label: 'To', value: known ? `${to} (${name.length > NAME_SHOWN ? `${name.slice(0, NAME_SHOWN - 1)}…` : name})` : to },
      ...(found !== undefined ? [{ label: 'Address found by', value: found }] : []),
      { label: 'From', value: box.address },
      ...(answered !== undefined ? [{ label: 'Answers', value: answered.subject.trim() === '' ? 'An email without a subject' : answered.subject.trim() }] : []),
      { label: 'Subject', value: subject },
      ...(check !== undefined ? [check] : []),
      { label: 'Email', value: body, ai_written: true as const },
    ],
  };
};

/** Its owner said yes: it goes, once. What it answers is found again, since the mailbox may have changed meanwhile. */
export const sendGoalEmail = async (mail: GoalMail, raw: Record<string, unknown>): Promise<ChatDispatchResult> => {
  const { to, subject, text: body, from, reconciliation_id } = raw as Partial<GoalEmailArgs>;
  if (typeof to !== 'string' || typeof subject !== 'string' || typeof body !== 'string' || typeof from !== 'string' || typeof reconciliation_id !== 'string') {
    return { ok: false, reason: 'invalid_args', detail: 'What was approved is not a whole email, so nothing was sent.' };
  }
  const box = mail.mailboxes().find((one) => one.sends && one.address === from);
  if (box === undefined) return { ok: false, reason: 'connection_unavailable', detail: `The mailbox ${from} is not connected, or cannot send, so the email was not sent.` };
  const answers = raw.answers as GoalEmailArgs['answers']; const answered = answers === undefined ? undefined : mail.email(answers);
  const parent = answered?.rfc_message_id;
  try {
    const sent = await mail.send(box.slug, {
      to: [to], subject: answered === undefined ? subject : mailChatAnswerSubject(subject), body_text: body, reconciliation_id,
      ...(parent !== undefined ? { in_reply_to: `<${parent}>`, references: mailChatAnswerReferences(answered?.in_reply_to !== undefined ? [answered.in_reply_to] : [], parent) } : {}),
      // A thread is one mailbox's own.
      ...(answered?.thread_id !== undefined && answers?.slug === box.slug ? { thread_id: answered.thread_id } : {}),
    });
    return { ok: true, result: { sent: true, to, from: box.address, ...(sent.already_sent === true ? { already_sent: true } : {}) } };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    // ⛔ "Not sent" only on proof (D-207): no claim, so it failed before any attempt; the provider's refusal; or its owner's
    // word. Any other end may have reached them.
    const claim = mail.claim(reconciliation_id);
    if (claim === null || claim === 'not_sent' || claim === 'released') return { ok: false, reason: 'execution_error', detail: `The email was not sent: ${why}` };
    await mail.unsure(reconciliation_id).catch(() => undefined);
    return { ok: false, reason: 'execution_error', detail: 'Recued could not tell whether the email went out, and does not send it again by itself. It asks you.' };
  }
};
