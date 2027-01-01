/** D-158 P2b-i — the email notification `Channel` (BYO mail account).
 *
 *  The third remote channel, after P2a's `slack` / `telegram`. Unlike
 *  those it is NOT transport-backed — D-160's `@recued/transport`
 *  deliberately excludes email (email is not raw HTTP send/poll
 *  plumbing). Email rides the user's own BYO mail account, both ways:
 *
 *    outbound — an injected `EmailSender` seam. The server wires it to
 *      `connection.notification` email → `mailRpc.send` → the user's
 *      BYO SMTP. The block is a leaf and cannot reach the connection
 *      store; the seam is the boundary (mirrors P2a's `resolveCredential`).
 *
 *    inbound — a reply lands in that SAME account's `data.mail` mirror
 *      (every send-capable mail account is an IMAP/Gmail/Graph mailbox
 *      Recued already mirrors). `deliverAsk` stamps the `ask_id` into
 *      the subject as a `[#<ask_id>]` tag; a `Re:` reply preserves it,
 *      so `extractAskId` reads the `ask_id` straight off the reply
 *      subject — stateless, no correlation map, survives a restart
 *      trivially. `parseEmailReply` keyword-matches the chosen option
 *      from the reply body against the ask's options.
 *
 *  The two inbound-parse functions are standalone (not `Channel`
 *  methods, unlike P2a's self-contained `parseInboundReply`): email
 *  inbound needs the ask's `options` — external data — so the server-
 *  wiring funnel reads the `ask_id` via `extractAskId`, loads the
 *  `PendingAsk`, then calls `parseEmailReply` with its options.
 *
 *  Leaf posture (mirrors P0 / P1 / P2a): this ships the `Channel`
 *  adapter + the parse functions. The `data.mail`-watcher →
 *  `parseEmailReply` → `block.submitAnswer` funnel, and the real
 *  `EmailSender` wiring, are the later server-wiring slice.
 *
 *  Inbound auth (I-9): a reply is trusted because it arrived in the
 *  user's own mirrored inbox — authentication is the inbound path's
 *  responsibility, upstream of `parseEmailReply` (the contract P2a's
 *  `parseInboundReply` also holds). The wiring MUST feed only genuine
 *  inbound replies — not the server's own sent ask-copy, which the
 *  mail mirror also holds (discriminate by folder).
 *
 *  Free-text caveat: an email reply is unstructured. To stay safe for
 *  approval asks the option match is *exact* — the user's reply text
 *  (above the quoted original, normalized) must EQUAL an option's id
 *  or label. A substring match would read "do not approve" as the
 *  `approve` option; an exact match cannot. A reply that is not exactly
 *  an option — extra words, a negation, anything ambiguous — yields no
 *  answer and the ask stays `open`, answerable on the always-on `ui`
 *  channel. The emailed ask instructs the user to reply with only the
 *  option.
 *
 *  One-link affordance (D-158 P2b-ii): an `answerLink` builder is
 *  injected, answering the landing URL while the server has a public
 *  address. When it answers, `deliverAsk` additionally carries a one-click
 *  link to the `ask` landing page (a `body_html` link + a `body_text`
 *  line) — structured radio-button input, no free-text parsing. The
 *  reply-by-email path above is ALWAYS present regardless; the link is
 *  purely additive. No builder, or no answer (a non-public deployment) →
 *  text-only, exactly as before. The landing page itself is
 *  `channels/ask-landing.ts`.
 *
 *  `closeAsk` sends nothing: email cannot recall or edit a sent
 *  message. A stale reply-request email does no harm — a late reply
 *  re-correlates to the same `ask_id`, and the block's first-answer-
 *  wins dedup (I-6) makes the second answer a no-op. Where no answer had
 *  closed it, an email back says so (`tellClosedUnanswered`, 2026-12-27):
 *  a newer request may still wait. Save one close
 *  (D-410 ruling 23, step 23f): when the owner is to be told why it
 *  closed (`ChannelClose.tell`), a short email follows under its subject.
 *
 *  Which asks went out outlives the process when the server gives the
 *  channel a store (`promptRecords`, D-158 P3, 2026-11-02): a later
 *  process's re-delivery sweep emails an open ask no second time. Before,
 *  the record was the process's alone, so a new process's sweep emailed
 *  every open ask again. Without a store the channel still works that way.
 *
 *  Self-loop note (for the wiring author): D-127's `MailCollection.send`
 *  rejects a `to` equal to the sender account's own address
 *  (`MAIL_SEND_SELF_LOOP_TO`) unless the send is the owner's own
 *  notification, alone and stamped with a reconciliation id (D-158
 *  amendment 2026-10-18 — one address: the mailbox Recued sends from is
 *  the one the owner reads). The wiring decides which sends those are
 *  (`wire-email-channel.ts`), not this leaf.
 *
 *  Spec: D-158 § P2 / A.4 / N.4 / I-9.
 */

import type { Collection } from '@recued/storage';
import { htmlEscape, safeHttpUrl } from '../html.js';
import { ASK_ID_SOURCE } from '../correlation.js';
import { normalizeEmailAnswerToken as normalizeToken } from '../ask-text-answer.js';
import { closedUnansweredWords } from '../closed-unanswered.js';
import { mailAttributionAt, mailOwnLines } from '../mail-own-lines.js';
import type { AskDeliveryDestination, AskDeliveryEnvelope, AskDeliveryOutcome } from '../ask-delivery-store.js';
import type { Channel } from './channel.js';
import type {
  AskOption,
  ChannelName,
  InboundReply,
  NotificationMessage,
} from '../types.js';
import { forTextChannel } from '../types.js';

/** A composed outbound email handed to the `EmailSender` seam. The leaf
 *  composes content only; the recipient + the sending mail instance are
 *  resolved by the server-wired sender from the `connection.notification`
 *  email record. */
export interface OutboundEmail {
  subject: string;
  body_text: string;
  /** Optional HTML body — populated by `deliverAsk` only when an
   *  `answerLink` is injected (D-158 P2b-ii), to carry the clickable
   *  one-link affordance. A plain `notify` and a non-public-server
   *  `ask` send `body_text` only. */
  body_html?: string;
  /** Internal exact-send proof used by the server's existing mail fence. */
  reconciliation_id?: string;
}

/** Sends one composed email through the user's BYO mail account.
 *  Injected — the block is a leaf and cannot reach
 *  `connection.notification` / `mailRpc`. MUST throw on a send failure:
 *  the channel's deliver methods are best-effort at the block's fan-out
 *  boundary (which catches), and a throwing `deliverAsk` is what leaves
 *  the ask retryable by the boot sweep. */
export type EmailSender = (email: OutboundEmail) => Promise<void>;

export interface EmailChannelDeps {
  /** Sends a composed email through the BYO mail account. */
  sendEmail: EmailSender;
  /** Named, pinned reminder transport. Separate from the legacy sender so an
   * adapter that only knows the default can never silently reroute a reminder. */
  sendEmailDelivery?: (email: OutboundEmail, destination: AskDeliveryDestination) => Promise<AskDeliveryOutcome>;
  /** Only supply when the sender enforces an exact reconciliation-id fence.
   * Re-querying an uncertain attempt must not dispatch it a second time. */
  reconcileEmailDelivery?: EmailChannelDeps['sendEmailDelivery'];
  /** Builds the public `ask` landing-page URL for an `ask_id` (D-158
   *  P2b-ii), or `undefined` while the server has no public address. When
   *  it answers, `deliverAsk` additionally carries a one-click answer link
   *  (a `body_html` link + a `body_text` line) alongside the always-present
   *  reply-by-email path. Absent or unanswered → text-only. The block is a
   *  leaf and cannot know the server's public base URL or the landing
   *  route; `backend/server` injects this builder. */
  answerLink?: (ask_id: string) => string | undefined;
  /** D-158 P3 — where the asks this channel emailed outlive the process,
   *  keyed `email:<ask_id>`: read once when the channel is built, kept once
   *  an ask's email is sent, removed when the ask closes. Absent ⇒ this
   *  process's alone, as before. */
  promptRecords?: Collection<EmailPromptRecord>;
}

/** What a later process needs of an ask this channel emailed (D-158 P3):
 *  only that it went, and when. A sent email cannot be edited or recalled. */
export interface EmailPromptRecord {
  readonly sent_at: number;
}

/** The minimal inbound shape `parseEmailReply` needs — the subject (it
 *  carries the `[#<ask_id>]` tag through `Re:`) and the body (the
 *  free-text reply the option is matched from). The server-wiring slice
 *  maps a `data.mail` record onto this; the leaf does not import the
 *  warehouse record shape. */
export interface EmailReplyInput {
  subject: string;
  body_text: string;
}

const EMAIL_CHANNEL_NAME: ChannelName = 'email';
const DEFAULT_NOTIFY_SUBJECT = 'Recued';
const DEFAULT_ASK_SUBJECT = 'Recued — your input is needed';

/** The `ask_id` subject tag — `[#<ask_id>]`. The `ask_id` is already
 *  `ask-`-prefixed (the P0 minter), so the tag reads `[#ask-…]`; the
 *  brackets + `#` make a recognizable token that survives a `Re:`
 *  prefix and round-trips on the reply subject. */
const composeAskTag = (ask_id: string): string => `[#${ask_id}]`;
const ASK_TAG = new RegExp(`\\[#(${ASK_ID_SOURCE})\\]`);

/** Pull an `ask_id` out of a (possibly `Re:`-prefixed) subject. Matches
 *  the `[#<ask_id>]` tag anywhere in the string. Returns null when the
 *  subject carries no tag — the record is not a reply to an emailed ask
 *  (or a mail client dropped the tag; the ask stays answerable on the
 *  `ui` channel). */
export const extractAskId = (subject: string): string | null => {
  const match = ASK_TAG.exec(subject);
  return match === null ? null : match[1];
};

/** Outlook's rule above the original it quotes: a line of underscores, then the original's headers. Outlook quotes
 *  with no `>`, so in a language whose headers `mailOwnLines` does not know, this line is all that marks the original.
 *  Found live (D-410 ruling 16, part 5c): a reply from Outlook on the web read "approve ____…", which is no option. */
const OUTLOOK_RULE_LINE = /^\s*_{10,}\s*$/;

/** A line of a mail app's headers above the original it quotes, in any language: a name, a colon, a value. */
const HEADER_LINE = /^\s*\*?[^:：]{1,30}[:：]\*?\s*(\S.*)$/u;
/** A subject without the marks in front of it, whatever language they are in: `Re:`, `AW:`, `回复：`. */
const bareSubject = (subject: string): string => subject.trim().replace(/^(?:[^\s:：]{1,12}\s?[:：]\s*)+/u, '').toLowerCase();

/** Where the headers of a quoted original begin, or -1. `mailOwnLines` knows them by name in ten languages; here they
 *  are known in any by the reply's own subject: one of a block of such lines gives it, after a sender and a date. */
const quotedHeadersAt = (lines: readonly string[], subject: string): number => {
  const own = bareSubject(subject);
  for (let i = 2; i < lines.length; i++) {
    const value = bareSubject(HEADER_LINE.exec(lines[i]!)?.[1] ?? '');
    if (value === '' || !own.endsWith(value)) continue;
    let from = i;
    while (from > 0 && (HEADER_LINE.test(lines[from - 1]!) || lines[from - 1]!.includes('@'))) from--;
    if (i - from >= 2 && lines.slice(from, i).some((line) => /\d/.test(line))) return from;
  }
  return -1;
};

/** What the person typed in a reply: the email chat's reader (`mailOwnLines`, D-318), read as a conversation that
 *  continues. The quoted original lists every option, so matching the whole body would match them all. Dropped with
 *  it: a signature after `-- ` and a phone's footer ("Sent from my iPhone", "Get Outlook for iOS"), which had made an
 *  answer typed on a phone no answer, and Gmail's "On … wrote:" line wrapped over two lines. `>`-quoted lines go
 *  wherever they are, so an answer typed below the quote, or between its lines, is still read; what remains must
 *  still be exactly one option, so a reply that says two things is none.
 *
 *  Before the reader, what only an answer needs: the original ends at Outlook's rule; an "On … wrote:" line above a
 *  quote goes, dated or not; and one with a date but no quote below it starts an original its mail app wrote out
 *  unquoted, so the reply ends there. Given the reply's `subject`, the original also ends it at headers in a language
 *  the reader doesn't know (`quotedHeadersAt`). */
export const emailReplyText = (body: string, subject?: string): string => {
  const lines = body.split(/\r?\n/);
  const original = subject === undefined ? -1 : quotedHeadersAt(lines, subject);
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i === original || OUTLOOK_RULE_LINE.test(lines[i]!)) break;
    const attribution = mailAttributionAt(lines, i);
    if (attribution?.quoted === true) { i += attribution.lines - 1; continue; }
    if (attribution?.dated === true) break;
    kept.push(lines[i]!);
  }
  return mailOwnLines(kept.join('\n'), { continuing: true }).text;
};

/** Match the user's reply to exactly one option. The match is *exact*,
 *  not substring: the normalized reply text must EQUAL an option's
 *  normalized `id` or `label`. Exactness is what keeps the channel safe
 *  for approval asks — a substring match would read "do not approve" as
 *  the `approve` option. A reply that is not exactly an option (extra
 *  words, a negation, anything ambiguous) → null: no answer, the ask
 *  stays open, answerable on `ui`. Zero or (degenerate) multiple
 *  matches → null. */
const matchOption = (
  replyText: string,
  options: readonly AskOption[],
): string | null => {
  const norm = normalizeToken(replyText);
  if (norm.length === 0) return null;
  const hits = options.filter(
    (option) =>
      normalizeToken(option.id) === norm ||
      normalizeToken(option.label) === norm,
  );
  return hits.length === 1 ? hits[0].id : null;
};

/** Decode an inbound email reply into an `InboundReply`, or null when
 *  it is not a usable answer. Stateless — the `ask_id` rides in the
 *  subject tag; the option is exact-matched from the reply body
 *  against `options` (the loaded ask's options, supplied by the
 *  server-wiring slice, which reads the `ask_id` via `extractAskId`
 *  first and loads the `PendingAsk`).
 *
 *  Null when: the subject carries no tag; or the reply text matches no
 *  option, or matches more than one. The block re-validates the option
 *  against the persisted ask and dedups in `submitAnswer` regardless. */
export const parseEmailReply = (
  input: EmailReplyInput,
  options: readonly AskOption[],
): InboundReply | null => {
  const ask_id = extractAskId(input.subject);
  if (ask_id === null) return null;
  const option = matchOption(emailReplyText(input.body_text), options);
  if (option === null) return null;
  return { ask_id, option, via: EMAIL_CHANNEL_NAME };
};

/** Append an optional deep link as its own trailing line. */
const withLink = (body: string, link_url?: string): string =>
  link_url === undefined ? body : `${body}\n\n${link_url}`;

/** Compose the `notify` email — no tag (a notify collects no reply). */
const composeNotify = (message: NotificationMessage): OutboundEmail => ({
  subject: message.title ?? DEFAULT_NOTIFY_SUBJECT,
  body_text: withLink(message.text, message.link_url),
});

/** The trailing one-click answer line — appended to `body_text` below
 *  the always-present reply-by-text instruction when a public-reachable
 *  server supplies an answer URL. Last in the body: it is the
 *  call-to-action. */
const composeAnswerLine = (answerUrl: string): string =>
  `\n\nOr answer in one click: ${answerUrl}`;

/** The `ask` email's optional HTML body — a minimal, mail-client-robust
 *  document carrying the prompt, the message's optional `link_url`
 *  context link, the prominent one-click answer link, and the
 *  reply-by-text fallback. Composed only when an `answerLink` is
 *  injected; every interpolation is `htmlEscape`d, and `link_url` passes
 *  the `safeHttpUrl` scheme guard before it becomes an `<a href>`. The
 *  `link_url` line keeps the HTML body at parity with `body_text` (which
 *  appends it via `withLink`) — a mail client that renders the HTML
 *  alternative must not lose the decision context. */
const composeAskHtml = (
  message: NotificationMessage,
  options: readonly AskOption[],
  answerUrl: string,
): string => {
  const optionItems = options
    .map((option) => `<li>${htmlEscape(option.label)}</li>`)
    .join('');
  const safeLink =
    message.link_url !== undefined ? safeHttpUrl(message.link_url) : null;
  const linkLine =
    safeLink !== null
      ? `<p>More information: <a href="${htmlEscape(safeLink)}">${htmlEscape(safeLink)}</a></p>`
      : '';
  return (
    '<!doctype html><html><body>' +
    '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:15px;color:#18181b">' +
    // `white-space:pre-wrap` — an ask body is a structured document (one
    // labeled line per argument, a numbered member list). Without it HTML
    // collapses every newline and indent, so the same message renders
    // correctly in `body_text` below and as one run-on smear here — and a
    // mail client shown both prefers THIS one. Inline style, not a
    // stylesheet: mail clients strip <style> blocks.
    '<p style="white-space:pre-wrap;margin:0 0 16px">' +
    htmlEscape(message.text) +
    '</p>' +
    linkLine +
    `<p><a href="${htmlEscape(answerUrl)}" style="display:inline-block;background:#18181b;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none">Answer now</a></p>` +
    '<p>Or reply to this email with just one of these options:</p>' +
    `<ul>${optionItems}</ul>` +
    '</div></body></html>'
  );
};

/** Compose the `ask` email — the subject carries the `[#<ask_id>]` tag
 *  for stateless reply correlation; the body lists the options and asks
 *  the user to reply with one. When `answerUrl` is supplied (a public-
 *  reachable server injected an `answerLink`), a one-click answer link
 *  rides additionally — in `body_text` as a trailing line, in
 *  `body_html` as a clickable link. Absent `answerUrl` → byte-identical
 *  to the P2b-i text-only ask (no answer line, no `body_html`). */
const composeAsk = (
  ask_id: string,
  message: NotificationMessage,
  options: readonly AskOption[],
  answerUrl?: string,
): OutboundEmail => {
  const optionLines = options
    .map((option) => `- ${option.label}`)
    .join('\n');
  const coreBody =
    `${message.text}\n\n` +
    'To answer, reply to this email with just one of these options:\n' +
    `${optionLines}\n\n` +
    'Reply with only the option text and nothing else — Recued reads ' +
    'your reply and records your answer.';
  const body_text =
    withLink(coreBody, message.link_url) +
    (answerUrl !== undefined ? composeAnswerLine(answerUrl) : '');
  return {
    subject:
      `${message.title ?? DEFAULT_ASK_SUBJECT} ${composeAskTag(ask_id)}`,
    body_text,
    ...(answerUrl !== undefined
      ? { body_html: composeAskHtml(message, options, answerUrl) }
      : {}),
  };
};

/** Create the email notification channel. */
export const createEmailChannel = (deps: EmailChannelDeps): Channel => {
  const { sendEmail, answerLink } = deps;

  /** ask_ids delivered (or in-flight) this process — `deliverAsk` is
   *  idempotent per ask_id (the `Channel` contract): the boot re-
   *  delivery sweep, a double call, or a concurrent call must not send
   *  a second email this process. An id is reserved here BEFORE the
   *  send and released only if the send fails (so the boot sweep can
   *  still retry). Kept in `promptRecords` too once sent, when the server
   *  gives the channel one (D-158 P3), so a restart starts from it;
   *  else this process's alone, and a new process's sweep emails an open
   *  ask again (harmless — a reply to either copy carries the
   *  same tag, and the block's first-answer-wins dedup (I-6) makes a
   *  duplicate a no-op — but a second email the owner did not need). */
  const delivered = new Set<string>();

  const recordKey = (ask_id: string): string => `${EMAIL_CHANNEL_NAME}:${ask_id}`;
  /** D-158 P3 — the asks an earlier process emailed, read once. `deliverAsk`
   *  and `closeAsk` wait for it only while it loads, so the boot sweep's
   *  re-delivery finds an ask already sent, and otherwise `deliverAsk` still
   *  reserves its id before its first await. A store that cannot be read
   *  costs what it did before: a second email. */
  let loading: Promise<void> | undefined = deps.promptRecords?.listByPrefix(`${EMAIL_CHANNEL_NAME}:`)
    .then((rows) => {
      for (const { key } of rows) delivered.add(key.slice(EMAIL_CHANNEL_NAME.length + 1));
    }, () => undefined)
    .finally(() => { loading = undefined; });

  const deliveryEmail = (delivery: AskDeliveryEnvelope): OutboundEmail => {
    // D-343 — an approval in its plain words, when it has them (`forTextChannel`).
    const envelope = { ...delivery, asks: delivery.asks.map((ask) => ({ ...ask, message: forTextChannel(ask.message) })) };
    const first = envelope.asks[0]!;
    const repeat = 'Repeat — the previous delivery could not be confirmed.';
    let email: OutboundEmail;
    // D-340 slice 3 — inside a stream: the stream's message, which lists its reminders by number,
    // then each one's answers by that number. The subject keeps the tag a reply is matched by.
    if (envelope.lead) email = {
      subject: `${envelope.lead.title} ${composeAskTag(first.ask_id)}`,
      body_text: [envelope.lead.text,
        envelope.asks.map((ask, index) => envelope.closed_ask_ids?.includes(ask.ask_id) ? `${index + 1}: closed`
          : [`${index + 1}: ${ask.options.map(option => option.label).join(', ')}`, answerLink?.(ask.ask_id)].filter(Boolean).join('\n')).join('\n'),
        envelope.asks.length === 1 ? 'Reply with an answer, for example: later. A reply without one changes nothing.'
          : 'Reply with the item number and answer, for example: 2 later. A reply without an item changes nothing.'].join('\n\n'),
    };
    else if (envelope.asks.length === 1) email = composeAsk(first.ask_id, {
      ...first.message,
      text: envelope.repeat ? `${repeat}\n\n${first.message.text}` : first.message.text,
      link_url: first.message.link_url ? safeHttpUrl(first.message.link_url) ?? undefined : undefined,
    }, first.options, answerLink?.(first.ask_id));
    else email = {
      subject: `Recued reminders ${composeAskTag(first.ask_id)}`,
      body_text: envelope.asks.map((ask, index) => envelope.closed_ask_ids?.includes(ask.ask_id)
        ? `${index + 1}. Closed` : [
        `${index + 1}. ${ask.message.title ?? 'Reminder'}`, ask.message.text,
        `Answers: ${ask.options.map(option => option.label).join(', ')}`,
        ask.message.link_url ? safeHttpUrl(ask.message.link_url) : undefined, answerLink?.(ask.ask_id),
      ].filter(Boolean).join('\n')).join('\n\n')
        + '\n\nReply with the item number and answer, for example: 2 later. A reply without an item changes nothing.',
    };
    if (envelope.repeat) email = { ...email, subject: `Repeat: ${email.subject}`,
      ...(envelope.asks.length > 1 || envelope.lead ? { body_text: `${repeat}\n\n${email.body_text}` } : {}) };
    return { ...email, reconciliation_id: envelope.attempt_id };
  };

  return {
    name: EMAIL_CHANNEL_NAME,
    capability: 'landing-page',
    // D-163 amendment / D-167 § "Channel ownership signal" — an external
    // mail client renders the body; Recued has no restore-on-display
    // hook, so it does not own the LLM↔user boundary here.
    owns_llm_egress: false,

    async deliverNotify(message) {
      await sendEmail(composeNotify(message));
    },

    async deliverAsk(ask_id, held, options) {
      // D-343 — an approval in its plain words, when it has them.
      const message = forTextChannel(held);
      if (loading !== undefined) await loading;
      if (delivered.has(ask_id)) return;
      // Reserve the id BEFORE the await — a concurrent second
      // deliverAsk for the same ask_id then observes it and does not
      // send a duplicate email.
      delivered.add(ask_id);
      try {
        // The one-link affordance rides only while the server has a
        // public address (the builder answers); otherwise a text-only
        // ask, exactly as a non-public deployment.
        const link = answerLink?.(ask_id);
        const answerUrl = link !== undefined && link.length > 0 ? link : undefined;
        await sendEmail(composeAsk(ask_id, message, options, answerUrl));
      } catch (error) {
        // Failed send — release the reservation so the boot sweep can
        // re-deliver; re-throw so the block's fan-out records it.
        delivered.delete(ask_id);
        throw error;
      }
      // D-158 P3 — kept only once sent: an ask whose email failed leaves no
      // record, so the boot sweep still sends it after a restart.
      try {
        await deps.promptRecords?.set(recordKey(ask_id), { sent_at: Date.now() });
      } catch {
        // A record that cannot be kept costs what it did before: a second email after a restart.
      }
    },

    async closeAsk(ask_id, note, close): Promise<void> {
      // Email cannot recall or edit a sent message — there is nothing
      // to strip; a stale reply-request email is harmless (see header).
      // D-158 P3 — its record goes, so the store holds open asks only. The
      // id stays in `delivered`: this process sends it no second time.
      if (loading !== undefined) await loading;
      try {
        await deps.promptRecords?.delete(recordKey(ask_id));
      } catch {
        // Left behind, it costs nothing: the boot sweep re-delivers open asks only.
      }
      // D-410 ruling 23, step 23f — when the owner is to be told why it closed (a newer version replaced it), a short
      // email follows the one this channel sent, under its subject so the owner's mail keeps the two together.
      const told = close?.tell === true && typeof note === 'string' && note.trim() !== '' ? note.trim() : undefined;
      if (told === undefined || !delivered.has(ask_id)) return;
      const title = close?.message !== undefined ? forTextChannel(close.message).title : undefined;
      try {
        await sendEmail({
          subject: `Re: ${title ?? DEFAULT_ASK_SUBJECT} ${composeAskTag(ask_id)}`,
          body_text: `${told} An answer to this request won't count.`,
        });
      } catch {
        // Best-effort: the newer request still says what it replaces.
      }
    },

    async tellClosedUnanswered(ask): Promise<void> {
      await sendEmail({ subject: `Re: ${forTextChannel(ask.message).title ?? DEFAULT_ASK_SUBJECT} ${composeAskTag(ask.ask_id)}`,
        body_text: closedUnansweredWords(ask) });
    },

    async deliverAskDelivery(envelope) {
      if (!deps.sendEmailDelivery) return { outcome: 'not_delivered', error: 'The pinned email sender is unavailable' };
      return deps.sendEmailDelivery(deliveryEmail(envelope), envelope.destination);
    },
    async reconcileAskDelivery(envelope) {
      // The injected sender must use the existing reconciliation-id fence: an
      // uncertain prior send is queried, never sent again by this call.
      return deps.reconcileEmailDelivery
        ? deps.reconcileEmailDelivery(deliveryEmail(envelope), envelope.destination) : { outcome: 'unknown' };
    },
    // SMTP messages have no remotely editable buttons. A late reply remains
    // bound to the same durable question and cannot answer a replacement ask.
    async withdrawAskDelivery() { return true; },
  };
};
