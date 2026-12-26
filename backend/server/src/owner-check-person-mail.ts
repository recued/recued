/** D-410 ruling 16, part 5c-2 — A COLLEAGUE'S ASK, BY EMAIL (spec §3.8).
 *
 *  A call held for a colleague's yes is put to each colleague the check names, by email from the owner's notification
 *  mailbox (the connection the owner's own asks go through, `createOwnerEmailConnection`), through the mail seam the
 *  owner's asks use (`MailCollection.send`: its capability gate, its self-loop guard, its `mail_send` row). The email
 *  says the action in words (what it does, to whom, how much, for which record, on which of the owner's accounts: only
 *  what the op's terms name), carries the ask's tag in its subject (`[#ask-person-…]`, the notification block's tag
 *  shape, so a reply comes back to it), and lists the two answers, matched exactly when the reply comes in.
 *
 *  ⛔ SENT ONLY ONCE THE HOLD IS DURABLE. The run's anchor is the boundary, as for a peer's question: a reply that came
 *  before the hold existed would have nothing to continue. The first try is the hold's own, after its anchor; the
 *  sweep tries again what failed, only for asks older than a minute.
 *
 *  ⛔ ONE EMAIL PER COLLEAGUE. Each send carries a reconciliation id made from the ask and the address, so an attempt
 *  whose outcome was lost is reconciled by the mail seam rather than sent again, and the copy in the owner's Sent
 *  record is Recued's own, never read as a reply. */
import { createHash } from 'node:crypto';
import {
  OWNER_CHECK_PERSON_OPTIONS, OWNER_CHECK_PERSON_REMIND_AFTER_MS, isOneOfAddresses,
  type ConnectionRow, type OwnerCheckPersonRemindOutcome,
} from '@recued/contracts';
import type { MailRpcDep } from '@recued/ingredients';

import { mailReplyParentId } from './collections/mail/provider.js';
import {
  personAskWaitsUntil, type OwnerCheckPersonAsk, type OwnerCheckPersonAskStore,
} from './storage/owner-check-person-store.js';

export interface OwnerCheckPersonMailerDeps {
  readonly mailRpc: Pick<MailRpcDep, 'send'>;
  /** The owner's notification email connection, or why there is none. */
  readonly ownerConnection: () => Promise<Pick<ConnectionRow, 'name' | 'config_json'> | { readonly reason: string }>;
  /** The owner's words for a reason the connection cannot be used. */
  readonly problem?: (reason: string) => string;
  readonly store: Pick<OwnerCheckPersonAskStore, 'get' | 'markDelivered' | 'markDeliveryFailed' | 'noteReminder'
    | 'undoReminder'> & Partial<Pick<OwnerCheckPersonAskStore, 'noteReplacedReply'>>;
}

export interface OwnerCheckPersonMailer {
  /** Email the ask to each colleague it names who has not had it yet. Never throws: a failure is kept on the ask, and
   *  the sweep tries again. */
  deliver(ask_id: string): Promise<{ readonly sent: number; readonly failed?: string }>;
  /** D-410 ruling 22, slice 1c — the owner's reminder: the ask again, to each colleague it reached, at most once an
   *  hour unless they wrote back since, each its own send (its reconciliation id names the reminder). Never throws; one
   *  that sent nothing is taken back, so it can be tried again at once. */
  remind(ask_id: string): Promise<OwnerCheckPersonRemindOutcome>;
  /** D-410 ruling 23, step 23f — a hold a newer version replaced (§20.4): each colleague it was emailed to is told, in
   *  its thread, that an answer to it won't count; or, with `reply`, the colleague whose reply came after it is. Each
   *  at most once, by its send's reconciliation id. Never throws. */
  replaced(ask_id: string, reply?: { readonly to: string; readonly in_reply_to?: string }):
    Promise<{ readonly sent: number; readonly failed?: string }>;
}

/** The answers, as the email lists them and the reply is matched against. */
const OPTION_LINES = OWNER_CHECK_PERSON_OPTIONS.map((option) => `- ${option.label}`).join('\n');

/** When the ask lapses, in the words of the email: a date anyone can read, in UTC. */
const lapsesAt = (at: number): string => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The email a colleague receives for an ask. */
export const ownerCheckPersonEmail = (
  ask: Pick<OwnerCheckPersonAsk, 'ask_id' | 'details' | 'expires_at' | 'wrote_back_at'> & {
    readonly kind?: OwnerCheckPersonAsk['kind']; readonly replaces_at?: number;
  },
  /** D-410 ruling 22, slice 1c — the owner's reminder of it. */
  opts: { readonly reminder?: true } = {},
): { readonly subject: string; readonly body_text: string } => {
  // 2026-12-25 — one of them wrote back: it has no time limit since.
  const until = personAskWaitsUntil(ask);
  const what = ask.details.find((row) => row.label === 'What')?.value.split(':')[0]?.trim() || 'an action';
  const lines = ask.details.map((row) => `${row.label}: ${row.value}`).join('\n');
  // Part 5c-3 — a test ask: nothing runs; their reply proves that an answer of theirs reaches Recued. Ruling 22, step 2:
  // the check's practice, sent when it is set up, and said so.
  if (ask.kind === 'test') {
    return {
      subject: `A practice: will you approve these? ${what} [#${ask.ask_id}]`,
      body_text: 'Recued will ask you to approve actions like this one before they run. This is a practice: approving it '
        + 'does nothing, but your reply is real, and shows that your answers reach Recued.\n\n'
        + `${lines}\n\n`
        + 'To show it, reply to this email with just:\n- Approve\n\n'
        + 'Reply Do not approve if you will not be the one to approve these. Only a reply from this address counts. '
        + `If no answer comes by ${lapsesAt(ask.expires_at)}, the practice lapses.`,
    };
  }
  return {
    subject: `${opts.reminder === true ? 'Reminder: your' : 'Your'} approval is needed: ${what} [#${ask.ask_id}]`,
    body_text: (opts.reminder === true ? 'A reminder: Recued is still holding an action until you approve it. '
      : 'Recued is holding an action until you approve it. ') + 'It runs only with your yes.\n\n'
      // D-410 ruling 23, step 23f — a newer version's request (§20.4).
      + (ask.replaces_at !== undefined ? `${OWNER_CHECK_PERSON_REPLACES_LINE}\n\n` : '')
      + `${lines}\n\n`
      + 'To answer, reply to this email with just one of these options:\n'
      + `${OPTION_LINES}\n\n`
      + 'Reply with only the option text and nothing else. Only a reply from this address counts, and only the first of '
      + 'these answers. If you want to ask something first, reply with your question: it is passed on, and the action waits '
      + `until you answer. ${until !== undefined ? `If no one replies by ${lapsesAt(until)}, the action does not run.`
        : 'It has no time limit now.'}`,
  };
};

/** D-410 ruling 23, step 23f — what a newer version's request says (§20.4). */
export const OWNER_CHECK_PERSON_REPLACES_LINE = 'This replaces an earlier request about an older version of the same '
  + 'record; an answer to that one won\'t count.';

/** D-410 ruling 23, step 23f — what a colleague is told of a request a newer version replaced (§20.4): in its thread, and
 *  again if they answer it. */
export const OWNER_CHECK_PERSON_REPLACED_LINE = 'This request was replaced by a newer version, so an answer to it won\'t '
  + 'count. If the newer version needs your approval, you\'ll get a new request.';

/** D-410 ruling 23, step 23f — the email that says so: a reply in the request's own thread. */
export const ownerCheckPersonReplacedEmail = (
  ask: Pick<OwnerCheckPersonAsk, 'ask_id' | 'details' | 'expires_at'>,
): { readonly subject: string; readonly body_text: string } => ({
  subject: `Re: ${ownerCheckPersonEmail(ask).subject}`,
  body_text: `${OWNER_CHECK_PERSON_REPLACED_LINE}\n\nThe request was:\n`
    + ask.details.map((row) => `${row.label}: ${row.value}`).join('\n'),
});

/** A send's own id, from the ask and the address: the same email to the same colleague is always the same send. */
export const ownerCheckPersonReconciliationId = (ask_id: string, address: string): string =>
  `owner-check-person:${ask_id}:${createHash('sha256').update(address.trim().toLowerCase()).digest('hex').slice(0, 16)}`;

const senderOf = (config_json: string): string | undefined => {
  try {
    const parsed = JSON.parse(config_json) as { sender_mail_instance?: unknown };
    return typeof parsed.sender_mail_instance === 'string' && parsed.sender_mail_instance.length > 0
      ? parsed.sender_mail_instance : undefined;
  } catch { return undefined; }
};

/** D-410 ruling 22, slice 1c — a reminder's own send, apart from the ask's first (its reconciliation id): the mail seam
 *  never reads it as a repeat of the first, and one reminder is still one send. */
export const ownerCheckPersonReminderReconciliationId = (ask_id: string, address: string, reminded_at: number): string =>
  `${ownerCheckPersonReconciliationId(ask_id, address)}:reminder:${String(reminded_at)}`;

const failure = (error: unknown): string => (error instanceof Error && error.message.length > 0 ? error.message : String(error));

/** The mailbox the owner's asks go out from, or why there is none. */
const mailboxOf = async (deps: OwnerCheckPersonMailerDeps): Promise<{ readonly instance: string } | { readonly failed: string }> => {
  let connection: Awaited<ReturnType<OwnerCheckPersonMailerDeps['ownerConnection']>>;
  try { connection = await deps.ownerConnection(); } catch (error) { return { failed: failure(error) }; }
  if ('reason' in connection) return { failed: deps.problem?.(connection.reason) ?? connection.reason };
  const instance = senderOf(connection.config_json);
  return instance === undefined
    ? { failed: `The email connection '${connection.name}' names no mailbox to send from.` } : { instance };
};

export const createOwnerCheckPersonMailer = (deps: OwnerCheckPersonMailerDeps): OwnerCheckPersonMailer => ({
  replaced: async (ask_id, reply) => {
    let ask: OwnerCheckPersonAsk | undefined;
    try { ask = deps.store.get(ask_id); } catch (error) { return { sent: 0, failed: failure(error) }; }
    if (ask === undefined || ask.replaced_by === undefined) return { sent: 0 };
    // Each colleague it reached, in its thread; or the one whose reply came after it, answering that reply.
    const to = reply === undefined ? ask.delivered
      : ask.from.filter((address) => isOneOfAddresses(reply.to, [address])).slice(0, 1);
    if (to.length === 0) return { sent: 0 };
    // A reply after it is answered once per colleague: an auto-reply to the answer is never answered again.
    if (reply !== undefined) {
      let noted = false;
      try { noted = deps.store.noteReplacedReply?.(ask.ask_id, to[0]!) ?? false; } catch { noted = false; }
      if (!noted) return { sent: 0 };
    }
    const mailbox = await mailboxOf(deps);
    if ('failed' in mailbox) return { sent: 0, failed: mailbox.failed };
    const email = ownerCheckPersonReplacedEmail(ask);
    let sent = 0;
    let failed: string | undefined;
    for (const address of to) {
      // In its thread by its Message-ID where the mailbox gave one (Gmail gives its own id instead: its "Re:" subject
      // keeps it with the request), and in answer to their reply.
      const first = mailReplyParentId(ask.sent_ids?.[address.trim().toLowerCase()]);
      const answering = reply?.in_reply_to !== undefined ? mailReplyParentId(reply.in_reply_to) : undefined;
      const parent = answering ?? first;
      const in_reply_to = parent !== undefined ? `<${parent}>` : undefined;
      const references = [first, answering].filter((id): id is string => id !== undefined).map((id) => `<${id}>`);
      try {
        const result = await deps.mailRpc.send({ instance: mailbox.instance, to: [address], subject: email.subject,
          body_text: email.body_text, ...(in_reply_to !== undefined ? { in_reply_to } : {}),
          ...(references.length > 0 ? { references } : {}),
          reconciliation_id: `${ownerCheckPersonReconciliationId(ask.ask_id, address)}:replaced${reply === undefined ? '' : ':reply'}` });
        if (result?.already_sent !== true) sent += 1;
      } catch (error) {
        failed = failure(error);
      }
    }
    return { sent, ...(failed !== undefined ? { failed } : {}) };
  },
  remind: async (ask_id) => {
    // The mailbox first: a reminder that could not go is not noted.
    let connection: Awaited<ReturnType<OwnerCheckPersonMailerDeps['ownerConnection']>>;
    try { connection = await deps.ownerConnection(); } catch (error) {
      return { reminded: false, why: 'not_sent', failed: failure(error) };
    }
    if ('reason' in connection) return { reminded: false, why: 'not_sent', failed: deps.problem?.(connection.reason) ?? connection.reason };
    const instance = senderOf(connection.config_json);
    if (instance === undefined) {
      return { reminded: false, why: 'not_sent', failed: `The email connection '${connection.name}' names no mailbox to send from.` };
    }
    let noted: ReturnType<OwnerCheckPersonMailerDeps['store']['noteReminder']>;
    try { noted = deps.store.noteReminder(ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS); } catch (error) {
      return { reminded: false, why: 'not_sent', failed: failure(error) };
    }
    if (noted.kind === 'too_soon') return { reminded: false, why: 'too_soon', next_at: noted.next_at };
    if (noted.kind !== 'noted') return { reminded: false, why: noted.kind };
    const email = ownerCheckPersonEmail(noted.ask, { reminder: true });
    let sent = 0;
    let failed: string | undefined;
    for (const address of noted.ask.delivered) {
      try {
        await deps.mailRpc.send({ instance, to: [address], subject: email.subject, body_text: email.body_text,
          reconciliation_id: ownerCheckPersonReminderReconciliationId(ask_id, address, noted.at) });
        sent += 1;
      } catch (error) {
        failed = failure(error);
      }
    }
    if (sent === 0) {
      try { deps.store.undoReminder(ask_id, noted.at, noted.previous); } catch { /* it can be tried again in an hour */ }
      return { reminded: false, why: 'not_sent', failed: failed ?? 'Nothing was sent.' };
    }
    return { reminded: true, sent, ...(failed !== undefined ? { failed } : {}) };
  },
  deliver: async (ask_id) => {
    const ask = deps.store.get(ask_id);
    if (ask === undefined || ask.state !== 'pending') return { sent: 0 };
    const fail = (why: string): { sent: number; failed: string } => {
      try { deps.store.markDeliveryFailed(ask_id, why); } catch { /* the sweep tries again */ }
      return { sent: 0, failed: why };
    };
    let connection: Awaited<ReturnType<OwnerCheckPersonMailerDeps['ownerConnection']>>;
    try { connection = await deps.ownerConnection(); } catch (error) {
      return fail(error instanceof Error && error.message.length > 0 ? error.message : String(error));
    }
    if ('reason' in connection) return fail(deps.problem?.(connection.reason) ?? connection.reason);
    const instance = senderOf(connection.config_json);
    if (instance === undefined) return fail(`The email connection '${connection.name}' names no mailbox to send from.`);
    const email = ownerCheckPersonEmail(ask);
    let sent = 0;
    let failed: string | undefined;
    for (const address of ask.from) {
      if (isOneOfAddresses(address, ask.delivered)) continue;
      try {
        const result = await deps.mailRpc.send({ instance, to: [address], subject: email.subject, body_text: email.body_text,
          reconciliation_id: ownerCheckPersonReconciliationId(ask.ask_id, address) });
        // Step 23f — its Message-ID, so what follows to them goes in its thread.
        deps.store.markDelivered(ask.ask_id, address, typeof result?.message_id === 'string' ? result.message_id : undefined);
        sent += 1;
      } catch (error) {
        failed = error instanceof Error && error.message.length > 0 ? error.message : String(error);
        try { deps.store.markDeliveryFailed(ask.ask_id, failed); } catch { /* the sweep tries again */ }
      }
    }
    return { sent, ...(failed !== undefined ? { failed } : {}) };
  },
});
