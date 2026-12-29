/** D-177 P5a — batched approval (N.10): one ask, one reviewable payload,
 *  per (origin unit × ingredient × operation × connection).
 *
 *  "Per turn" exists only on chat, so the universal aggregation key is a
 *  CHANNEL-RESOLVED ORIGIN UNIT (the `deriveChannelSessionId` precedent —
 *  same machinery, channel-specific unit): chat groups by `turn_id`
 *  (`correlation_id` stand-in until the turn is plumbed), mcp by the ~1-min
 *  `correlation_id` burst, the event channels by their fire's `run_id`, and
 *  everything else degenerates to the run itself (one hold per run ⇒ no
 *  aggregation, today's per-hold ask).
 *
 *  A hold whose key matches an OPEN batch ask JOINs it as a new member
 *  instead of minting a second ask; the payload re-renders and
 *  `payload_version` bumps (each version is one `PendingAsk` — the
 *  superseded ask is cancelled, so answering a stale version is detected by
 *  the version guard and rejected; the live ask is the re-ask). The batch
 *  ask is a durable row with state `open | closing | answered`: approve
 *  atomically transitions `open → closing` guarded by the answered
 *  version, snapshots the member set, and mints a `grant_mode: 'batch'`
 *  session grant from the snapshot — `max_uses` = member count, one
 *  stable `member_id` per item (duplicate payload hashes stay distinct
 *  members). EACH MEMBER'S RESUME CLAIMS ITS OWN MEMBER at the commit
 *  Gateway's proceed point (the `preflight_batch_claim` marker — the
 *  member-id sibling of the P3 mint marker), and an agent replay claims an
 *  unconsumed member by payload-hash equality (the N.4 `'batch'` arm), so
 *  TOTAL EXECUTIONS NEVER EXCEED THE APPROVED MEMBER COUNT — the grant is
 *  the approval materialized, not an extra repeat budget.
 *
 *  This module is the PURE vocabulary: the payload + row shapes, the
 *  aggregation key, the origin-unit derivation, and the rendering helpers.
 *  The durable store lives in `@recued/storage` (`batch-asks.ts`); the
 *  join/answer flow in `backend/server/src/batch-approval.ts`.
 *
 *  Spec: D-177 § N.10 / N.3 / N.4; landing order P5a. */

import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { sha256Hex } from '@recued/crypto/hash';
import { ANY_ARGUMENT, approvalFieldLabel, approvalValueLabel, isIdKey, KNOWN_FIELD_NAMES, mergeValueLabels, nameValuesIn, type ApprovalValueLabels } from './ask-detail-label.js';
import { dueDayIso } from './due-day.js';
import { describeEncodedEmail } from './encoded-email.js';
import { HIDDEN_SECRET_VALUE, withoutSecretsOf } from './secret-fields.js';
import { splitUnseen } from './unseen-letters.js';
import { MAIL_SOURCE_LABEL, splitMailHtml } from './mail-compose/html-words.js';
import type { Actor, Channel, ExecutionSource } from './commits.js';
import type { RiskTier } from './ingredient.js';

// ────────────────────────────────────────────────────────────────
// Origin unit — the channel-resolved aggregation boundary
// ────────────────────────────────────────────────────────────────

/** The four origin-unit kinds (N.10 table). Closed list. */
export type OriginUnitKind = 'turn' | 'run' | 'burst' | 'fire';

/** The channel-resolved origin unit a hold aggregates under. */
export interface OriginUnit {
  readonly kind: OriginUnitKind;
  readonly id: string;
}

/** Project an `ExecutionSource` + the run's engine-assigned identifiers
 *  onto its origin unit (N.10):
 *
 *   - `chat`  → `turn` — the chat `turn_id` when the source carries one
 *     (P5a plumbs it onto the chat `ExecutionSource`, and therefore onto
 *     every commit input); `correlation_id` is the spec'd stand-in for a
 *     chat dispatch that pre-dates the plumbing. Ids are prefixed so the
 *     two sources can never collide.
 *   - `mcp`   → `burst` — the ~1-min `correlation_id` intent burst
 *     (`commit-identity.ts`): one JSON-RPC call is one dispatch today;
 *     bursts group sequential calls.
 *   - `schedule` / `reactive` / `webhook` / `housekeeping` → `fire` — the
 *     fire's `run_id`.
 *   - everything else (`user` / `messenger` / `reception`) → `run` — the
 *     run's own id. A run pauses at its first gated call and ends, so a
 *     run-unit batch is the degenerate single-member case (today's ask);
 *     the gated-step `foreach` coverage rides one member by construction.
 *
 *  Pure + total over the 9-channel closed list. */
export const deriveOriginUnit = (
  source: ExecutionSource,
  ids: { readonly run_id: string; readonly correlation_id: string },
): OriginUnit => {
  switch (source.channel) {
    case 'chat':
      return source.turn_id !== undefined && source.turn_id.length > 0
        ? { kind: 'turn', id: `turn:${source.turn_id}` }
        : { kind: 'turn', id: `corr:${ids.correlation_id}` };
    case 'mcp':
      return { kind: 'burst', id: ids.correlation_id };
    case 'schedule':
    case 'reactive':
    case 'webhook':
    case 'housekeeping':
      return { kind: 'fire', id: ids.run_id };
    default:
      return { kind: 'run', id: ids.run_id };
  }
};

// ────────────────────────────────────────────────────────────────
// The reviewable payload (N.10 — the one shape, every surface)
// ────────────────────────────────────────────────────────────────

/** One enumerated member of a batched approval — a held boundary-crossing
 *  call the user is reviewing. `member_id` is the stable identity the
 *  approval mints into `batch_members` (duplicate payload hashes stay
 *  distinct members); `summary` is the one-line human rendering of the
 *  resolved args; `args_preview` is the redaction-respecting resolved-args
 *  object (vault refs stay `{{vault.*}}` placeholders — the hash basis
 *  resolves with `deferVault`, so no secret ever enters the preview). */
export interface BatchedApprovalItem {
  readonly member_id: string;
  readonly canonical_payload_hash: string;
  readonly summary: string;
  readonly args_preview?: Record<string, unknown>;
  /** In place of a preview too long to keep (`BATCH_ARGS_PREVIEW_MAX_BYTES`): every field of the call, a long one by how it
   *  begins (`heldArgsPreview`). */
  readonly args_brief?: ArgsBrief;
  /** Names known only to this call. The same ref on another page may name a different button. */
  readonly labels?: ApprovalValueLabels;
  /** Keep these arguments beside their call. Two hidden values need not be the same. */
  readonly per_call?: readonly string[];
}

/** 2026-12-25 — one field of a call whose arguments are too long to be kept beside it whole. */
export interface BriefField {
  readonly path: readonly string[];
  /** A short value, as the call sends it. */
  readonly value?: unknown;
  /** A long one: how it begins, as a list says it (an HTML email by its words), and what it hides from a reader… */
  readonly begins?: string;
  /** 2026-12-26 — a list or a group, and no text: what stands beside it is read by that. */
  readonly of?: 'list' | 'group';
  readonly hides?: string;
  readonly html?: true;
  /** …and a mark of the whole, by which two calls send the same or not; and of how it is shown, where that hides something of it. */
  readonly whole?: string;
  readonly shown?: string;
}
export type ArgsBrief = readonly BriefField[];

/** The one reviewable payload shape — uniform across every gated surface
 *  (recipe step, chat tool call, MCP native call). Spec-pinned (N.10). */
export interface BatchedApprovalPayload {
  readonly ingredient_slug: string;
  /** Catalog op path (D-165). Absent on simple-form dispatches — and on
   *  every P5a batch row in practice (the batch path is scoped to
   *  commit-gateway holds, where the op axis is absent by construction;
   *  the catalog-gate loop is the named follow-on). */
  readonly operation_id?: string;
  readonly connection_name?: string;
  readonly risk_tier: RiskTier;
  /** `(channel × actor × contract_id)` verbatim (D-153). */
  readonly source: ExecutionSource;
  readonly unit: OriginUnit;
  readonly items: ReadonlyArray<BatchedApprovalItem>;
  /** Bumps on every JOIN; the approve pins it (stale approve → rejected
   *  and re-asked). */
  readonly payload_version: number;
}

// ────────────────────────────────────────────────────────────────
// The durable batch-ask row (`open | closing | answered`)
// ────────────────────────────────────────────────────────────────

/** Lifecycle of a batch-ask row (N.10). `open` accumulates members;
 *  `closing` is the answered-version-guarded transition (member set
 *  frozen, answer work — mint / resume / deny — in flight, possibly
 *  across a crash-retry); `answered` is terminal. */
export type BatchAskState = 'open' | 'closing' | 'answered';

/** One member of a batch-ask row — the durable record of a held run that
 *  joined the ask. Carries the resume anchors (`checkpoint_id` +
 *  `run_id`) alongside the reviewable item fields. */
export interface BatchAskMember extends BatchedApprovalItem {
  readonly checkpoint_id: string;
  readonly run_id: string;
  /** Stable operation receipt. Optional for rows written before receipt
   * support; never used as approval or dispatch authority. */
  readonly action_ref?: string;
}

/** The durable batch-ask row. One row per
 *  `(unit × ingredient × operation × connection)` aggregation while open;
 *  the pinned facets (`recipe_id` / `recipe_hash` / `arg_shape_hash` /
 *  `risk_tier` / channel / actor / session) are the N.4 common-predicate
 *  bindings the eventual `grant_mode: 'batch'` mint carries — a same-key
 *  hold whose facets differ does NOT join (it falls back to a per-hold
 *  ask; strictly conservative). `current_ask_id` tracks the live
 *  `PendingAsk` for the current `payload_version` (each version is one
 *  ask; the superseded ask is cancelled on JOIN). */
export interface BatchAskRecord {
  readonly batch_id: string;
  state: BatchAskState;
  payload_version: number;
  /** Monotonic member-id seed — `member_id`s are `m<seq>` within the row,
   *  stable across payload re-renders by construction. */
  member_seq: number;
  readonly unit_kind: OriginUnitKind;
  readonly unit_id: string;
  readonly ingredient_slug: string;
  readonly operation_id?: string;
  readonly connection_name?: string;
  readonly channel: Channel;
  readonly actor: Actor;
  readonly channel_session_id: string;
  readonly risk_tier: RiskTier;
  readonly recipe_id: string;
  readonly recipe_hash: string;
  readonly arg_shape_hash: string;
  /** The run's `(channel × actor × contract_id)` source, verbatim — the
   *  payload's `source` field (first member's run pins it). */
  readonly source: ExecutionSource;
  members: BatchAskMember[];
  /** The live `PendingAsk` for `payload_version`. Updated after each
   *  JOIN re-raise; a crash between bump and re-raise leaves it pointing
   *  at the cancelled ask — self-healing (the next join, or the block's
   *  boot re-delivery of whichever ask is still open, converges). */
  current_ask_id: string;
  created_at: number;
  updated_at: number;
  /** Recorded at close — the winning option (`approve` / `deny`) and the
   *  version it answered, so an at-least-once answer re-dispatch can
   *  prove it is the SAME answer and idempotently finish the work. */
  answer_option?: string;
  answered_version?: number;
  answered_at?: number;
}

/** The aggregation-key facets of a hold — everything `findOpen` matches.
 *  The 4-tuple `(unit × ingredient × operation × connection)` is the
 *  spec key; the remaining facets are the grant bindings that must also
 *  agree for a JOIN to be mintable (a mismatch falls back to a per-hold
 *  ask rather than splitting the row). */
export interface BatchAskKey {
  readonly unit: OriginUnit;
  readonly ingredient_slug: string;
  readonly operation_id?: string;
  readonly connection_name?: string;
  readonly channel: Channel;
  readonly actor: Actor;
  readonly channel_session_id: string;
  readonly risk_tier: RiskTier;
  readonly recipe_id: string;
  readonly recipe_hash: string;
  readonly arg_shape_hash: string;
}

/** True when an open row matches every facet of `key` — the JOIN
 *  predicate. The 4-tuple selects; the pinned facets verify. */
export const batchAskKeyMatches = (
  row: BatchAskRecord,
  key: BatchAskKey,
): boolean =>
  row.unit_kind === key.unit.kind
  && row.unit_id === key.unit.id
  && row.ingredient_slug === key.ingredient_slug
  && (row.operation_id ?? undefined) === (key.operation_id ?? undefined)
  && (row.connection_name ?? undefined) === (key.connection_name ?? undefined)
  && row.channel === key.channel
  && row.actor === key.actor
  && row.channel_session_id === key.channel_session_id
  && row.risk_tier === key.risk_tier
  && row.recipe_id === key.recipe_id
  && row.recipe_hash === key.recipe_hash
  && row.arg_shape_hash === key.arg_shape_hash;

// ────────────────────────────────────────────────────────────────
// Bounds
// ────────────────────────────────────────────────────────────────

/** Member cap per batch ask — a runaway agent looping holds must not grow
 *  one ask without bound (each member is a checkpointed run; the ask body
 *  enumerates them for human review). At the cap a further same-key hold
 *  falls back to a per-hold ask (conservative — more asks, never fewer
 *  reviews). */
export const BATCH_ASK_MAX_MEMBERS = 50;

/** Per-member `args_preview` byte cap (canonical JSON length). In place of
 *  an over-sized one stands its brief (`heldArgsPreview`), in the same room:
 *  every field, a long one by how it begins. Keeps the durable row + the
 *  rendered ask bounded.
 *
 *  ⛔ Until 2026-12-25 nothing stood there: two emails of over 4,096 bytes
 *  read "1. (args unavailable) 2. (args unavailable)" in Telegram, above the
 *  button that sends them. */
export const BATCH_ARGS_PREVIEW_MAX_BYTES = 4096;

/** Display cap for the enumerated items block in the ask body — beyond
 *  this the rendering appends "+K more". Every member is still in the
 *  payload (`items`) for surfaces that render the full set. */
export const BATCH_ASK_RENDER_MAX_ITEMS = 12;

/** TTL for the `grant_mode: 'batch'` grant the approve mints. The batch
 *  grant is the APPROVAL MATERIALIZED (claim-once per member), not an N.6
 *  session loosening, so its lifetime is deliberately NOT the owner
 *  cell's `session_grant_defaults.ttl_ms`: it only needs to cover the
 *  member resumes (seconds) plus the agent-replay absorption window
 *  within the same origin unit. 15 minutes — conservative; an unclaimed
 *  member past expiry simply re-asks. */
export const BATCH_GRANT_TTL_MS = 900_000;

// ────────────────────────────────────────────────────────────────
// Rendering (pure)
// ────────────────────────────────────────────────────────────────
//
//  This block renders the ONE surface where the owner exercises the
//  judgment the gate exists to collect. Everything here is therefore
//  written to a single rule: SHOW WHAT WAS ASKED FOR, IN WORDS, WITHOUT
//  HIDING ANY OF IT. Three consequences worth stating, because each is a
//  place the "obvious" tidier rendering would quietly lie:
//
//   - NO FIELD IS EVER DROPPED. An empty value is not a missing one:
//     `filter: (empty)` on a delete is the difference between removing
//     one row and removing the table. Empties render compactly as
//     `(empty)` / `(null)` — the reader still sees the field, and the
//     noise the k=v dump created was its SYNTAX, not its coverage.
//   - CLIPPING NEVER HIDES A SIZE. Any collection the clip would cut
//     keeps its element count in front of the ellipsis, so a reader can
//     always tell how much they are approving. `to: [500 addresses]`
//     must never render as four addresses and an ellipsis.
//   - A VALUE NEVER AUTHORS THE DOCUMENT IT APPEARS IN. Args are
//     agent-authored verbatim, so both delimiters of this grammar — the
//     line break and the field separator — are stripped out of every
//     rendered value AND key (`neutralize`). A `subject` cannot
//     manufacture a `to:` that isn't an argument.
//   - HOISTING PROVES SAMENESS BEFORE IT CLAIMS IT. "All N share …" is
//     decided on RAW values (never the clipped rendering) and on
//     STRUCTURAL field ids (never the display label) — both shortcuts
//     silently drop a member's real value out of the ask while asserting
//     the calls were identical. See `PreviewField.id` + `commonFieldIds`.

/** Per-value clip. Generous enough to read a subject line or a short body
 *  in full; the exact bytes are pinned by `canonical_payload_hash`, so
 *  this bounds the RENDERING, never the approval. */
const VALUE_CLIP = 96;

/** Whole one-line `summary` clip — the durable per-member fallback line. */
const SUMMARY_CLIP = 240;

/** Depth at which a nested object stops being flattened into dotted
 *  labels and renders inline instead. Two levels covers the shapes real
 *  ops use (`properties.dealstage`); deeper nesting reads better inline
 *  than as a `a.b.c.d` label. */
const MAX_FLATTEN_DEPTH = 2;

/** Depth cap for inline value rendering. Also the totality guard: a
 *  cyclic structure (which `projectResolvedArgs` upstream already makes
 *  impossible, but this helper is exported and pure) terminates at the
 *  cap instead of overflowing the stack. */
const MAX_INLINE_DEPTH = 3;

const EMPTY_MARK = '(empty)';
const NULL_MARK = '(null)';

/** Field separator for the one-line renderings. A middot rather than a
 *  comma because arg VALUES routinely contain commas (a subject, an
 *  address) — but choosing a rarer character is NOT what makes the
 *  grammar safe. A middot is as typeable as a comma, and `args_preview`
 *  is agent-authored content verbatim, so the separator is removed from
 *  every rendered value (`neutralize`) rather than merely made unusual.
 *  Rarity is ergonomics; the strip is the guarantee. */
const FIELD_SEP = ' · ';
const FIELD_SEP_CHAR = '·';

/** What a value's own middot becomes. The separator must be UNFORGEABLE
 *  by construction, so no rendered value may contain it — a value that
 *  did could fabricate whole fields inside the line the reader trusts
 *  most (see `neutralize`). A middot inside a real arg is vanishingly
 *  rare, and the exact bytes are pinned by `canonical_payload_hash`
 *  regardless: the rendering owes the reader a trustworthy STRUCTURE,
 *  and that is worth one substituted character in a value. */
const FIELD_SEP_REPLACEMENT = '-';

/** Truncate a rendered value. */
const clip = (s: string, max: number): string =>
  s.length <= max ? s : `${s.slice(0, max - 1)}…`;

// ────────────────────────────────────────────────────────────────
// Shortening + folding — a cut to the SYNTAX, never to the coverage
// ────────────────────────────────────────────────────────────────
//
//  The owner ruling on approval surfaces is that the READER decides which
//  fields matter, not this module (decisions-log 2026-07-21: *"there's no
//  way for sure, so the best is laying it out"*). So nothing below removes
//  a field. What it removes is the space a field costs when it carries
//  nothing a person can act on:
//
//   - A UUID is never verified by eye. It renders as the prefix that still
//     correlates it with a log line or a vendor console, and no further —
//     36 characters of hex buy the reader exactly the same decision that 8
//     do, while pushing the fields that DO decide it off the screen.
//   - Seven consecutive `(null)` lines are seven lines that say "absent".
//     The field NAMES are the whole of that information, so they fold onto
//     one labelled line and every name survives it.
//   - Identifier bookkeeping folds the same way — but only when it is
//     actually crowding out something else to read (see `foldIds`), so an
//     op whose args ARE an id never hides its only argument.
//
//  ⚠ Every fold is LABELLED and enumerates its members, because the one
//  distinction this surface cannot afford to lose is "folded" vs "never in
//  the payload". `not set: cc, filter` still tells the reader `filter` is
//  unset on a delete; a field silently omitted does not.

/** A full UUID anywhere inside a value, in any case. */
const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** How much of an opaque identifier survives: enough to match it against a
 *  log line, never enough to suggest it was read. The exact bytes stay
 *  pinned by `canonical_payload_hash` — this bounds the RENDERING. */
const ID_KEEP = 8;

/** Beyond this an id-ish value is clipped even when it is not a UUID. */
const ID_VALUE_CLIP = 12;

/** Does this token read as machine entropy rather than as words? Three
 *  independent tells, any one of which is enough: it is hex, it mixes case
 *  inside a single unbroken token (base64url ids do; English does not), or
 *  it is a third digits. Deliberately conservative — a readable slug like
 *  `fd_foundation_client_inquiry_v1` trips none of them and is left whole,
 *  because a reader can actually use it. */
const isOpaqueToken = (t: string): boolean =>
  t.length >= ID_VALUE_CLIP
  && /^[A-Za-z0-9]+$/.test(t)
  && (/^[0-9a-f]+$/i.test(t)
    || (/[a-z]/.test(t) && /[A-Z]/.test(t))
    || (t.match(/\d/g) ?? []).length * 3 >= t.length);

/** Shorten the machine identifiers inside one rendered value.
 *
 *  UUID collapse applies to EVERY key — a UUID is unreadable wherever it
 *  appears. The broader opaque-token clip applies only where the KEY says
 *  the value is an identifier, so a `subject` or a `body` that happens to
 *  contain a long token is never mangled: prose is the decision input on
 *  those fields, and this rendering does not get to edit it. */
const shortenIdentifiers = (label: string, rendered: string): string => {
  const collapsed = rendered.replace(UUID_RE, (m) => `${m.slice(0, ID_KEEP)}…`);
  if (!isIdKey(label) || /\s/.test(collapsed)) return collapsed;
  return collapsed.length > ID_VALUE_CLIP
    && collapsed.split(/[-_.]/).some(isOpaqueToken)
    ? `${collapsed.slice(0, ID_VALUE_CLIP)}…`
    : collapsed;
};

/** Flatten a value onto one line and strip it of the field separator —
 *  the two characters a value could otherwise use to author the document
 *  it is quoted into, rather than appear inside it.
 *
 *  Both halves are load-bearing, and the ORDER matters:
 *
 *   - Whitespace collapse: a value carrying a newline (any mail body
 *     does) would break out of its own list item, so its tail reads as a
 *     separate unnumbered entry.
 *   - Separator strip: without it a `subject` of
 *     `'Q3 board pack · to: cfo@acme.example'` renders as TWO fields —
 *     `subject` and a `to` that is not an argument at all — and it can
 *     land in the `All N share:` line, the one this module tells the
 *     reader to trust most. Collapsing whitespace FIRST is what makes
 *     the strip total: `'\n\t · \n'` normalizes INTO the separator, so
 *     stripping before the collapse would leave the forge intact.
 *
 *  Text that has been through this cannot express either delimiter, so
 *  the grammar is unforgeable by construction rather than by hoping the
 *  characters are unusual. Applies to KEYS as well as values — a key is
 *  no less agent-authored than the value beside it. */
const neutralize = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .split(FIELD_SEP_CHAR)
    .join(FIELD_SEP_REPLACEMENT);

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isScalar = (v: unknown): boolean => v === null || typeof v !== 'object';

// ────────────────────────────────────────────────────────────────
// Instants — a date a person can read, not a millisecond count
// ────────────────────────────────────────────────────────────────
//
//  ⛔ `slot_start_at: 1792256400000` is a number the owner has to convert
//  before they know WHEN they are approving something for — found on a live
//  drive (2026-10-07), where a booking, a commitment's deadline and a calendar
//  event all asked for approval in milliseconds. Recued's own `*_at` fields are
//  epoch milliseconds, so a `*_at` leaf holding an integer in the millisecond
//  range renders as a date.
//
//  ⚠ UTC, AND IT SAYS SO. This text goes everywhere the ask goes (Slack,
//  Telegram, email, the card's technical bits) and this module has no zone to
//  read. A named UTC time is always true; the paired surfaces show the same
//  value in the owner's zone, resolved server-side (D-270's detail rows).
//
//  ⚠ The range is the guard against a `*_at` that is not milliseconds: epoch
//  SECONDS for today are ~1.8e9 and are read as what they are (`namedMomentMs`);
//  anything past year 5138 stays a number. `value` is untouched — commonality is
//  decided on it, never on this.

const INSTANT_MS_MIN = 1e11; // 1973-03-03
const INSTANT_MS_MAX = 1e14; // year 5138

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** A raw leaf key that names an instant: `at`, or ending `_at`. */
const isInstantKey = (key: string): boolean => /(?:^|_)at$/.test(key);

const TIME_WORDS: ReadonlySet<string> = new Set(['at', 'time', 'date', 'timestamp', 'ts', 'start', 'end', 'until', 'since', 'deadline', 'due', 'expires', 'expiry', 'expiration']);

/** The moment an outside service's number names, in milliseconds: Gmail's `startTime: 1798909200000`, Datadog's `end: 1798909200`.
 *  Nobody can check such a number, and an AI that worked it out is off by hours or days now and then (2026-12-26).
 *  ⛔ Only under a name that ends as a time's does, and only 13 digits (milliseconds) or 10 (seconds) of this century: a phone number
 *  in `to` is neither. Ten digits of an `expiration` are a length (Vercel keeps a snapshot 2592000000 ms), so they stay a number.
 *  Whoever writes it keeps the number behind it: it is a reading of the value, and the number is what is sent. */
export const namedMomentMs = (key: string, value: unknown): number | undefined => {
  const digits = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^[1-4]\d{9}(?:\d{3})?$/.test(digits)) return undefined;
  // `created_at_after` and `status_change_at_ms` are times; `insert_after` names a neighbour.
  const last = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(word => !/^(?:|after|before|ms)$/.test(word)).at(-1) ?? '';
  const seconds = digits.length === 10;
  if (!TIME_WORDS.has(last) || (seconds && last.startsWith('expir') && last !== 'expires')) return undefined;
  const ms = Number(digits) * (seconds ? 1000 : 1);
  return ms < Date.UTC(2100, 0, 1) ? ms : undefined;
};

/** `17 Oct 2026, 09:00 UTC` (seconds only when there are some), or undefined
 *  when `key` / `v` is not a moment. A due kept as a day alone is
 *  that day (`dueDayIso`): "15 Jan 2027, 00:00 UTC" named a time nobody set. */
const renderInstant = (key: string, v: unknown): string | undefined => {
  const own = isInstantKey(key) && typeof v === 'number' && Number.isInteger(v) && v >= INSTANT_MS_MIN && v < INSTANT_MS_MAX;
  const ms = own ? v : namedMomentMs(key, v);
  if (ms === undefined) return undefined;
  const d = new Date(ms);
  if (own && /(?:^|_)(?:due|promised_for)_at$/.test(key) && dueDayIso(ms) !== null) return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]!} ${d.getUTCFullYear()}`;
  const seconds = d.getUTCSeconds();
  return `${pad2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]!} ${d.getUTCFullYear()}, `
    + `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
    + `${seconds !== 0 ? `:${pad2(seconds)}` : ''} UTC${own ? '' : ` (${String(v).trim()})`}`;
};

/** A value that reads as a person: an address, or a name beside one (`Mia <mia@example.com>`). */
const PERSON = /^(?:[^<>@\n]+ <)?[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+>?$/;

const PEOPLE_BELOW_MAX = 12;
const PEOPLE_BELOW_DEPTH = 6;

/** The people below a depth cut, in the order the value holds them: at most a line's worth, as
 *  deep as `renderInline` would ever read. */
const addressesBelow = (v: unknown, depth = 0, found: string[] = []): string[] => {
  if (found.length >= PEOPLE_BELOW_MAX) return found;
  if (typeof v === 'string') {
    const person = v.trim();
    if (PERSON.test(person) && !found.includes(person)) found.push(person);
  } else if (v !== null && typeof v === 'object' && depth < PEOPLE_BELOW_DEPTH) {
    for (const member of Array.isArray(v) ? v : Object.values(v)) addressesBelow(member, depth + 1, found);
  }
  return found;
};

/** Render one value on a single line, in words rather than JSON: a
 *  scalar as itself, a list of scalars comma-joined (no brackets — the
 *  reader needs to know WHO gets the mail, not that `to` is an array), a
 *  list of objects count-prefixed, an object as `{k: v · k: v}`. */
const renderInline = (v: unknown, depth = 0, max = VALUE_CLIP): string => {
  if (typeof v === 'string') {
    return v.trim() === '' ? EMPTY_MARK : clip(neutralize(v), max);
  }
  if (v === null) return NULL_MARK;
  if (typeof v !== 'object') return clip(String(v), max);
  if (depth >= MAX_INLINE_DEPTH) {
    // D-336 (spec §42) — the cut never hides whom a call goes to: the addresses below it read in
    // its place. SendGrid's `personalizations: 1: {to: 1: …}` hid its every recipient.
    const people = addressesBelow(v);
    return people.length > 0 ? clip(people.map(neutralize).join(', '), max) : '…';
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return EMPTY_MARK;
    const body = v.map((e) => renderInline(e, depth + 1, max)).join(', ');
    // The count leads ANY collection the clip would cut — the decision is
    // "did this get truncated?", never "what type are the elements?".
    // Gating it on element type left the highest-stakes field in the
    // system size-less: `to: [500 addresses]` rendered as four addresses
    // and an ellipsis, and the owner approved believing it was four. The
    // brackets are gone (a reader needs to know WHO gets the mail, not
    // that `to` is an array), so the count is the ONLY cardinality signal
    // left — it cannot be optional.
    return v.every(isScalar) && body.length <= max
      ? body
      : clip(`${v.length}: ${body}`, max);
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length === 0) return EMPTY_MARK;
  return clip(
    `{${entries
      .map(([k, val]) => `${neutralize(k)}: ${renderInstant(k, val) ?? renderInline(val, depth + 1, max)}`)
      .join(FIELD_SEP)}}`,
    max,
  );
};

/** One labeled leaf of a resolved-args object.
 *
 *  `value` is the RAW value — retained because commonality across batch
 *  members must be decided on it, never on `rendered` (which is clipped).
 *
 *  `id` is the leaf's STRUCTURAL identity, and it is deliberately not
 *  `label`. Flattening is lossy in one specific way: a nested `{a:{b:1}}`
 *  and a literal key `{'a.b':2}` both render the label `a.b`. Deciding
 *  commonality by label would then match the wrong leaf and hoist one
 *  member's value over another's — the second member's real value would
 *  disappear from the ask entirely, and the block would claim the calls
 *  were identical. `id` is the encoded key PATH, which is unique within
 *  an object by construction, so a label collision stays cosmetic (two
 *  lines that read alike) instead of semantic (a value nobody sees). */
interface PreviewField {
  readonly id: string;
  readonly label: string;
  readonly value: unknown;
  /** The value in words, at most this long, and what it hides from a reader (`splitUnseen`). Only what is shown is read: a
   *  list can cover a hundred long emails. */
  readonly read: (max: number) => { readonly text: string; readonly hidden?: string };
  /** Nothing in it: unset, or present and blank. */
  readonly blank?: typeof NULL_MARK | typeof EMPTY_MARK;
  /** Of a long value whose beginning alone is known (`BriefField`): the mark of the whole. */
  readonly whole?: string;
  /** D-336 (spec §41) — it reads as someone the owner knows: never folded away as an id. */
  readonly named?: true;
  /** 2026-12-25 — an email's text written in HTML: it reads as its words, and its source is in Recued. */
  readonly html?: true;
  /** A mark of how the value is shown, where that hides something of it. */
  readonly shown?: string;
}

/** Flatten resolved args into labeled leaves, nested plain objects
 *  becoming dotted labels (`properties.dealstage`) down to
 *  {@link MAX_FLATTEN_DEPTH}. Key order follows the object — the
 *  projected wire form, i.e. the order the op's author declared.
 *
 *  `labels` renders a top-level value the way the owner knows it (a mailbox
 *  by its address, not its name). D-336 (spec §41) — and a value anywhere that
 *  the labels name wherever it is (`ANY_ARGUMENT`), such as an attendee's
 *  address inside a calendar event. `value` stays the raw one. */
const toFields = (
  args: Record<string, unknown>,
  hide: ReturnType<typeof withoutSecretsOf>,
  labels?: ApprovalValueLabels,
  path: readonly string[] = [],
  depth = 0,
): PreviewField[] => {
  const out: PreviewField[] = [];
  for (const [k, v] of Object.entries(args)) {
    const next = [...path, k];
    if (
      depth < MAX_FLATTEN_DEPTH
      && isPlainRecord(v)
      && Object.keys(v).length > 0
    ) {
      out.push(...toFields(v, hide, labels, next, depth + 1));
      continue;
    }
    // An email written in HTML: `body_format` beside it says so.
    out.push(leafField(next, v, hide, labels, k === 'body' && args.body_format === 'html' && typeof v === 'string' && v.trim() !== ''));
  }
  return out;
};

/** One leaf, by its RAW path. */
const leafField = (path: readonly string[], v: unknown, hide: ReturnType<typeof withoutSecretsOf>, labels?: ApprovalValueLabels, html = false): PreviewField => {
  const key = path.at(-1) ?? '';
  const label = path.map(neutralize).join('.');
  // 2026-12-26 — a secret has its name here and no value, as on the card of one call; so has one inside the value.
  const bare = hide(path.join('.'), v);
  // A nested key's own labels are a top-level argument's, so only `ANY_ARGUMENT` names it. A text is known by its exact words;
  // of a list, those that nobody knows are said as they are.
  const known = approvalValueLabel(labels, path.length === 1 ? key : ANY_ARGUMENT, typeof v === 'string' ? v : bare);
  const inside = known === undefined ? nameValuesIn(bare, labels) : bare;
  let read: { readonly shown: unknown; readonly hidden?: string; readonly encoded?: string } | undefined;
  return {
    // `id` is the RAW path — identity must not be neutralized (two keys
    // differing only by a middot are different keys). `label` is the
    // rendering, so it is.
    id: JSON.stringify(path),
    label,
    value: v,
    // ⚠ What `read` gives is shortened; `value` is NOT. Commonality across batch
    // members is decided on `value`, so two different uuids can never
    // hoist into "All N share" on the strength of a shared 8-char prefix.
    read: (max) => {
      if (bare === HIDDEN_SECRET_VALUE) return { text: bare };
      read ??= {
        // 2026-12-25 — an email written in HTML reads as its words, several of them as one alone does (`mailHtmlWords`).
        ...(html ? splitMailHtml(bare as string) : splitUnseen(inside)),
        // D-336 (spec §42) — an encoded email reads as whom it goes to and its subject.
        encoded: known === undefined ? describeEncodedEmail(v, (address) => approvalValueLabel(labels, ANY_ARGUMENT, address)) : undefined,
      };
      const { shown, hidden, encoded } = read, named = known ?? encoded;
      return {
        text: named !== undefined ? clip(neutralize(named), max) : renderInstant(key, v) ?? shortenIdentifiers(label, renderInline(shown, 0, max)),
        ...(hidden !== undefined ? { hidden } : {}),
      };
    },
    ...(known === undefined ? blankOf(v) : {}),
    ...(known !== undefined || inside !== bare ? { named: true as const } : {}),
    ...(bare !== v ? { shown: markOf(bare) ?? '' } : {}),
    ...(html ? { html: true as const } : {}),
  };
};

/** A field's value as a line says it. 2026-12-25 — what it hides stands behind it, past any cut. */
const said = (field: PreviewField, max = VALUE_CLIP): string => {
  const { text, hidden } = field.read(max);
  return hidden === undefined ? text : `${text} (hidden in it: ${clip(neutralize(hidden), VALUE_CLIP)})`;
};

const blankOf = (v: unknown): Pick<PreviewField, 'blank'> => v === null ? { blank: NULL_MARK }
  : (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) || (isPlainRecord(v) && Object.keys(v).length === 0) ? { blank: EMPTY_MARK } : {};

/** A leaf's value is kept whole beside its call up to this many characters of JSON; a longer one by how it begins. */
const BRIEF_VALUE_MAX = 200;

/** 2026-12-25 — what is kept of a held call's arguments, for whoever says yes to it among others: all of them, or in the same
 *  room (`BATCH_ARGS_PREVIEW_MAX_BYTES`) every field, a long one by how it begins. Nothing where even that has no room. */
export const heldArgsPreview = (
  args: Record<string, unknown>, labels?: ApprovalValueLabels, action?: string,
): { readonly args_preview?: Record<string, unknown>; readonly args_brief?: ArgsBrief } => {
  const fits = (kept: unknown): boolean => new TextEncoder().encode(JSON.stringify(kept)).length <= BATCH_ARGS_PREVIEW_MAX_BYTES;
  if (fits(args)) return { args_preview: args };
  const fields = toFields(args, withoutSecretsOf(args, action), labels).map((field) => ({ field, json: canonicalKey(field.value) }));
  for (const max of [1_200, 600, 300, VALUE_CLIP]) {
    const brief = fields.map(({ field, json }): BriefField => {
      const path = JSON.parse(field.id) as string[];
      if (json !== undefined && json.length <= BRIEF_VALUE_MAX) return { path, value: field.value };
      const { text, hidden } = field.read(max);
      return { path, begins: text, ...(Array.isArray(field.value) ? { of: 'list' as const } : isPlainRecord(field.value) ? { of: 'group' as const } : {}),
        ...(hidden !== undefined ? { hides: clip(hidden, VALUE_CLIP) } : {}), ...(field.html === true ? { html: true as const } : {}),
        ...(json !== undefined ? { whole: sha256Hex(json) } : {}), ...(field.shown !== undefined ? { shown: field.shown } : {}) };
    });
    if (fits(brief)) return { args_brief: brief };
  }
  return {};
};

/** The short values of a brief, as the arguments they are. */
export const briefShortArgs = (brief: ArgsBrief): Record<string, unknown> => briefArgs(brief.filter(({ begins }) => begins === undefined));
/** What stands for a value among its neighbours: a long one by how it begins, and a list or a group as one. ⛔ As a text, a long list
 *  called "content" or "title" was what goes in, or a name, and the secrets beside it were shown. */
export const briefValue = ({ value, begins, of }: BriefField): unknown =>
  begins === undefined ? value : of === 'list' ? [begins] : of === 'group' ? { '': begins } : begins;

/** All of a brief as arguments: what stands beside a value may be a long one, as a certificate beside its key. */
export const briefArgs = (brief: ArgsBrief): Record<string, unknown> => {
  const args: Record<string, unknown> = {};
  for (const field of brief) {
    const { path } = field;
    let into = args;
    // Each its own, `__proto__` included.
    const put = (key: string, one: unknown): unknown => { Object.defineProperty(into, key, { value: one, enumerable: true, configurable: true, writable: true }); return one; };
    for (const key of path.slice(0, -1)) into = (Object.hasOwn(into, key) ? into[key] : put(key, {})) as Record<string, unknown>;
    put(path.at(-1) ?? '', briefValue(field));
  }
  return args;
};

/** The fields of one call of a list; undefined where nothing of its arguments is known. */
const fieldsOf = (item: Omit<ListedCall, 'summary'>, shared?: ApprovalValueLabels): PreviewField[] | undefined => {
  const labels = item.labels === undefined ? shared : mergeValueLabels(item.labels, shared);
  if (item.args_preview !== undefined) return toFields(item.args_preview, withoutSecretsOf(item.args_preview, item.action), labels);
  if (!Array.isArray(item.args_brief)) return undefined;
  const hide = withoutSecretsOf(briefArgs(item.args_brief), item.action);
  return item.args_brief.map((field: BriefField) => {
    const { path, value, begins, hides, html, whole, shown } = field;
    if (begins === undefined) return leafField(path, value, hide, labels);
    // Kept by a version that did not hide it yet.
    const secret = hide(path.join('.'), briefValue(field)) === HIDDEN_SECRET_VALUE;
    return {
      id: JSON.stringify(path),
      label: path.map(neutralize).join('.'),
      value: undefined,
      read: (max) => secret ? { text: HIDDEN_SECRET_VALUE } : { text: clip(neutralize(begins), max), ...(hides !== undefined ? { hidden: hides } : {}) },
      whole: whole ?? '',
      // A long selector's beginning is its name here. Its mark still identifies the raw selector.
      ...(path.length === 1 && item.labels?.[path[0]!] !== undefined ? { named: true as const } : {}),
      ...(html === true ? { html: true as const } : {}),
      ...(secret ? { shown: markOf(HIDDEN_SECRET_VALUE)! } : shown !== undefined ? { shown } : {}),
    };
  });
};

/** One-line human rendering of a resolved-args object — the member
 *  `summary` (N.10 items), and the fallback line for any surface without
 *  the structured preview. An empty / absent args object renders the
 *  placeholder so a summary is never the empty string. */
export const summarizeArgsPreview = (
  args: Record<string, unknown> | undefined,
  brief?: ArgsBrief,
  labels?: ApprovalValueLabels,
  action?: string,
): string => {
  const fields = fieldsOf({ ...(args !== undefined ? { args_preview: args } : {}), ...(brief !== undefined ? { args_brief: brief } : {}),
    ...(action !== undefined ? { action } : {}) }, labels);
  if (fields === undefined) return '(args unavailable)';
  if (fields.length === 0) return '(no args)';
  return clip(
    fields.map((f) => `${f.label}: ${said(f)}`).join(FIELD_SEP),
    SUMMARY_CLIP,
  );
};

/** Fold identifier fields onto one line only once there are at least this
 *  many of them. One id beside four real fields is not what makes a block
 *  unreadable, and moving it would cost the reader more than it saves. */
const ID_FOLD_MIN = 2;

/** Members a shared path needs before it earns a header line of its own.
 *  One `metadata.timeline` reads perfectly well flat, and hoisting it would
 *  spend a line to save nine characters on the only line under it. */
const GROUP_MIN = 2;

const parentPath = (label: string): string => {
  const cut = label.lastIndexOf('.');
  return cut === -1 ? '' : label.slice(0, cut);
};

const leafName = (label: string): string =>
  label.slice(label.lastIndexOf('.') + 1);

/** The label a FOLDED field carries on its one-line row. Dotted paths are
 *  reduced to the leaf, but ONLY when that leaf names exactly one field in
 *  the whole payload — otherwise `metadata.contact_id` and `contact_id`
 *  would both read `contact_id` on the same line, and the reader could no
 *  longer tell which of the two the operation carries. Ambiguity keeps the
 *  full path; that is the case worth spending characters on. */
const foldLabel = (
  field: PreviewField,
  all: readonly PreviewField[],
): string => {
  const leaf = leafName(field.label);
  return all.filter((other) => leafName(other.label) === leaf).length === 1
    ? leaf
    : field.label;
};

/** Render `args` as one labeled line per field — the single-member view,
 *  where the reader is judging ONE action and can afford to read it.
 *
 *  Fields nested under a shared path are GROUPED under a header rather than
 *  each restating that path: `metadata.timeline` / `metadata.budget_range`
 *  become a `metadata:` line with its leaves indented under it. The prefix
 *  is the same on every row it appears on, so repeating it is exactly the
 *  redundancy that pushes the values — the part being approved — rightward
 *  off a narrow surface. Grouping is by ADJACENT run: `toFields` emits a
 *  nested object's leaves contiguously, so runs never reorder the payload.
 *
 *  Three kinds of line never earn their own row, and each folds onto one
 *  labelled line that still names every member (see the shortening block
 *  above for why folding is not dropping):
 *
 *   - `ids:` — identifier bookkeeping, folded ONLY when at least
 *     {@link ID_FOLD_MIN} of them are competing with a field that actually
 *     decides something. An op whose only argument is an id keeps it on its
 *     own line, where it belongs.
 *   - `not set:` — the absent ones. Wording matches the `/ask` landing
 *     page's `(not set)`, so the two surfaces the owner reaches from a
 *     phone say the same word for the same fact.
 *   - `empty:` — present-and-blank, kept SEPARATE from absent: "the pack
 *     declared this and nothing filled it" and "this is deliberately
 *     blank" are different facts about what approve will commit, and on a
 *     delete `filter` being one or the other is the whole decision. */
const renderFieldLines = (fields: readonly PreviewField[], words: (label: string) => string = (label) => label, max = VALUE_CLIP): string => {
  const isBlank = (f: PreviewField): boolean => f.blank !== undefined;
  // A person named in an id's place is what the call is aimed at, not bookkeeping (D-336 §41).
  const idFields = fields.filter((f) => !isBlank(f) && isIdKey(f.label) && f.named !== true);
  // Fold only when something else survives to read. Otherwise the fold
  // would hide the entire payload behind the word "ids".
  const foldIds =
    idFields.length >= ID_FOLD_MIN
    && fields.some((f) => !isBlank(f) && !isIdKey(f.label));
  const folded = new Set(foldIds ? idFields.map((f) => f.id) : []);

  const visible = fields.filter((f) => !isBlank(f) && !folded.has(f.id));

  const lines: string[] = [];
  for (let i = 0; i < visible.length; ) {
    const parent = parentPath((visible[i] as PreviewField).label);
    let end = i;
    while (
      end < visible.length
      && parentPath((visible[end] as PreviewField).label) === parent
    ) {
      end += 1;
    }
    const run = visible.slice(i, end);
    if (parent !== '' && run.length >= GROUP_MIN) {
      // ⚠ The header carries NO value, and that is what makes it parseable
      // as a header rather than as a field: `renderInline` never yields the
      // empty string (an empty object renders `(empty)` and an empty
      // string folds onto the `empty:` line), so `<path>:` with nothing
      // after it can only be a group.
      lines.push(`  ${words(parent)}:`);
      for (const f of run) lines.push(`    ${words(leafName(f.label))}: ${said(f, max)}`);
    } else {
      for (const f of run) lines.push(`  ${words(f.label)}: ${said(f, max)}`);
    }
    i = end;
  }

  if (foldIds) {
    lines.push(
      `  ids: `
        + idFields
          .map((f) => `${words(foldLabel(f, fields))}: ${said(f, max)}`)
          .join(FIELD_SEP),
    );
  }
  const absent = fields.filter((f) => f.blank === NULL_MARK);
  const empty = fields.filter((f) => f.blank === EMPTY_MARK);
  if (absent.length > 0) {
    lines.push(
      `  not set: ${absent.map((f) => words(foldLabel(f, fields))).join(', ')}`,
    );
  }
  if (empty.length > 0) {
    lines.push(`  empty: ${empty.map((f) => words(foldLabel(f, fields))).join(', ')}`);
  }
  return lines.join('\n');
};

/** The field ids whose RAW value is identical across every member — the
 *  facts that describe the batch rather than any one item.
 *
 *  Compares canonical JSON of the raw values, NEVER the rendered strings:
 *  `rendered` is clipped at {@link VALUE_CLIP}, so three different long
 *  mail bodies sharing their first 95 characters render identically and
 *  would hoist to "all 3 share this body" over three different bodies.
 *  Keyed on `PreviewField.id` (the structural path), never on the display
 *  label — see the note there. A field absent from any member is not
 *  common (absence is not a value). Computed across ALL members,
 *  including those past the display cap — the shared block describes the
 *  whole set the approval covers. */
const commonFieldIds = (
  perItem: ReadonlyArray<readonly PreviewField[]>,
  items: readonly ListedCall[],
): ReadonlySet<string> => {
  const [first, ...rest] = perItem;
  if (first === undefined) return new Set();
  const common = new Set<string>();
  const separate = new Set(items.flatMap((item) => item.per_call ?? []));
  for (const field of first) {
    if (separate.size && separate.has((JSON.parse(field.id) as string[])[0]!)) continue;
    // A value we cannot canonicalize is a value whose equality we cannot
    // prove — so it is not common, and it stays on every item line.
    // Hoisting fails toward showing MORE, never toward asserting a
    // sameness nobody checked.
    const inAll = rest.every((fields) => {
      const match = fields.find((f) => f.id === field.id);
      return match !== undefined && sameValue(field, match);
    });
    if (inAll) common.add(field.id);
  }
  return common;
};

/** Whether two calls send the same in a field: by their whole values, or by the mark kept of one (`BriefField`). */
const sameValue = (a: PreviewField, b: PreviewField): boolean => {
  if (a.named !== b.named || (a.named && a.read(Infinity).text !== b.read(Infinity).text)) return false;
  // What is a secret in one call and none in another is a line of each: said once, it would show the secret by the other's words.
  if (a.shown !== b.shown) return false;
  const marked = a.whole !== undefined || b.whole !== undefined;
  const keyOf = (field: PreviewField): string | undefined => {
    if (field.whole !== undefined) return field.whole === '' ? undefined : field.whole;
    const key = canonicalKey(field.value);
    return key === undefined || !marked ? key : sha256Hex(key);
  };
  const key = keyOf(a);
  return key !== undefined && keyOf(b) === key;
};

/** Canonical JSON of a value, or `undefined` when it has none.
 *  `canonicalJSONStringify` is the lenient serializer and has NO cycle
 *  guard — it recurses until the stack goes. `projectResolvedArgs` makes
 *  a cyclic preview unreachable upstream (and a stored row round-trips
 *  through JSON, which cannot express one), but these helpers are
 *  exported and pure, and the rendering they feed must not be the thing
 *  that takes an approval down. */
const canonicalKey = (value: unknown): string | undefined => {
  try {
    return canonicalJSONStringify(value);
  } catch {
    return undefined;
  }
};
const markOf = (value: unknown): string | undefined => { const key = canonicalKey(value); return key === undefined ? undefined : sha256Hex(key); };

/** One call of a list: its line to fall back on, and its arguments, or how each of them begins. `action`: its id, for what it
 *  makes of them (`withoutSecretsOf`). */
export type ListedCall = Pick<BatchedApprovalItem, 'summary' | 'args_preview' | 'args_brief' | 'labels' | 'per_call'> & { readonly action?: string };

/** Render the batched-approval ask body (the N.10 items rendering).
 *  Returns the block appended to the base ask sentence; the caller owns
 *  the surrounding message. Three shapes, by what the reader is doing:
 *
 *   - ONE member — they are reading a single action: one labeled line
 *     per field.
 *   - MANY members — they are scanning for the odd one out: the fields
 *     shared by every member hoist into one `All N share:` line, and each
 *     numbered line carries only what VARIES. Nothing is hidden — the
 *     shared line holds exactly what the item lines no longer repeat.
 *   - MANY IDENTICAL members — nothing varies, so there is no list to
 *     scan. Say so plainly and render the call once. (This is what a
 *     looping agent looks like: 12 identical sends. The old rendering
 *     showed it as 12 lines of indistinguishable text.)
 *
 *  Falls back to the durable `summary` lines whenever any member lacks a
 *  structured preview and a brief of one (`heldArgsPreview`) — a
 *  partial hoist across a partly-known set could assert a shared value
 *  over a member nobody can see.
 *
 *  `labels` shows a value the owner knows by another name that way: a
 *  mailbox's name as its address. Sameness is still decided on raw values. */
export const renderBatchItemsBlock = (
  items: ReadonlyArray<ListedCall>,
  labels?: ApprovalValueLabels,
  /** D-410 slice 10, part 3 — what answers every item, as the tail past the shown ones says it: "approving" for an
   *  approval of several, "your answer" for a held batch, which is answered Release or Hold. */
  answering = 'approving',
  /** 2026-12-16 (D-342) — a field's name as the reader is shown it, the field itself unchanged: an AI tool's call reads
   *  its arguments as its card names them ("Ended as", not "ended_as"), each still read as its own key (a date, an id). */
  words: (label: string) => string = (label) => label,
  /** How much of one value a line shows. */
  max = VALUE_CLIP,
): string => {
  // A batch row always carries at least one member, so this is
  // unreachable — but every branch below indexes `items[0]`, and an
  // exported pure helper should not throw on the empty case.
  if (items.length === 0) return '';

  const read = items.map((item) => fieldsOf(item, labels));
  const perItem = read.every((fields) => fields !== undefined) ? read : undefined;

  if (items.length === 1) {
    const only = items[0] as ListedCall;
    const fields = perItem?.[0];
    return fields === undefined || fields.length === 0
      ? `  ${only.summary}`
      : renderFieldLines(fields, words, max);
  }

  const shown = items.slice(0, BATCH_ASK_RENDER_MAX_ITEMS);
  const overflow = items.length - shown.length;
  // Honest tail: the count alone reads as "and some more you can ignore".
  // The approval covers every member, shown or not — say which number.
  const overflowLine =
    overflow > 0
      ? `  …and ${overflow} more (${answering} covers all ${items.length})`
      : undefined;

  if (perItem === undefined) {
    const lines = shown.map((item, i) => `  ${i + 1}. ${item.summary}`);
    if (overflowLine !== undefined) lines.push(overflowLine);
    return lines.join('\n');
  }

  const common = commonFieldIds(perItem, items);
  const varying = perItem.map((fields) =>
    fields.filter((f) => !common.has(f.id)),
  );

  if (varying.every((fields) => fields.length === 0)) {
    const first = perItem[0] as readonly PreviewField[];
    return [
      `  All ${items.length} are the same call:`,
      renderFieldLines(first, words, max),
    ].join('\n');
  }

  const sharedFields = (perItem[0] as readonly PreviewField[]).filter((f) =>
    common.has(f.id),
  );
  const lines: string[] = [];
  if (sharedFields.length > 0) {
    lines.push(
      `  All ${items.length} share: `
        + sharedFields.map((f) => `${words(f.label)}: ${said(f, max)}`).join(FIELD_SEP),
    );
  }
  shown.forEach((item, i) => {
    const fields = varying[i] as readonly PreviewField[];
    lines.push(
      `  ${i + 1}. `
        + (fields.length === 0
          // NOT "same as above": this line sits directly under item i-1,
          // so "above" reads as that item, and an owner concludes this
          // member carries item 1's recipient. It means the opposite —
          // the member has nothing beyond the shared line.
          ? '(only the shared fields)'
          : fields.map((f) => `${words(f.label)}: ${said(f, max)}`).join(FIELD_SEP)),
    );
  });
  if (overflowLine !== undefined) lines.push(overflowLine);
  return lines.join('\n');
};

/** 2026-12-24 — the calls of one approval as a message lists them (Telegram, Slack, email). The app's card keeps the
 *  block above, every value under its own key. Here a field has its name in words and an empty one says so in words; a
 *  field `leave_out` names has no place, as on the card (a recipe's retry key); and one `internal` names, which no person
 *  can read, is named at the end without its value. ⛔ Named, never dropped, and only beside something to read: a call
 *  that says nothing but an id shows it.
 *
 *  2026-12-25 — read once, then written as long as a message has room for: with at most so many characters of one value. */
export const batchItemsPlainLister = (
  items: ReadonlyArray<ListedCall>,
  opts: {
    readonly labels?: ApprovalValueLabels;
    /** What answers every item (`renderBatchItemsBlock`). */
    readonly answering?: string;
    readonly leave_out?: (key: string) => boolean;
    readonly internal?: (key: string, value: unknown) => boolean;
  } = {},
): ((value_max?: number) => string) => {
  const read = items.map((item) => fieldsOf(item, opts.labels)?.filter((field) => opts.leave_out?.(field.label) !== true));
  const all = read.filter((fields) => fields !== undefined);
  if (items.length === 0 || all.length < items.length) {
    const listed = renderBatchItemsBlock(items, opts.labels, opts.answering);
    return () => listed;
  }
  const blankWord = (field: PreviewField): string | undefined =>
    field.blank === NULL_MARK ? 'not set' : field.blank === EMPTY_MARK ? 'empty' : undefined;
  const isInternal = (field: PreviewField): boolean => field.named !== true && opts.internal?.(field.label, field.value) === true;
  const folds = all.every((fields) => fields.some((field) => blankWord(field) === undefined && !isInternal(field)));
  const perItem = folds ? all.map((fields) => fields.filter((field) => !isInternal(field))) : all;
  const name = (field: PreviewField): string =>
    approvalFieldLabel(!Object.hasOwn(KNOWN_FIELD_NAMES, field.label) && typeof field.value === 'number' && isInstantKey(leafName(field.label))
      ? field.label.replace(/_at$/, '') : field.label);
  const common = commonFieldIds(perItem, items);
  const shared = (perItem[0] as readonly PreviewField[]).filter((field) => common.has(field.id));
  const told = shared.filter((field) => blankWord(field) === undefined);
  const names = (fields: readonly PreviewField[]): string => [...new Set(fields.map(name))].join(', ');
  const absent = shared.filter((field) => field.blank === NULL_MARK);
  const empty = shared.filter((field) => field.blank === EMPTY_MARK);
  const folded = [...new Set((folds ? all.flat().filter(isInternal) : []).map(name)), ...(all.flat().some((field) => field.html === true) ? [MAIL_SOURCE_LABEL] : [])];
  return (max = VALUE_CLIP) => {
    let cut = false;
    const say = (field: PreviewField): string => {
      const { text } = field.read(max);
      cut ||= field.whole !== undefined ? text.endsWith('…') : text.length < field.read(Infinity).text.length;
      return `${name(field)}: ${blankWord(field) ?? said(field, max)}`;
    };
    const lines: string[] = [];
    if (items.length === 1) {
      lines.push(...told.map((field) => `  ${say(field)}`));
    } else if (perItem.every((fields) => fields.every((field) => common.has(field.id)))) {
      lines.push(`  All ${items.length} are the same${told.length > 0 ? `: ${told.map(say).join(FIELD_SEP)}` : ''}`);
    } else {
      if (told.length > 0) lines.push(`  For all ${items.length}: ${told.map(say).join(FIELD_SEP)}`);
      perItem.slice(0, BATCH_ASK_RENDER_MAX_ITEMS).forEach((fields, index) => {
        const own = fields.filter((field) => !common.has(field.id));
        lines.push(`  ${index + 1}. ${own.length > 0 ? own.map(say).join(FIELD_SEP) : '(only what all share)'}`);
      });
      const more = items.length - BATCH_ASK_RENDER_MAX_ITEMS;
      if (more > 0) lines.push(`  …and ${more} more (${opts.answering ?? 'approving'} covers all ${items.length})`);
    }
    if (absent.length > 0) lines.push(`  Not set: ${names(absent)}`);
    if (empty.length > 0) lines.push(`  Empty: ${names(empty)}`);
    if (cut) lines.push('  Where it says “…”, the rest is in Recued.');
    if (folded.length > 0) lines.push(`  ${internalReferencesLine(folded)}`);
    return lines.join('\n');
  };
};

/** The same at a glance: each value as short as the card's list has it. */
export const renderBatchItemsPlainly = (items: ReadonlyArray<ListedCall>, opts: Parameters<typeof batchItemsPlainLister>[1] = {}): string =>
  batchItemsPlainLister(items, opts)();

/** 2026-12-24 — how a message says the values no person can read (`isInternalReference`), each by its name: "and 2
 *  internal references in Recued: Signoff ID, Expected plan hash". 2026-12-25 — the source of an email written in HTML is
 *  folded beside them and is no reference: "and in Recued: Body, exactly as it is sent (HTML)". */
export const internalReferencesLine = (names: readonly string[]): string => {
  const isSource = (name: string): boolean => name.endsWith(MAIL_SOURCE_LABEL)
    || name.endsWith('Encoded file') || name.endsWith('Original record changes');
  const ids = names.filter((name) => !isSource(name)), sources = names.filter(isSource).join(', ');
  if (ids.length === 0) return `and in Recued: ${sources}`;
  return `and ${ids.length} internal reference${ids.length === 1 ? '' : 's'} in Recued: ${ids.join(', ')}${sources === '' ? '' : `; also there: ${sources}`}`;
};

/** Project a batch row onto the spec-pinned {@link BatchedApprovalPayload}
 *  (the row carries resume anchors the payload deliberately omits). */
export const projectBatchedApprovalPayload = (
  row: BatchAskRecord,
): BatchedApprovalPayload => ({
  ingredient_slug: row.ingredient_slug,
  ...(row.operation_id !== undefined ? { operation_id: row.operation_id } : {}),
  ...(row.connection_name !== undefined
    ? { connection_name: row.connection_name }
    : {}),
  risk_tier: row.risk_tier,
  source: row.source,
  unit: { kind: row.unit_kind, id: row.unit_id },
  items: row.members.map((m) => ({
    member_id: m.member_id,
    canonical_payload_hash: m.canonical_payload_hash,
    summary: m.summary,
    ...(m.args_preview !== undefined ? { args_preview: m.args_preview } : {}),
    ...(m.args_brief !== undefined ? { args_brief: m.args_brief } : {}),
  })),
  payload_version: row.payload_version,
});
