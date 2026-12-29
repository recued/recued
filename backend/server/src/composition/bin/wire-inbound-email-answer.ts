/** D-158 P2b inbound-email-answer funnel — the reply-by-email path, with the
 *  sender proven (D-318 P23, 2026-10-14).
 *
 *  An ask goes out by email from the notification account's send-capable
 *  mailbox (`sender_mail_instance`) to the owner's notification address
 *  (`default_recipient`), with `[#ask-…]` in its subject. The owner replies
 *  with an option. Until P23 a reply was trusted because it *"arrived in the
 *  user's own mirrored inbox"* — and the sync authenticates nothing (D-315
 *  ruling 3), so any message in that mailbox with an open ask's tag and an
 *  option's text answered it, whoever sent it.
 *
 *  ⛔ A REPLY ANSWERS AN ASK ONLY WHEN IT IS PROVEN THE OWNER'S, one of two
 *  ways — the same two D-318 §4.2 sets for its chat door:
 *
 *    (a) the owner's own Sent record. The reply is the Sent copy in a mailbox
 *        Recued reads, by the provider's own record (Gmail's `SENT`, the IMAP
 *        Sent folder, Graph's `sentitems` — `CanonicalMessage.direction`),
 *        addressed to the notification mailbox. Only something holding that
 *        account can add to its Sent record. The STORED direction will not do:
 *        it reads `outbound` whenever From equals the account
 *        (`resolveMailMessageDirection`), and From is anyone's to write. That
 *        is why this runs as a mail upsert hook, where the provider's record is
 *        still in hand, instead of re-reading the stored row as it used to.
 *    (b) a DMARC pass for the owner's notification address. The reply arrives
 *        in the notification mailbox, its From is `default_recipient`, and the
 *        receiving provider's `Authentication-Results` stamp says `dmarc=pass`
 *        for that address's domain. The header map keeps a header's FIRST
 *        value (`mailHeaderMap`), and a receiver prepends its stamp, so a
 *        sender's planted stamp further down is never the one read. No stamp,
 *        no pass. And (D-318 step 8) a pass is read only from a stamp that
 *        parses cleanly, so a sender's address written into the receiver's own
 *        stamp cannot read as one (`authentication-results.ts`).
 *    (c) one address (D-158 amendment 2026-10-18): the notification mailbox's
 *        own Sent record, addressed to itself, when the connection names no
 *        other recipient — the owner reads the mailbox Recued sends from, so
 *        they answer from it. (a)'s footing: only someone holding the account
 *        adds to its Sent record. Recued's own sends land in that same Sent
 *        record, and each carries a reconciliation id, so none is read as a
 *        reply (below). The copy delivered to the inbox (Graph, IMAP) is not
 *        the proof; Gmail keeps one message carrying both labels.
 *
 *  Everything else is ignored, and the ask stays open, answerable in the web
 *  app (the always-on `ui` channel).
 *
 *  ⛔ NEWS ONLY. A mailbox's first backfill, a restart's re-list, or mail older
 *  than its window answers nothing (`mailMayTrigger`), as no mail fact fires
 *  from them. Recued's own mail (a reconciliation id) and drafts never count.
 *
 *  ⚠ The hook is bound by the listeners' composition (it needs the
 *  notification block), after the mailboxes have started. `createLateEmailAnswerHook`
 *  keeps the approval-tagged messages a boot scan reads before then and hands
 *  them over when it is bound, so a reply sent while the server was off is
 *  still checked.
 *
 *  Per message: the `[#ask-…]` tag → a proof → the open ask's options →
 *  `parseEmailReply` exact-matches one ("do not approve" never matches
 *  `approve`) → `block.submitAnswer`, whose first-answer-wins dedup (I-6) makes
 *  a second sighting a no-op.
 *
 *  Spec: D-158 § P2 / A.4 / I-9; D-318 §2.4, P23;
 *  leaf: `channels/email.ts` (`extractAskId` / `parseEmailReply`); outbound
 *  peer: `wire-email-channel.ts`. */

import {
  OWNER_CHECK_PERSON_OPTIONS, isMailReconciliationId, isOwnerCheckPersonAskId, type ConnectionRow,
} from '@recued/contracts';
import {
  closedUnanswered,
  extractAskId,
  emailReplyText,
  parseEmailReply,
  type NotificationBlock,
} from '@recued/notification';

import { dmarcPassFor } from '../../collections/mail/authentication-results.js';
import type { MailUpsertContext } from '../../collections/mail/mail-collection.js';
import { normalizeRfcMessageId, type CanonicalMessage } from '../../collections/mail/provider.js';
import { settleWithin, STOP_GRACE_MS } from '../../lifecycle/settle-within.js';
import { mailMayTrigger } from '../../mail-facts/mail-ingest.js';
import { repliedClosingTitle } from '../../chat-closing-day.js';
import { emailQuotedLines, type EmailClosingReply, type EmailCloseDayOutcome } from '../../email-close-day.js';
import { automaticMailSign } from '../../mail-chat-door/filters.js';
import { mailChatHtmlOwnText } from '../../mail-chat-door/html-text.js';

/** What the person typed in their reply to an ask, read as the email chat reads a request (D-318): from the HTML when
 *  the email had one (it marks signatures and quotes, and some mail apps' plain text is one line), else from its text,
 *  then the answer's own reading of it (`emailReplyText`). A closing reply is read from its text alone (below). */
const repliedText = (msg: CanonicalMessage): string => emailReplyText(
  msg.body_html !== undefined && msg.body_html.trim() !== '' ? mailChatHtmlOwnText(msg.body_html).text : msg.body_text);

/** Whether a machine wrote a colleague's reply (out of office, a read receipt): nobody's word, so the ask's time runs on.
 *  ⛔ A mailing list's own marks are not enough: what a person sends through a group address carries them too. */
const machineReply = (headers: CanonicalMessage['headers']): boolean => {
  const sign = automaticMailSign(headers);
  return sign === 'precedence' ? headers?.precedence?.trim().toLowerCase() === 'auto_reply' : sign !== null && sign !== 'list-id';
};

/** Who sends asks and who answers them, read from the
 *  `connection.notification.email` record at each message. */
export interface EmailAnswerAccounts {
  readonly connection_name?: string;
  readonly connection_enrolled_at?: number;
  /** The mailbox asks are sent from, and replies arrive in. */
  readonly sender_slug: string;
  /** That mailbox's own address. */
  readonly sender_address: string;
  /** The owner's notification address — where asks are sent. */
  readonly recipient_address: string;
}

export type EmailAnswerProof = 'own_sent_record' | 'dmarc_pass' | 'self_sent_record';

/** The accounts an email notification connection names: the mailbox asks go
 *  from, its address, and the recipient — `default_recipient`, or, when the
 *  connection names none, that mailbox itself (D-158 amendment 2026-10-18:
 *  one address, the owner answers from the mailbox they read). Null for
 *  another subtype, a malformed config, several recipients, or a part whose
 *  address is unknown. */
export const emailAnswerAccountsOf = (
  record: Pick<ConnectionRow, 'name' | 'enrolled_at' | 'subtype' | 'config_json'>,
  mailboxAddress: (slug: string) => string | undefined,
): EmailAnswerAccounts | null => {
  if (record.subtype !== undefined && record.subtype !== 'email') return null;
  let cfg: { sender_mail_instance?: unknown; default_recipient?: unknown };
  try { cfg = JSON.parse(record.config_json) as typeof cfg; }
  catch { return null; }
  const sender_slug = typeof cfg.sender_mail_instance === 'string' ? cfg.sender_mail_instance : '';
  const sender_address = sender_slug ? mailboxAddress(sender_slug) ?? '' : '';
  const configured = cfg.default_recipient;
  const blank = configured === undefined || configured === null || configured === ''
    || Array.isArray(configured) && configured.length === 0;
  const recipient_address = blank ? sender_address
    : typeof configured === 'string' ? configured
      : Array.isArray(configured) && configured.length === 1 && typeof configured[0] === 'string' ? configured[0] : '';
  return !sender_address || !recipient_address ? null : { sender_slug, sender_address, recipient_address,
    connection_name: record.name, connection_enrolled_at: record.enrolled_at };
};

/** `"Ann" <Ann@Example.com>` → `ann@example.com`. */
const bareAddress = (address: string): string => {
  const angled = /<([^<>]+)>/.exec(address);
  return (angled?.[1] ?? address).trim().toLowerCase();
};

const domainOf = (address: string): string => {
  const at = address.lastIndexOf('@');
  return at < 0 ? '' : address.slice(at + 1);
};

/** Does an `Authentication-Results` value (RFC 8601) report a DMARC pass for
 *  `domain`? Shared with the email chat door (`authentication-results.ts`). */
export { dmarcPassFor } from '../../collections/mail/authentication-results.js';

/** How a message proves it is the owner's reply, or `null` when it does not. */
export const emailAnswerProof = (
  msg: CanonicalMessage,
  ctx: Pick<MailUpsertContext, 'slug'>,
  accounts: EmailAnswerAccounts,
): EmailAnswerProof | null => {
  if (isMailReconciliationId(msg.reconciliation_id) || msg.direction === 'draft') return null;
  const sender = bareAddress(accounts.sender_address);
  const recipient = bareAddress(accounts.recipient_address);
  if (sender === '' || recipient === '') return null;

  // (a) The Sent copy in another mailbox Recued reads, by the provider's record.
  // (c) One address: the notification mailbox is the owner's own, so their
  // reply is its Sent copy, addressed to itself. Recued's own sends there carry
  // a reconciliation id and were turned away above.
  if (msg.direction === 'outbound') {
    const toSender = msg.to.some((address) => bareAddress(address) === sender);
    if (ctx.slug === accounts.sender_slug) return sender === recipient && toSender ? 'self_sent_record' : null;
    return toSender ? 'own_sent_record' : null;
  }

  // (b) In the notification mailbox, from the owner's address, DMARC-passed.
  if (ctx.slug !== accounts.sender_slug) return null;
  if (bareAddress(msg.from) !== recipient) return null;
  return dmarcPassFor(msg.headers?.['authentication-results'], domainOf(recipient)) ? 'dmarc_pass' : null;
};

/** D-410 ruling 16, part 5c-2 — why a reply to a colleague's ask answers nothing. */
export type PersonAnswerRefusal = 'own_mail' | 'not_inbound' | 'not_notification_mailbox' | 'not_named' | 'owner'
  | 'counterparty' | 'not_authenticated';

/** D-410 ruling 16, part 5c-2 — A COLLEAGUE'S OWN REPLY to the ask a check put to them (§3.8), proven as D-318 P23's
 *  (b) proves the owner's, for the colleague's address: it arrived in a notification mailbox the ask went out from, its
 *  From is one of the people the check names, and the receiving provider's own `Authentication-Results` stamp (the
 *  first, read only when it parses cleanly) says `dmarc=pass` for that address's domain. A colleague's mail is in no
 *  record of the owner's, so (a)'s Sent-record proof cannot apply; a domain that publishes no DMARC cannot answer.
 *  ⛔ Never the owner's own address (any mailbox Recued reads as theirs, or a notification recipient: the owner cannot
 *  answer in their place), never one the action is for, never Recued's own mail, never a draft or a Sent copy. */
export const personAnswerProof = (
  msg: CanonicalMessage,
  ctx: Pick<MailUpsertContext, 'slug'>,
  input: {
    readonly accounts: readonly EmailAnswerAccounts[];
    readonly ask: { readonly from: readonly string[]; readonly counterparty: readonly string[] };
    readonly ownerAddresses: readonly string[];
  },
): { readonly by: string } | { readonly refused: PersonAnswerRefusal } => {
  if (isMailReconciliationId(msg.reconciliation_id) || msg.direction === 'draft') return { refused: 'own_mail' };
  if (msg.direction === 'outbound') return { refused: 'not_inbound' };
  if (!input.accounts.some((account) => account.sender_slug === ctx.slug)) return { refused: 'not_notification_mailbox' };
  const from = bareAddress(msg.from);
  if (from === '' || !input.ask.from.some((address) => bareAddress(address) === from)) return { refused: 'not_named' };
  const owners = [...input.ownerAddresses,
    ...input.accounts.flatMap((account) => [account.sender_address, account.recipient_address])];
  if (owners.some((address) => bareAddress(address) === from)) return { refused: 'owner' };
  if (input.ask.counterparty.some((party) => bareAddress(party) === from)) return { refused: 'counterparty' };
  if (!dmarcPassFor(msg.headers?.['authentication-results'], domainOf(from))) return { refused: 'not_authenticated' };
  return { by: from };
};

export interface ComposeInboundEmailAnswerDeps {
  /** D-410 ruling 16, part 5c-2 — a colleague's reply to a check's ask: the ask (who may answer, whom its action is
   *  for, whether it is still open) and its answer, which continues the run. Absent ⇒ such a reply is ignored, and the
   *  ask lapses at its time. */
  personAsks?: {
    readonly get: (ask_id: string) => {
      readonly from: readonly string[]; readonly counterparty: readonly string[]; readonly state: string;
      /** D-410 ruling 23, step 23f — a newer version replaced its hold. */
      readonly replaced_by?: string;
    } | undefined;
    readonly answer: (input: { readonly ask_id: string; readonly by: string; readonly answer: 'yes' | 'no' })
      => Promise<{ readonly outcome: { readonly kind: string } }>;
    /** A proven reply that named no answer, kept for the owner to see (2026-12-05), and told to them; an `automatic` one
     *  (out of office) is only kept (2026-12-25). */
    readonly unread?: (input: { readonly ask_id: string; readonly by: string; readonly text: string; readonly automatic?: boolean }) => unknown;
    /** D-410 ruling 23, step 23f — a proven reply to an ask a newer version replaced: they are told so, once. */
    readonly replaced?: (input: { readonly ask_id: string; readonly to: string; readonly in_reply_to?: string }) => Promise<unknown>;
  };
  /** The owner's own addresses: every mailbox Recued reads as theirs. None of them answers a colleague's ask. */
  ownerAddresses?: () => readonly string[];
  /** D-158 notification block — `getAsk(ask_id)` supplies the ask's options,
   *  `submitAnswer(reply)` is the funnel target. Absent ⇒ inert. */
  block?: NotificationBlock;
  /** The accounts, re-read per message so a re-enrollment is picked up
   *  without a restart. `null` ⇒ email asks are not set up ⇒ ignored.
   *  Absent ⇒ inert. */
  resolveAccounts?: (connection_name?: string) => EmailAnswerAccounts | null;
  /** A reply to a plain ask is checked against the connection that ask went
   *  through: the owner's choice for email (`createOwnerEmailConnection`).
   *  Absent ⇒ `resolveAccounts()`, the record named `email`. */
  resolveOwnerAccounts?: () => Promise<EmailAnswerAccounts | null>;
  /** Authenticate against enrolled notification mailboxes before loading any
   * ask. Production supplies all named email rows; legacy embedders use one. */
  resolveAccountCandidates?: () => readonly EmailAnswerAccounts[];
  /** D-343 — a proven reply to an Agenda, evening notice or stream email that is no option's answer
   *  closes its day in a conversation of its own (`email-close-day.ts`). Absent ⇒ such a reply is
   *  ignored, as before. */
  closeDay?: (reply: EmailClosingReply) => Promise<EmailCloseDayOutcome>;
  now?: () => number;
  log?: (
    level: 'info' | 'warn',
    msg: string,
    data?: Record<string, unknown>,
  ) => void;
}

export interface InboundEmailAnswerFunnel {
  /** The mail upsert hook: a proven reply answers its open ask. Never throws;
   *  the answer is submitted in the background. */
  onMessageUpserted(msg: CanonicalMessage, ctx: MailUpsertContext): void;
  /** Close admission and await the answers already being submitted, at most
   *  `STOP_GRACE_MS`. Idempotent and coalesced. */
  dispose(): Promise<void>;
}

export const composeInboundEmailAnswer = (
  deps: ComposeInboundEmailAnswerDeps,
): InboundEmailAnswerFunnel => {
  const { block, resolveAccounts, log } = deps;
  const now = deps.now ?? Date.now;
  const inFlight = new Set<Promise<void>>();
  let disposed = false;
  let disposePromise: Promise<void> | undefined;
  if (block === undefined || resolveAccounts === undefined) {
    log?.('info', 'inbound email answer funnel inert — missing deps');
  }
  const accountCandidates = (): readonly EmailAnswerAccounts[] => deps.resolveAccountCandidates?.()
    ?? [resolveAccounts?.()].filter((account): account is EmailAnswerAccounts => account !== null && account !== undefined);

  /** D-343 — the owner's reply to a closing notice, handed on to close its day. Nothing when it
   *  says nothing of its own. */
  const closeDayFrom = async (msg: CanonicalMessage, title: string, ctx: MailUpsertContext): Promise<void> => {
    // ⛔ From the text, not the HTML: a closing reply's handoff is pinned to a hash of this text, and its recovery reads
    // it again from the stored email, which keeps the text alone (`readReply`).
    const text = emailReplyText(msg.body_text).trim();
    const rfc_message_id = msg.rfc_message_id?.trim() ?? '';
    if (deps.closeDay === undefined || text === '' || rfc_message_id === '') return;
    // A tagged reply may have awaited reminder recovery or lookup. Its owner must still be
    // proven against the current accounts when the closing handoff takes ownership.
    if (!accountCandidates().some(accounts => emailAnswerProof(msg, ctx, accounts) !== null)) return;
    const outcome = await deps.closeDay({ title, text, quoted: emailQuotedLines(msg.body_text), rfc_message_id,
      source: { slug: ctx.slug, record_id: ctx.record_id } });
    log?.('info', 'inbound email reply to a closing notice', { title, outcome });
  };

  const answer = async (
    msg: CanonicalMessage,
    ask_id: string,
    ctx: MailUpsertContext,
    closing?: string,
  ): Promise<void> => {
    await block!.restoreAskDeliveries();
    const ask = await block!.getAsk(ask_id);
    if (ask === null) {
      // The reminder's retention does not end the day the email can close.
      if (closing !== undefined) await closeDayFrom(msg, closing, ctx);
      return;
    }
    let reply: Awaited<ReturnType<NotificationBlock['parseAskBundleReply']>> | undefined;
    if (closing !== undefined) {
      // A stream is both a notice and a reminder envelope. Matching is read-only until its route
      // is known; a day report is not an unmatched reminder answer. Valid reminder answers still
      // pass the original delivery's authentication and first-answer checks below.
      reply = ask.delivery_group_id
        ? await block!.parseAskBundleReply(ask.delivery_group_id, repliedText(msg), 'email', { record_unmatched: false })
        : parseEmailReply({ subject: msg.subject, body_text: repliedText(msg) }, ask.options);
      if (reply === null) { await closeDayFrom(msg, closing, ctx); return; }
    }
    // D-177 N.10 (2026-12-27) — one that closed with no answer goes on: its answer changes nothing, and is told so below.
    if (!ask.delivery_group_id && ask.status !== 'open' && !closedUnanswered(ask)) return;
    const destinations = ask.delivery_group_id
      ? (await block!.getAskDeliveryDestinations(ask.delivery_group_id)).filter(item => item.channel === 'email') : [];
    const candidates = ask.delivery_group_id
      ? destinations.map(destination => ({ destination, accounts: resolveAccounts!(destination.connection_name) }))
      : [{ destination: undefined, accounts: deps.resolveOwnerAccounts ? await deps.resolveOwnerAccounts() : resolveAccounts!() }];
    const authorized = candidates.map(candidate => ({ ...candidate,
      proof: candidate.accounts ? emailAnswerProof(msg, ctx, candidate.accounts) : null,
    })).find(candidate => candidate.proof !== null && (!candidate.destination || (!!candidate.accounts
      && candidate.accounts.connection_name === candidate.destination.connection_name
      && candidate.accounts.connection_enrolled_at === candidate.destination.connection_enrolled_at
      && candidate.accounts.sender_slug === candidate.destination.sender_source
      && bareAddress(candidate.accounts.recipient_address) === candidate.destination.recipient
      && bareAddress(msg.from) === candidate.destination.expected_sender)));
    if (!authorized) {
      log?.('warn', 'inbound email reply ignored: not proven for this notification destination', { ask_id });
      return;
    }
    const { proof, destination } = authorized;
    if (reply === undefined) reply = ask.delivery_group_id
      ? await block!.parseAskBundleReply(ask.delivery_group_id, repliedText(msg), 'email')
      : parseEmailReply({ subject: msg.subject, body_text: repliedText(msg) }, ask.options);
    if (reply === null) return;
    const outcome = await block!.submitAnswer({ ...reply, via: 'email', ...(destination ? { origin: {
      connection_name: destination.connection_name!, connection_enrolled_at: destination.connection_enrolled_at!,
      recipient: destination.recipient!, sender: bareAddress(msg.from),
    } } : {}) });
    // D-325 §5.1 — a reminder answered after it closed changed nothing. Email
    // cannot say so in place, so the reply joins the unmatched ones in Today and Yours.
    // Any other request that closed with no answer: an email back says so.
    if (outcome === 'closed') await block!.recordLateAskReply(reply.ask_id, 'email', repliedText(msg));
    log?.('info', outcome === 'closed' ? 'inbound email reply came after its request had closed' : 'inbound email reply recorded',
      { ask_id: reply.ask_id, option: reply.option, proof });
  };

  /** An answer under way, awaited by `dispose`; it never rejects. */
  const track = (work: Promise<void>): void => {
    let tracked!: Promise<void>;
    tracked = work.catch((error) => {
      log?.('warn', 'inbound email answer funnel — answer failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }).finally(() => {
      inFlight.delete(tracked);
    });
    inFlight.add(tracked);
  };

  /** D-410 ruling 16, part 5c-2 — a colleague's reply: proven theirs, an option matched exactly, then their answer,
   *  which continues the run. News only, as an owner's reply is. */
  const answerPerson = async (msg: CanonicalMessage, ask_id: string, ctx: MailUpsertContext): Promise<void> => {
    if (!mailMayTrigger(msg, ctx, now())) return;
    const ask = deps.personAsks!.get(ask_id);
    // A reply to an ask that is not open changes nothing: its first answer, or its time, decided it. D-410 ruling 23,
    // step 23f — one a newer version replaced is answered, once, saying so: their answer to it won't count.
    if (ask !== undefined && ask.state !== 'pending' && ask.replaced_by !== undefined && deps.personAsks!.replaced !== undefined) {
      const proof = personAnswerProof(msg, ctx, { accounts: accountCandidates(), ask, ownerAddresses: deps.ownerAddresses?.() ?? [] });
      if ('refused' in proof) return;
      const in_reply_to = normalizeRfcMessageId(msg.rfc_message_id) ?? undefined;
      await deps.personAsks!.replaced({ ask_id, to: proof.by, ...(in_reply_to !== undefined ? { in_reply_to } : {}) });
      log?.('info', 'inbound email reply to a replaced colleague\'s ask answered', { ask_id });
      return;
    }
    if (ask === undefined || ask.state !== 'pending') return;
    const proof = personAnswerProof(msg, ctx, { accounts: accountCandidates(), ask, ownerAddresses: deps.ownerAddresses?.() ?? [] });
    if ('refused' in proof) {
      log?.('warn', 'inbound email reply to a colleague\'s ask ignored', { ask_id, why: proof.refused });
      return;
    }
    const reply = parseEmailReply({ subject: msg.subject, body_text: repliedText(msg) }, OWNER_CHECK_PERSON_OPTIONS);
    if (reply === null) {
      // No answer, but no silence either: the owner is told, and the ask no longer lapses. An out-of-office reply is only
      // shown on the wait.
      const automatic = machineReply(msg.headers);
      deps.personAsks!.unread?.({ ask_id, by: proof.by, text: repliedText(msg), ...(automatic ? { automatic } : {}) });
      log?.('info', 'inbound email reply to a colleague\'s ask names no answer', { ask_id, ...(automatic ? { automatic } : {}) });
      return;
    }
    const answered = await deps.personAsks!.answer({ ask_id, by: proof.by, answer: reply.option === 'approve' ? 'yes' : 'no' });
    log?.('info', 'inbound email reply to a colleague\'s ask recorded', { ask_id, option: reply.option, outcome: answered.outcome.kind });
  };

  return {
    onMessageUpserted(msg, ctx): void {
      if (disposed) return;
      const ask_id = extractAskId(msg.subject);
      // D-410 ruling 16, part 5c-2 — a reply to a colleague's ask is theirs to give: it takes its own proof, and never
      // reaches the owner's asks below, whose proof it would fail and whose answer it is not.
      if (ask_id !== null && isOwnerCheckPersonAskId(ask_id)) {
        if (deps.personAsks !== undefined && resolveAccounts !== undefined) track(answerPerson(msg, ask_id, ctx));
        return;
      }
      if (block === undefined || resolveAccounts === undefined) return;
      // D-343 — a reply to an Agenda, evening notice or stream email, with or without an ask's tag.
      const closing = deps.closeDay !== undefined ? repliedClosingTitle(msg.subject) : undefined;
      if (ask_id === null && closing === undefined) return;
      if (!mailMayTrigger(msg, ctx, now())) return;
      const accounts = accountCandidates();
      if (accounts.length === 0) return;
      if (!accounts.some(account => emailAnswerProof(msg, ctx, account) !== null)) {
        // With one address the inbox holds Recued's own notification and the
        // delivered copy of the owner's reply, whose Sent copy is the proof:
        // neither is a reply worth a warning.
        const deliveredToItself = (account: EmailAnswerAccounts): boolean =>
          bareAddress(account.sender_address) === bareAddress(account.recipient_address)
          && bareAddress(msg.from) === bareAddress(account.sender_address);
        if (accounts.some(account => account.sender_slug === ctx.slug && !deliveredToItself(account))
          && msg.direction !== 'outbound') {
          log?.('warn', 'inbound email reply ignored: not proven to be from the owner', { ask_id });
        }
        return;
      }
      track(ask_id !== null ? answer(msg, ask_id, ctx, closing) : closeDayFrom(msg, closing!, ctx));
    },
    /** ⛔ BOUNDED: a drain step awaits this, with 5 s, and the process exits
     *  right after the drain anyway. An answer is the notification block's
     *  local work (read the ask, record the answer), which normally ends well
     *  inside the grace. One that does not, and is cut by the exit, is not
     *  taken from this email again — a restart's re-read is not news
     *  (`mailMayTrigger` needs `first_seen`) — so its ask stays open,
     *  answerable in the app or by a new reply. Each tracked answer already
     *  ends in a catch, so none can reject. */
    dispose(): Promise<void> {
      if (disposePromise !== undefined) return disposePromise;
      disposed = true;
      disposePromise = settleWithin(Promise.all([...inFlight]), STOP_GRACE_MS).then(() => undefined);
      return disposePromise;
    },
  };
};

/** How many approval-tagged messages wait for the hook to be bound. A boot scan
 *  reads at most what came while the server was off; past this, the oldest
 *  wait is dropped and its ask stays open in the web app. */
const LATE_HOOK_PENDING_MAX = 50;

/** The holder the mail stack calls on every upsert, bound later by the
 *  listeners' composition. Until then it keeps only messages carrying an ask
 *  tag, and hands them to the hook when it is bound. */
export interface LateEmailAnswerHook {
  run(msg: CanonicalMessage, ctx: MailUpsertContext): void;
  bind(hook: (msg: CanonicalMessage, ctx: MailUpsertContext) => void): void;
}

export const createLateEmailAnswerHook = (): LateEmailAnswerHook => {
  let current: ((msg: CanonicalMessage, ctx: MailUpsertContext) => void) | undefined;
  let pending: Array<[CanonicalMessage, MailUpsertContext]> = [];
  return {
    run(msg, ctx) {
      if (current !== undefined) {
        current(msg, ctx);
        return;
      }
      if (extractAskId(msg.subject) === null && repliedClosingTitle(msg.subject) === undefined) return;
      pending.push([msg, ctx]);
      if (pending.length > LATE_HOOK_PENDING_MAX) pending.shift();
    },
    bind(hook) {
      current = hook;
      const waiting = pending;
      pending = [];
      for (const [msg, ctx] of waiting) hook(msg, ctx);
    },
  };
};
