import { isDeliveryReportHeader, parseDeliveryReport } from './delivery-report.js';
/** Phase D (D-106) — Gmail REST provider (Commit 14).
 *
 *  Implements `MailProvider` against the Gmail REST API v1 directly —
 *  no `googleapis` SDK per the spec's dep-bloat rejection. OAuth via
 *  refresh tokens in `account.gmail.{slug}.*`; incremental sync uses
 *  the `history` endpoint with a persisted `historyId` watermark.
 *
 *  Endpoints used:
 *    POST https://oauth2.googleapis.com/token       — via oauth.ts
 *    GET  /gmail/v1/users/me/profile                — first historyId
 *    GET  /gmail/v1/users/me/messages?q=newer_than  — list (paginated)
 *    GET  /gmail/v1/users/me/messages/{id}?format=raw — fetch RFC822
 *    GET  /gmail/v1/users/me/history?startHistoryId — incremental
 *    POST /gmail/v1/users/me/messages/send          — outbound (D-127 P1.3)
 *
 *  `format=raw` returns the base64url-encoded RFC-822 source — we
 *  decode then hand off to `mailparser.simpleParser` for full
 *  canonicalization. Keeps the canonicalizer consistent with IMAP.
 *
 *  Label mapping:
 *    - `folder_or_label` = first match from priority
 *      (INBOX > IMPORTANT > STARRED > SENT > DRAFT) or first label.
 *    - `labels[]` = full list.
 *    - Gmail "trash" is a labelAdded=TRASH event → we treat it as
 *      `deleted` (the message survives 30 days server-side, but from
 *      the warehouse's point of view it's gone).
 *
 *  Push subscriptions (Cloud Pub/Sub `watch`) require a public HTTPS
 *  endpoint — not used in Phase D (polling suffices for personal
 *  mailboxes; push follows in post-packaging work).
 *
 *  D-127 P1.3 — outbound send. Provider opts in by setting
 *  `config.granted_scopes` to the list returned at OAuth completion;
 *  `sendCapable` flips true iff the list contains `gmail.send`.
 *  Managed accounts use explicit owner write switches instead; the vendor
 *  checks permission on each operation, and unknown grants stay unknown.
 *  `send` constructs an RFC 5322 message (text/plain or
 *  multipart/alternative when body_html is supplied), base64url-
 *  encodes it as the `raw` field, and POSTs to
 *  `users/me/messages/send`. A message with files goes to the upload
 *  address instead, as itself (`message/rfc822`), up to Gmail's 35 MiB
 *  (2026-11-17). Sent messages land in the INBOX/SENT
 *  label automatically — the next inbound `history` tick picks
 *  them up via the existing ingest path. Status mapping:
 *  401 / 403 → MAIL_SEND_AUTH_FAILED, 413 → MAIL_SEND_MESSAGE_REFUSED,
 *  4xx → MAIL_SEND_RECIPIENT_INVALID, 5xx → MAIL_SEND_NETWORK_FAILED.
 */

import { randomUUID } from 'node:crypto';
import type { Transform } from 'node:stream';
import { parsedReplyAutomation } from './reply-automation.js';
import { simpleParser } from 'mailparser';
import type { AddressObject, ParsedMail } from 'mailparser';
import { Splitter, type SplitterChunk } from '@zone-eu/mailsplit';
import { IngredientError } from '@recued/ingredients';
import {
  GOOGLE_TOKEN_URL,
  isMailReconciliationId,
  MAIL_RECONCILIATION_ID_HEADER,
  MAIL_SENT_BY_MESSAGE_ID_MAX_MATCHES,
  MAIL_SENT_REPLIES_MAX_MATCHES,
  MailAdapterError,
  type MailSentByMessageIdMatch,
  type MailSentByMessageIdQuery,
  type MailSentByMessageIdResult,
  type MailSentRepliesQuery,
  type MailSentRepliesResult,
  type MailSentReplyMatch,
  type MailUserLabel,
} from '@recued/contracts';
import {
  ProviderPaginationGuard,
  readProviderStringContinuation,
} from '../../provider-pagination-guard.js';
import {
  isGmailLabelId,
  mailAttachmentPartFromBytes,
  mailParsedFromName,
  mailParsedHeaderMap,
  mailPartDisposition,
  assertMailSentReconciliationQuery,
  evaluateMailSentReconciliationCandidates,
  MAIL_AUTOMATIC_REPLY_HEADERS,
  mailHeaderEncoded,
  mailHeaderText,
  MAIL_SENT_RECONCILIATION_MAX_SCAN,
  MAIL_SENT_RECONCILIATION_MAX_SOURCE_BYTES,
  mailSentReconciliationAttachmentPartFromBytes,
  mailUploadDeadlineMs,
  classifyMailApiStatus,
  classifyOAuthFailure,
  createMailSyncOutcomeReporter,
  normalizeMailAttachmentMimeType,
  sanitizeMailAttachmentFilename,
  mimeFilenameParameter,
  normalizeRfcMessageId,
  type CanonicalMessage,
  type InitialScanOptions,
  type InboundMailAttachmentPart,
  type MailMessageDirection,
  type MailProvider,
  type MailDispatchBoundary,
  type MailSyncFailureKind,
  type MailSyncOutcomeListener,
  type MailMoveDestination,
  type MailMutationResult,
  type MailSentReconciliationCandidate,
  type MailSentReconciliationQuery,
  type MailSentReconciliationResult,
  type MailStoredMessages,
  type OutgoingMessage,
  type ProviderHealth,
  type ProviderSyncCallback,
  type ProviderSyncEventKind,
  type ProviderSyncOptions,
  type SavedDraftMeta,
  type SentMessageMeta,
} from './provider.js';
import {
  defaultHttpFetcher,
  getAccessToken,
  grantedScopesInclude,
  keyPrefix,
  OAuthError,
  requireProviderConfig,
  type HttpFetcher,
  type OAuthAccountStore,
  type OAuthProviderConfigSource,
} from './oauth.js';
import { oauthAuthorizationHeaders } from './oauth.js';
import { beforeTheSend, unansweredSend } from './unanswered-send.js';
import {
  startDrainingInterval,
  type ProviderPollScheduler,
  type ProviderPollStop,
} from '../draining-interval.js';
import { createRecentErrors } from '../recent-errors.js';
import { CollectionStoppedError, throwIfStopped } from '../stop-signal.js';
import { emailShownText } from '../../shown-text/shown-text.js';
import { withoutWithheld } from './withheld-text.js';

// ────────────────────────────────────────────────────────────────
// Gmail-specific config + constants
// ────────────────────────────────────────────────────────────────

export interface GmailProviderConfig {
  /** Matches the account.gmail.{slug}.* namespace entry. */
  account_slug: string;
  /** Days of backfill on first run. */
  backfill_days: number;
  /** Poll cadence for the history endpoint. Default 30 s per spec. */
  poll_seconds: number;
  /** Whitelist of labels to sync (empty = all). Gmail label ids:
   *  `INBOX`, `SENT`, `IMPORTANT`, user-defined Label_*. */
  label_filter?: string[];
  /** D-127 P1.3 — OAuth scopes the user actually granted at consent
   *  (parsed from the token-exchange `scope` field). Drives
   *  `sendCapable`: outbound is enabled only when this list contains
   *  the Gmail send scope, regardless of what was requested. P4.2
   *  wires the scope persistence end-to-end; until then callers leave
   *  this undefined and the provider stays read-only. */
  granted_scopes?: string[];
  /** D-127 P1.6 — canonical account email surfaced via
   *  `MailProvider.accountEmail`. Captured at OAuth completion from
   *  the gmail `users.getProfile` response (`emailAddress`). P4.2
   *  wires the populate path; until then the provider exposes empty
   *  string and the rpc-layer self-loop guard is a no-op. */
  account_email?: string;
}

export interface CreateGmailProviderOptions {
  slug: string;
  config: () => GmailProviderConfig;
  accountStore: OAuthAccountStore;
  providerConfig: OAuthProviderConfigSource;
  fetcher?: HttpFetcher;
  /** D-322: broker-owned OAuth; no local access token or 401 replay. */
  managedFetcher?: HttpFetcher;
  /** Owner's feature choices for managed accounts; vendor permissions still govern each call. */
  managedSendEnabled?: boolean;
  managedMutationEnabled?: boolean;
  nativeSendEnabled?: boolean;
  nativeMutationEnabled?: boolean;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: unknown) => void;
  /** Test hook — override the poll scheduler so suites don't wait
   *  for real timers. Receives the tick callback; returns a stop
   *  function. Production uses `setInterval`. */
  scheduler?: ProviderPollScheduler;
  /** Test hook — how a read waits after a quota refusal. Production waits on a timer that a stop ends at once
   *  (`waitUnlessStopped`). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** D-127 follow-up (2026-11-17): a message with files goes to Gmail's upload
 *  address, `multipart`: its metadata (`threadId`) in a JSON part, then the
 *  message itself as `message/rfc822`. The metadata address takes `raw` inside
 *  JSON, the message base64 again on top of its files' own base64, and its body
 *  limit is not documented; the upload address's is. */
const GMAIL_UPLOAD_SEND_URL =
  'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart';

/** The largest message the upload address takes, files included: the `maxSize`
 *  Gmail's API discovery document gives `messages.send` (36700160, 35 MiB;
 *  read 2026-11-17). A larger message is refused before it is sent up. */
export const GMAIL_UPLOAD_MESSAGE_MAX_BYTES = 36_700_160;

const LABEL_PRIORITY = ['INBOX', 'IMPORTANT', 'STARRED', 'SENT', 'DRAFT'] as const;
const DELETED_LABEL = 'TRASH';

/** D-127 P1.3 — OAuth scope that toggles outbound send capability.
 *  `sendCapable` flips true iff the user's granted-scope list contains
 *  this exact value. Documented at
 *  https://developers.google.com/identity/protocols/oauth2/scopes#gmail. */
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/** D-239 — OAuth scope that toggles message-state MUTATION. Distinct from
 *  `GMAIL_SEND_SCOPE`: a grant may allow composing new mail while not
 *  allowing the account's existing mail to be altered, and the reverse. */
export const GMAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

/** D-239 — Gmail's system labels for the two state bits the write-back
 *  owns. `UNREAD` is present when the message has NOT been read (so
 *  marking read REMOVES it); `STARRED` is present when flagged (so
 *  flagging ADDS it). */
const GMAIL_UNREAD_LABEL = 'UNREAD';
const GMAIL_STARRED_LABEL = 'STARRED';

/** D-413 slice 1 — a recovery lists and compares instead of reading the history again. Listing costs 5 quota units
 *  for up to 500 ids (`messages.list`), where a labels read costs 20 a message and a full read 60 (Google's quota
 *  page, read 2026-12-01). */
const DAY_MS = 86_400_000;
/** Gmail's spam label. A listing leaves out what Spam and Trash hold, so neither is listed as a label. */
const GMAIL_SPAM_LABEL = 'SPAM';
/** The most ids one listing call returns (the `maxResults` ceiling `messages.list` states). */
export const GMAIL_LIST_PAGE_SIZE = 500;
/** A recovery lists a year at a time, newest first, so what it holds in memory stays one year's ids. */
export const GMAIL_RECOVERY_SPAN_DAYS = 365;
/** How many listed ids a recovery handles between catch-ups on new mail, as a scan's page of 100. */
const GMAIL_RECOVERY_PAGE = 100;
/** A Gmail message id, as only Gmail's own rows carry: one that is not is never checked against Gmail. */
const GMAIL_MESSAGE_ID = /^[0-9a-f]{1,64}$/iu;

/** D-413 slice 2 — a first read lists a month at a time, newest first, then reads in full only what the mailbox does
 *  not hold, at no more than two thirds of a Gmail user's 6,000 units a minute (ruling 4), so new mail and everything
 *  else Recued asks of the mailbox keep the rest. */
export const GMAIL_FIRST_READ_SPAN_DAYS = 30;
export const GMAIL_FIRST_READ_UNITS_PER_MINUTE = 4_000;
/** What Google charges (quota page, read 2026-12-01): a listing call, and a message read in full or raw. */
const GMAIL_LIST_UNITS = 5;
const GMAIL_FULL_READ_UNITS = 60;

/** D-413 slice 2 — spends quota units at most `unitsPerMinute` in any minute: a spend that would pass it waits until
 *  the minute's oldest spends have left it. One pacer per read: it limits that read, not the mailbox's other calls. */
export const createUnitPacer = (opts: {
  readonly unitsPerMinute: number;
  readonly now: () => number;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}): ((units: number, signal?: AbortSignal) => Promise<void>) => {
  const spent: Array<{ at: number; units: number }> = [];
  let total = 0;
  return async (units, signal) => {
    for (;;) {
      const now = opts.now();
      while (spent.length > 0 && now - spent[0]!.at >= 60_000) total -= spent.shift()!.units;
      if (spent.length === 0 || total + units <= opts.unitsPerMinute) break;
      await opts.sleep(Math.max(1, spent[0]!.at + 60_000 - now), signal);
    }
    spent.push({ at: opts.now(), units });
    total += units;
  };
};

/** D-413 slice 3 — all mail is listed a span at a time back this far, then in one listing of everything older. */
export const GMAIL_ALL_MAIL_DATED_DAYS = 730;

/** D-413 — the listings that cover a window, newest first: `spanDays` at a time from a day ahead of now (a message
 *  stamped by a faster clock is still listed) back to its start, each reaching a day into the older one (Gmail does not
 *  say whether its bounds are inclusive; what two listings both name is handled once). All mail (`start` null) is
 *  listed so back `GMAIL_ALL_MAIL_DATED_DAYS`, then once with no lower date: everything older, a day's overlap again.
 *  `from`/`to` bound each listing's dates (`from` null for the last of all mail). */
export const gmailWindowListings = (
  start: number | null,
  now: number,
  spanDays: number,
): Array<{ q: string; from: number | null; to: number }> => {
  const floor = start ?? now - GMAIL_ALL_MAIL_DATED_DAYS * DAY_MS;
  const out: Array<{ q: string; from: number | null; to: number }> = [];
  let to = now + DAY_MS;
  while (to > floor) {
    const from = Math.max(floor, to - spanDays * DAY_MS);
    out.push({ q: `after:${Math.floor(Math.max(floor, from - DAY_MS) / 1000)} before:${Math.ceil(to / 1000)}`, from, to });
    to = from;
  }
  if (start === null) out.push({ q: `before:${Math.ceil((to + DAY_MS) / 1000)}`, from: null, to: to + DAY_MS });
  return out;
};

// ────────────────────────────────────────────────────────────────
// Canonicalizer — shared body extraction with IMAP
// ────────────────────────────────────────────────────────────────

const addressToStringList = (v: AddressObject | AddressObject[] | undefined): string[] => {
  if (!v) return [];
  const entries = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const a of entries) {
    for (const item of a.value) {
      if (item.address) out.push(item.address);
    }
  }
  return out;
};

const firstAddress = (v: AddressObject | AddressObject[] | undefined): string =>
  addressToStringList(v)[0] ?? '';

const hasAttachments = (parsed: ParsedMail): boolean =>
  Array.isArray(parsed.attachments)
    && parsed.attachments.some((a) => Boolean(a.filename));

const pickFolder = (labels: string[]): string => {
  for (const p of LABEL_PRIORITY) {
    if (labels.includes(p)) return p;
  }
  return labels[0] ?? '';
};

/** Gmail system-label IDs are stable across UI languages. Prefer Draft/Sent
 * over Inbox because a self-addressed or transitioning message can carry more
 * than one system label. */
export const gmailMessageDirection = (labels: readonly string[]): MailMessageDirection => {
  if (labels.includes('DRAFT')) return 'draft';
  if (labels.includes('SENT')) return 'outbound';
  if (labels.includes('INBOX')) return 'inbound';
  return 'unknown';
};

const base64UrlDecode = (s: string): Buffer => {
  const normalized = s.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - normalized.length % 4) % 4), '=');
  return Buffer.from(padded, 'base64');
};

const parsedAttachmentParts = (parsed: ParsedMail): InboundMailAttachmentPart[] => {
  const parts: InboundMailAttachmentPart[] = [];
  for (const [idx, attachment] of (parsed.attachments ?? []).entries()) {
    const bytes = Buffer.isBuffer(attachment.content)
      ? attachment.content
      : Buffer.from(attachment.content ?? '');
    parts.push(mailAttachmentPartFromBytes({
      filename: attachment.filename ?? `attachment-${idx + 1}`,
      mime_type: attachment.contentType,
      source_part_id: `part-${idx}`,
      disposition: mailPartDisposition(attachment.contentDisposition, attachment.related === true),
      bytes,
    }));
  }
  return parts;
};

const parsedReconciliationAttachmentParts = (
  parsed: ParsedMail,
): InboundMailAttachmentPart[] => (parsed.attachments ?? []).map((attachment, idx) => {
  const bytes = Buffer.isBuffer(attachment.content)
    ? attachment.content
    : Buffer.from(attachment.content ?? '');
  return mailSentReconciliationAttachmentPartFromBytes({
    filename: attachment.filename,
    mime_type: attachment.contentType,
    source_part_id: `part-${idx}`,
    disposition: mailPartDisposition(attachment.contentDisposition, attachment.related === true),
    bytes,
  });
});

export interface GmailMessagePayload {
  id: string;
  threadId: string;
  labelIds?: string[];
  raw?: string; // base64url-encoded RFC-822
  internalDate?: string; // epoch ms as string
}

/** D-239 — what `messages/{id}/modify` and `messages/{id}/trash` echo back.
 *  Narrower than `GmailMessagePayload` on purpose: those endpoints return a
 *  Message resource in its `minimal` projection, so `threadId` is present in
 *  practice but nothing in the mutation path READS it, and declaring it
 *  required would be a promise this code never checks. `labelIds` is the
 *  only field the reflect step needs. */
interface GmailMessageLabelsPayload {
  id: string;
  labelIds?: string[];
}

interface GmailMessagePartBody {
  attachmentId?: string;
  data?: string;
  size?: number;
  /** 2026-12-01 — never Gmail's: the part's bytes, decoded from the raw message already read
   *  (`gmailPayloadFromRaw`). */
  bytes?: Buffer;
}

interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name?: string; value?: string }>;
  body?: GmailMessagePartBody;
  parts?: GmailMessagePart[];
}

interface GmailMessageFullPayload extends GmailMessagePayload {
  payload?: GmailMessagePart;
}

interface GmailMessageMetadataPayload extends GmailMessagePayload {
  payload?: GmailMessagePart;
  sizeEstimate?: number;
}

type MailsplitNode = Extract<SplitterChunk, { type: 'node' }>;

/** 2026-12-01 — a raw message's MIME parts in the shape Gmail's `format=full` answer gives them (its `payload`), each
 *  leaf holding its bytes. A message's attachments then come from the raw read already in hand: a second read of it
 *  in full cost another 60 quota units (`messages.get` with `format=full`, the same as `raw`), and each attachment's
 *  bytes 20 more (`attachments.get`).
 *
 *  Numbered as Gmail numbers its parts — the message `''`, its parts `0`, `1`, …, theirs `1.0`, `1.1`, … — which is
 *  what names a stored attachment's file (`source_part_id`): unlike Gmail's `attachmentId`, which changes from one
 *  read of a message to the next (two reads of one message, 2026-12-01), a part number does not.
 *
 *  `null` when the message carries another message (`message/rfc822`, or a `multipart/digest` of them), whose inner
 *  parts' numbering was not checked against Gmail's, or when it cannot be split: the caller reads it in full, as
 *  before. */
export const gmailPayloadFromRaw = async (rfc822: Buffer): Promise<GmailMessagePart | null> => {
  interface Built {
    readonly node: MailsplitNode;
    readonly children: Built[];
    readonly chunks: Buffer[];
    /** The line break that opens the boundary after this body came at the body's tail. */
    breakAtTail?: boolean;
  }
  const built = new Map<MailsplitNode, Built>();
  let root: Built | undefined;
  let leaf: Built | undefined;
  let nested = false;
  try {
    await new Promise<void>((resolve, reject) => {
      const splitter = new Splitter({ ignoreEmbedded: true });
      splitter.on('data', (chunk: SplitterChunk) => {
        if (chunk.type === 'node') {
          const entry: Built = { node: chunk, children: [], chunks: [] };
          built.set(chunk, entry);
          const parent = chunk.parentNode ? built.get(chunk.parentNode as MailsplitNode) : undefined;
          if (parent) parent.children.push(entry);
          else root ??= entry;
          // A multipart's preamble is no part's body; a boundary ends the body before it.
          leaf = chunk.multipart ? undefined : entry;
          if (chunk.rfc822 || chunk.multipart === 'digest') nested = true;
        } else if (chunk.type === 'body') {
          leaf?.chunks.push(Buffer.from(chunk.value));
        } else {
          // A boundary line ends the body before it. The line break that opens it is the boundary's (RFC 2046
          // §5.1.1), and the splitter hands it over either at the head of this chunk or at the tail of the body.
          if (leaf) leaf.breakAtTail = !/^\r?\n/u.test(Buffer.from(chunk.value).subarray(0, 2).toString('latin1'));
          leaf = undefined;
        }
      });
      // Its typings declare only `data`; as the Transform it is, it ends and fails like any stream.
      const stream: Transform = splitter;
      stream.once('end', resolve);
      stream.once('error', reject);
      stream.end(rfc822);
    });
  } catch {
    return null;
  }
  const top = root as Built | undefined;
  if (top === undefined || nested) return null;
  const decoded = (node: MailsplitNode, encoded: Buffer): Promise<Buffer> => new Promise((resolve, reject) => {
    const decoder = node.getDecoder();
    const out: Buffer[] = [];
    decoder.on('data', (bytes: Buffer) => { out.push(bytes); });
    decoder.once('end', () => { resolve(Buffer.concat(out)); });
    decoder.once('error', reject);
    decoder.end(encoded);
  });
  const shape = async (entry: Built, partId: string): Promise<GmailMessagePart> => {
    const { node } = entry;
    const disposition = node.headers ? node.headers.getFirst('content-disposition') : '';
    const part: GmailMessagePart = {
      partId,
      mimeType: node.contentType || 'text/plain',
      filename: node.filename || '',
      ...(disposition.length > 0 ? { headers: [{ name: 'Content-Disposition', value: disposition }] } : {}),
    };
    if (node.multipart) {
      const parts: GmailMessagePart[] = [];
      for (const [idx, child] of entry.children.entries()) {
        parts.push(await shape(child, partId === '' ? String(idx) : `${partId}.${String(idx)}`));
      }
      return { ...part, body: { size: 0 }, parts };
    }
    // The boundary's line break, when it came at the body's tail, is no part of the body: Gmail's sizes and bytes
    // leave it out, and an empty part is empty.
    const encoded = Buffer.concat(entry.chunks);
    const body = entry.breakAtTail !== true ? encoded
      : encoded.subarray(0, encoded.length - (encoded.subarray(-2).toString('latin1') === '\r\n' ? 2
        : encoded.subarray(-1).toString('latin1') === '\n' ? 1 : 0));
    const bytes = await decoded(node, body);
    return { ...part, body: { size: bytes.length, bytes } };
  };
  try {
    return await shape(top, '');
  } catch {
    return null;
  }
};

interface GmailAttachmentPayload {
  attachmentId?: string;
  data?: string;
  size?: number;
}

export const canonicalizeGmail = async (
  msg: GmailMessagePayload,
): Promise<CanonicalMessage> => {
  if (!msg.raw) {
    throw new Error(`gmail message ${msg.id} missing raw body`);
  }
  const rfc822 = base64UrlDecode(msg.raw);
  const parsed = await simpleParser(rfc822, { skipHtmlToText: true });
  const isReport = isDeliveryReportHeader(parsed.headerLines.map(header => [header.key, header.line.slice(header.line.indexOf(':') + 1)] as const));
  const deliveryReport = isReport ? await parseDeliveryReport(rfc822) : undefined;
  const labels = msg.labelIds ?? [];
  const internalDate = msg.internalDate ? Number(msg.internalDate) : 0;
  const attachments = parsedAttachmentParts(parsed);
  const reconciliationHeaderKey = MAIL_RECONCILIATION_ID_HEADER.toLowerCase();
  const reconciliationHeaderCount = parsed.headerLines.filter(
    (header) => header.key.toLowerCase() === reconciliationHeaderKey,
  ).length;
  const reconciliationId = reconciliationHeaderCount === 1
    ? parsed.headers.get(reconciliationHeaderKey)
    : undefined;
  const receivedAt = parsed.date instanceof Date
    ? parsed.date.getTime()
    : Number.isFinite(internalDate) && internalDate > 0
      ? internalDate
      : Date.now();
  return {
    source_id: msg.id,
    rfc_message_id: parsed.messageId ?? undefined,
    ...(isMailReconciliationId(reconciliationId)
      ? { reconciliation_id: reconciliationId }
      : {}),
    from: parsed.from ? firstAddress(parsed.from) : '',
    from_name: mailParsedFromName(parsed.from),
    headers: mailParsedHeaderMap(parsed),
    reply_automation: parsedReplyAutomation(parsed),
    ...(isReport ? { delivery_report: deliveryReport, delivery_report_unverified: !deliveryReport } : {}),
    to: addressToStringList(parsed.to),
    cc: addressToStringList(parsed.cc),
    subject: parsed.subject ?? '',
    thread_id: msg.threadId ?? '',
    folder_or_label: pickFolder(labels),
    direction: gmailMessageDirection(labels),
    is_read: !labels.includes('UNREAD'),
    // D-239 — Gmail models "starred" as a system label, so the flag is a
    // membership test on the same list `is_read` reads. Note the polarity
    // difference: `UNREAD` is a NEGATIVE label (present ⇒ unread) while
    // `STARRED` is positive (present ⇒ flagged); mixing them up is the
    // easy mistake here, so they read as different shapes on purpose.
    is_flagged: labels.includes(GMAIL_STARRED_LABEL),
    has_attachments: hasAttachments(parsed) || attachments.length > 0,
    received_at: receivedAt,
    ...(Number.isFinite(internalDate) && internalDate > 0 ? { provider_received_at: internalDate } : {}),
    body_text: emailShownText(parsed),
    body_html: typeof parsed.html === 'string' ? parsed.html : undefined,
    labels,
    ...(attachments.length > 0 ? { attachments } : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// API helpers
// ────────────────────────────────────────────────────────────────

interface GmailFetchOptions {
  accessToken: string | undefined;
  fetcher: HttpFetcher;
  /** A sync's stop (`stop-signal.ts`); absent on an rpc read. */
  signal?: AbortSignal;
}

/** Perform a GET against the Gmail API with automatic 401 handling.
 *  On 401 the caller is expected to refresh the access token and
 *  retry — we surface it via a distinct return shape so callers can
 *  retry with `force: true`. */
const gmailGet = async <T>(
  url: string,
  opts: GmailFetchOptions,
): Promise<{ ok: true; data: T } | { ok: false; status: number; text: string }> => {
  const res = await opts.fetcher(url, {
    method: 'GET',
    headers: { ...oauthAuthorizationHeaders(opts.accessToken) },
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return { ok: false, status: res.status, text };
  }
  const data = (await res.json()) as T;
  return { ok: true, data };
};

interface GmailProfile { historyId: string; emailAddress: string; }
interface GmailMessageRef { id: string; threadId: string; }
interface GmailMessageList {
  messages?: GmailMessageRef[];
  nextPageToken?: unknown;
  resultSizeEstimate?: number;
}
interface GmailHistoryResponse {
  history?: Array<{
    id: string;
    messagesAdded?: Array<{ message: { id: string; threadId: string; labelIds?: string[] } }>;
    messagesDeleted?: Array<{ message: { id: string; threadId: string } }>;
    labelsAdded?: Array<{ message: { id: string; threadId: string }; labelIds: string[] }>;
    labelsRemoved?: Array<{ message: { id: string; threadId: string }; labelIds: string[] }>;
  }>;
  historyId?: string;
  nextPageToken?: unknown;
}

// ────────────────────────────────────────────────────────────────
// D-127 P1.3 — outbound send helpers (RFC 5322 + base64url)
// ────────────────────────────────────────────────────────────────

/** Format a unix-ms timestamp as an RFC 5322 Date header value.
 *  `toUTCString()` produces "Mon, 01 Jan 2024 10:00:00 GMT"; RFC 5322
 *  requires a numeric zone offset, so we swap `GMT` for `+0000`. */
const formatRfc5322Date = (ms: number): string =>
  new Date(ms).toUTCString().replace(/GMT$/, '+0000');

/** Generate a unique multipart MIME boundary. Random suffix avoids
 *  any chance of collision with body content; the `recued_` prefix
 *  makes the messages identifiable on the wire when debugging. */
const newMimeBoundary = (rand: () => number = Math.random): string =>
  `recued_${Date.now().toString(36)}_${rand().toString(36).slice(2, 10)}`;

/** D-172 P2 — chunk a base64 string into 76-char lines per RFC 2045
 *  §6.8 (`Content-Transfer-Encoding: base64` lines SHOULD be ≤76
 *  chars). Some strict MTAs reject one giant unbroken line. */
const wrapBase64 = (b64: string): string =>
  (b64.match(/.{1,76}/g) ?? []).join('\r\n');

/** D-172 P2 — render the message body as a single MIME part (the
 *  inner part when attachments wrap it in multipart/mixed): a bare
 *  text/plain part, or a nested multipart/alternative when `body_html`
 *  is present. Returns the `Content-Type` line(s) to emit + the part
 *  body so callers can place it either at top level (no attachments) or
 *  as the lead part of a multipart/mixed (with attachments). */
const renderGmailBodyPart = (
  msg: OutgoingMessage,
  rand: () => number,
): { contentTypeHeaders: string[]; body: string } => {
  if (msg.body_html) {
    const boundary = newMimeBoundary(rand);
    return {
      contentTypeHeaders: [
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
      ],
      body: [
        `--${boundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 7bit',
        '',
        msg.body_text,
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: 7bit',
        '',
        msg.body_html,
        `--${boundary}--`,
      ].join('\r\n'),
    };
  }
  return {
    contentTypeHeaders: [
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 7bit',
    ],
    body: msg.body_text,
  };
};

/** Construct an RFC 5322 message from `OutgoingMessage`. Single-part
 *  text/plain when `body_html` is omitted; multipart/alternative
 *  containing both text and HTML when supplied.
 *
 *  D-172 P2 — when `attachments` are present, the whole thing is
 *  wrapped in a `multipart/mixed` container: the body (text or
 *  multipart/alternative) is the first part, each attachment follows
 *  as a base64-encoded part with `Content-Disposition: attachment`.
 *
 *  Headers use CRLF per RFC; the API's `raw` field accepts either
 *  CR/LF style but CRLF is the spec'd canonical form. */
export const buildGmailRfc5322 = (
  msg: OutgoingMessage,
  sentAt: number,
  rand: () => number = Math.random,
): string => {
  const headers: string[] = [];
  headers.push('MIME-Version: 1.0');
  headers.push(`Date: ${formatRfc5322Date(sentAt)}`);
  if (msg.reconciliation_id) {
    headers.push(`${MAIL_RECONCILIATION_ID_HEADER}: ${msg.reconciliation_id}`);
  }
  if (msg.to.length > 0) headers.push(`To: ${mailHeaderText(msg.to.join(', '))}`);
  if (msg.cc && msg.cc.length > 0) headers.push(`Cc: ${mailHeaderText(msg.cc.join(', '))}`);
  if (msg.bcc && msg.bcc.length > 0) headers.push(`Bcc: ${mailHeaderText(msg.bcc.join(', '))}`);
  headers.push(`Subject: ${mailHeaderEncoded(msg.subject)}`);
  if (msg.reply_to) headers.push(`Reply-To: ${mailHeaderText(msg.reply_to)}`);
  if (msg.in_reply_to) headers.push(`In-Reply-To: ${mailHeaderText(msg.in_reply_to)}`);
  if (msg.references && msg.references.length > 0) {
    // RFC 5322 §3.6.4 — References is space-separated msg-id list.
    headers.push(`References: ${mailHeaderText(msg.references.join(' '))}`);
  }
  if (msg.automatic === true) {
    for (const [name, value] of MAIL_AUTOMATIC_REPLY_HEADERS) headers.push(`${name}: ${value}`);
  }

  const part = renderGmailBodyPart(msg, rand);
  const attachments = msg.attachments ?? [];
  if (attachments.length === 0) {
    headers.push(...part.contentTypeHeaders);
    return `${headers.join('\r\n')}\r\n\r\n${part.body}`;
  }

  // D-172 P2 — multipart/mixed: body part first, then each attachment.
  const mixed = newMimeBoundary(rand);
  headers.push(`Content-Type: multipart/mixed; boundary="${mixed}"`);
  const segments: string[] = [
    `--${mixed}`,
    ...part.contentTypeHeaders,
    '',
    part.body,
  ];
  for (const att of attachments) {
    segments.push(
      `--${mixed}`,
      `Content-Type: ${mailHeaderText(att.mime_type)}; ${mimeFilenameParameter('name', att.filename)}`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; ${mimeFilenameParameter('filename', att.filename)}`,
      '',
      wrapBase64(att.bytes_b64),
    );
  }
  segments.push(`--${mixed}--`);
  return `${headers.join('\r\n')}\r\n\r\n${segments.join('\r\n')}`;
};

/** RFC 4648 §5 base64url. Gmail's `raw` field is documented as
 *  "URL-safe base64". Strips trailing `=` padding per the same spec
 *  (Gmail accepts padded or unpadded). */
const base64UrlEncode = (s: string): string =>
  Buffer.from(s, 'utf-8').toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

// ────────────────────────────────────────────────────────────────
// Provider
// ────────────────────────────────────────────────────────────────

/** What a scan listed, and how many of those the mailbox held unchanged (read for their labels only). */
interface GmailScanTally { listed: number; unchanged: number }
/** D-413 slice 1 — what a recovery listed, and what it did with each: held with the same labels; held with other
 *  labels, handed on as a `state`; read in full; held but not listed, checked on its own; and of those, deleted. */
interface GmailRecoveryTally {
  /** The earliest date listed (ISO 8601): the mailbox's start. */
  since: string;
  listed: number;
  unchanged: number;
  relabelled: number;
  read: number;
  checked: number;
  deleted: number;
}

/** Two label lists holding the same labels, in any order. */
export const sameGmailLabels = (a: readonly string[], b: readonly string[]): boolean => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((label) => right.has(label));
};
type GmailHistoryEntry = NonNullable<GmailHistoryResponse['history']>[number];

/** 2026-11-28 — a quota refusal: a 429, or a 403 that names a rate or quota limit. Google caps each Gmail user's quota
 *  units per minute, in every Cloud project and not only Recued's own: 6,000 by default, where a message read in full
 *  or raw costs 60 and one for its labels 20 (developers.google.com/workspace/gmail/api/reference/quota, updated
 *  2026-11-27, read 2026-12-01). Gmail answers 403 "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units
 *  per minute per user'", and a refused sync read used to fail its poll or scan outright: a long recovery or first sync
 *  that met the cap failed, and the next poll began it again from scratch. Positive, so a 403 that will not clear (a
 *  missing permission) still fails at once. */
export const isGmailQuotaRefusal = (status: number, body: string): boolean =>
  status === 429 || (status === 403 && /ratelimitexceeded|rate_limit_exceeded|quotaexceeded|quota exceeded/iu.test(body));
/** How long a read waits after its nth quota refusal (n from 0): doubling from 2 s up to a minute, the cap's window,
 *  plus up to 1 s of jitter so readers sharing the cap do not retry in step. */
export const gmailQuotaWaitMs = (n: number, jitter: number = Math.random()): number =>
  Math.min(60_000, 2_000 * 2 ** n) + Math.floor(jitter * 1_000);
/** A read stops waiting once it has waited this long in all, and fails as it did before. */
export const GMAIL_QUOTA_WAIT_BUDGET_MS = 5 * 60_000;
/** 2026-11-28 — the same, for one sent-mail lookup (all its reads together). Short, unlike a sync read's: each lookup
 *  answers a person or holds a loop (pre-approval's 15 s check, the email chat door's tick, an ask's delivery), and
 *  each of those asks again later on `unavailable`. Two waits fit, about 2 s and then 4 s; a third, 8 s, would not. */
export const GMAIL_LOOKUP_QUOTA_WAIT_BUDGET_MS = 10_000;
/** One sent-mail lookup's quota waits, shared by its reads: they grow across them and stop at the lookup's budget,
 *  so a lookup of many reads waits no longer in all than a lookup of one. */
interface LookupQuotaWaits { refusals: number; waited: number; readonly signal: AbortSignal }
/** Wait `ms`, or end at once with `CollectionStoppedError` when `signal` stops: a stop gives each drain step 5 s. */
export const waitUnlessStopped = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new CollectionStoppedError()); return; }
  const onAbort = (): void => { clearTimeout(timer); reject(new CollectionStoppedError()); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

export const createGmailProvider = (
  opts: CreateGmailProviderOptions,
): MailProvider => {
  const fetcher = opts.managedFetcher ?? opts.fetcher ?? defaultHttpFetcher;
  const nowOf = (): number => opts.now?.() ?? Date.now();
  /** D-413 — the reads in bulk share one budget: a first read and a mail-facts backfill's reads again. Together they
   *  keep to two thirds of Gmail's limit (ruling 4), so new mail keeps coming. */
  const bulkPace = createUnitPacer({
    unitsPerMinute: GMAIL_FIRST_READ_UNITS_PER_MINUTE,
    now: nowOf,
    sleep: opts.sleep ?? waitUnlessStopped,
  });

  /** Aborted by `close()`, armed again by `connect()`: the first scan and the
   *  poll `startSync` runs at once go by it, and each scheduled poll by its
   *  loop's own signal. A scan or poll captures the signal when it begins, so
   *  one begun before a close stays stopped across the next connect. */
  let lifecycle = new AbortController();
  let pollStop: ProviderPollStop | null = null;
  let lastSuccessfulSyncAt = 0;
  const errors = createRecentErrors(nowOf);
  let pendingQueueSize = 0;
  let accessToken = '';

  const historyIdKey = (): string =>
    `${keyPrefix('gmail', opts.config().account_slug)}.history_id`;

  /** 2026-12-20 — set once the copies an earlier read kept in Trash are gone: how many went. */
  const keptTrashKey = (): string =>
    `${keyPrefix('gmail', opts.config().account_slug)}.kept_trash_removed`;

  const markError = (msg: string, err: unknown): void => {
    errors.add();
    opts.log?.('warn', msg, { err: err instanceof Error ? err.message : String(err) });
  };

  // Per-attempt outcome reporting. A thrown error out of a scan / tick is almost
  // always an `OAuthError` from the token refresh, so classify on its status —
  // where 400 means `invalid_grant`, i.e. auth (see `classifyOAuthStatus`).
  const outcomes = createMailSyncOutcomeReporter({
    now: nowOf,
    classifyError: (err): MailSyncFailureKind =>
      err instanceof OAuthError
        ? classifyOAuthFailure(err.status, err.oauth_error)
        : 'transient',
  });

  /** Record a swallowed read failure so the enclosing attempt reports it. The
   *  `getWithRetry` shape returns `null` and the callers early-return, so
   *  without this a 403 on the history endpoint looks exactly like a clean
   *  no-op tick. */
  const noteReadFailure = (status: number, msg: string, body: unknown, kind?: MailSyncFailureKind): void => {
    // The BODY is threaded in, not just the status: a 403 is quota far more often
    // than it is a scope problem, and only the body's `reason` tells them apart.
    outcomes.noteFailure(
      kind ?? classifyMailApiStatus(status, typeof body === 'string' ? body : undefined),
    );
    markError(msg, body);
  };

  const ensureToken = async (force: boolean): Promise<string | undefined> => {
    if (opts.managedFetcher) return undefined;
    if (accessToken && !force) return accessToken;
    accessToken = await getAccessToken({
      provider: 'gmail',
      slug: opts.config().account_slug,
      providerConfig: requireProviderConfig(opts.providerConfig),
      accountStore: opts.accountStore,
      fetcher,
      now: opts.now,
      force,
    });
    return accessToken;
  };

  /** Shared read helper.
   *
   *  ⚠ `treat404AsAbsent` exists because 404 means two OPPOSITE things on this
   *  API. On a message-detail read it is a deleted message — routine, not a
   *  failure. On `users.history.list` it means the `startHistoryId` has aged out
   *  of Gmail's history window and a FULL SYNC is required
   *  (developers.google.com/workspace/gmail/api/guides/sync). Treating the
   *  latter as absent made the tick return normally and report SUCCESS forever
   *  while no mail was ever ingested again — the stale watermark is never
   *  advanced, so every subsequent tick 404s identically. Callers that cannot
   *  survive a silent 404 pass `false`. */
  const getWithRetry = async <T>(
    url: string,
    {
      treat404AsAbsent = true,
      onFailureStatus,
      signal,
    }: {
      treat404AsAbsent?: boolean;
      /** Observe the failing status. A per-call CLOSURE rather than shared
       *  provider state, so overlapping ticks cannot read each other's status. */
      onFailureStatus?: (status: number) => void;
      /** A sync's stop: aborts the request, and no new one (nor a token
       *  refresh) starts once it has fired. */
      signal?: AbortSignal;
    } = {},
  ): Promise<T | null> => {
    let refusals = 0;
    let waited = 0;
    for (;;) {
      throwIfStopped(signal);
      let res = await gmailGet<T>(url, { accessToken: await ensureToken(false), fetcher, signal });
      if (!res.ok && res.status === 401 && !opts.managedFetcher) {
        throwIfStopped(signal);
        res = await gmailGet<T>(url, {
          accessToken: await ensureToken(true),
          fetcher,
          signal,
        });
      }
      if (res.ok) return res.data;
      if (res.status === 404 && treat404AsAbsent) return null;
      const quota = isGmailQuotaRefusal(res.status, res.text);
      // 2026-11-28 — a quota refusal is waited out and the same read tried again, within a budget; the read that
      // succeeds after it counts no failure. Past the budget it fails as before, as a transient failure (a quota
      // refusal is never a credential problem, whatever words its body carries).
      if (quota) {
        const wait = gmailQuotaWaitMs(refusals);
        if (waited + wait <= GMAIL_QUOTA_WAIT_BUDGET_MS) {
          opts.log?.('warn', 'gmail quota refused a read; waiting before trying it again', {
            status: res.status, wait_ms: wait, waited_ms: waited,
          });
          await (opts.sleep ?? waitUnlessStopped)(wait, signal);
          throwIfStopped(signal);
          refusals++;
          waited += wait;
          continue;
        }
      }
      onFailureStatus?.(res.status);
      noteReadFailure(res.status, `gmail ${url} → ${res.status}`, res.text, quota ? 'transient' : undefined);
      return null;
    }
  };

  /** Reconciliation cannot collapse transport/auth failures into an empty
   * result, so it uses a strict sibling of the sync helper. 2026-11-28 — it waits out a quota refusal and reads
   * again, as a sync read does, but within its lookup's short budget (`waits`); past it, it fails as before. A
   * close ends a wait at once. */
  const getReconciliationSource = async <T>(url: string, waits: LookupQuotaWaits): Promise<T> => {
    for (;;) {
      let res = await gmailGet<T>(url, { accessToken: await ensureToken(false), fetcher });
      if (!res.ok && res.status === 401 && !opts.managedFetcher) {
        res = await gmailGet<T>(url, { accessToken: await ensureToken(true), fetcher });
      }
      if (res.ok) return res.data;
      if (isGmailQuotaRefusal(res.status, res.text)) {
        const wait = gmailQuotaWaitMs(waits.refusals);
        if (waits.waited + wait <= GMAIL_LOOKUP_QUOTA_WAIT_BUDGET_MS) {
          opts.log?.('warn', 'gmail quota refused a sent-mail lookup; waiting before trying it again', {
            status: res.status, wait_ms: wait, waited_ms: waits.waited,
          });
          await (opts.sleep ?? waitUnlessStopped)(wait, waits.signal);
          throwIfStopped(waits.signal);
          waits.refusals++;
          waits.waited += wait;
          continue;
        }
      }
      throw new Error(`gmail reconciliation source read failed (${res.status})`);
    }
  };
  /** A lookup's waits start at none, and end with the provider's close. */
  const lookupQuotaWaits = (): LookupQuotaWaits => ({ refusals: 0, waited: 0, signal: lifecycle.signal });

  const fetchMessageRaw = async (id: string, signal?: AbortSignal): Promise<GmailMessagePayload | null> => {
    let failureStatus: number | undefined;
    const message = await getWithRetry<GmailMessagePayload>(
      `${GMAIL_API_BASE}/messages/${id}?format=raw`,
      { onFailureStatus: (status) => { failureStatus = status; }, signal },
    );
    if (message === null && failureStatus !== undefined) {
      throw new Error(`gmail message ${id} read failed (${failureStatus})`);
    }
    return message;
  };

  /** 2026-12-01 — a message's labels alone (`format=minimal`: 20 quota units, a third of a full read). `null` when
   *  Gmail no longer has it; any other failure throws, as `fetchMessageRaw`'s does. */
  const fetchMessageLabels = async (id: string, signal?: AbortSignal): Promise<string[] | null> => {
    let failureStatus: number | undefined;
    const message = await getWithRetry<GmailMessageLabelsPayload>(
      `${GMAIL_API_BASE}/messages/${encodeURIComponent(id)}?format=minimal`,
      { onFailureStatus: (status) => { failureStatus = status; }, signal },
    );
    if (message === null && failureStatus !== undefined) {
      throw new Error(`gmail message ${id} labels read failed (${failureStatus})`);
    }
    if (message === null) return null;
    const labels = message.labelIds ?? [];
    if (message.id !== id || !Array.isArray(labels) || labels.some(label => typeof label !== 'string')) {
      throw new Error('Gmail returned an invalid message label read.');
    }
    return labels;
  };

  /** What the mailbox holds of a page's ids. None when the scan was given no way to ask or the asking failed: each
   *  is then read in full, as before. */
  const storedOf = async (
    lookup: MailStoredMessages | undefined,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly labels: readonly string[]; readonly complete: boolean }>> => {
    if (!lookup || ids.length === 0) return new Map();
    try {
      return await lookup(ids);
    } catch (err) {
      opts.log?.('warn', 'gmail scan could not tell which messages the mailbox holds; reading them in full', {
        err: err instanceof Error ? err.message : String(err),
      });
      return new Map();
    }
  };

  /** D-315 §4.4 — one message read again, whole (`format=raw`), its
   *  attachments listed. `null` when Gmail no longer has it. */
  const fetchMessage = async (id: string): Promise<CanonicalMessage | null> => {
    const raw = await fetchMessageRaw(encodeURIComponent(id));
    if (raw === null) return null;
    return hydrateGmailAttachments(await canonicalizeGmail(raw), undefined, raw);
  };

  const fetchMessageFull = async (id: string, signal?: AbortSignal): Promise<GmailMessageFullPayload | null> => {
    return getWithRetry<GmailMessageFullPayload>(
      `${GMAIL_API_BASE}/messages/${id}?format=full`,
      { signal },
    );
  };

  const fetchAttachmentPayload = async (
    messageId: string,
    attachmentId: string,
  ): Promise<GmailAttachmentPayload | null> => {
    return getWithRetry<GmailAttachmentPayload>(
      `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
  };

  /** ⚠ Not tied to the sync's stop, unlike the reads that list a message: a
   *  part's bytes are fetched lazily, by whoever holds the message, and may be
   *  after the sync that read it has ended. The collection checks its own
   *  generation before each part, so a stop leaves at most the one download
   *  in flight. */
  const attachmentBytesFetcher = (
    messageId: string,
    body: GmailMessagePartBody | undefined,
  ): (() => Promise<Buffer>) => {
    const inlineData = body?.data;
    const attachmentId = body?.attachmentId;
    const bytes = body?.bytes;
    return async () => {
      if (bytes) return bytes;
      if (inlineData) return base64UrlDecode(inlineData);
      if (!attachmentId) {
        throw new Error(`gmail attachment on ${messageId} missing attachmentId`);
      }
      const payload = await fetchAttachmentPayload(messageId, attachmentId);
      if (!payload?.data) {
        throw new Error(`gmail attachment ${attachmentId} on ${messageId} missing data`);
      }
      return base64UrlDecode(payload.data);
    };
  };

  const collectGmailAttachmentParts = (
    messageId: string,
    part: GmailMessagePart | undefined,
    path = '0',
    out: InboundMailAttachmentPart[] = [],
    /** The part is one of a `multipart/related`'s own: a resource of its HTML. */
    related = false,
  ): InboundMailAttachmentPart[] => {
    if (!part) return out;
    const body = part.body;
    // D-315 slice 7 — an invite's calendar part usually has no filename: it is
    // the `text/calendar` alternative beside the HTML. Kept by name alone, it
    // was dropped whenever anything else in the email had one — an agenda PDF
    // beside an Outlook invite left no invite at all.
    const calendarType = normalizeMailAttachmentMimeType(part.mimeType);
    const isCalendar = calendarType === 'text/calendar' || calendarType === 'application/ics';
    const filename = part.filename || (isCalendar ? 'invite.ics' : '');
    if (filename.length > 0 && (body?.attachmentId || body?.data || body?.bytes)) {
      // ⚠ An `attachmentId` names the part for ONE read only: Gmail answers each read of a message with new ones.
      // Parts read from the raw message carry none, so their part number names them, a name that holds.
      const sourcePartId = body.attachmentId ?? part.partId ?? path;
      const size = typeof body.size === 'number' && Number.isFinite(body.size)
        ? body.size
        : body.bytes
          ? body.bytes.length
          : body.data
            ? base64UrlDecode(body.data).length
            : 0;
      // D-318 step 4 — inline or attached: what tells an image in the HTML
      // from a file. These parts, not the raw message's, are the ones a Gmail
      // sync stores. (No Content-ID: the HTML a Gmail sync keeps shows each
      // image by its bytes, a `data:` URI, never by `cid:`.) A related part
      // with no disposition is the HTML's own image (`mailPartDisposition`).
      const disposition = part.headers
        ?.find((header) => header.name?.toLowerCase() === 'content-disposition')?.value ?? '';
      out.push({
        filename: sanitizeMailAttachmentFilename(filename, `attachment-${out.length + 1}`),
        mime_type: normalizeMailAttachmentMimeType(part.mimeType),
        size,
        source_part_id: sourcePartId,
        ...(mailPartDisposition(disposition, related) === 'inline' ? { disposition: 'inline' as const } : {}),
        fetchBytes: attachmentBytesFetcher(messageId, body),
      });
    }
    const isRelated = normalizeMailAttachmentMimeType(part.mimeType) === 'multipart/related';
    for (const [idx, child] of (part.parts ?? []).entries()) {
      collectGmailAttachmentParts(messageId, child, `${path}.${idx}`, out, isRelated);
    }
    return out;
  };

  /** The attachments a sync stores, chosen and named from Gmail's view of the message's parts.
   *  2026-12-01 — that view is built from the raw message the sync has just read (`gmailPayloadFromRaw`), with each
   *  part's bytes in it, rather than read again in full (60 units) with each attachment fetched again by its id (20
   *  units each). A message carrying another message, or one that cannot be split, is still read in full. */
  const hydrateGmailAttachments = async (
    canonical: CanonicalMessage,
    signal?: AbortSignal,
    raw?: GmailMessagePayload,
  ): Promise<CanonicalMessage> => {
    if (!canonical.has_attachments) return canonical;
    const fromRaw = raw?.raw ? await gmailPayloadFromRaw(base64UrlDecode(raw.raw)) : null;
    const full = fromRaw === null ? await fetchMessageFull(canonical.source_id, signal) : { payload: fromRaw };
    if (!full) {
      throw new Error(`gmail message ${canonical.source_id} missing full payload for attachments`);
    }
    const fullParts = collectGmailAttachmentParts(canonical.source_id, full.payload);
    if (fullParts.length > 0) {
      return { ...canonical, attachments: fullParts, has_attachments: true };
    }
    return canonical;
  };

  const applyLabelFilter = (labels: string[] | undefined): boolean => {
    const filter = opts.config().label_filter ?? [];
    if (filter.length === 0) return true;
    if (!labels) return false;
    return labels.some((l) => filter.includes(l));
  };

  const canChangeInbox = (labels: readonly string[], inInbox: boolean): boolean =>
    !labels.some(label => label === GMAIL_SPAM_LABEL || label === DELETED_LABEL || label === 'DRAFT')
    && applyLabelFilter(inInbox ? [...labels, 'INBOX'] : labels.filter(label => label !== 'INBOX'));

  const fetchAndEmit = async (
    id: string,
    kind: ProviderSyncEventKind,
    cb: ProviderSyncCallback,
    signal: AbortSignal,
  ): Promise<boolean> => {
    pendingQueueSize++;
    try {
      if (kind === 'deleted') {
        await cb({ kind: 'deleted', source_id: id });
        lastSuccessfulSyncAt = nowOf();
        return true;
      }
      const raw = await fetchMessageRaw(id, signal);
      // A message that disappeared between history.list and messages.get is
      // already in the desired absent state. It needs no callback and is safe
      // to acknowledge; non-404 read failures throw from fetchMessageRaw.
      if (!raw) return true;
      // D-348 §8.8 4e, ruled 2026-12-20: Gmail's Trash counts as deleted here, on every read. A trash reaches the
      // history as two changes, TRASH added and INBOX removed, and the second's read brought the email straight back
      // labelled TRASH, its facts read again. Deleted, it keeps its stamp until a restore brings it back, silently
      // (D-315 §5). Before the label filter: a filter that would skip the copy must not keep it either.
      if (raw.labelIds?.includes(DELETED_LABEL)) {
        await cb({ kind: 'deleted', source_id: id });
        lastSuccessfulSyncAt = nowOf();
        return true;
      }
      if (!applyLabelFilter(raw.labelIds)) return true;
      const canonical = await hydrateGmailAttachments(await canonicalizeGmail(raw), signal, raw);
      await cb({ kind, source_id: canonical.source_id, message: canonical });
      lastSuccessfulSyncAt = nowOf();
      return true;
    } catch (err) {
      // A stop is no failure, and no delivery either: false keeps the cursor
      // where it was.
      if (signal.aborted) return false;
      // The history cursor is the retry journal. Report the attempt as failed
      // and tell the caller not to advance it; resolving here used to turn a
      // transient detail/attachment/collection failure into permanent loss.
      outcomes.noteFailure('transient');
      markError(`gmail ingest failed id=${id}`, err);
      return false;
    } finally {
      pendingQueueSize = Math.max(0, pendingQueueSize - 1);
    }
  };

  const writeHistoryWatermark = async (newId: string): Promise<void> => {
    await opts.accountStore.set(historyIdKey(), newId);
  };

  const readHistoryWatermark = async (): Promise<string | null> => {
    return opts.accountStore.get(historyIdKey());
  };

  // ── initial scan ────────────────────────────────────────────
  /** `signal` stops the scan between pages and messages by THROWING: it
   *  returns normally only once every page was read, and both callers treat a
   *  normal return as complete — the collection marks the backfill done, and
   *  the history recovery below overwrites the old watermark. */
  const runInitialScan = async (scanOpts: InitialScanOptions, signal: AbortSignal): Promise<GmailScanTally> => {
    const tally = { listed: 0, unchanged: 0 };
    // Capture historyId before listing — ensures we don't miss
    // deliveries that arrive between list + sync start. Gmail ordering
    // guarantees `history?startHistoryId=profile.historyId` returns
    // everything after the profile fetch.
    // Preserve the first pre-scan watermark across a failed backfill retry.
    // Replacing it with "now" on every attempt loses changes (especially
    // deletions) that happened after the first scan began.
    if ((await readHistoryWatermark()) === null) {
      const profile = await getWithRetry<GmailProfile>(`${GMAIL_API_BASE}/profile`, {
        treat404AsAbsent: false,
        signal,
      });
      if (!profile || typeof profile.historyId !== 'string' || profile.historyId.length === 0) {
        throw new Error('gmail initial scan could not establish a history watermark');
      }
      await writeHistoryWatermark(profile.historyId);
    }

    // D-413 slice 2 — list first, a month at a time from now back to the window's start, so the read goes newest
    // first whatever order Gmail answers in. A month reaches a day into the older one (Gmail does not say whether its
    // bounds are inclusive); what two months both list is read once. With a label filter, only its labels are
    // listed, so mail outside it is never read.
    const pace = bulkPace;
    const now = nowOf();
    // D-413 slice 3 — from the mailbox's start (all mail: no lower date); a start's short scan, its days back.
    const start = scanOpts.since !== undefined ? scanOpts.since : now - Math.max(1, scanOpts.backfill_days) * DAY_MS;
    const filter = opts.config().label_filter ?? [];
    const listed: string[] = [];
    const seen = new Set<string>();
    for (const { q } of gmailWindowListings(start, now, GMAIL_FIRST_READ_SPAN_DAYS)) {
      for (const label of filter.length > 0 ? filter : [undefined]) {
        // Each page answered, if only with nothing, shows the mailbox is readable, as the read goes on.
        for (const id of await listMessageIds(q, signal, label, pace, () => scanOpts.onAccessVerified?.())) {
          if (seen.has(id)) continue;
          seen.add(id);
          listed.push(id);
        }
      }
    }
    // What the mailbox holds whole is not read again: its later changes come through the history, whose position
    // this read took before it listed. A copy missing its attachments is read again, which is their retry.
    const missing: string[] = [];
    for (let at = 0; at < listed.length; at += GMAIL_LIST_PAGE_SIZE) {
      const page = listed.slice(at, at + GMAIL_LIST_PAGE_SIZE);
      const stored = await storedOf(scanOpts.storedMessages, page);
      for (const id of page) if (stored.get(id)?.complete !== true) missing.push(id);
    }
    tally.listed = listed.length;
    tally.unchanged = listed.length - missing.length;
    const perMinute = GMAIL_FIRST_READ_UNITS_PER_MINUTE / GMAIL_FULL_READ_UNITS;
    let read = 0;
    let through: number | null = null;
    const progress = (): void => {
      try {
        scanOpts.onProgress?.({ listed: listed.length, missing: missing.length, read, through, per_minute: perMinute });
      } catch { /* progress is for showing, never a reason to stop */ }
    };
    progress();
    let aborted = false;
    const failures: unknown[] = [];
    for (const id of missing) {
      // Outside the per-message catch, which would count a stop as one failed message and read on.
      throwIfStopped(signal);
      try {
        await pace(GMAIL_FULL_READ_UNITS, signal);
        const raw = await fetchMessageRaw(id, signal);
        if (raw && applyLabelFilter(raw.labelIds)) {
          const canonical = await hydrateGmailAttachments(await canonicalizeGmail(raw), signal, raw);
          const cont = await scanOpts.onMessage(canonical);
          lastSuccessfulSyncAt = nowOf();
          // Not kept (the read was paused or stopped): it does not count.
          if (!cont) { aborted = true; break; }
          // How far back the read has come, by Gmail's own date, which the listing goes by: a Date header can say
          // anything. Only ever further back.
          const at = canonical.provider_received_at ?? canonical.received_at;
          through = through === null ? at : Math.min(through, at);
        }
      } catch (err) {
        if (signal.aborted) throw new CollectionStoppedError();
        markError(`gmail canonicalize failed id=${id}`, err);
        failures.push(err);
      }
      read++;
      progress();
    }
    if (!aborted && failures.length > 0) {
      throw new AggregateError(failures, 'gmail initial scan was incomplete');
    }
    return tally;
  };

  /** One history entry, delivered as the poll delivers it: false when any of its deliveries failed. Shared by the
   *  poll and a recovery's catch-up, so both follow one set of rules. */
  const deliverHistoryEntry = async (
    entry: GmailHistoryEntry,
    cb: ProviderSyncCallback,
    signal: AbortSignal,
  ): Promise<boolean> => {
    let delivered = true;
    for (const add of entry.messagesAdded ?? []) {
      throwIfStopped(signal);
      if (!(await fetchAndEmit(add.message.id, 'created', cb, signal))) delivered = false;
    }
    for (const del of entry.messagesDeleted ?? []) {
      throwIfStopped(signal);
      if (!(await fetchAndEmit(del.message.id, 'deleted', cb, signal))) delivered = false;
    }
    for (const la of entry.labelsAdded ?? []) {
      throwIfStopped(signal);
      if (la.labelIds.includes(DELETED_LABEL)) {
        if (!(await fetchAndEmit(la.message.id, 'deleted', cb, signal))) delivered = false;
      } else {
        if (!(await fetchAndEmit(la.message.id, 'updated', cb, signal))) delivered = false;
      }
    }
    for (const lr of entry.labelsRemoved ?? []) {
      throwIfStopped(signal);
      if (!(await fetchAndEmit(lr.message.id, 'updated', cb, signal))) delivered = false;
    }
    return delivered;
  };

  /** A (2026-11-28) — during a recovery's re-read, the mail that arrived since it began: Gmail's history from `from`,
   *  delivered as the poll delivers it, without writing the watermark. Answers where the next catch-up starts: past
   *  everything delivered, or `from` again when a delivery failed or the read did; `refused` when Gmail rejects `from`
   *  too, so the re-read stops trying. */
  const catchUpHistory = async (
    from: string,
    cb: ProviderSyncCallback,
    signal: AbortSignal,
  ): Promise<{ next: string; refused: boolean }> => {
    let pageToken: string | undefined;
    let latestId = from;
    let delivered = true;
    let refused = false;
    const pagination = new ProviderPaginationGuard('gmail history catch-up', {
      trustedBaseUrl: GMAIL_API_BASE,
    });
    do {
      const url = new URL(`${GMAIL_API_BASE}/history`);
      url.searchParams.set('startHistoryId', from);
      url.searchParams.append('historyTypes', 'messageAdded');
      url.searchParams.append('historyTypes', 'messageDeleted');
      url.searchParams.append('historyTypes', 'labelAdded');
      url.searchParams.append('historyTypes', 'labelRemoved');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const page = await getWithRetry<GmailHistoryResponse>(pagination.claim(url.toString()), {
        treat404AsAbsent: false,
        onFailureStatus: (status) => { if (status === 404) refused = true; },
        signal,
      });
      if (!page) return { next: from, refused };
      for (const entry of page.history ?? []) {
        throwIfStopped(signal);
        if (!(await deliverHistoryEntry(entry, cb, signal))) delivered = false;
        if (entry.id && Number(entry.id) > Number(latestId)) latestId = entry.id;
      }
      pageToken = readProviderStringContinuation(page.nextPageToken, 'gmail history catch-up');
      if (page.historyId && Number(page.historyId) > Number(latestId)) latestId = page.historyId;
    } while (pageToken);
    return { next: delivered ? latestId : from, refused: false };
  };

  // ── D-413 slice 1: a recovery lists and compares ────────────
  /** Every id one listing names, page after page: up to 500 ids for 5 quota units. `labelId` lists only the messages
   *  carrying that label. Spam and Trash are left out, as Gmail leaves them out of a listing. */
  const listMessageIds = async (
    q: string,
    signal: AbortSignal,
    labelId?: string,
    pace?: (units: number, signal?: AbortSignal) => Promise<void>,
    onPage?: () => void,
  ): Promise<string[]> => {
    const ids: string[] = [];
    let pageToken: string | undefined;
    const pagination = new ProviderPaginationGuard('gmail message listing', { trustedBaseUrl: GMAIL_API_BASE });
    do {
      throwIfStopped(signal);
      const url = new URL(`${GMAIL_API_BASE}/messages`);
      url.searchParams.set('q', q);
      url.searchParams.set('maxResults', String(GMAIL_LIST_PAGE_SIZE));
      if (labelId !== undefined) url.searchParams.set('labelIds', labelId);
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      await pace?.(GMAIL_LIST_UNITS, signal);
      const list = await getWithRetry<GmailMessageList>(pagination.claim(url.toString()), {
        treat404AsAbsent: false,
        signal,
      });
      if (!list) throw new Error('gmail could not fetch a complete message page');
      // A page whose list is not a list of ids is no answer: it proves nothing about the mailbox.
      const messages: unknown = list.messages ?? [];
      if (!Array.isArray(messages) || messages.some((message) => typeof (message as { id?: unknown } | null)?.id !== 'string')) {
        throw new Error('gmail returned a malformed message list');
      }
      for (const message of messages as GmailMessageRef[]) ids.push(message.id);
      onPage?.();
      pageToken = readProviderStringContinuation(list.nextPageToken, 'gmail message listing');
    } while (pageToken);
    return ids;
  };

  const fetchLabels = async (signal: AbortSignal) => {
    const list = await getWithRetry<{ labels?: Array<{ id?: unknown; name?: unknown; type?: unknown }> }>(
      `${GMAIL_API_BASE}/labels`, { treat404AsAbsent: false, signal },
    );
    if (!list || list.labels !== undefined && !Array.isArray(list.labels)) throw new Error('Gmail could not list the mailbox labels.');
    return list.labels ?? [];
  };
  /** A failed label catalog leaves the aged-out cursor in place for the next recovery.
   *  History recovery skips Trash and Spam, which a message listing leaves out. */
  const listLabelIds = async (signal: AbortSignal): Promise<string[]> =>
    (await fetchLabels(signal))
      .map((label) => label.id)
      .filter((id): id is string => typeof id === 'string' && id !== DELETED_LABEL && id !== GMAIL_SPAM_LABEL);

  const listUserLabels = async (): Promise<MailUserLabel[]> => {
    const labels = new Map<string, MailUserLabel>();
    for (const label of await fetchLabels(lifecycle.signal)) {
      if (label?.type === 'user' && isGmailLabelId(label.id) && typeof label.name === 'string' && label.name.trim()) {
        labels.set(label.id, { id: label.id, name: label.name });
      }
    }
    return [...labels.values()].sort((a, b) => a.name.localeCompare(b.name));
  };

  /** D-413 slice 1 — what happened to the mailbox while its history position was lost, found by listing, not reading.
   *
   *  A year at a time, newest first, from now back to the mailbox's start (`listingStart`): every id, and every id under
   *  each label, compared with what the mailbox holds (`storedMessages`).
   *  - Held whole with the same labels: nothing to do. Other labels: handed on as a `state`, nothing read.
   *  - Not held (new since, or a copy missing its attachments): read in full and handed on, as before.
   *  - Held from these dates but not listed (`storedIds`): read for its labels alone, 20 units. Gone, or in Trash, it
   *    is deleted, as the history deletes one moved to Trash; otherwise its labels are taken as they are. Its date can
   *    differ from Gmail's, so absence alone deletes nothing.
   *  Between pages `catchUp` delivers the mail that arrived since the recovery began; a message it delivered (`fresh`)
   *  is newer than any listing here, and is left as it delivered it. A message that fails keeps the recovery
   *  incomplete, so the aged-out cursor stays for the next poll. */
  const recoverByComparing = async (
    cb: ProviderSyncCallback,
    signal: AbortSignal,
    syncOpts: ProviderSyncOptions | undefined,
    catchUp: () => Promise<void>,
    fresh: ReadonlySet<string>,
  ): Promise<GmailRecoveryTally> => {
    const failures: unknown[] = [];
    const now = nowOf();
    const listingStart = syncOpts?.listingStart?.();
    const start = listingStart !== undefined ? listingStart : now - Math.max(1, opts.config().backfill_days) * DAY_MS;
    const tally: GmailRecoveryTally = {
      since: start === null ? 'all' : new Date(start).toISOString(), listed: 0, unchanged: 0, relabelled: 0, read: 0, checked: 0, deleted: 0,
    };
    const labelIds = await listLabelIds(signal);
    const listable = new Set(labelIds);
    const stateOf = (id: string, labels: string[]): MailMutationResult => mutationResultFrom({ id, labelIds: labels });
    const failed = (id: string, err: unknown): void => {
      if (signal.aborted) throw new CollectionStoppedError();
      markError(`gmail recovery failed id=${id}`, err);
      failures.push(err);
    };
    let newer: ReadonlySet<string> = new Set();
    // A year at a time, newest first; what two years both list is handled once, by the newer.
    for (const listing of gmailWindowListings(start, now, GMAIL_RECOVERY_SPAN_DAYS)) {
      const { q, to } = listing;
      const from = listing.from ?? 0;
      const ids = await listMessageIds(q, signal);
      const labelsOf = new Map<string, string[]>();
      for (const label of labelIds) {
        for (const id of await listMessageIds(q, signal, label)) {
          const labels = labelsOf.get(id);
          if (labels) labels.push(label);
          else labelsOf.set(id, [label]);
        }
      }
      await catchUp();
      const here = new Set(ids);
      const todo = ids.filter((id) => !newer.has(id));
      tally.listed += todo.length;
      for (let at = 0; at < todo.length; at += GMAIL_RECOVERY_PAGE) {
        const page = todo.slice(at, at + GMAIL_RECOVERY_PAGE);
        const stored = await storedOf(syncOpts?.storedMessages, page);
        for (const id of page) {
          throwIfStopped(signal);
          if (fresh.has(id)) continue;
          try {
            const listed = labelsOf.get(id) ?? [];
            const held = stored.get(id);
            if (held?.complete === true) {
              // A label no listing could show (none of the mailbox's labels) stays as it was.
              const labels = [...listed, ...held.labels.filter((label) => !listable.has(label))];
              if (sameGmailLabels(labels, held.labels)) {
                tally.unchanged++;
                continue;
              }
              // As the poll does with a label change: one that has left the label filter is not handed on.
              if (!applyLabelFilter(labels)) continue;
              await cb({ kind: 'state', source_id: id, state: stateOf(id, labels), recovered: true });
              tally.relabelled++;
              continue;
            }
            if (!held && !applyLabelFilter(listed)) continue;
            const raw = await fetchMessageRaw(id, signal);
            if (!raw || !applyLabelFilter(raw.labelIds)) continue;
            const canonical = await hydrateGmailAttachments(await canonicalizeGmail(raw), signal, raw);
            await cb({ kind: 'updated', source_id: canonical.source_id, message: canonical, recovered: true });
            tally.read++;
            lastSuccessfulSyncAt = nowOf();
          } catch (err) {
            failed(id, err);
          }
        }
        await catchUp();
      }
      const unlisted = (await syncOpts?.storedIds?.(from, to) ?? [])
        .filter((id) => GMAIL_MESSAGE_ID.test(id) && !here.has(id) && !newer.has(id));
      for (let at = 0; at < unlisted.length; at += GMAIL_RECOVERY_PAGE) {
        const page = unlisted.slice(at, at + GMAIL_RECOVERY_PAGE);
        const stored = await storedOf(syncOpts?.storedMessages, page);
        for (const id of page) {
          throwIfStopped(signal);
          if (fresh.has(id)) continue;
          try {
            tally.checked++;
            const labels = await fetchMessageLabels(id, signal);
            if (labels === null || labels.includes(DELETED_LABEL)) {
              await cb({ kind: 'deleted', source_id: id });
              tally.deleted++;
              continue;
            }
            const held = stored.get(id);
            if (held && sameGmailLabels(labels, held.labels)) continue;
            if (!applyLabelFilter(labels)) continue;
            await cb({ kind: 'state', source_id: id, state: stateOf(id, labels), recovered: true });
            tally.relabelled++;
          } catch (err) {
            failed(id, err);
          }
        }
        await catchUp();
      }
      newer = here;
    }
    if (failures.length > 0) throw new AggregateError(failures, 'gmail recovery was incomplete');
    return tally;
  };

  // ── incremental poll ────────────────────────────────────────
  /** `signal` stops the poll between pages and messages; a stopped poll
   *  throws before it writes the watermark, so the next one replays the range
   *  (every delivery in it is an idempotent upsert or delete). */
  /** D-348 §8.8 4e, ruled 2026-12-20 — once per mailbox: the copies a read kept in Trash before Trash counted as
   *  deleted on every read go as a deleted email goes, their facts with them and their stamps kept. Found among the
   *  copies held, not asked of Gmail, so a copy whose message has since left the Trash for good goes too. One that
   *  cannot be read now is left for the next tick, which reads the history all the same. */
  const removeKeptTrash = async (
    cb: ProviderSyncCallback,
    signal: AbortSignal,
    syncOpts?: ProviderSyncOptions,
  ): Promise<void> => {
    if (syncOpts?.storedLabelled === undefined) return;
    if ((await opts.accountStore.get(keptTrashKey())) !== null) return;
    let kept: readonly string[];
    try {
      kept = await syncOpts.storedLabelled(DELETED_LABEL);
    } catch (err) {
      opts.log?.('warn', 'gmail could not list the copies kept in Trash; trying again at the next sync', {
        err: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    for (const id of kept) {
      throwIfStopped(signal);
      await cb({ kind: 'deleted', source_id: id });
    }
    await opts.accountStore.set(keptTrashKey(), String(kept.length));
    if (kept.length > 0) opts.log?.('info', 'gmail removed the copies an earlier read kept in Trash', { removed: kept.length });
  };

  const runHistoryTick = async (
    cb: ProviderSyncCallback,
    signal: AbortSignal,
    syncOpts?: ProviderSyncOptions,
  ): Promise<void> => {
    const watermark = await readHistoryWatermark();
    if (!watermark) {
      // No watermark → either first run skipped (scan error) or the
      // account store lost state. Re-seed from the profile.
      const profile = await getWithRetry<GmailProfile>(`${GMAIL_API_BASE}/profile`, { signal });
      throwIfStopped(signal);
      if (profile) await writeHistoryWatermark(profile.historyId);
      return;
    }
    await removeKeptTrash(cb, signal, syncOpts);
    let pageToken: string | undefined;
    let latestId = watermark;
    let deliveryFailed = false;
    // Set when the history endpoint rejects our cursor as aged-out. Per-attempt
    // local, so a concurrent tick cannot clear or observe it.
    let cursorAgedOut = false;
    const pagination = new ProviderPaginationGuard('gmail history', {
      trustedBaseUrl: GMAIL_API_BASE,
    });
    do {
      const url = new URL(`${GMAIL_API_BASE}/history`);
      url.searchParams.set('startHistoryId', watermark);
      url.searchParams.append('historyTypes', 'messageAdded');
      url.searchParams.append('historyTypes', 'messageDeleted');
      url.searchParams.append('historyTypes', 'labelAdded');
      url.searchParams.append('historyTypes', 'labelRemoved');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      // `treat404AsAbsent: false` — a 404 here is an aged-out `startHistoryId`,
      // not an absent record, and it is PERMANENT until the watermark is
      // rebuilt. It must report a failed attempt (see the recovery below).
      const page = await getWithRetry<GmailHistoryResponse>(pagination.claim(url.toString()), {
        treat404AsAbsent: false,
        onFailureStatus: (status) => { if (status === 404) cursorAgedOut = true; },
        signal,
      });
      if (!page) {
        if (cursorAgedOut) {
          // A profile-only reseed makes the mailbox look healthy again while
          // silently discarding every current message changed during the gap.
          // Capture the replacement boundary first, replay a bounded full list
          // through the same durable callback, and overwrite the invalid cursor
          // only after that replay is acknowledged. If any step fails, retain
          // the old cursor so the next tick retries this recovery path.
          markError('gmail history cursor aged out — running recovery scan', {
            startHistoryId: watermark,
          });
          try {
            const profile = await getWithRetry<GmailProfile>(
              `${GMAIL_API_BASE}/profile`,
              { treat404AsAbsent: false, signal },
            );
            if (
              !profile
              || typeof profile.historyId !== 'string'
              || profile.historyId.length === 0
            ) {
              throw new Error('gmail recovery could not establish a replacement watermark');
            }
            // A (2026-11-28) — the recovery runs inside this poll, so nothing new is filed until it ends. Between its
            // pages, the mail that arrived since the boundary is caught up on; the aged-out cursor is still replaced
            // only once the recovery is done.
            let catchUpFrom = profile.historyId;
            let catchingUp = true;
            const recoveryStarted = nowOf();
            // D-413 slice 1 — what a catch-up delivered is newer than any listing the recovery holds.
            const fresh = new Set<string>();
            const delivered: ProviderSyncCallback = async (event) => {
              await cb(event);
              fresh.add(event.source_id);
            };
            const tally = await recoverByComparing(cb, signal, syncOpts, async () => {
              if (!catchingUp) return;
              throwIfStopped(signal);
              const caught = await catchUpHistory(catchUpFrom, delivered, signal);
              catchUpFrom = caught.next;
              if (caught.refused) catchingUp = false;
            }, fresh);
            // The recovery listed every year (a stopped one throws), so its boundary, or as far past it as the
            // catch-ups delivered, may replace the aged-out cursor.
            throwIfStopped(signal);
            await writeHistoryWatermark(catchUpFrom);
            opts.log?.('info', 'gmail history recovery done', { ...tally, elapsed_ms: nowOf() - recoveryStarted });
          } catch (err) {
            // A stop leaves the aged-out cursor for the next poll to recover.
            if (signal.aborted) throw err;
            outcomes.noteFailure(
              err instanceof OAuthError
                ? classifyOAuthFailure(err.status, err.oauth_error)
                : 'transient',
            );
            markError('gmail history recovery scan failed', err);
          }
        }
        return;
      }
      for (const entry of page.history ?? []) {
        throwIfStopped(signal);
        if (!(await deliverHistoryEntry(entry, cb, signal))) deliveryFailed = true;
        if (entry.id && Number(entry.id) > Number(latestId)) latestId = entry.id;
      }
      pageToken = readProviderStringContinuation(
        page.nextPageToken,
        'gmail history',
      );
      if (page.historyId && Number(page.historyId) > Number(latestId)) {
        latestId = page.historyId;
      }
    } while (pageToken);
    // Keep the old historyId if any callback failed. Gmail will replay the
    // drained history range on the next scheduled tick; successful callbacks
    // are idempotent collection upserts/deletes, while the failed item gets
    // another chance. A poison item remains visible as a failed outcome rather
    // than being silently skipped.
    if (deliveryFailed) return;
    throwIfStopped(signal);
    if (latestId !== watermark) await writeHistoryWatermark(latestId);
    lastSuccessfulSyncAt = nowOf();
  };

  const defaultScheduler: ProviderPollScheduler = (cb, intervalMs) =>
    startDrainingInterval({
      tick: cb,
      intervalMs,
      onError: (err) => markError('gmail poll tick failed', err),
    });

  // ── outbound send (D-127 P1.3) ──────────────────────────────
  //
  // Status mapping mirrors P1.2 § severity classification:
  //   401 / 403  → MAIL_SEND_AUTH_FAILED   (recoverable: re-enroll), a 403
  //                 only when its reason is a credential's (`classifyMailApiStatus`)
  //   429, quota 403 → MAIL_SEND_NETWORK_FAILED (throttled: nothing sent)
  //   413, or over the upload address's limit → MAIL_SEND_MESSAGE_REFUSED
  //   4xx other → MAIL_SEND_RECIPIENT_INVALID (typo / rejected addr)
  //   5xx        → MAIL_SEND_NETWORK_FAILED (transient)
  //
  // Token refresh runs once on the initial 401 (matches `getWithRetry`
  // for read paths); a second 401 after refresh indicates the user
  // revoked or downgraded scopes, so we surface AUTH_FAILED upstream.
  /** D-264 — `POST users/me/drafts`, or `PUT users/me/drafts/{id}` to supersede.
   *
   *  Gmail's draft id is NOT the message id, and `drafts.update` keys on the
   *  DRAFT id — so that is what `source_id` carries. Handing back the message
   *  id would make every re-export create a new draft while looking correct.
   *
   *  Update keeps the same draft id, so a third export supersedes the second
   *  rather than accumulating. A failed update falls back to creating a new
   *  draft with `replaced: false` + a warning: the owner keeps the edit and is
   *  told there are now two copies. */
  /** D-408 — the thread, in this mailbox, of the email a reply answers: one `rfc822msgid:` search, as D-318's
   *  `lookupSentReplies` finds a request's. `undefined` when the mailbox holds no such email: the reply then starts a
   *  thread of its own, as an Outlook reply to an email its mailbox does not hold does. A refused search is
   *  `refused`'s to answer, so no copy is filed outside its thread because a search failed. */
  const replyThreadOf = async (
    inReplyTo: string, refused: (status: number, text: string) => never,
  ): Promise<string | undefined> => {
    const id = normalizeRfcMessageId(inReplyTo);
    if (id === undefined || id === '') return undefined;
    const url = new URL(`${GMAIL_API_BASE}/messages`);
    url.searchParams.set('q', `rfc822msgid:${id}`);
    url.searchParams.set('maxResults', '1');
    let page = await gmailGet<GmailMessageList>(url.toString(), { accessToken: await ensureToken(false), fetcher });
    if (!page.ok && page.status === 401 && !opts.managedFetcher) {
      page = await gmailGet<GmailMessageList>(url.toString(), { accessToken: await ensureToken(true), fetcher });
    }
    if (!page.ok) return refused(page.status, page.text);
    const threadId = page.data.messages?.[0]?.threadId;
    return typeof threadId === 'string' && threadId.length > 0 ? threadId : undefined;
  };

  const saveDraftImpl = async (
    msg: OutgoingMessage,
    prior?: { source_id: string },
  ): Promise<SavedDraftMeta> => {
    const savedAt = nowOf();
    const raw = base64UrlEncode(buildGmailRfc5322(msg, savedAt));
    // D-408 — Gmail files a message into a thread only when the request names it (`threadId`): the headers and the
    // subject thread it for the recipient, not in the owner's own Gmail ("Managing threads": the requested threadId
    // must be specified on the Message or Draft.Message). D-318 names it for email chat's sends; a reply's draft named
    // none, so it sat in the owner's Drafts as a conversation of its own. Found before the first write, below.
    let threadId: string | undefined = msg.thread_id;

    const call = async (url: string, method: 'POST' | 'PUT'): Promise<Response> => {
      const attempt = async (token: string | undefined) => fetcher(url, {
        method,
        headers: { ...oauthAuthorizationHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { raw, ...(threadId ? { threadId } : {}) } }),
      });
      let res = await attempt(await ensureToken(false));
      if (res.status === 401 && !opts.managedFetcher) res = await attempt(await ensureToken(true));
      return res as Response;
    };
    const throwDraftError = (status: number, text: string): never => {
      const detail = { kind: 'gmail' as const, slug: opts.slug, status };
      if (status === 401 || status === 403) {
        markError(`gmail draft auth ${status}`, text);
        throw new IngredientError('MAIL_DRAFT_AUTH_FAILED',
          `Gmail rejected the draft save (${status}): ${text.slice(0, 200)}`, detail);
      }
      if (status >= 400 && status < 500) {
        throw new IngredientError('MAIL_DRAFT_WRITE_FAILED',
          `Gmail rejected the draft (${status}): ${text.slice(0, 200)}`, detail);
      }
      markError(`gmail draft transient ${status}`, text);
      throw new IngredientError('MAIL_DRAFT_NETWORK_FAILED',
        `Gmail draft save failed transiently (${status}): ${text.slice(0, 200)}`, detail);
    };
    const readDraftId = async (res: Response, status: number): Promise<string> => {
      const data = (await res.json()) as { id?: string } | null;
      if (!data || typeof data.id !== 'string' || data.id.length === 0) {
        throw new IngredientError('MAIL_DRAFT_NETWORK_FAILED',
          'Gmail draft save returned a malformed response (missing id)',
          { kind: 'gmail', slug: opts.slug, status });
      }
      return data.id;
    };

    // An update keeps the draft in its thread too: `drafts.update` replaces the draft's message.
    if (threadId === undefined && msg.in_reply_to) threadId = await replyThreadOf(msg.in_reply_to, throwDraftError);

    if (prior) {
      const res = await call(
        `${GMAIL_API_BASE}/drafts/${encodeURIComponent(prior.source_id)}`, 'PUT',
      );
      if (res.ok) {
        lastSuccessfulSyncAt = nowOf();
        return { source_id: await readDraftId(res, res.status), saved_at: savedAt, replaced: true };
      }
      const text = await res.text().catch(() => '');
      // A grant problem fails the create too; surface it instead of retrying
      // into the same wall.
      if (res.status === 401 || res.status === 403) throwDraftError(res.status, text);
      const created = await call(`${GMAIL_API_BASE}/drafts`, 'POST');
      if (!created.ok) throwDraftError(created.status, await created.text().catch(() => ''));
      lastSuccessfulSyncAt = nowOf();
      return {
        source_id: await readDraftId(created, created.status), saved_at: savedAt, replaced: false,
        warnings: [{ code: 'MAIL_DRAFT_PRIOR_NOT_REMOVED',
          message: `the earlier draft ${prior.source_id} could not be updated `
            + `(${res.status}); a new draft was saved instead` }],
      };
    }

    const res = await call(`${GMAIL_API_BASE}/drafts`, 'POST');
    if (!res.ok) throwDraftError(res.status, await res.text().catch(() => ''));
    lastSuccessfulSyncAt = nowOf();
    return { source_id: await readDraftId(res, res.status), saved_at: savedAt, replaced: false };
  };

  /** The request a message goes in: JSON with `raw` at the metadata address, or,
   *  with files, the message itself at the upload address. */
  const sendRequest = (msg: OutgoingMessage, rfc822: string): {
    url: string; contentType: string; body: string; timeoutMs?: number;
  } => {
    // D-318 step 5 — a reply joins the sending mailbox's thread only when it
    // names it (the headers and subject alone thread it for the recipient).
    const metadata = msg.thread_id ? { threadId: msg.thread_id } : {};
    if ((msg.attachments ?? []).length === 0) {
      return {
        url: `${GMAIL_API_BASE}/messages/send`,
        contentType: 'application/json',
        body: JSON.stringify({ raw: base64UrlEncode(rfc822), ...metadata }),
      };
    }
    const bytes = Buffer.byteLength(rfc822, 'utf-8');
    if (bytes > GMAIL_UPLOAD_MESSAGE_MAX_BYTES) {
      // The message, not a recipient: sent again, it is refused again.
      throw new IngredientError(
        'MAIL_SEND_MESSAGE_REFUSED',
        `The message is ${(bytes / 1_048_576).toFixed(1)} MB with its files, and Gmail takes `
          + `up to ${(GMAIL_UPLOAD_MESSAGE_MAX_BYTES / 1_048_576).toFixed(0)} MB, so it was not sent. `
          + 'Send fewer or smaller files.',
        { kind: 'gmail', slug: opts.slug, not_sent: true,
          message_bytes: bytes, max_bytes: GMAIL_UPLOAD_MESSAGE_MAX_BYTES },
      );
    }
    const boundary = `recued_upload_${randomUUID()}`;
    return {
      url: GMAIL_UPLOAD_SEND_URL,
      contentType: `multipart/related; boundary=${boundary}`,
      body: [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        `--${boundary}`,
        'Content-Type: message/rfc822',
        '',
        rfc822,
        `--${boundary}--`,
      ].join('\r\n'),
      timeoutMs: mailUploadDeadlineMs(bytes),
    };
  };

  const sendImpl = async (msg: OutgoingMessage, boundary?: MailDispatchBoundary): Promise<SentMessageMeta> => {
    const sentAt = nowOf();
    const rfc822 = buildGmailRfc5322(msg, sentAt);
    /** The search for the email a reply answers was refused: nothing was sent. */
    const refusedBeforeSend = (status: number, text: string): never => {
      const detail = { kind: 'gmail' as const, slug: opts.slug, status, not_sent: true };
      const throttled = status === 429 || (status === 403 && classifyMailApiStatus(status, text) === 'transient');
      if (!throttled && (status === 401 || status === 403)) {
        markError(`gmail send auth ${status}`, text);
        throw new IngredientError('MAIL_SEND_AUTH_FAILED',
          `Gmail refused the search for the email this replies to (${status}), so nothing was sent: ${text.slice(0, 200)}`, detail);
      }
      markError(`gmail send search ${status}`, text);
      throw new IngredientError('MAIL_SEND_NETWORK_FAILED',
        `Gmail could not search for the email this replies to (${status}), so nothing was sent: ${text.slice(0, 200)}`, detail);
    };
    // D-408 — a reply joins the email's thread in the owner's Gmail, as its draft does (`replyThreadOf`): Gmail files a
    // message into a thread only when the request names it. Email chat names its own (D-318 step 5); every other reply
    // named none, so a reply sent from Recued started a conversation of its own in the owner's Gmail. Found before
    // anything is sent: a refused or failed search sends nothing and says so (`not_sent`), never "it may have gone".
    // Email chat's retry without a thread Gmail refused is looked up here like any reply: it joins the thread the
    // mailbox still holds, or, the email gone with its thread, starts its own.
    let threadId = msg.thread_id;
    if (threadId === undefined && msg.in_reply_to) {
      try {
        threadId = await replyThreadOf(msg.in_reply_to, refusedBeforeSend);
      } catch (err) {
        if (err instanceof IngredientError) throw err;
        markError('gmail send search failed', err);
        throw new IngredientError('MAIL_SEND_NETWORK_FAILED',
          `Gmail could not search for the email this replies to, so nothing was sent: ${err instanceof Error ? err.message.slice(0, 200) : 'the request failed'}`,
          { kind: 'gmail', slug: opts.slug, not_sent: true });
      }
    }
    const request = sendRequest(threadId === undefined ? msg : { ...msg, thread_id: threadId }, rfc822);

    const signIn = (force: boolean) => ensureToken(force).catch((error: unknown) => { throw beforeTheSend(error); });
    const post = async (token: string | undefined) => {
      boundary?.assertActive();
      return fetcher(request.url, {
        method: 'POST',
        headers: {
          ...oauthAuthorizationHeaders(token),
          'Content-Type': request.contentType,
        },
        body: request.body,
        ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
      }).catch((error: unknown) => { throw unansweredSend(error, { kind: 'gmail', slug: opts.slug }); });
    };

    let res = await post(await signIn(false));
    if (res.status === 401 && !opts.managedFetcher) {
      res = await post(await signIn(true));
    }

    if (!res.ok) {
      const answer = await res.text().catch(() => '');
      const text = withoutWithheld(answer, boundary?.withhold);
      const detail = {
        kind: 'gmail' as const,
        slug: opts.slug,
        status: res.status,
        // A 4xx is Gmail REFUSING the request: nothing was sent, so the send
        // claim may start afresh. A 5xx proves nothing either way.
        ...(res.status >= 400 && res.status < 500 ? { not_sent: true } : {}),
      };
      // Gmail sends quota as 403 too (`rateLimitExceeded`): only a credential's
      // reason is one (`classifyMailApiStatus`). Throttled, a send goes later;
      // read as auth or as a recipient, it told the owner to reconnect a good
      // account or check addresses that were right.
      const throttled = res.status === 429
        || (res.status === 403 && classifyMailApiStatus(res.status, answer) === 'transient');
      if (!throttled && (res.status === 401 || res.status === 403)) {
        markError(`gmail send auth ${res.status}`, text);
        throw new IngredientError(
          'MAIL_SEND_AUTH_FAILED',
          `Gmail rejected the send (${res.status}): ${text.slice(0, 200)}`,
          detail,
        );
      }
      if (throttled) {
        markError(`gmail send throttled ${res.status}`, text);
        throw new IngredientError(
          'MAIL_SEND_NETWORK_FAILED',
          `Gmail throttled the send (${res.status}): ${text.slice(0, 200)}`,
          detail,
        );
      }
      // Too large: the message, not a recipient. Sent again, it is refused again.
      if (res.status === 413) {
        throw new IngredientError(
          'MAIL_SEND_MESSAGE_REFUSED',
          `Gmail refused the message as too large (${res.status}): ${text.slice(0, 200)}`,
          detail,
        );
      }
      if (res.status >= 400 && res.status < 500) {
        throw new IngredientError(
          'MAIL_SEND_RECIPIENT_INVALID',
          `Gmail rejected a recipient (${res.status}): ${text.slice(0, 200)}`,
          detail,
        );
      }
      markError(`gmail send transient ${res.status}`, text);
      throw new IngredientError(
        'MAIL_SEND_NETWORK_FAILED',
        `Gmail send failed transiently (${res.status}): ${text.slice(0, 200)}`,
        detail,
      );
    }

    const data = (await res.json()) as { id?: string; threadId?: string };
    if (!data || typeof data.id !== 'string' || data.id.length === 0) {
      throw new IngredientError(
        'MAIL_SEND_NETWORK_FAILED',
        'Gmail send returned a malformed response (missing id)',
        { kind: 'gmail', slug: opts.slug, status: res.status },
      );
    }
    lastSuccessfulSyncAt = nowOf();
    return {
      // Spec § 1.3 — Gmail's server-assigned id doubles as the
      // Message-Id surface for the warehouse: the next inbound
      // history tick indexes the Sent record under the same id.
      source_id: data.id,
      message_id: data.id,
      sent_at: sentAt,
      thread_id: data.threadId,
    };
  };

  const reconciliationHeaderValues = (parsed: ParsedMail): string[] => {
    const key = MAIL_RECONCILIATION_ID_HEADER.toLowerCase();
    return parsed.headerLines
      .filter((header) => header.key.toLowerCase() === key)
      .map((header) => {
        const colon = header.line.indexOf(':');
        return colon >= 0 ? header.line.slice(colon + 1).trim() : '';
      });
  };

  const gmailMetadataReconciliationHeaderValues = (
    message: GmailMessageMetadataPayload,
  ): string[] => (message.payload?.headers ?? [])
    .filter((header) => header.name?.toLowerCase()
      === MAIL_RECONCILIATION_ID_HEADER.toLowerCase())
    .map((header) => header.value ?? '');

  const gmailReconciliationCandidate = async (
    msg: GmailMessagePayload,
  ): Promise<MailSentReconciliationCandidate> => {
    if (!msg.raw) throw new Error(`gmail message ${msg.id} missing raw body`);
    if (!(msg.labelIds ?? []).includes('SENT')) {
      throw new Error(`gmail message ${msg.id} left Sent during reconciliation`);
    }
    const maxEncodedSourceBytes = 4 * Math.ceil(
      MAIL_SENT_RECONCILIATION_MAX_SOURCE_BYTES / 3,
    ) + 4;
    if (Buffer.byteLength(msg.raw, 'ascii') > maxEncodedSourceBytes) {
      throw new Error(`gmail message ${msg.id} exceeds the reconciliation source cap`);
    }
    const source = base64UrlDecode(msg.raw);
    if (source.length > MAIL_SENT_RECONCILIATION_MAX_SOURCE_BYTES) {
      throw new Error(`gmail message ${msg.id} exceeds the reconciliation source cap`);
    }
    const parsed = await simpleParser(source);
    const sentAt = msg.internalDate ? Number(msg.internalDate) : parsed.date?.getTime();
    if (!Number.isSafeInteger(sentAt) || (sentAt as number) < 0) {
      throw new Error(`gmail message ${msg.id} missing a safe provider timestamp`);
    }
    return {
      source_id: msg.id,
      rfc_message_id: parsed.messageId ?? undefined,
      reconciliation_header_values: reconciliationHeaderValues(parsed),
      to: addressToStringList(parsed.to),
      cc: addressToStringList(parsed.cc),
      bcc: addressToStringList(parsed.bcc),
      subject: parsed.subject ?? '',
      sent_at: sentAt as number,
      attachments: parsedReconciliationAttachmentParts(parsed),
      attachment_set_complete: true,
    };
  };

  /** D-318 step 2 — proof (a): the messages this account SENT that carry one
   *  Message-ID. `rfc822msgid:` finds them in one search; the `SENT` label on
   *  each is Gmail's own record that this account sent it, and each hit's
   *  Message-ID header is compared exactly. */
  const lookupSentByMessageId = async (
    query: MailSentByMessageIdQuery,
  ): Promise<MailSentByMessageIdResult> => {
    try {
      const url = new URL(`${GMAIL_API_BASE}/messages`);
      url.searchParams.set('q', `rfc822msgid:${query.rfc_message_id}`);
      url.searchParams.append('labelIds', 'SENT');
      url.searchParams.set('maxResults', String(MAIL_SENT_BY_MESSAGE_ID_MAX_MATCHES));
      const waits = lookupQuotaWaits();
      const page = await getReconciliationSource<GmailMessageList>(url.toString(), waits);
      const matches: MailSentByMessageIdMatch[] = [];
      for (const ref of (page.messages ?? []).slice(0, MAIL_SENT_BY_MESSAGE_ID_MAX_MATCHES)) {
        const metadataUrl = new URL(`${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}`);
        metadataUrl.searchParams.set('format', 'metadata');
        for (const header of ['Message-ID', 'To', 'Subject']) {
          metadataUrl.searchParams.append('metadataHeaders', header);
        }
        const metadata = await getReconciliationSource<GmailMessageMetadataPayload>(metadataUrl.toString(), waits);
        if (!(metadata.labelIds ?? []).includes('SENT')) continue;
        const headerOf = (name: string): string => (metadata.payload?.headers ?? [])
          .find((header) => header.name?.toLowerCase() === name)?.value?.replace(/[\r\n]+/g, ' ') ?? '';
        if (normalizeRfcMessageId(headerOf('message-id')) !== query.rfc_message_id) continue;
        // The address list and an encoded subject, read by the same parser as a
        // synced message.
        const parsed = await simpleParser(Buffer.from(`To: ${headerOf('to')}\r\nSubject: ${headerOf('subject')}\r\n\r\n`));
        const sentAt = Number(metadata.internalDate);
        matches.push({
          to: addressToStringList(parsed.to),
          subject: parsed.subject ?? '',
          sent_at: Number.isFinite(sentAt) ? sentAt : 0,
        });
      }
      return matches.length > 0 ? { status: 'found', matches } : { status: 'not_found' };
    } catch (err) {
      markError('gmail sent lookup by message id failed', err);
      return { status: 'unavailable', reason: 'provider_error' };
    }
  };

  /** D-318 — the replies this account SENT to one Message-ID: has the chat
   *  mailbox answered this request? An answer is sent into the request's own
   *  thread (§2.5), so one `rfc822msgid:` search finds the request and names
   *  its thread, and the thread's `SENT` messages whose In-Reply-To is exactly
   *  that id are the replies. */
  const lookupSentReplies = async (
    query: MailSentRepliesQuery,
  ): Promise<MailSentRepliesResult> => {
    try {
      const url = new URL(`${GMAIL_API_BASE}/messages`);
      url.searchParams.set('q', `rfc822msgid:${query.rfc_message_id}`);
      url.searchParams.set('maxResults', '5');
      const waits = lookupQuotaWaits();
      const page = await getReconciliationSource<GmailMessageList>(url.toString(), waits);
      const threads = [...new Set((page.messages ?? []).map((ref) => ref.threadId).filter((id) => typeof id === 'string' && id.length > 0))];
      const matches: MailSentReplyMatch[] = [];
      for (const threadId of threads.slice(0, 2)) {
        const threadUrl = new URL(`${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}`);
        threadUrl.searchParams.set('format', 'metadata');
        for (const header of ['In-Reply-To', MAIL_RECONCILIATION_ID_HEADER]) {
          threadUrl.searchParams.append('metadataHeaders', header);
        }
        const thread = await getReconciliationSource<{ messages?: GmailMessageMetadataPayload[] }>(threadUrl.toString(), waits);
        for (const message of thread.messages ?? []) {
          if (matches.length >= MAIL_SENT_REPLIES_MAX_MATCHES) break;
          if (!(message.labelIds ?? []).includes('SENT')) continue;
          const headerOf = (name: string): string | undefined => (message.payload?.headers ?? [])
            .find((header) => header.name?.toLowerCase() === name)?.value;
          if (normalizeRfcMessageId(headerOf('in-reply-to')) !== query.rfc_message_id) continue;
          const sentAt = Number(message.internalDate);
          matches.push({
            reconciliation_id: headerOf(MAIL_RECONCILIATION_ID_HEADER)?.trim() || null,
            sent_at: Number.isFinite(sentAt) ? sentAt : 0,
          });
        }
      }
      return matches.length > 0 ? { status: 'found', matches } : { status: 'not_found' };
    } catch (err) {
      markError('gmail sent replies lookup failed', err);
      return { status: 'unavailable', reason: 'provider_error' };
    }
  };

  const lookupSentByReconciliationId = async (
    query: MailSentReconciliationQuery,
  ): Promise<MailSentReconciliationResult> => {
    assertMailSentReconciliationQuery(query);
    const candidates: MailSentReconciliationCandidate[] = [];
    let pageToken: string | undefined;
    const pagination = new ProviderPaginationGuard('gmail sent reconciliation', {
      trustedBaseUrl: GMAIL_API_BASE,
    });
    const waits = lookupQuotaWaits();
    try {
      do {
        const remaining = MAIL_SENT_RECONCILIATION_MAX_SCAN - candidates.length;
        if (remaining <= 0) {
          return evaluateMailSentReconciliationCandidates(query, candidates, false);
        }
        const url = new URL(`${GMAIL_API_BASE}/messages`);
        // Search one slightly wider provider window, then enforce millisecond
        // bounds against each fetched source message in the shared verifier.
        const afterSeconds = Math.max(0, Math.floor(query.sent_after / 1_000) - 1);
        const beforeSeconds = Math.ceil(query.sent_before / 1_000) + 1;
        url.searchParams.set('q', `after:${afterSeconds} before:${beforeSeconds}`);
        url.searchParams.append('labelIds', 'SENT');
        url.searchParams.set('maxResults', String(Math.min(50, remaining)));
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const page = await getReconciliationSource<GmailMessageList>(
          pagination.claim(url.toString()),
          waits,
        );
        for (const ref of page.messages ?? []) {
          if (candidates.length >= MAIL_SENT_RECONCILIATION_MAX_SCAN) {
            return evaluateMailSentReconciliationCandidates(query, candidates, false);
          }
          const metadataUrl = new URL(
            `${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}`,
          );
          metadataUrl.searchParams.set('format', 'metadata');
          for (const header of [
            MAIL_RECONCILIATION_ID_HEADER,
            'Message-ID',
            'To',
            'Subject',
          ]) {
            metadataUrl.searchParams.append('metadataHeaders', header);
          }
          const metadata = await getReconciliationSource<GmailMessageMetadataPayload>(
            metadataUrl.toString(),
            waits,
          );
          const headerValues = gmailMetadataReconciliationHeaderValues(metadata);
          if (!headerValues.some((value) => value.trim() === query.reconciliation_id)) {
            candidates.push({
              source_id: metadata.id,
              reconciliation_header_values: headerValues,
              to: [],
              cc: [],
              bcc: [],
              subject: '',
              sent_at: 0,
              attachments: [],
              attachment_set_complete: false,
            });
            continue;
          }
          if (
            !Number.isSafeInteger(metadata.sizeEstimate)
            || metadata.sizeEstimate! <= 0
            || metadata.sizeEstimate! > MAIL_SENT_RECONCILIATION_MAX_SOURCE_BYTES
          ) {
            candidates.push({
              source_id: metadata.id,
              reconciliation_header_values: headerValues,
              to: [],
              cc: [],
              bcc: [],
              subject: '',
              sent_at: 0,
              attachments: [],
              attachment_set_complete: false,
            });
            continue;
          }
          const raw = await getReconciliationSource<GmailMessagePayload>(
            `${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}?format=raw`,
            waits,
          );
          candidates.push(await gmailReconciliationCandidate(raw));
        }
        pageToken = readProviderStringContinuation(
          page.nextPageToken,
          'gmail sent reconciliation',
        );
        if (pageToken && candidates.length >= MAIL_SENT_RECONCILIATION_MAX_SCAN) {
          return evaluateMailSentReconciliationCandidates(query, candidates, false);
        }
      } while (pageToken);
      lastSuccessfulSyncAt = nowOf();
      return evaluateMailSentReconciliationCandidates(query, candidates, true);
    } catch (err) {
      markError('gmail sent reconciliation lookup failed', err);
      return {
        status: 'unavailable',
        reason: 'provider_error',
        scanned_candidates: candidates.length,
      };
    }
  };

  // ── D-239 write-back ────────────────────────────────────────────
  //
  // All four verbs ride one endpoint family. `messages/{id}/modify`
  // echoes the FULL post-modification resource (including `labelIds`),
  // which is what makes this verified-then-reflected for free: the state
  // we hand back to the collection is Gmail's own answer, not our
  // optimistic guess at what the request did.

  /** Translate a mutation response's status into the typed adapter error.
   *  Deliberately NOT shared with `throwSendError`'s vocabulary: a send's
   *  4xx means "bad recipient", a mutation's 4xx means "no such message
   *  or label", and collapsing them would hand recipe authors a
   *  `fail_on` branch that names the wrong cause. */
  const throwGmailMutationError = (
    status: number,
    text: string,
    verb: string,
  ): never => {
    const detail = `gmail ${verb} (${status}): ${text.slice(0, 200)}`;
    if (status === 401) {
      markError(`gmail ${verb} auth ${status}`, text);
      throw new MailAdapterError('auth_expired', detail);
    }
    if (status === 403) {
      markError(`gmail ${verb} forbidden ${status}`, text);
      // 403 on Gmail is overloaded — insufficient scope AND rate limit both
      // land here — so the body's `reason` is the only honest discriminator.
      // Guessing "permission" on a rate limit would tell the user to
      // re-enroll a grant that is perfectly fine.
      throw new MailAdapterError(
        /rateLimitExceeded|userRateLimitExceeded/i.test(text)
          ? 'quota_exceeded'
          : 'permission_denied',
        detail,
      );
    }
    if (status === 404) throw new MailAdapterError('message_not_found', detail);
    if (status === 429) throw new MailAdapterError('quota_exceeded', detail);
    if (status >= 400 && status < 500) {
      // A 400 from `modify` is a bad label id — the closest honest code,
      // since the only caller-named resource besides the message is a label.
      throw new MailAdapterError('folder_not_found', detail);
    }
    markError(`gmail ${verb} transient ${status}`, text);
    // ⛔ 5xx is the OUTCOME-UNKNOWN case. Gmail may well have applied the
    // change before failing to tell us. The warehouse must not move.
    throw new MailAdapterError('io_error', `${detail} — outcome unknown, the change may have been applied`);
  };

  /** POST to a message sub-resource with the same one-shot 401-refresh
   *  contract the read paths use. */
  const mutateMessage = async (
    id: string,
    path: string,
    body: Record<string, unknown>,
    verb: string,
  ): Promise<GmailMessageLabelsPayload> => {
    const url = `${GMAIL_API_BASE}/messages/${encodeURIComponent(id)}/${path}`;
    const post = async (token: string | undefined) => fetcher(url, {
      method: 'POST',
      headers: {
        ...oauthAuthorizationHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    let res: Awaited<ReturnType<HttpFetcher>>;
    try {
      res = await post(await ensureToken(false));
      if (res.status === 401 && !opts.managedFetcher) res = await post(await ensureToken(true));
    } catch (err) {
      // A thrown fetch is a transport failure — no response at all, so we
      // cannot know whether Gmail saw the request.
      markError(`gmail ${verb} transport failure`, err);
      throw new MailAdapterError(
        'io_error',
        `gmail ${verb} could not reach the provider — outcome unknown`,
        err,
      );
    }
    if (!res.ok) {
      throwGmailMutationError(res.status, await res.text().catch(() => ''), verb);
    }
    const data = (await res.json().catch(() => null)) as GmailMessageLabelsPayload | null;
    if (!data || typeof data.id !== 'string' || data.id.length === 0) {
      // A 2xx we cannot read is still an unverified outcome: the change
      // almost certainly landed, but we have no state to reflect, so the
      // next sync tick — not a guess — settles it.
      throw new MailAdapterError(
        'io_error',
        `gmail ${verb} returned a malformed response — outcome unknown`,
      );
    }
    lastSuccessfulSyncAt = nowOf();
    return data;
  };

  /** Fold Gmail's post-mutation `labelIds` into the shared result shape,
   *  reusing the SAME `pickFolder` priority the read path uses so a
   *  mutated row's `folder` is comparable with a synced one. */
  const mutationResultFrom = (data: GmailMessageLabelsPayload): MailMutationResult => {
    const labels = data.labelIds ?? [];
    return {
      // Gmail is the one provider whose id survives a label change, but we
      // still read it back rather than echoing the input — the response is
      // the authority on every other field, and making the id the one
      // exception invites a future divergence nobody would notice.
      source_id: data.id,
      is_read: !labels.includes(GMAIL_UNREAD_LABEL),
      is_flagged: labels.includes(GMAIL_STARRED_LABEL),
      folder_or_label: pickFolder(labels),
      labels,
    };
  };

  const markImpl = async (args: {
    source_id: string;
    read: boolean;
  }): Promise<MailMutationResult> => mutationResultFrom(
    await mutateMessage(
      args.source_id,
      'modify',
      args.read
        ? { removeLabelIds: [GMAIL_UNREAD_LABEL] }
        : { addLabelIds: [GMAIL_UNREAD_LABEL] },
      'mark',
    ),
  );

  const flagImpl = async (args: {
    source_id: string;
    flagged: boolean;
  }): Promise<MailMutationResult> => mutationResultFrom(
    await mutateMessage(
      args.source_id,
      'modify',
      args.flagged
        ? { addLabelIds: [GMAIL_STARRED_LABEL] }
        : { removeLabelIds: [GMAIL_STARRED_LABEL] },
      'flag',
    ),
  );

  const moveImpl = async (args: {
    source_id: string;
    destination: MailMoveDestination;
  }): Promise<MailMutationResult> => {
    const add = args.destination.add_labels ?? [];
    const remove = args.destination.remove_labels ?? [];
    if (add.length === 0 && remove.length === 0) {
      // ⛔ Refuse rather than translate. `destination.folder` is the IMAP /
      // Graph form; Gmail has no folders, and picking "the label that most
      // resembles that path" is how a message ends up somewhere the caller
      // never named. The dispatcher raises this before we are reached, so
      // this is the second fence, not the first.
      throw new MailAdapterError(
        'folder_not_found',
        'gmail move requires add_labels / remove_labels — a folder path has no Gmail equivalent',
      );
    }
    const data = await mutateMessage(
      args.source_id,
      'modify',
      {
        ...(add.length > 0 ? { addLabelIds: add } : {}),
        ...(remove.length > 0 ? { removeLabelIds: remove } : {}),
      },
      'move',
    );
    if (data.id !== args.source_id) {
      throw new MailAdapterError('io_error', 'Gmail did not confirm the selected message after the change');
    }
    // An omitted list may mean the last label was removed. Check the message
    // before reflecting an empty label set.
    let labels = data.labelIds;
    if (labels === undefined) {
      try { labels = await fetchMessageLabels(args.source_id, lifecycle.signal) ?? undefined; }
      catch (cause) { throw new MailAdapterError('io_error', 'Gmail could not check the labels after the change', cause); }
    }
    if (!Array.isArray(labels) || labels.some(label => typeof label !== 'string')) {
      throw new MailAdapterError('io_error', 'Gmail did not confirm the message labels after the change');
    }
    return mutationResultFrom({ id: data.id, labelIds: labels });
  };

  const deleteImpl = async (args: { source_id: string }): Promise<void> => {
    // `trash`, never `delete`. Gmail's DELETE is an immediate permanent
    // purge with no recovery; `trash` is the gesture the user's own client
    // performs, and it stays reversible for 30 days. The control-plane
    // promise is that actions are reversible — a kernel op must not be
    // more destructive than the button next to it in Gmail's own UI.
    await mutateMessage(args.source_id, 'trash', {}, 'delete');
  };

  // Derive capability and method together at construction. Direct accounts
  // use granted scopes; managed accounts require an explicit owner switch,
  // with vendor permission still enforced on the actual request.
  // Tolerant match — a provider need not echo a scope in the form it was
  // requested, and an exact miss makes send silently unavailable (see
  // `grantedScopesInclude`).
  const sendCapable = opts.nativeSendEnabled !== false && (opts.managedFetcher ? opts.managedSendEnabled === true : grantedScopesInclude(
    opts.config().granted_scopes ?? [],
    GMAIL_SEND_SCOPE,
  ));
  const accountEmail = opts.config().account_email ?? '';
  // D-239 — same lockstep discipline as `sendCapable`, and the same
  // tolerant scope match for direct accounts. Managed mutation opt-in does
  // not assert that the broker's vendor account granted modification.
  const mutationCapable = opts.nativeMutationEnabled !== false && (opts.managedFetcher ? opts.managedMutationEnabled === true : grantedScopesInclude(
    opts.config().granted_scopes ?? [],
    GMAIL_MODIFY_SCOPE,
  ));

  return {
    kind: 'gmail',
    slug: opts.slug,
    // The history id persists in the account store, and an expired one lists
    // the window again (the history 404 path).
    resumesFromCursor: true,
    // D-413 slice 2 — the read writes the history position before it lists, and confirms access only once a listing
    // page has answered, so the history poll can run beside it.
    liveBesideFirstRead: true,
    paceRead: (signal?: AbortSignal) => bulkPace(GMAIL_FULL_READ_UNITS, signal),
    sendCapable,
    mutationCapable,
    // D-264 — creating a draft needs the same grant mutation does
    // (`GMAIL_MODIFY_SCOPE`), so the VALUE coincides here. Kept as its own field
    // because the QUESTIONS differ: a later change to what counts as
    // mutation must not silently redefine what counts as draftable.
    draftCapable: mutationCapable,
    ...(mutationCapable ? { saveDraft: saveDraftImpl } : {}),
    accountEmail,

    async connect() {
      // `sync.stop()` closes the provider and a later `sync.start()` reuses it
      // (the vault lock edge): a new connection gets a new signal.
      if (lifecycle.signal.aborted) lifecycle = new AbortController();
      try {
        await ensureToken(false);
      } catch (err) {
        if (err instanceof OAuthError) markError('gmail connect token refresh failed', err);
        throw err;
      }
    },

    async initialScan(scanOpts) {
      const signal = lifecycle.signal;
      await outcomes.run('initial_scan', () => runInitialScan(scanOpts, signal));
    },

    async startSync(cb, syncOpts?: ProviderSyncOptions) {
      const scheduler = opts.scheduler ?? defaultScheduler;
      const intervalMs = Math.max(1, opts.config().poll_seconds) * 1000;
      const session = lifecycle.signal;
      // Every tick is wrapped, not just the first — the scheduled ones are
      // precisely the attempts whose failures used to vanish into `markError`.
      // A scheduled poll gets its loop's signal; a test scheduler calls it bare.
      const tick = (signal?: AbortSignal): Promise<void> =>
        outcomes.run('poll', () => runHistoryTick(cb, signal ?? session, syncOpts));
      // Run an immediate tick so testers don't need to wait for the
      // first interval.
      await tick(session);
      // Closed during that first poll: start no loop that nothing would stop.
      if (session.aborted) throw new CollectionStoppedError();
      pollStop = scheduler(tick, intervalMs);
      return async () => {
        const stop = pollStop;
        pollStop = null;
        await stop?.();
      };
    },

    lookNow: () => { pollStop?.now?.(); },

    async close() {
      // Close admission and abort the scan or poll in flight; the poll loop's
      // stop then waits for its pass at most `STOP_GRACE_MS`.
      lifecycle.abort(new CollectionStoppedError('the gmail provider was closed'));
      const stop = pollStop;
      pollStop = null;
      await stop?.();
    },

    health(): ProviderHealth {
      return {
        last_successful_sync_at: lastSuccessfulSyncAt,
        ...errors.health(),
        pending_queue_size: pendingQueueSize,
      };
    },

    onSyncOutcome(listener: MailSyncOutcomeListener) {
      return outcomes.subscribe(listener);
    },

    lookupSentByReconciliationId,
    lookupSentByMessageId,
    lookupSentReplies,
    fetchMessage,
    listUserLabels,

    ...(sendCapable ? { send: sendImpl } : {}),
    // D-239 — attached as a group, mirroring `mutationCapable`. A partial
    // attach would let the dispatcher's capability gate pass while one verb
    // was missing, surfacing as a 500 instead of a legible refusal.
    ...(mutationCapable
      ? {
          markMessage: markImpl,
          flagMessage: flagImpl,
          canChangeInbox,
          moveMessage: moveImpl,
          deleteMessage: deleteImpl,
        }
      : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// Shipped OAuth client config
// ────────────────────────────────────────────────────────────────

/** Gmail's token endpoint — a PROTOCOL constant, not a credential.
 *
 *  This used to be `GMAIL_OAUTH_CONFIG`, an `OAuthProviderConfig` whose
 *  `clientId` / `clientSecret` were read from `RECUED_GMAIL_CLIENT_ID` /
 *  `_SECRET`. Those two env vars were DELETED (2026-07-28) — a plaintext
 *  process-env copy of the secret that also bypassed the vault lock. The
 *  client id + secret now come ONLY from the encrypted `OAuthAppConfigStore`
 *  (issuer `google`, entered in Settings → Accounts); the token URL is all the
 *  binary still ships, because the stored-credential exchange needs somewhere
 *  to POST. */
export const GMAIL_TOKEN_URL = GOOGLE_TOKEN_URL;
