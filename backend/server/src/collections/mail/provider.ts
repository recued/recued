/** Phase D (D-106) — MailProvider interface.
 *
 *  Three concrete implementations land later (Commits 13 / 14 / 15):
 *  IMAP (`imapflow`), Gmail REST, Microsoft Graph. Each one is free
 *  to own its transport + canonicalization but presents the same
 *  narrow surface to `MailCollection` so the outer code stays
 *  provider-agnostic.
 *
 *  Lifecycle:
 *    `connect()`    — bring the provider online (OAuth refresh,
 *                     IMAP LOGIN, etc.). Called from
 *                     `MailCollection.sync.start()` before the scan.
 *    `initialScan()`— fetch the last `backfill_days` of messages,
 *                     firing `onMessage` per entry. Returning
 *                     `false` from the callback aborts the scan —
 *                     used in tests / budget-aware ingestion.
 *    `startSync()`  — begin continuous delta polling / IDLE push.
 *                     Returns a stop function; `MailCollection`
 *                     calls it on drain.
 *    `close()`      — release connections + timers. Idempotent.
 *    `health()`     — current provider state snapshot; surfaces via
 *                     the collection's heartbeat envelope.
 *
 *  D-127 P1.1 — Outbound `send` capability. Optional per-provider —
 *  IMAP gains it when an SMTP block is supplied at enrollment;
 *  gmail-api / graph gain it when the OAuth grant includes the
 *  send scope. Providers set `sendCapable: false` and leave `send`
 *  undefined when not configured for outbound. Per-provider `send`
 *  implementations land in P1.3 (gmail) / P1.4 (graph) / P1.5 (imap).
 *
 *  D-127 P1.2 — `assertSendCapable` upgrades from plain Error to
 *  typed `IngredientError('MAIL_SEND_NOT_CAPABLE', …)` so the rpc
 *  layer + recipe error UI route the failure through the standard
 *  `RecipeErrorCode` plumbing.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import {
  CONNECTION_API_TIMEOUT_MS,
  isMailReconciliationId,
  MAIL_SENT_RECONCILIATION_MAX_WINDOW_MS,
  type MailSentAttachmentReconciliationQuery,
  type MailSentEnvelopeReconciliationQuery,
  type MailSentReconciliationQuery,
  type MailSentReconciliationResult,
  // D-318 step 2 — proof (a), the Sent lookup by Message-ID.
  type MailSentByMessageIdQuery,
  type MailSentByMessageIdResult,
  type MailSentRepliesQuery,
  type MailSentRepliesResult,
  // D-239 — mail write-back.
  type MailMoveDestination,
  type MailMoveOutcome,
  type MailMutationResult,
} from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import { looksLikeIcs } from '@recued/transforms';

export type {
  // D-239 — re-exported so the providers + dispatcher import the write-back
  // vocabulary from the same module they already take `CanonicalMessage`
  // from, rather than half from here and half from contracts.
  MailMoveDestination,
  MailMoveOutcome,
  MailMutationResult,
  MailSentAttachmentReconciliationMatch,
  MailSentAttachmentReconciliationQuery,
  MailSentEnvelopeReconciliationMatch,
  MailSentEnvelopeReconciliationQuery,
  MailSentReconciliationMatch,
  MailSentReconciliationQuery,
  MailSentReconciliationResult,
} from '@recued/contracts';
export { MAIL_SENT_RECONCILIATION_MAX_WINDOW_MS } from '@recued/contracts';

export type MailProviderKind = 'imap' | 'gmail' | 'graph' | 'smtp';
export const isGmailLabelId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\p{Cc}]/u.test(value);

export interface InboundMailAttachmentPart {
  filename: string;
  mime_type: string;
  size: number;
  source_part_id: string;
  /** MIME disposition as observed at source. D-200 reconciliation requires a
   * real attachment; an inline part with the same bytes is not equivalent. */
  disposition?: 'attachment' | 'inline';
  /** D-318 step 4 — the part's Content-ID, without its brackets: what the HTML
   *  body names as `cid:…` where an inline image appears (a signature's logo,
   *  or a photo pasted into the text). Graph's HTML names images so; Gmail's and
   *  IMAP's parser writes each into the HTML by its bytes instead, so their
   *  parts leave it out. */
  content_id?: string;
  fetchBytes(): Promise<Buffer>;
}

/** D-318 — a MIME part's disposition as the message means it. An explicit
 *  `Content-Disposition` is what it says. A part with none, inside
 *  `multipart/related`, is one of the HTML's own resources (RFC 2387): an image
 *  the message shows — Outlook sends its signature logos so, a Content-ID and
 *  no disposition (found in a real Outlook 16 reply, 2026-10-14). Any other
 *  part with none is an attachment, as before. */
export const mailPartDisposition = (
  explicit: string | null | undefined,
  related: boolean,
): 'inline' | 'attachment' => {
  const value = (explicit ?? '').trim().toLowerCase();
  if (value.startsWith('inline')) return 'inline';
  if (value.startsWith('attachment')) return 'attachment';
  return related ? 'inline' : 'attachment';
};

const FILENAME_MAX_BYTES = 255;

/** D-318 step 4 — a Content-ID as the HTML names it: `<logo@x>` → `logo@x`. */
export const mailContentId = (raw: string | null | undefined): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const id = raw.trim().replace(/^<(.*)>$/, '$1').trim();
  return id.length > 0 && id.length <= 500 ? id : undefined;
};

export const sanitizeMailAttachmentFilename = (raw: string, fallback = 'attachment'): string => {
  let s = String(raw ?? '').normalize('NFC');
  const parts = s.split(/[\\/]/);
  s = parts[parts.length - 1] ?? '';
  s = s.replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length === 0 || s === '.' || s === '..') s = fallback;
  if (Buffer.byteLength(s, 'utf8') <= FILENAME_MAX_BYTES) return s;

  const dotIdx = s.lastIndexOf('.');
  const ext = dotIdx > 0 && s.length - dotIdx <= 16 ? s.slice(dotIdx) : '';
  const extBytes = Buffer.byteLength(ext, 'utf8');
  const room = Math.max(1, FILENAME_MAX_BYTES - extBytes);
  const stem = dotIdx > 0 ? s.slice(0, dotIdx) : s;
  return Buffer.from(stem, 'utf8').subarray(0, room).toString('utf8') + ext;
};

/** D-172 P2 — render one MIME header parameter carrying an attachment
 *  filename (`Content-Type: …; name=…` / `Content-Disposition: attachment;
 *  filename=…`).
 *
 *  ⛔ THE FILENAME IS OWNER-SUPPLIED DATA GOING INTO A STRUCTURED HEADER, and
 *  both RFC 5322 builders used to interpolate it raw into a quoted-string:
 *  `filename="${att.filename}"`. Two consequences, neither of which announces
 *  itself — the send SUCCEEDS and the recipient simply sees something else:
 *
 *    1. A `"` in the name closes the quoted-string early. `in"voice.pdf`
 *       reached the recipient as `invoice.pdf` — silently a different file
 *       name from the one the owner attached. Found by driving a real send
 *       into a local SMTP sink and parsing what came out
 *       (`dev/mail-attachment-smtp-drive.ts`, check 6.1); every pure-function
 *       builder test passed throughout, because they only ever asserted on
 *       filenames that needed no quoting.
 *    2. A non-ASCII name shipped as raw 8-bit inside a header, which RFC 5322
 *       does not permit. Lenient parsers cope (the drive's `facturé-café.pdf`
 *       round-tripped), so this one hides behind whatever client you happen to
 *       test with.
 *
 *  ⚠ Header INJECTION is not among them and never was: `sanitizeFileDisplayName`
 *  strips `[\x00-\x1f\x7f]` at ingest, so CR/LF cannot reach here. This is a
 *  fidelity fix, not a security one — which is exactly why nothing caught it.
 *
 *  Encoding rules:
 *    · printable-ASCII name → RFC 2822 quoted-string with `\` and `"` escaped
 *      as quoted-pairs.
 *    · anything else → BOTH an ASCII-transliterated fallback (legacy clients
 *      that ignore `*=`) AND the RFC 2231 extended form
 *      `<name>*=UTF-8''<pct-encoded>`, which every modern client prefers. */
export const mimeFilenameParameter = (parameter: string, filename: string): string => {
  const quoted = (value: string): string =>
    `${parameter}="${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(filename)) return quoted(filename);

  // RFC 2231 §4 — percent-encode every byte outside `attribute-char`.
  const extended = Array.from(Buffer.from(filename, 'utf8'))
    .map((b) => {
      const c = String.fromCharCode(b);
      return /[A-Za-z0-9!#$&+\-.^_`|~]/.test(c)
        ? c
        : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    })
    .join('');

  // The fallback keeps a recognizable extension for clients that read only the
  // plain parameter. `_` (not deletion) so the name keeps its shape.
  // eslint-disable-next-line no-control-regex
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_');
  return `${quoted(fallback)}; ${parameter}*=UTF-8''${extended}`;
};

/** A value both RFC 5322 builders write into a header as given, made unable to
 *  end its line.
 *
 *  ⛔ THE SUBJECT, THE ADDRESSES, IN-REPLY-TO, REFERENCES AND AN ATTACHMENT'S
 *  TYPE WENT IN RAW, so a line break in any of them began a header of its own
 *  (`Subject: Hi\r\nBcc: eve@…` added a Bcc line to the message) and a blank
 *  line began the body. A subject from an AI step or another message is enough;
 *  `TempFileRef.mime_type` is any non-empty string. A folded line (a break
 *  followed by a space or tab) is unfolded as a reader would, and every other
 *  control character becomes a space. Recipients are also refused at
 *  `MailCollection.send`; this covers every value and every path to a builder,
 *  drafts saved to a mailbox included. */
export const mailHeaderText = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  value.replace(/\r?\n(?=[ \t])/g, '').replace(/[\x00-\x1f\x7f]+/g, ' ');

/** At most this many bytes of text per encoded word: base64 makes 60 characters of it, and with
 *  `=?UTF-8?B?` and `?=` a word stays within RFC 2047's 75. */
const ENCODED_WORD_BYTES = 45;

/** A header's free text, safe to send: `mailHeaderText`, and, when it holds anything outside ASCII,
 *  RFC 2047 encoded words (`=?UTF-8?B?…?=`), never a character split between two. A header is ASCII:
 *  the raw UTF-8 of "Close the day · Sat 14 Nov" reached Gmail and Outlook as "Close the day Â· Sat
 *  14 Nov" (live, 2026-11-14), so every notification with a "·" in its subject read wrong, and a
 *  reply to one named no notice. `decodeMailHeaderWords` reads it back. */
export const mailHeaderEncoded = (value: string): string => {
  const text = mailHeaderText(value);
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7f]/.test(text)) return text;
  const words: string[] = []; let chunk = '';
  for (const char of text) {
    if (Buffer.byteLength(chunk + char, 'utf8') > ENCODED_WORD_BYTES) { words.push(chunk); chunk = ''; }
    chunk += char;
  }
  if (chunk !== '') words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`).join('\r\n ');
};

export const normalizeMailAttachmentMimeType = (raw: string | undefined): string => {
  const mime = String(raw ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return mime.length > 0 ? mime : 'application/octet-stream';
};

const startsWith = (buf: Buffer, bytes: number[]): boolean => {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
};

const looksLikeText = (head: Buffer): boolean => {
  for (const b of head) {
    if (b === 0x00) return false;
    if (b < 0x09) return false;
    if (b === 0x0b || b === 0x0c) return false;
    if (b > 0x0d && b < 0x20) return false;
  }
  return true;
};

export const detectMailAttachmentMimeType = (
  bytes: Buffer,
  reported: string | undefined,
): string => {
  const head = bytes.subarray(0, 16);
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (
    startsWith(head, [0x52, 0x49, 0x46, 0x46]) &&
    head.length >= 12 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    startsWith(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWith(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return 'image/gif';
  }
  // D-315 slice 7 — an invite is a calendar whatever it was sent as. Google's
  // own `invite.ics` is `application/ics`, a hand-saved `.ics` is often
  // `application/octet-stream`, and either fell to `text/plain` below: a recipe
  // that waits for `text/calendar` never heard of them.
  if (looksLikeIcs(bytes)) return 'text/calendar';
  const normalized = normalizeMailAttachmentMimeType(reported);
  if (head.length === 0 || looksLikeText(head)) {
    return normalized.startsWith('text/') ? normalized : 'text/plain';
  }
  return normalized;
};

export const mailAttachmentPartFromBytes = (input: {
  filename: string | undefined;
  mime_type: string | undefined;
  source_part_id: string;
  disposition?: 'attachment' | 'inline';
  content_id?: string | undefined;
  bytes: Buffer;
}): InboundMailAttachmentPart => {
  const bytes = Buffer.from(input.bytes);
  const content_id = mailContentId(input.content_id);
  return {
    filename: sanitizeMailAttachmentFilename(input.filename ?? '', 'attachment'),
    mime_type: detectMailAttachmentMimeType(bytes, input.mime_type),
    size: bytes.length,
    source_part_id: input.source_part_id,
    disposition: input.disposition ?? 'attachment',
    ...(content_id !== undefined ? { content_id } : {}),
    async fetchBytes() {
      return Buffer.from(bytes);
    },
  };
};

/** D-200 source proof must preserve provider-observed metadata. The ordinary
 * inbound helper intentionally sanitizes filenames and magic-detects MIME for
 * safe warehouse materialization; doing either here could launder a mismatched
 * source attachment into the expected `document.pdf` / `application/pdf`. */
export const mailSentReconciliationAttachmentPartFromBytes = (input: {
  filename: string | undefined;
  mime_type: string | undefined;
  source_part_id: string;
  disposition?: 'attachment' | 'inline';
  bytes: Buffer;
}): InboundMailAttachmentPart => {
  const bytes = Buffer.from(input.bytes);
  return {
    filename: input.filename ?? '',
    mime_type: normalizeMailAttachmentMimeType(input.mime_type),
    size: bytes.length,
    source_part_id: input.source_part_id,
    disposition: input.disposition ?? 'attachment',
    async fetchBytes() {
      return Buffer.from(bytes);
    },
  };
};

/** Language- and provider-neutral direction evidence stamped by the adapter.
 * `unknown` is deliberate: consumers must not infer inbound from an opaque or
 * unclassified folder identifier. */
export const MAIL_MESSAGE_DIRECTIONS = [
  'inbound',
  'outbound',
  'draft',
  'unknown',
] as const;
export type MailMessageDirection = (typeof MAIL_MESSAGE_DIRECTIONS)[number];

/** Provider-agnostic message shape. Mail adapters canonicalize their
 *  native message object into this before handing off to the outer
 *  `MailCollection`. */
export interface CanonicalMessage {
  /** Computed from the complete source header list before duplicate headers are
   * collapsed. Optional for legacy and external adapters: absence is unknown. */
  delivery_report_unverified?: boolean;
  delivery_report?: import('./delivery-report.js').MailDeliveryReport;
  reply_automation?: import('./reply-automation.js').MailReplyAutomation;
  /** Stable identifier within this provider/account. IMAP uses
   *  `UID@folder`; Gmail uses its `id`; Graph uses the message id.
   *  `MailCollection` hashes it into the row-level `record_id`. */
  source_id: string;
  /** RFC 5322 `Message-ID` header value — provider-agnostic, globally
   *  unique by construction, and the join key for the D-184 Decision 2
   *  CRM-email ↔ `data.mail` twin resolution (matched against the CRM
   *  engagement's `meta.message_id` / `hs_email_internet_message_id`).
   *  Distinct from `source_id` (which is provider-native: Gmail/Graph
   *  ids and IMAP `UID@folder` are NOT the Message-ID). Raw header value
   *  here (may carry surrounding `<>`); `MailCollection` normalizes it
   *  into the queryable `rfc_message_id` hot field. Absent when the
   *  provider/message exposes no Message-ID. */
  rfc_message_id?: string;
  /** Provider-native equivalent of In-Reply-To, when supplied separately from the headers. */
  in_reply_to?: string;
  /** Valid provider-carried X-Recued-Reconciliation-ID value, when present.
   * MailCollection revalidates it before indexing. */
  reconciliation_id?: string;
  from: string;
  to: string[];
  cc: string[];
  /** Kept for local SMTP Sent copies; never emitted as an SMTP header. */
  bcc?: string[];
  subject: string;
  /** Thread identifier (Gmail `threadId`, Graph `conversationId`,
   *  IMAP `References/In-Reply-To` chain). Empty when the provider
   *  doesn't expose threading. */
  thread_id: string;
  /** Primary folder or label — `INBOX`, `IMPORTANT`, etc. */
  folder_or_label: string;
  /** Strong provider-derived direction evidence. Optional only for legacy or
   * out-of-tree adapters; MailCollection stores `unknown` when it cannot derive
   * a direction from this field or the enrolled account address. */
  direction?: MailMessageDirection;
  is_read: boolean;
  /** D-239 — the message's flagged / starred state at the source.
   *
   *  ⛔ REQUIRED, DELIBERATELY, even though it made every adapter and
   *  fixture in the tree declare a value. `mail-flag` WRITES this field,
   *  so a provider that does not READ it produces a flag that reverts on
   *  that mailbox's next sync — the write lands, then `buildRecord`
   *  overwrites the hot field with a value the canonicalizer never
   *  looked up. Optional would have compiled on all three adapters while
   *  leaving that hole open in any one of them. Required does not prove
   *  the mapping is CORRECT (an adapter can still hardcode `false` and
   *  typecheck) — that is what the per-provider canonicalizer tests are
   *  for — but it does make the omission impossible to reach by accident.
   *
   *  Provider mapping: IMAP `\Flagged`, Gmail's `STARRED` label, Graph's
   *  `flag.flagStatus === 'flagged'`. */
  is_flagged: boolean;
  has_attachments: boolean;
  /** Unix-ms receipt timestamp at the source. ⚠ Gmail and IMAP take it from the
   *  message's own `Date:` line, which the SENDER's clock wrote, and fall back to
   *  the provider's time only when there is none; Graph uses its received time. */
  received_at: number;
  /** D-318 step 1 — when the mailbox's provider received the message, by its
   *  own clock: Gmail's `internalDate`, IMAP's `INTERNALDATE`, Graph's
   *  `receivedDateTime`. Absent when the provider gave none. In memory only,
   *  like `headers`: the email chat door measures a request's age with it,
   *  never with a Date line its sender wrote. */
  provider_received_at?: number;
  /** What the email shows, as text (D-421): from its HTML, without what the
   *  HTML hides, and from its plain text only when it has no HTML. */
  body_text: string;
  /** Optional raw HTML body. Stored only when the caller enables
   *  HTML ingestion (future commit — Phase D keeps FTS on text). */
  body_html?: string;
  /** Provider-specific labels (Gmail). Empty for IMAP/Graph. */
  labels?: string[];
  /** Inbound attachment parts. Each part fetches bytes server-side for
   *  later CAS ingest; providers never upload bytes to a cloud service. */
  attachments?: InboundMailAttachmentPart[];
  /** D-315 — the sender's display name (`"UPS" <pkginfo@ups.com>` → `UPS`),
   *  empty or absent when the message gives none. The ingest hands it to its
   *  derivation hooks, where a mail-fact template's sender condition and
   *  `from_name` rules read it. The row keeps `mailSenderName` of it. */
  from_name?: string;
  /** D-315 — header name (lower case) → its first value, for the mail-fact
   *  templates that read a header. In memory only. */
  headers?: Readonly<Record<string, string>>;
}

/** A parsed address list in mailparser's shape — structural, so this module
 *  stays free of the parser the adapters use. */
interface ParsedAddressListLike {
  readonly value: readonly { readonly name?: string }[];
}

/** D-315 — the display name of a parsed `From`, empty when there is none. */
export const mailParsedFromName = (
  from: ParsedAddressListLike | readonly ParsedAddressListLike[] | undefined,
): string => {
  if (from === undefined) return '';
  const first = 'value' in from ? from : from[0];
  return first?.value[0]?.name?.trim() ?? '';
};

/** The sender's name as an email's row keeps it (`MAIL_SENDER_NAME_FIELD`) and the app's mail lists show it; undefined
 *  when the email gives none.
 *  ⚠ The sender writes it, and in a list it stands where the address stood. So it is one line, without characters that
 *  turn the reading direction, and a name that holds an address is none: the real address is shown instead. */
export const mailSenderName = (msg: Pick<CanonicalMessage, 'from_name'>): string | undefined => {
  const name = [...(msg.from_name ?? '').replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim()].slice(0, 200).join('');
  return /[\p{L}\p{N}]/u.test(name) && !name.normalize('NFKC').includes('@') ? name : undefined;
};

/** Absent when the email gives no name, and on a row stored before Recued kept it.
 *  ⛔ Not for an AI: its mail tools leave it out (`mailFieldsForAi`). The privacy layer hides the addresses it knows, and
 *  a person's name would stand beside them in clear. */
export const MAIL_SENDER_NAME_FIELD = 'sender_name';

/** A stored email's fields as an AI's mail tool gives them. */
export const mailFieldsForAi = (hot: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const { [MAIL_SENDER_NAME_FIELD]: _name, ...fields } = hot;
  return fields;
};

const ENCODED_WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
/** Whitespace between two adjacent encoded words is not part of the text. */
const BETWEEN_ENCODED_WORDS = /(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g;

/** D-315 — decode RFC 2047 encoded words (`=?UTF-8?Q?f=C3=BCr?=` → `für`).
 *  mailparser decodes only the headers it knows (Subject, the address lists),
 *  and Graph returns header values as sent, so a template reading a custom
 *  header would otherwise see the encoding. A word in a charset this runtime
 *  cannot decode stays as sent. */
export const decodeMailHeaderWords = (value: string): string =>
  value.replace(BETWEEN_ENCODED_WORDS, '$1').replace(
    ENCODED_WORD,
    (word, charset: string, encoding: string, text: string) => {
      try {
        const bytes = encoding.toUpperCase() === 'B'
          ? Buffer.from(text, 'base64')
          : Buffer.from(
              text
                .replace(/_/g, ' ')
                .replace(/=([0-9A-Fa-f]{2})/g, (_hex, hex: string) => String.fromCharCode(parseInt(hex, 16))),
              'latin1',
            );
        // `charset*language` (RFC 2231) names the charset before the star.
        return new TextDecoder(charset.split('*')[0]!.toLowerCase()).decode(bytes);
      } catch {
        return word;
      }
    },
  );

/** D-315 — header name → first value, from `[name, value]` pairs. Names are
 *  lower-cased and values unfolded and decoded (`decodeMailHeaderWords`). The
 *  map has NO PROTOTYPE, so a header named `constructor` or `__proto__` is
 *  data a template can read, never an inherited member. */
export const mailHeaderMap = (
  entries: Iterable<readonly [string, string]>,
): Readonly<Record<string, string>> => {
  const out = Object.create(null) as Record<string, string>;
  for (const [name, value] of entries) {
    const key = name.trim().toLowerCase();
    if (key === '' || key in out) continue;
    out[key] = decodeMailHeaderWords(value.replace(/\r?\n[ \t]+/g, ' ')).trim();
  }
  return out;
};

/** D-315 — the header map of a mailparser-parsed message, from its raw header
 *  lines: every header as sent, one decoding for all of them. */
export const mailParsedHeaderMap = (parsed: {
  readonly headerLines: readonly { readonly key: string; readonly line: string }[];
}): Readonly<Record<string, string>> =>
  mailHeaderMap(
    parsed.headerLines.map(({ key, line }): [string, string] => [key, line.slice(line.indexOf(':') + 1)]),
  );

/** D-200 source-truth reconciliation deliberately scans a bounded historical
 * Sent window. A complete scan may prove one exact accepted message; an
 * incomplete scan or provider failure can never be reinterpreted as absence. */
export const MAIL_SENT_RECONCILIATION_MAX_SCAN = 200;
/** The largest file whose bytes reconciliation reads back from Sent. Below the
 * send cap (`MAIL_SEND_ATTACHMENT_MAX_BYTES`, 25 MiB since 2026-11-17): a send
 * claim takes its one file as proof only up to here, and a larger file is
 * proven by the envelope, as a message with several files always was. */
export const MAIL_SENT_RECONCILIATION_MAX_ATTACHMENT_BYTES = 3 * 1_024 * 1_024;
/** MIME/base64 framing adds overhead above the decoded 3 MiB artifact. Provider
 * adapters preflight whole-source reads against this ceiling. */
export const MAIL_SENT_RECONCILIATION_MAX_SOURCE_BYTES = 5 * 1_024 * 1_024;

/** The deadline for one request that carries a message's files (2026-11-17):
 * the ordinary API deadline, plus a second for every 125 KB, which is 1 Mbit/s
 * up. Gmail's whole 35 MiB message gets about five and a half minutes, and one
 * 3.3 MB range of an Outlook upload session about a minute. */
export const mailUploadDeadlineMs = (bytes: number): number =>
  CONNECTION_API_TIMEOUT_MS + Math.ceil(Math.max(0, bytes) / 125_000) * 1_000;

/** Provider-private candidate used only while proving an unresolved outbound
 * send. `reconciliation_header_values` retains every raw occurrence so a
 * duplicate header cannot be collapsed into one apparently exact identity.
 * Attachment bytes stay behind fetch closures and never enter the result. */
export interface MailSentReconciliationCandidate {
  source_id: string;
  rfc_message_id?: string;
  reconciliation_header_values: string[];
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  sent_at: number;
  attachments: InboundMailAttachmentPart[];
  /** False when the provider exposed an attachment kind/page that this adapter
   * could not enumerate exactly. Such a candidate is unavailable for proof,
   * never a source mismatch or a negative result. */
  attachment_set_complete: boolean;
}

const isSafeTimestamp = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

const isBoundedString = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

/** Closed input validation shared by the collection boundary and every live
 * adapter. Throwing BAD_INPUT here keeps malformed time windows and hashes from
 * turning into expensive provider scans. */
export const assertMailSentReconciliationQuery = (
  query: MailSentReconciliationQuery,
): void => {
  const envelopeKeys = new Set([
    'proof_kind',
    'reconciliation_id',
    'recipient',
    'subject',
    'sent_after',
    'sent_before',
  ]);
  const attachmentKeys = new Set([
    ...envelopeKeys,
    'attachment_sha256',
    'attachment_size_bytes',
    'attachment_filename',
    'attachment_mime_type',
  ]);
  const allowedKeys = query.proof_kind === 'envelope'
    ? envelopeKeys
    : query.proof_kind === 'attachment'
      ? attachmentKeys
      : null;
  const baseValid = allowedKeys !== null
    && Object.keys(query).every((key) => allowedKeys.has(key))
    && isMailReconciliationId(query.reconciliation_id)
    && isBoundedString(query.recipient, 320)
    && query.recipient.trim() === query.recipient
    && isBoundedString(query.subject, 998)
    && query.subject.trim() === query.subject
    && isSafeTimestamp(query.sent_after)
    && isSafeTimestamp(query.sent_before)
    && query.sent_before > query.sent_after
    && query.sent_before - query.sent_after <= MAIL_SENT_RECONCILIATION_MAX_WINDOW_MS;
  const attachmentValid = query.proof_kind !== 'attachment' || (
    /^[a-f0-9]{64}$/.test(query.attachment_sha256)
    && Number.isSafeInteger(query.attachment_size_bytes)
    && query.attachment_size_bytes > 0
    && query.attachment_size_bytes <= MAIL_SENT_RECONCILIATION_MAX_ATTACHMENT_BYTES
    && isBoundedString(query.attachment_filename, 255)
    && query.attachment_filename.trim() === query.attachment_filename
    && isBoundedString(query.attachment_mime_type, 255)
    && query.attachment_mime_type.trim() === query.attachment_mime_type
  );
  const valid = baseValid && attachmentValid;
  if (!valid) {
    throw new IngredientError(
      'BAD_INPUT',
      'mail sent reconciliation query is malformed or exceeds its bounded source-truth window',
    );
  }
};

const normalizedAddress = (value: string): string => value.trim().toLowerCase();
const normalizedMime = (value: string): string =>
  value.split(';', 1)[0]?.trim().toLowerCase() ?? '';

/** Provider-neutral exactness gate. Adapters own discovery; this function owns
 * the security decision so Gmail, Graph, and IMAP cannot drift on duplicate
 * headers, envelope fields, time bounds, or attachment-byte proof. */
export const evaluateMailSentReconciliationCandidates = async (
  query: MailSentReconciliationQuery,
  candidates: MailSentReconciliationCandidate[],
  scanComplete: boolean,
): Promise<MailSentReconciliationResult> => {
  assertMailSentReconciliationQuery(query);
  const scannedCandidates = candidates.length;
  const identified = candidates.filter((candidate) =>
    candidate.reconciliation_header_values.some(
      (value) => value.trim() === query.reconciliation_id,
    ));

  if (identified.some((candidate) => candidate.reconciliation_header_values.length !== 1)) {
    return {
      status: 'ambiguous',
      reason: 'duplicate_header',
      scanned_candidates: scannedCandidates,
    };
  }
  if (identified.length > 1) {
    return {
      status: 'ambiguous',
      reason: 'multiple_messages',
      scanned_candidates: scannedCandidates,
    };
  }
  if (identified.length === 0) {
    return scanComplete
      ? { status: 'not_found', scanned_candidates: scannedCandidates }
      : {
          status: 'unavailable',
          reason: 'scan_limit',
          scanned_candidates: scannedCandidates,
        };
  }

  const candidate = identified[0]!;
  if (!scanComplete) {
    return {
      status: 'unavailable',
      reason: 'scan_limit',
      scanned_candidates: scannedCandidates,
    };
  }
  const envelopeMatches = candidate.to.length === 1
    && normalizedAddress(candidate.to[0]!) === normalizedAddress(query.recipient)
    && candidate.cc.length === 0
    && candidate.bcc.length === 0
    && candidate.subject === query.subject
    && isSafeTimestamp(candidate.sent_at)
    && candidate.sent_at >= query.sent_after
    && candidate.sent_at < query.sent_before;
  if (!envelopeMatches) {
    return {
      status: 'ambiguous',
      reason: 'source_mismatch',
      scanned_candidates: scannedCandidates,
    };
  }
  const providerMessageId = (candidate.rfc_message_id ?? candidate.source_id).trim();
  if (providerMessageId.length === 0 || providerMessageId.length > 2_048) {
    return {
      status: 'ambiguous',
      reason: 'source_mismatch',
      scanned_candidates: scannedCandidates,
    };
  }
  if (query.proof_kind === 'envelope') {
    return {
      status: 'matched',
      scanned_candidates: scannedCandidates,
      match: {
        proof_kind: 'envelope',
        source_id: candidate.source_id,
        provider_message_id: providerMessageId,
        sent_at: candidate.sent_at,
      },
    };
  }
  if (!candidate.attachment_set_complete) {
    return {
      status: 'unavailable',
      reason: 'attachment_unreadable',
      scanned_candidates: scannedCandidates,
    };
  }
  if (candidate.attachments.length !== 1) {
    return {
      status: 'ambiguous',
      reason: 'source_mismatch',
      scanned_candidates: scannedCandidates,
    };
  }

  const attachment = candidate.attachments[0]!;
  if (
    !Number.isSafeInteger(attachment.size)
    || attachment.size !== query.attachment_size_bytes
    || attachment.disposition !== 'attachment'
    || attachment.filename !== query.attachment_filename
    || normalizedMime(attachment.mime_type) !== normalizedMime(query.attachment_mime_type)
  ) {
    return {
      status: 'ambiguous',
      reason: 'source_mismatch',
      scanned_candidates: scannedCandidates,
    };
  }

  let bytes: Buffer;
  try {
    bytes = await attachment.fetchBytes();
  } catch {
    return {
      status: 'unavailable',
      reason: 'attachment_unreadable',
      scanned_candidates: scannedCandidates,
    };
  }
  const attachmentSha256 = createHash('sha256').update(bytes).digest('hex');
  if (
    bytes.length !== query.attachment_size_bytes
    || attachmentSha256 !== query.attachment_sha256
  ) {
    return {
      status: 'ambiguous',
      reason: 'source_mismatch',
      scanned_candidates: scannedCandidates,
    };
  }

  return {
    status: 'matched',
    scanned_candidates: scannedCandidates,
    match: {
      proof_kind: 'attachment',
      source_id: candidate.source_id,
      provider_message_id: providerMessageId,
      sent_at: candidate.sent_at,
      attachment_sha256: attachmentSha256,
      attachment_size_bytes: bytes.length,
    },
  };
};

/** D-184 Decision 2 — normalize an RFC 5322 `Message-ID` for twin
 *  matching: strip a single pair of surrounding angle brackets + trim.
 *  Case is preserved (Message-IDs are case-sensitive per RFC 5322
 *  §3.6.4). Both the `data.mail` capture side (the `rfc_message_id` hot
 *  field) and the engagement-resolver join side run inputs through this
 *  so a CRM `<id@host>` and an inbound-mail `id@host` line up. Returns
 *  `undefined` for empty / missing input. */
export const normalizeRfcMessageId = (
  raw: string | null | undefined,
): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  let s = raw.trim();
  if (s.length >= 2 && s.startsWith('<') && s.endsWith('>')) {
    s = s.slice(1, -1).trim();
  }
  return s.length > 0 ? s : undefined;
};

/** Only a single usable Message-ID can identify one reply parent. */
export const mailReplyParentId = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string' || raw.length > 998) return undefined;
  const id = normalizeRfcMessageId(raw);
  return id && /^[^\s<>@]+@[^\s<>@]+$/u.test(id) && !/[\u0000-\u001f\u007f]/u.test(id)
    && Buffer.byteLength(id, 'utf8') <= 996 ? id : undefined;
};

/** Live-sync event kinds. `created` covers a brand-new message; the
 *  provider MUST not fire `created` twice for the same source_id.
 *  `updated` fires on flag / label changes. `deleted` includes
 *  both permanent deletions and soft-deletes (Gmail trash) when the
 *  provider classifies them that way. */
export type ProviderSyncEventKind = 'created' | 'updated' | 'deleted';

/** IMAP, when sync starts after a restart: every message one folder holds and
 *  its flags, read with one `UID FETCH 1:* (FLAGS)`. A stored message of that
 *  folder missing from it was deleted while the server was down, and one whose
 *  flags differ had them changed meanwhile; the collection folds both in. A row
 *  written since `read_at` is newer than this read and is left as it is. */
export interface MailFolderSnapshot {
  /** The folder, as its rows' `folder` hot field names it. */
  folder: string;
  /** When the folder was read (unix-ms). */
  read_at: number;
  /** Each message's `source_id` → its flags. */
  messages: ReadonlyMap<string, { readonly is_read: boolean; readonly is_flagged: boolean }>;
}

export interface ProviderSyncEvent {
  /** `folder` (IMAP): reconcile one folder's rows with `folder`. `state` (D-413, Gmail's recovery): a stored
   *  message's read, flag, folder and labels as the provider's listings show them, folded into its row as a verified
   *  mutation is — nothing of the message is read again. */
  kind: ProviderSyncEventKind | 'folder' | 'state';
  source_id: string;
  /** Present on `created` and `updated`, omitted on `deleted`. */
  message?: CanonicalMessage;
  /** Present on `folder`. */
  folder?: MailFolderSnapshot;
  /** Present on `state`. */
  state?: MailMutationResult;
  /** D-318 step 6 — found by the provider's recovery scan, not as it arrived:
   *  its change cursor had expired (Gmail's history, Graph's delta), so the
   *  window was listed again. The email chat door runs no request found so
   *  (§4.8, P22). */
  recovered?: boolean;
}

export type ProviderSyncCallback = (event: ProviderSyncEvent) => Promise<void>;

export interface ProviderHealth {
  /** Unix-ms of the last successful fetch / poll / idle tick. 0
   *  before the first success. */
  last_successful_sync_at: number;
  /** Rolling error count across the last 24 h, and when the last one was
   *  (`recent-errors.ts`). */
  error_count_24h: number;
  last_error_at?: number;
  /** Depth of the provider's internal fetch / delta queue. */
  pending_queue_size: number;
}

/** 2026-12-01 — a message the mailbox already holds, as a re-scan needs to know it: its labels, and whether its
 *  stored copy is whole. `complete` is false when the email showed attachments and none of them was stored (their
 *  fetch failed): reading it in full again is the retry. */
export interface MailStoredMessage {
  readonly labels: readonly string[];
  readonly complete: boolean;
  /** D-413 slice 1 — the row's state, for a provider that compares by state rather than by labels (Outlook): read,
   *  flagged, and its folder as the row names it. Absent on a row that does not say. */
  readonly is_read?: boolean;
  readonly is_flagged?: boolean;
  readonly folder?: string;
  /** D-413 slice 1 — the email's Message-ID, normalized as stored (`rfc_message_id`): what an IMAP folder that was
   *  renumbered is matched by. */
  readonly rfc_message_id?: string;
}

/** 2026-12-01 — what the mailbox holds of the messages a listing named, by `source_id`; an id it does not hold is
 *  absent from the answer. Supplied by the collection, which owns the rows. */
export type MailStoredMessages = (source_ids: readonly string[]) => Promise<ReadonlyMap<string, MailStoredMessage>>;

export interface InitialScanOptions {
  backfill_days: number;
  /** D-413 slice 3 — where the read's window starts, to the millisecond: the mailbox's stored start (its year setting),
   *  never before D-403's `sync_from`; `null` for all mail, which lists with no lower date. Absent ⇒ `backfill_days`
   *  back from now, as a restart's short scan asks. */
  since?: number | null;
  onMessage: (msg: CanonicalMessage) => Promise<boolean>;
  /** A mailbox/folder read succeeded, including an empty result. Called before
   * message or attachment hydration, so access can be confirmed during a long
   * backfill. Token exchange and profile reads alone are not this evidence. */
  onAccessVerified?: () => void;
  /** 2026-12-01 — what the mailbox already holds of what a listing named. D-413 slice 2: a copy held whole is not
   *  read again at all (its later changes come through the provider's change history, whose position a first read
   *  takes before it lists); only what is missing, or a copy missing its attachments, is read in full. Without it,
   *  every listed message is read in full, as before. */
  storedMessages?: MailStoredMessages;
  /** D-413 slice 2 — how far the read has come, after its listing and after each message it reads. */
  onProgress?: (progress: InitialScanProgress) => void;
}

/** D-413 slice 2 — a first read's progress: how many messages its listing named, how many of those the mailbox did
 *  not hold (what it reads), how many of those it has read, and the date of the last one read (it reads newest
 *  first, so how far back it has come). `per_minute` is the pace it reads at, when the provider sets one. */
export interface InitialScanProgress {
  readonly listed: number;
  readonly missing: number;
  readonly read: number;
  readonly through: number | null;
  readonly per_minute?: number;
}

/** D-413 — the `source_id`s of the copies the mailbox holds that were received in `[from, to)` (unix-ms), newest
 *  first; with `folder`, only the rows whose `folder` hot field is that. Supplied by the collection, which owns the
 *  rows. */
export type MailStoredIds = (from: number, to: number, folder?: string) => Promise<readonly string[]>;

/** 2026-12-20 — the `source_id`s of the copies the mailbox holds whose `labels` hot field names `label`, newest first.
 *  Supplied by the collection, which owns the rows. */
export type MailStoredLabelled = (label: string) => Promise<readonly string[]>;

/** 2026-12-01 — what continuous sync may know of the mailbox. Gmail's recovery, when its history position has aged
 *  out, lists the window again and compares it with what the mailbox holds (D-413 slice 1). */
export interface ProviderSyncOptions {
  storedMessages?: MailStoredMessages;
  /** D-413 — the stored copies of a date range: one a recovery's listing missed was deleted or moved meanwhile, or
   *  its date differs from the provider's, and is checked on its own. */
  storedIds?: MailStoredIds;
  /** 2026-12-20 — the copies held under a label: Gmail's once-only look for the copies an earlier read kept in its
   *  Trash, from before Trash counted as deleted on every read (D-348 §8.8, 4e). */
  storedLabelled?: MailStoredLabelled;
  /** D-413 — the earliest date (unix-ms) the mailbox lists: its window, never before its start date (D-403's
   *  `sync_from`), to the millisecond. A recovery lists nothing older: a copy from before the start is not stored
   *  again, so listing it would read it in full at every recovery for nothing. Absent ⇒ the provider's configured
   *  `backfill_days` back from now. D-413 slice 3: `null` for a mailbox of all mail, listed with no lower date. */
  listingStart?: () => number | null;
}

// ════════════════════════════════════════════════════════════════
// Per-attempt sync outcomes
//
// `ProviderHealth.last_successful_sync_at` cannot answer "is this mailbox
// working right now" for two reasons, both discovered the hard way:
//
//   1. It is a LIFETIME clock, and non-inbound work advances it — a successful
//      send bumps it, so does sent-reconciliation. A mailbox that can send but
//      cannot read reads as freshly synced.
//   2. It only ever moves FORWARD. Providers swallow their own tick failures
//      (`markError`), so a token revoked after startup leaves the clock frozen
//      at its last success with nothing to distinguish that from a quiet
//      mailbox — and a successful but EMPTY poll leaves it frozen too.
//
// So providers report each ATTEMPT: what phase it was, whether it succeeded,
// and — when it failed — whether the credential or the provider was at fault.
// Only the provider can make that call: it knows an IMAP `EAUTH` from a socket
// reset, and a token-endpoint 400 (`invalid_grant`) from an API 400 (bad
// request). Handing the raw error upward and classifying it there is how the
// first cut of this got IMAP wrong.
// ════════════════════════════════════════════════════════════════

/** Which lifecycle attempt an outcome describes. `poll` covers one delta /
 *  history tick (Gmail / Graph) or one IDLE-driven fetch batch (IMAP);
 *  `reconnect` is IMAP's backoff loop re-establishing a dropped connection. */
export type MailSyncPhase = 'initial_scan' | 'poll' | 'reconnect';

/** Why an attempt failed, in the only two categories that change what the USER
 *  must do: re-consent (`auth`) versus wait (`transient`). Anything finer is
 *  detail for the log, not for a state the UI renders. */
export type MailSyncFailureKind = 'auth' | 'transient';

export interface MailSyncOutcome {
  phase: MailSyncPhase;
  /** True for a completed attempt — INCLUDING one that found nothing. An empty
   *  successful poll is the single most common healthy outcome and the whole
   *  reason this is reported separately from message delivery. */
  ok: boolean;
  /** Set iff `ok === false`. */
  failure?: MailSyncFailureKind;
  at: number;
}

export type MailSyncOutcomeListener = (outcome: MailSyncOutcome) => void;

/** Google / Graph API error `reason` values that genuinely mean "the credential
 *  or its consent is insufficient". Everything ELSE at 403 — and Gmail sends a
 *  lot at 403 — is quota.
 *
 *  🔑 403 is NOT an auth status on these APIs. Gmail returns 403 for
 *  `rateLimitExceeded` / `userRateLimitExceeded` / `quotaExceeded`, all of which
 *  want backoff, not re-consent
 *  (developers.google.com/workspace/gmail/api/guides/handle-errors). Mapping 403
 *  → auth wholesale trains users to re-authorize a perfectly good account every
 *  time they hit a rate limit. */
const API_AUTH_REASONS: readonly string[] = [
  'insufficientPermissions',
  'insufficientScope',
  'forbidden',
  'authError',
  'unauthorized',
];

/** Classify an API READ failure.
 *
 *  401 is unambiguous: the credential was rejected. 403 needs the body's
 *  `reason`, and absent a recognizable auth reason it is treated as
 *  `transient` — the deliberately CONSERVATIVE direction. Misreading a real auth
 *  failure as transient costs a slower diagnosis; misreading quota as auth sends
 *  the user to re-consent for nothing and teaches them the prompt is noise.
 *
 *  ⚠ Deliberately NOT used for token-endpoint failures — see
 *  {@link classifyOAuthFailure}, where 400 means something entirely different. */
export const classifyMailApiStatus = (
  status: number,
  body?: string,
): MailSyncFailureKind => {
  if (status === 401) return 'auth';
  if (status !== 403) return 'transient';
  if (body === undefined) return 'transient';
  return API_AUTH_REASONS.some((reason) => body.includes(reason)) ? 'auth' : 'transient';
};

/** Classify a token exchange / refresh failure.
 *
 *  ⛔ **The STATUS alone cannot decide this, because RFC 6749 § 5.2 returns 400
 *  for five different errors and only ONE of them is the user's problem:**
 *
 *    `invalid_grant`          → the grant is gone (revoked, expired, or the
 *                               7-day Testing-mode expiry). RE-CONSENT. This is
 *                               the single most common death of a long-lived
 *                               mailbox, and it arrives as HTTP 400.
 *    `invalid_client`         → our client id/secret is wrong.
 *    `invalid_scope`          → we asked for a scope the app cannot have.
 *    `unsupported_grant_type` /
 *    `invalid_request`        → our request is malformed.
 *
 *  The last four are OUR misconfiguration. Re-authorizing fixes none of them, so
 *  they report `transient` ("not working") rather than sending the owner through
 *  a consent screen that cannot help.
 *
 *  429 / 5xx are transient regardless of reason: the credential is fine, the
 *  endpoint is busy or broken. A 401 with no parsed reason is auth — that is the
 *  canonical rejected-credential status and `missing_refresh_token` uses it. */
export const classifyOAuthFailure = (
  status: number,
  oauthError?: string,
): MailSyncFailureKind => {
  if (status === 429 || status >= 500) return 'transient';
  if (oauthError === 'invalid_grant') return 'auth';
  // A reason we recognize as NOT invalid_grant is our own config problem.
  if (oauthError !== undefined) return 'transient';
  // No parseable reason — fall back to the status. 401 is a rejected credential;
  // a bare 400 could be either, so stay conservative.
  return status === 401 ? 'auth' : 'transient';
};

export interface MailSyncOutcomeReporter {
  /** Register a listener; returns its unsubscribe. */
  subscribe(listener: MailSyncOutcomeListener): () => void;
  /** Record the classified cause of a failure the provider is about to SWALLOW
   *  (the `getWithRetry`-returns-null shape). Consumed by the enclosing
   *  {@link run}, which is what turns a silent early-return into a reported
   *  failure instead of a reported success. */
  noteFailure(kind: MailSyncFailureKind): void;
  /** Emit one outcome directly, for an attempt that is not shaped like a wrapped
   *  call — IMAP's self-re-entering reconnect loop, which reports from inside its
   *  own catch. Prefer {@link run} whenever there is a function to wrap. */
  report(phase: MailSyncPhase, ok: boolean, failure?: MailSyncFailureKind): void;
  /** Run one attempt, emitting EXACTLY one outcome. Rethrows whatever `fn`
   *  throws, so existing control flow is untouched — this observes, it does not
   *  intercept. A throw is classified by the reporter's `classifyError`; a
   *  clean return with a noted swallow is that swallow; a clean return with
   *  nothing noted is a success. */
  run<T>(phase: MailSyncPhase, fn: () => Promise<T>): Promise<T>;
}

/** One attempt's mutable note slot, scoped by `AsyncLocalStorage`. */
interface AttemptScope { noted?: MailSyncFailureKind }

/** ⛔ `AsyncLocalStorage`, NOT a module-level "current attempt".
 *
 *  Production provider pollers are now serial, but outcome isolation must not
 *  depend on that scheduling detail: injected schedulers, a resync edge, or a
 *  direct provider call can still overlap attempts. With one shared `noted`
 *  variable, tick A can hit a 403 and set it while tick B finishes clean and
 *  CONSUMES A's note (reporting B as failed); A then finds the slot cleared and
 *  reports itself HEALTHY. The attempt that actually failed would claim
 *  success, which is the exact false-healthy this substrate exists to remove.
 *
 *  ALS scopes correctly across every `await` inside an attempt, so a note lands
 *  on the attempt that made it. Same reasoning, same mechanism as
 *  `cacheProbeStore` in `commit-gateway-wiring.ts`. */
const attemptStore = new AsyncLocalStorage<AttemptScope>();

export const createMailSyncOutcomeReporter = (deps: {
  now: () => number;
  /** Provider-specific: only the provider can tell its own auth error from a
   *  transport one. */
  classifyError: (err: unknown) => MailSyncFailureKind;
}): MailSyncOutcomeReporter => {
  const listeners = new Set<MailSyncOutcomeListener>();

  const emit = (phase: MailSyncPhase, ok: boolean, failure?: MailSyncFailureKind): void => {
    const outcome: MailSyncOutcome = {
      phase,
      ok,
      ...(failure !== undefined ? { failure } : {}),
      at: deps.now(),
    };
    for (const listener of listeners) {
      // A listener is the collection's durable reporting sink. It must never be
      // able to break the sync it is describing.
      try { listener(outcome); } catch { /* swallow */ }
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    noteFailure(kind) {
      const scope = attemptStore.getStore();
      // Outside any attempt (a send, a reconciliation lookup) there is nothing to
      // attribute this to — the caller's own error handling owns it.
      if (scope === undefined) return;
      // An `auth` note outranks a `transient` one within a single attempt: a
      // tick that hit both a 429 and a 401 needs the re-consent surfaced, and
      // the 401 is the one the user can act on.
      if (scope.noted === 'auth') return;
      scope.noted = kind;
    },
    report(phase, ok, failure) {
      emit(phase, ok, failure);
    },
    async run(phase, fn) {
      const scope: AttemptScope = {};
      return attemptStore.run(scope, async () => {
        try {
          const result = await fn();
          if (scope.noted !== undefined) emit(phase, false, scope.noted);
          else emit(phase, true);
          return result;
        } catch (err) {
          emit(phase, false, scope.noted ?? deps.classifyError(err));
          throw err;
        }
      });
    },
  };
};

/** Trusted server checks at the provider's delivery handoff. */
export interface MailDispatchBoundary {
  revalidate?(): Promise<void>;
  assertActive(): void;
  /** `MailSendInput.withhold`: a refusal's words that repeat it are neither logged nor passed on (`withoutWithheld`). It
   *  travels here and not in the message, because a send-only account keeps the message (`smtp-provider.ts`). */
  withhold?: string;
}

export const isOutlookMoveFolderId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_+=/\-]{1,2048}$/u.test(value);

/** D-413 — see `MailProvider.openMessageReader`. */
export interface MailMessageReader {
  /** As `MailProvider.fetchMessage`: `null` when the provider no longer has the message; a read that failed throws. */
  fetchMessage(source_id: string): Promise<CanonicalMessage | null>;
  /** Ends what it kept (IMAP: signs out). A read after it throws. */
  close(): Promise<void>;
}

export interface MailProvider {
  readonly kind: MailProviderKind;
  readonly slug: string;

  /** D-127 P1.1 — true iff this provider instance is configured to
   *  send. For gmail-api / graph: OAuth grant includes the Send
   *  scope. For imap: enrollment supplied an SMTP block. Read by
   *  `MailCollection` and surfaced on the instance row so the
   *  picker filters senders correctly. */
  readonly sendCapable: boolean;

  /** D-127 P1.6 — canonical address of the mail account behind this
   *  provider instance. Drives the rpc-layer sender ≠ `to` guard
   *  (spec § A.8). For OAuth providers this populates from the
   *  granted profile (gmail's `emailAddress`, graph's
   *  `userPrincipalName`) — set via `config.account_email` until
   *  P4.x wires the post-OAuth profile fetch. For IMAP it derives
   *  from the SMTP block's `from` field, defaulting to the IMAP
   *  username. Empty string is allowed when the address is not yet
   *  known (pre-P4.x); the rpc layer skips the self-loop guard in
   *  that case rather than rejecting every send. */
  readonly accountEmail: string;
  /** The provider-verified ID for its well-known Inbox. With lookup disabled,
   * only a verified ID cached by this provider instance may be returned. */
  inboxFolderId?(allowLookup: boolean): Promise<string | undefined>;

  /** Bring the provider online. Throws `COLLECTION_SOURCE_UNREACHABLE`-
   *  shaped errors when the source is unreachable so
   *  `MailCollection` can stamp the right collection state. */
  connect(): Promise<void>;
  /** True when this provider persists a cursor that brings in, after a
   *  restart, what arrived while the server was down. A restart then re-lists
   *  only the days since the mailbox last synced, not its whole backfill window.
   *  Gmail's history and Graph's delta replay everything (moves and deletions
   *  too) and list the window again by themselves when the cursor has expired.
   *  IMAP's is a UID cursor per folder, true only once every folder has one its
   *  UIDVALIDITY still matches: its catch-up fetches what was added, moved-in
   *  mail included, and one read of every message's flags brings in the flags
   *  changed and the messages deleted meanwhile (`MailFolderSnapshot`). */
  readonly resumesFromCursor?: boolean;
  /** D-413 slice 2 — true when this provider's live sync may run beside its first read: its change position is
   *  taken before the read's first `onAccessVerified`, and the live loop shares no state the read is still building.
   *  The collection then starts live sync on that first call, so mail keeps arriving during a read that takes a day.
   *  Otherwise live sync starts once the read has ended, as before (D-315: never beside it). Gmail's history is the
   *  first; Graph confirms access inside its delta seeding, and IMAP's catch-up reads what its scan listed. */
  readonly liveBesideFirstRead?: boolean;
  /** D-413 slice 4 — waits until one more whole message may be read in bulk. A mail-facts backfill's read again is paced
   *  as a first read is (§3.5): Gmail's costs 60 of the 4,000 units a minute its first read keeps to, one budget for
   *  the two. A provider that names no budget leaves it out (Graph and IMAP: their own limits). */
  paceRead?(signal?: AbortSignal): Promise<void>;

  /** Fetch the last `backfill_days` of messages. `onMessage` runs
   *  per entry; returning `false` aborts the scan. Implementations
   *  should stream so millions of rows don't land in RAM. */
  initialScan(opts: InitialScanOptions): Promise<void>;
  /** Begin continuous sync. Returns a stop function that cancels
   *  timers / closes IDLE connections. */
  startSync(cb: ProviderSyncCallback, opts?: ProviderSyncOptions): Promise<() => Promise<void>>;
  /** Whether a mailbox read folder by folder (IMAP, Outlook) brings in its sent mail. Absent for Gmail's, which always
   *  does, for one that only sends, and until an IMAP mailbox has connected. */
  readonly sentMail?: import('@recued/contracts').MailSentState | undefined;
  /** D-423 — read what is new now, for a provider read on a clock; nothing while a read runs. Absent where the mailbox says
   *  at once that an email came (IMAP). */
  lookNow?(): void;
  /** Release connections + timers. Called from
   *  `MailCollection.close()` on drain. Idempotent. */
  close(): Promise<void>;
  health(): ProviderHealth;

  /** Subscribe to per-attempt sync outcomes; returns the unsubscribe.
   *
   *  Optional so existing fakes and out-of-tree providers keep compiling. When a
   *  provider does NOT implement it, the collection falls back to reporting only
   *  the start-attempt outcome — honest, just coarser. See {@link MailSyncOutcome}
   *  for why `health()` cannot substitute for this. */
  onSyncOutcome?(listener: MailSyncOutcomeListener): () => void;

  /** D-127 P1.1 — outbound send. Optional. Implementations set
   *  `sendCapable: true` and provide this method together; both
   *  fields move in lockstep. Sent messages also land in the
   *  provider's Sent folder (passive — Gmail / Graph file
   *  automatically; IMAP+SMTP IMAP-APPENDs after submission per
   *  P1.5). Throws `MAIL_SEND_*` typed errors on failure. */
  send?(msg: OutgoingMessage, boundary?: MailDispatchBoundary): Promise<SentMessageMeta>;

  /** Send-only local history. This is never provider Sent-source proof. */
  localSent?: {
    replay(onMessage: (message: CanonicalMessage) => Promise<void>): Promise<void>;
    acknowledge(sourceId: string): Promise<void>;
  };

  /** D-264 — park a message in the mailbox's own Drafts folder.
   *
   *  Optional, and in LOCKSTEP with `draftCapable` exactly as `send` is with
   *  `sendCapable`: a provider sets the flag true only when it implements this.
   *
   *  ⚠ **NOT idempotent across calls.** Every call creates a draft. `prior`
   *  carries the `source_id` a previous export returned so the provider can
   *  supersede it where the API allows (Graph `PATCH`, Gmail `drafts.update`)
   *  rather than leaving the owner two copies. IMAP has no update verb — it
   *  appends a replacement and can only remove the old one if the client also
   *  carries the D-239 delete verb, so it reports `replaced: false` plus a
   *  warning rather than pretending. The caller must read `replaced`, never
   *  assume it.
   *
   *  Throws `MAIL_DRAFT_*` typed errors on failure. */
  saveDraft?(msg: OutgoingMessage, prior?: { source_id: string }): Promise<SavedDraftMeta>;

  /** D-200 — server-internal source-truth lookup for an already-fenced send.
   * Providers must inspect their Sent source and pass candidates through the
   * shared exactness gate. `not_found` is never failure/resend authority. */
  lookupSentByReconciliationId?(
    query: MailSentReconciliationQuery,
  ): Promise<MailSentReconciliationResult>;

  /** D-318 step 2 — proof (a) for the email chat door: the Sent messages that
   *  carry one RFC Message-ID, looked up at the provider (Gmail's `SENT` label,
   *  the IMAP Sent folder, Graph's `sentitems`), never synced. At most
   *  `MAIL_SENT_BY_MESSAGE_ID_MAX_MATCHES`. */
  lookupSentByMessageId?(query: MailSentByMessageIdQuery): Promise<MailSentByMessageIdResult>;

  /** D-318 — the Sent messages that REPLY to one Message-ID (`In-Reply-To`),
   *  looked up at the provider as `lookupSentByMessageId` is: has the chat
   *  mailbox already answered this request? A restored server, or a second
   *  copy, remembers none of the answers sent since; the Sent folder does. At
   *  most `MAIL_SENT_REPLIES_MAX_MATCHES`. */
  lookupSentReplies?(query: MailSentRepliesQuery): Promise<MailSentRepliesResult>;

  /** D-315 §4.4 — one message read again from the provider, whole: its HTML,
   *  headers and sender name, which the stored row does not keep. A template's
   *  preview and a backfill read mail that already arrived through it.
   *  `null` when the provider no longer has that message (moved or deleted).
   *  Its `attachments` are listed, not materialized. Optional: a provider
   *  without it leaves those readers to the stored copy. */
  fetchMessage?(source_id: string, options?: { includeReplyParent?: boolean }): Promise<CanonicalMessage | null>;

  /** D-413 — many messages read again as `fetchMessage` reads one, through what the provider can keep between them, for
   *  a job that reads years of stored mail (a mail-facts backfill). IMAP keeps ONE dedicated connection where
   *  `fetchMessage` opens one per message: a backfill signs in once, not once per email. The caller closes it.
   *  Optional: without it, the caller reads with `fetchMessage`. */
  openMessageReader?(): MailMessageReader;

  // ── D-239 write-back: mutating a message that already exists ──────
  //
  // Every method here is VERIFIED-THEN-REFLECTED (D-117 decision 3, held
  // verbatim for mail): return the message's complete post-mutation state
  // on provider success, or THROW `MailAdapterError`. There is no third
  // state. Timeouts / 5xx / malformed responses surface as `io_error`,
  // explicitly marked "outcome unknown — may have succeeded", and the
  // collection never writes the warehouse on that code.
  //
  // Optional as a group, gated by `mutationCapable`, for the same reason
  // `send` is optional: a grant may cover reading and not writing (Gmail
  // without `gmail.modify`, Graph without `Mail.ReadWrite`), and an
  // out-of-tree adapter should keep compiling. `mutationCapable` and these
  // four move in LOCKSTEP — a provider sets the flag true only when it
  // implements all four, and the dispatcher's capability gate reads the
  // flag rather than probing for methods.

  /** True iff this provider instance is configured to mutate message
   *  state. IMAP: the mailbox opened read-write and the client exposes the
   *  flag/move verbs. Gmail: the OAuth grant includes `gmail.modify`.
   *  Graph: the granted scopes include `Mail.ReadWrite`. Read by
   *  `MailCollection` and surfaced on the instance row so the dispatcher
   *  refuses with a legible capability error instead of a 500. */
  readonly mutationCapable: boolean;

  /** D-264 — true iff this provider instance can park a NEW message in the
   *  mailbox's Drafts folder. Distinct from both neighbours, and the
   *  distinction is not cosmetic:
   *
   *    - vs `sendCapable` — the grants are independent. Gmail may hold
   *      `gmail.send` without `gmail.modify`, Graph `Mail.Send` without
   *      `Mail.ReadWrite`, and IMAP-without-SMTP can APPEND all day. Neither
   *      flag implies the other in either direction.
   *    - vs `mutationCapable` — same SCOPE for gmail/graph, different PROBE
   *      for IMAP. D-239's flag means the client exposes the flag/move/delete
   *      quartet; drafting needs `list` + `append`, which is a different pair.
   *      They coincide on today's real clients and would diverge the moment
   *      either group changed, so they are two fields rather than one alias.
   *
   *  ⚠ Optional, and `undefined` means NOT capable. An out-of-tree adapter
   *  that predates this field keeps compiling and advertises nothing it
   *  cannot do — the same fail-closed direction the four write verbs take. */
  readonly draftCapable?: boolean;

  /** Set or clear the read/seen state. */
  markMessage?(args: {
    source_id: string;
    read: boolean;
  }): Promise<MailMutationResult>;

  /** Set or clear the flagged/starred state. */
  flagMessage?(args: {
    source_id: string;
    flagged: boolean;
  }): Promise<MailMutationResult>;

  /** Whether changing Inbox membership preserves identity and keeps the
   *  message within this enrollment's sync scope. */
  canChangeInbox?(labels: readonly string[], inInbox: boolean): boolean;

  /** Existing custom labels in the enrolled Gmail mailbox. */
  listUserLabels?(): Promise<import('@recued/contracts').MailUserLabel[]>;

  /** Outlook filing destinations, read from the same mailbox as the message. */
  readMovePlacement?(sourceId: string): Promise<{ source_id: string; folder_id: string; rfc_message_id?: string } | null>;
  listMoveFolders?(parentId?: string): Promise<import('@recued/contracts').MailMoveFolder[]>;
  getMoveFolder?(id: string): Promise<import('@recued/contracts').MailMoveFolder | null>;

  /** Relocate the message. The returned `source_id` may DIFFER from the
   *  one passed in — IMAP re-keys on COPY+EXPUNGE and Graph mints a new
   *  resource id on move; only Gmail keeps the id stable across a label
   *  change. Callers must key off the returned id, never the input.
   *
   *  Resolves `null` when the move is CONFIRMED but the provider cannot
   *  name the message's new identity (IMAP without UIDPLUS) — see
   *  {@link MailMoveOutcome}. That is a success, not a failure. */
  moveMessage?(args: {
    source_id: string;
    destination: MailMoveDestination;
  }): Promise<MailMoveOutcome>;

  /** Remove the message at the provider. Trash / soft-delete where the
   *  provider offers it (Gmail `messages/trash`, IMAP `\Deleted` +
   *  EXPUNGE into the server's trash behaviour, Graph `DELETE` which
   *  files to Deleted Items) — this is the provider's own delete gesture,
   *  not a hard purge Recued invents.
   *
   *  Returns nothing: there is no post-mutation STATE to reflect, only
   *  the absence. Resolving IS the verification; a throw leaves the
   *  warehouse row in place. */
  deleteMessage?(args: { source_id: string }): Promise<void>;
}

/** D-172 P2 (Attachments-v2) — a single resolved outbound attachment.
 *  `MailCollection.send` resolves each `data.file` ref through the
 *  Gateway-gated `file.read` (the one audited byte-egress path, I-4)
 *  BEFORE handing the message to `provider.send`, so providers never
 *  touch the warehouse — they receive bytes already-decoded.
 *
 *  `bytes_b64` is the plaintext (post-decryption) file content,
 *  base64-encoded. base64 is the native shape Gmail (`raw` RFC822
 *  body part) and Graph (`contentBytes`) want; the IMAP/nodemailer
 *  path decodes it to a Buffer. Carrying one canonical encoding all
 *  three providers render from keeps the resolve layer provider-
 *  agnostic. */
export interface OutgoingAttachment {
  /** Sanitized display filename (visitor/sender-supplied at ingest).
   *  Used verbatim as the MIME `Content-Disposition: attachment;
   *  filename=` / Graph `name` / nodemailer `filename`. */
  filename: string;
  /** Server-detected MIME type (magic bytes, not the reported value)
   *  from the `data.file` record. Drives the part's `Content-Type`. */
  mime_type: string;
  /** Plaintext file bytes, base64-encoded (RFC 4648 standard, not
   *  base64url). */
  bytes_b64: string;
  /** Decoded byte length — the over-size cap check reads this without
   *  re-decoding. */
  size_bytes: number;
}

/** D-127 P1.1 — outbound message shape passed to `MailProvider.send`.
 *  At least one of `to` / `cc` / `bcc` must be non-empty (provider-
 *  level guard). Body content is plaintext + optional HTML.
 *
 *  D-172 P2 — `attachments` carries already-resolved file bytes (refs
 *  resolved to `OutgoingAttachment[]` at `MailCollection.send`). When
 *  omitted / empty, providers compose the same text-or-multipart/
 *  alternative body they always have. */
export interface OutgoingMessage {
  /** Primary recipients. Each entry is an RFC 5322 mailbox
   *  ("alice@example.com" or "Alice Example <alice@example.com>"). */
  to: string[];
  /** Carbon-copy recipients. Empty array elided when the provider
   *  doesn't accept empty `cc`. */
  cc?: string[];
  /** Blind carbon-copy recipients. Provider-side handling — Gmail /
   *  Graph honor it server-side; SMTP submission lists them in the
   *  envelope but not headers. */
  bcc?: string[];
  /** Subject line. Empty string allowed (some providers normalize
   *  to "(no subject)"). */
  subject: string;
  /** Plaintext body. Always present — providers fall back to
   *  text/plain MIME part when no HTML is supplied. */
  body_text: string;
  /** Optional HTML body. When set, providers compose a
   *  multipart/alternative MIME container with both text and HTML
   *  parts so recipient clients pick the best rendering. */
  body_html?: string;
  /** RFC 5322 In-Reply-To header. Populates thread continuity in
   *  the recipient's mail client + the provider's own thread index. */
  in_reply_to?: string;
  /** RFC 5322 References header — full ancestry chain (parent
   *  Message-Ids of every prior message in the thread). Adapters
   *  derive from `in_reply_to` when not supplied. */
  references?: string[];
  /** Reply-To header. Defaults to the sender's own address when
   *  omitted; supply explicitly when a different reply route is
   *  desired. */
  reply_to?: string;
  /** Compact caller-pinned identity carried as
   * X-Recued-Reconciliation-ID across every provider. */
  reconciliation_id?: string;
  /** D-318 step 5 — the provider's thread to send into. Gmail files a reply
   *  sent without its `threadId` in a new thread of the SENDING mailbox, so the
   *  sender's view of the conversation splits; with it, the reply joins the
   *  thread (In-Reply-To / References and a matching subject are still
   *  required). Graph and IMAP thread by those headers alone and ignore it. */
  thread_id?: string;
  /** D-318 step 5 — an automatic reply, as Recued's chat answers are: marked so
   *  auto-responders stay quiet (`MAIL_AUTOMATIC_REPLY_HEADERS`). */
  automatic?: boolean;
  /** D-172 P2 — resolved file attachments. Each carries decoded
   *  bytes (base64) + filename + mime so the provider renders a
   *  native attachment part (Gmail multipart/mixed; Graph
   *  fileAttachment; IMAP nodemailer attachment). Empty / absent =>
   *  no attachments. The send layer (`MailCollection.send`) has
   *  already resolved the `data.file` refs through the Gateway-gated
   *  `file.read` — providers never reach the warehouse. */
  attachments?: OutgoingAttachment[];
}

/** D-318 step 5 — what marks a message as an automatic reply: RFC 3834's
 *  `Auto-Submitted`, which well-behaved auto-responders honour, and Exchange's
 *  `X-Auto-Response-Suppress`, which Exchange and Outlook honour. Not
 *  `Precedence: bulk`: that can move a message to a bulk or Promotions tab, and
 *  an answer must land in the inbox.
 *
 *  ⚠ Graph documents a custom header on a message it creates as one named
 *  `x-`, so a Graph send carries the second alone (`buildGraphMessage`).
 *
 *  ⛔ `OOF, AutoReply`, NOT `All`: those two are the auto-responders that could
 *  loop with an answer. `All` also suppresses delivery and non-delivery
 *  reports, so an answer refused on the way vanished without a bounce: the
 *  first Outlook answer never reached Gmail, and nothing said so (live,
 *  2026-10-15). */
export const MAIL_AUTOMATIC_REPLY_HEADERS: ReadonlyArray<readonly [name: string, value: string]> = [
  ['Auto-Submitted', 'auto-replied'],
  ['X-Auto-Response-Suppress', 'OOF, AutoReply'],
];

/** D-127 P1.1 — successful-send return shape from
 *  `MailProvider.send`. Carries the provider-side identifier the
 *  warehouse will eventually index when the next inbound delta
 *  picks the Sent record up. `_id` (canonical record id) lands on
 *  the rpc layer's response, not here — providers don't see the
 *  warehouse's record-id derivation. */
/** D-264 — what a provider returns after parking a draft in the mailbox.
 *
 *  Deliberately NOT `SentMessageMeta`: a draft has no `sent_at`, may have no
 *  stable RFC 5322 Message-Id yet, and carries one fact a sent message cannot
 *  (whether it superseded an earlier copy). Reusing the sent shape would have
 *  forced a lie in at least one field. */
export interface SavedDraftMeta {
  /** Provider-side identifier for the draft. Gmail: the draft id (NOT the
   *  message id — `drafts.update` keys on this). Graph: the message resource
   *  id. IMAP: the APPENDed UID rendered as a string, or the generated
   *  Message-Id when the server returned no UID. */
  source_id: string;
  /** Unix-ms timestamp the provider accepted the draft. */
  saved_at: number;
  /** True iff a `prior` draft was actually superseded. ⛔ `false` with a
   *  `prior` supplied means the old copy is STILL THERE — the owner has two.
   *  Never infer this from the presence of `prior`. */
  replaced: boolean;
  /** Non-fatal problems, same shape and purpose as `SentMessageMeta.warnings`:
   *  the draft was saved, and something else did not go to plan. */
  warnings?: Array<{ code: string; message: string }>;
}

export interface SentMessageMeta {
  /** An acknowledged SMTP-only submission to retain in local history. */
  local_copy?: CanonicalMessage;
  /** Provider-side identifier — Gmail message id, Graph id, or
   *  RFC 5322 Message-Id header for SMTP submission. The
   *  warehouse hashes this into `record_id` when ingesting the
   *  Sent record on the next delta. */
  source_id: string;
  /** RFC 5322 Message-Id header value. Equal to `source_id` for
   *  Gmail (server-side identifier doubles as Message-Id) and
   *  SMTP (we generate it client-side); for Graph it's a separate
   *  header that needs an extra fetch — graph-provider populates
   *  via the synchronous-send + drafts chain (P1.4 § implementation
   *  note). */
  message_id: string;
  /** Unix-ms send timestamp. */
  sent_at: number;
  /** Thread identifier when the provider exposes one — Gmail's
   *  `threadId`, Graph's `conversationId`. Empty for SMTP. */
  thread_id?: string;
  /** D-127 P1.5 — non-fatal warnings the provider hit during the
   *  send. Surfaced on the audit row by P1.7 so users can see
   *  side-effects that didn't roll the SMTP submission back. The
   *  IMAP provider populates this with `MAIL_SEND_APPEND_FAILED`
   *  when SMTP submission succeeds but the IMAP APPEND to the
   *  user's Sent folder fails — the recipient still got the email,
   *  but the local Sent folder is one record off until the next
   *  reconcile. */
  warnings?: Array<{ code: string; message: string }>;
}

/** D-127 P1.1/1.2 — type-narrowing assertion. Throws
 *  `MAIL_SEND_NOT_CAPABLE` `IngredientError` when the provider
 *  isn't configured to send; otherwise narrows the type so callers
 *  can invoke `provider.send(...)` without a bang or optional-chain.
 *
 *  Pattern: callers gate the dispatch site once via this helper
 *  and then call `provider.send` freely inside the narrowed scope.
 *  The lockstep guard (sendCapable: true + send: undefined) hits
 *  the same code path — defensive against a buggy provider that
 *  flips the flag without wiring the method.  */
export function assertSendCapable(
  provider: MailProvider,
): asserts provider is MailProvider & {
  readonly sendCapable: true;
  send: (msg: OutgoingMessage, boundary?: MailDispatchBoundary) => Promise<SentMessageMeta>;
} {
  if (!provider.sendCapable || typeof provider.send !== 'function') {
    throw new IngredientError(
      'MAIL_SEND_NOT_CAPABLE',
      `Mail account ${provider.kind}/${provider.slug} is not configured to send. Re-enroll with sending enabled, or pick a different mail account.`,
      { kind: provider.kind, slug: provider.slug },
    );
  }
}
