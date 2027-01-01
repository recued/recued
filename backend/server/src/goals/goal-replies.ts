/** D-419 §5.4 — what came back to an email a goal sent: an answer, from whoever it went to or from anyone else in its
 *  conversation, or the news that it did not arrive. Read from the stored mail, so an answer that came while the server
 *  was off counts like any other.
 *
 *  ⛔ An automatic reply ("I am away until Monday") is no answer, and neither is a newsletter from the same address. */

import { aiAutomationAddressOf, collectionSourceFreshnessOf, type CollectionRecord, type MailSendClaim } from '@recued/contracts';

import { storedDeliveryReport } from '../collections/mail/delivery-report.js';
import { mailRecordIdForSource, type MailCollection } from '../collections/mail/mail-collection.js';
import { normalizeRfcMessageId } from '../collections/mail/provider.js';
import { storedReplyAutomation } from '../collections/mail/reply-automation.js';
import type { GoalCameBack, GoalSentEmail } from './goal-email.js';

const DAY = 86_400_000;
/** How long after an email a mail server may still say that it did not arrive. */
const RETURNS_WITHIN_MS = 6 * DAY;
/** An email's time is its sender's own clock, in whole seconds. One that names an email came after it, whatever it says: Gmail
 *  reports a mistyped address back within a second. */
const CLOCKS_APART_MS = DAY;
/** How many of the last emails the owner's side sent are looked through for a later one to the same person. */
const LATER_SENT_MAX = 200;

export interface GoalRepliesDeps {
  readonly mailboxes: () => readonly Pick<MailCollection, 'slug' | 'accountEmail' | 'receiveCapable' | 'health' | 'get' | 'list' | 'newestFrom' | 'inThreads' | 'findReplyOriginal'>[];
  readonly claimOf: (reconciliation_id: string) => Pick<MailSendClaim, 'sender_slug' | 'provider_message_id' | 'sent_at'> | null;
  readonly now: () => number;
}

const field = (row: CollectionRecord, name: string): string => {
  const value = row.hot_fields[name];
  return typeof value === 'string' ? value : '';
};
const addressOf = (raw: string): string => raw.trim().toLowerCase();
/** Whether the owner's side sent it, by the mailbox's own record of it. ⛔ Never by its sender line alone: one that came in may say so. */
const isOurs = (row: CollectionRecord): boolean => field(row, 'direction') === 'outbound' && row.hot_fields.came_in !== true;
/** Whether somebody else wrote it. `own`: the owner's addresses, since what they send from one of their mailboxes to another comes in there. */
export const isFromOthers = (row: CollectionRecord, own: ReadonlySet<string>): boolean =>
  field(row, 'direction') !== 'draft' && !isOurs(row) && !own.has(addressOf(field(row, 'from')));
export const ownAddresses = (boxes: readonly Pick<MailCollection, 'accountEmail'>[]): ReadonlySet<string> => new Set(boxes.map((box) => addressOf(box.accountEmail)));

/** Where an email it sent is, and what came back to it. */
const conversationOf = (deps: GoalRepliesDeps, sent: GoalSentEmail) => {
  const boxes = deps.mailboxes(); const own = ownAddresses(boxes);
  const claim = deps.claimOf(sent.reconciliation_id); const since = claim?.sent_at ?? sent.at;
  const box = boxes.find((one) => one.slug === claim?.sender_slug); const id = normalizeRfcMessageId(claim?.provider_message_id);
  // By the provider's own id at Gmail, by its Message-ID elsewhere. Its copy may not be here yet: over IMAP the first
  // email of a conversation is what an answer to it names, so its Message-ID is the thread.
  const copy = box === undefined || id === undefined ? null : box.get(mailRecordIdForSource(id)) ?? box.findReplyOriginal(id);
  const message_id = copy === null ? id : normalizeRfcMessageId(field(copy, 'rfc_message_id')) ?? id;
  const threads = [copy === null ? '' : field(copy, 'thread_id'), message_id ?? ''].filter((thread) => thread !== '');
  const names = (row: CollectionRecord): boolean => message_id !== undefined && [field(row, 'delivery_report_original_id'), field(row, 'in_reply_to')].includes(message_id);
  const ours = isOurs;
  const theirs = (row: CollectionRecord): boolean => (names(row) || row.received_at > since) && isFromOthers(row, own);
  const kind = (row: CollectionRecord): ReturnType<typeof storedReplyAutomation> => storedReplyAutomation(row.hot_fields.reply_automation);
  /** A report on this email, not on another one there. Where its own copy is not here yet, the conversation has to do. */
  const reported = (row: CollectionRecord): boolean => {
    const original = field(row, 'delivery_report_original_id');
    return original !== '' && (original === message_id || (copy === null && threads.includes(field(row, 'thread_id'))));
  };
  const failed = (row: CollectionRecord): boolean => reported(row) && storedDeliveryReport(row.hot_fields.delivery_report)?.recipients
    .some((one) => one.action === 'failed' && addressOf(one.address) === sent.to) === true;
  /** A report on this email, or an answer to it: the one it names, or else the last that the owner's side had written there. An
   *  automation of theirs may have written in the same conversation, before or since. */
  const answers = (row: CollectionRecord): boolean => {
    if (box === undefined || !theirs(row)) return false;
    if (field(row, 'delivery_report_original_id') !== '') return reported(row);
    if (names(row)) return true;
    const parent = field(row, 'in_reply_to'); const answered = parent === '' ? null : box.findReplyOriginal(parent);
    if (!threads.includes(field(row, 'thread_id')) || (answered !== null && ours(answered))) return false;
    return !box.inThreads(threads, since).some((one) => ours(one) && one.record_id !== copy?.record_id && one.received_at <= row.received_at);
  };
  const came = (slug: string, row: CollectionRecord): GoalCameBack => ({ slug, record_id: row.record_id, received_at: row.received_at,
    subject: field(row, 'subject'), from: addressOf(field(row, 'from')), ...(failed(row) ? { undelivered: true as const } : slug === box?.slug && answers(row) ? { answers_it: true as const } : {}) });
  return { boxes, box, since, threads, message_id, ours, theirs, kind, failed, answers, came };
};

/** Whether an email just stored came back to one the goal sent. Asked by whoever else would answer it. */
export const createGoalAnswers = (deps: GoalRepliesDeps) => (sent: GoalSentEmail, ref: { readonly slug: string; readonly record_id: string }): boolean => {
  const { box, answers } = conversationOf(deps, sent); const row = box?.slug === ref.slug ? box.get(ref.record_id) : null;
  return row !== null && answers(row);
};

/** The newest that came back to it, if anything did. */
export const createGoalReplies = (deps: GoalRepliesDeps) => (sent: GoalSentEmail): GoalCameBack | undefined => {
  const { boxes, box, since, threads, message_id, theirs, kind, failed, came } = conversationOf(deps, sent);

  // A report that says it is only late, or of another address, is no news of this email.
  const said = (row: CollectionRecord): boolean => theirs(row) && (row.hot_fields.delivery_report === undefined ? kind(row) !== 'automatic' : failed(row));

  const inConversation = box === undefined || threads.length === 0 ? [] : box.inThreads(threads, since - CLOCKS_APART_MS).filter(said).map((row) => came(box.slug, row));
  // Most mail servers report it in a conversation of its own, by the Message-ID of what they could not deliver.
  const returned = box === undefined || message_id === undefined || deps.now() - since > RETURNS_WITHIN_MS ? []
    : box.list({ platform: 'mail', slug: box.slug, filters: { delivery_report_original_id: message_id }, since: since - CLOCKS_APART_MS, limit: 5 })
      .filter((row) => theirs(row) && failed(row)).map((row) => came(box.slug, row));
  const direct = boxes.flatMap((one) => {
    const row = one.newestFrom(sent.to);
    return row !== null && theirs(row) && kind(row) === 'unmarked' ? [came(one.slug, row)] : [];
  });
  return [...inConversation, ...returned, ...direct].sort((a, b) => b.received_at - a.received_at)[0];
};

/** Since when it has had no answer: from the last email that the owner's side wrote to that address, by hand or by an
 *  automation. Nothing, once anything at all came from there. ⛔ An automatic reply too: who is away until January is not
 *  asked again after five days. ⛔ And nothing while that is not known: the mailbox it went from only sends, or is behind, and
 *  an answer may be waiting in it. */
export const createGoalSilence = (deps: GoalRepliesDeps) => {
  const cameBack = createGoalReplies(deps);
  return (sent: GoalSentEmail): number | undefined => {
    const { boxes, box, since, threads, ours, theirs } = conversationOf(deps, sent);
    if (box === undefined || !box.receiveCapable || collectionSourceFreshnessOf(() => box.health(), deps.now()).stale) return undefined;
    if (cameBack(sent) !== undefined || boxes.some((one) => (one.newestFrom(sent.to)?.received_at ?? 0) > since) || box.inThreads(threads, since).some(theirs)) return undefined;
    const to = (row: CollectionRecord): boolean => [row.hot_fields.to, row.hot_fields.cc].flat().some((one) => aiAutomationAddressOf(one) === sent.to);
    return Math.max(since, ...boxes.flatMap((one) => one.list({ platform: 'mail', slug: one.slug, filters: { direction: 'outbound' }, since, limit: LATER_SENT_MAX })
      .filter((row) => ours(row) && to(row)).map((row) => row.received_at)));
  };
};
