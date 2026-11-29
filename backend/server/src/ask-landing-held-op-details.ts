/** D-210 A.8 slice 3d-2b — the `/ask` landing page's held-operation details.
 *
 *  The owner taps the approval link from Slack / Telegram / WhatsApp (3d-2a
 *  put it there) and lands on `/ask/<ask_id>`. Until this slice that page
 *  showed the ask PROSE and two radio buttons — and for a single,
 *  non-batched hold the prose enumerates nothing: `buildPreflightAsk`
 *  renders its items block only for a BATCH. So the one surface reachable
 *  from a phone said "Recipe X wants to run scheduling.materialize (step
 *  S). Approve?" and never said what was being booked, for whom, or when.
 *
 *  This module resolves that: `PendingAsk` → the held `InboxItem` → a
 *  label→value list the landing page renders above the options. Read-only
 *  here by design. These are exactly the args slice 3d-2c will turn into
 *  form inputs, so landing them first is the additive half — the page gains
 *  information and its POST path is untouched (the `ALLOWED_SUBMISSION_KEYS`
 *  allowlist stays closed, so nothing new is submittable and nothing
 *  submitted can be silently dropped).
 *
 *  WHICH ARGS. The `arg_schema` allowlist, not the raw `args` bag: the pack
 *  author declared exactly these as the reviewable surface, each with a
 *  label and a type, and they are the set 3d-2c makes editable. An op with
 *  no `editable_args` — or a `form_response` acceptance, which the inbox
 *  hard-suppresses to `{fields: []}` — yields nothing, and the page renders
 *  no block rather than an empty one.
 *
 *  FORMATTING LIVES HERE, not in the notification leaf. Every one of these
 *  is a claim about the held operation, and the leaf cannot check any of
 *  them: which zone a `datetime` reads in, whether a zone-less wall clock
 *  may be shifted at all, what an absent boolean means, where a long value
 *  is cut. The leaf escapes and lays out; this side decides what is true.
 *
 *  Spec: D-210 § A.8 slice 3d. */

import { PREFLIGHT_HANDLER_KIND } from '@recued/gateway';
import { askDetailLabel } from '@recued/contracts';
import type { ArgEditField, InboxItem, MetaFieldType } from '@recued/contracts';
import type {
  AskLandingDetail,
  AskLandingEditControl,
  PendingAsk,
} from '@recued/notification';
import { epochMsToZonedWallClock } from './ports/reception/processors/intake-destination-mapping.js';

/** What the landing page renders for one held op. `heading` is the item's
 *  own human summary of the effect ("Create a booking"). */
export interface AskLandingHeldOpDetails {
  heading?: string;
  details: readonly AskLandingDetail[];
}

/** A value longer than this is cut, with the cut made VISIBLE by the
 *  ellipsis. A held `body` arg has no schema-level ceiling, and an
 *  un-capped one turns a phone-sized decision page into an unreadable
 *  wall — but a silent cut would misreport what the operation carries, so
 *  the mark is not optional. */
const MAX_VALUE_CHARS = 400;
/** D-409 slice 2 — an AI-written text the card shows whole (a send's body), up to this many characters. */
const WHOLE_VALUE_CHARS = 20_000;

/** Rendered for an arg the held op does not carry. Distinguishable from a
 *  present-but-empty string, which reads `(empty)` — "the pack declared
 *  this and nothing filled it" and "this is deliberately blank" are
 *  different facts about what approve will commit. */
const ABSENT_VALUE = '(not set)';
const EMPTY_VALUE = '(empty)';

/** A value that carries nothing: `absent` (no value, or null) or `empty` (an
 *  empty text, list or object). An empty list or object read `[]` / `{}`, the
 *  JSON for "nothing", where an empty text read `(empty)`. A boolean is never
 *  blank: absent reads "No" (see `formatValue`). */
type BlankKind = 'absent' | 'empty';

const blankKind = (type: MetaFieldType, value: unknown): BlankKind | null => {
  if (type === 'boolean') return null;
  if (value === undefined || value === null) return 'absent';
  if (typeof value === 'string' || Array.isArray(value)) return value.length === 0 ? 'empty' : null;
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    return (proto === Object.prototype || proto === null) && Object.keys(value).length === 0 ? 'empty' : null;
  }
  return null;
};

/** A datetime STRING already carrying a zone designator (`Z`, `+02:00`,
 *  `-0500`) is an instant and may be re-expressed in the display zone. One
 *  without is a WALL CLOCK, and `Date.parse` would read it in the SERVER's
 *  zone — so a `19:30` typed in Paris, parsed on a UTC host and rendered
 *  back in Paris, becomes `21:30`. A zone-less string is therefore printed
 *  VERBATIM: showing what the operation literally holds cannot be wrong,
 *  and shifting it silently can. */
const ZONE_BEARING = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Read an arg by its `ArgEditField.key`. Literal-first: `edits` are keyed
 *  by the declared key verbatim (`validateEditsAgainstSchema` matches
 *  `arg_schema.fields[].key` against the flat override object), so a
 *  dotted key that exists literally IS the value the operation dispatches
 *  with. Only when there is no literal hit does a dotted key walk nested
 *  objects, matching how `resolveSchemaProperty` reads the request schema. */
export const readArgPath = (args: Record<string, unknown>, key: string): unknown => {
  if (Object.hasOwn(args, key)) return args[key];
  if (!key.includes('.')) return undefined;
  let cursor: unknown = args;
  for (const segment of key.split('.')) {
    if (cursor === null || typeof cursor !== 'object' || Array.isArray(cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
};

const truncate = (value: string): string =>
  value.length <= MAX_VALUE_CHARS ? value : `${value.slice(0, MAX_VALUE_CHARS)}…`;

type PlainValue = string | number | boolean;

const isPlainList = (value: unknown): value is readonly PlainValue[] =>
  Array.isArray(value)
  && value.every((v) => typeof v === 'string' || typeof v === 'boolean'
    || (typeof v === 'number' && Number.isFinite(v)));

/** A list of plain values reads as the values, comma-separated, without the
 *  JSON around them: the owner needs to know WHO gets the mail, not that `to`
 *  is an array. Found on a live drive (2026-10-10): a held send read
 *  `To ["dana@sandhurst.test"]`, `Cc []`.
 *
 *  ⛔ A CUT LIST SAYS HOW MANY IT LEFT OUT. With the brackets gone the reader
 *  has no other sign of how long a list is, and one cut at the display cap
 *  would read as the few that fit: the ask text learned this on `to: [500
 *  addresses]`, approved as four (`renderInline`, contracts). So a long list
 *  is cut between items and ends "and N more". */
const formatList = (items: readonly PlainValue[]): string => {
  const texts = items.map((item) => {
    if (typeof item !== 'string') return String(item);
    // A newline would break the line the list reads on.
    const text = item.replace(/\s+/g, ' ').trim();
    return text.length === 0 ? EMPTY_VALUE : text;
  });
  const whole = texts.join(', ');
  if (whole.length <= MAX_VALUE_CHARS) return whole;
  const more = (n: number): string => ` and ${n} more`;
  let kept = 0;
  let length = 0;
  for (const text of texts) {
    const next = length + (kept > 0 ? 2 : 0) + text.length;
    if (next + more(texts.length - kept - 1).length > MAX_VALUE_CHARS) break;
    length = next;
    kept += 1;
  }
  if (kept === 0) {
    // One item longer than the cap: cut it visibly, and still count the rest.
    const tail = texts.length > 1 ? more(texts.length - 1) : '';
    return `${texts[0]!.slice(0, MAX_VALUE_CHARS - tail.length - 1)}…${tail}`;
  }
  return `${texts.slice(0, kept).join(', ')}${more(texts.length - kept)}`;
};

/** Format an absolute instant in a NAMED zone. The zone name is not
 *  decoration: this page is read on a phone that may be nowhere near the
 *  server, and an unlabelled wall clock is how a booking is missed. An
 *  unknown / malformed IANA zone makes the `Intl` constructor throw
 *  `RangeError` — fall back to UTC (still named) rather than lose the row. */
const formatInstant = (ms: number, timeZone: string): string => {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(
      new Date(ms),
    );
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(
      new Date(ms),
    );
  }
};

/** `datetime` → display text, or null when the value is not a usable
 *  instant (the caller then falls through to the generic rendering, which
 *  never invents a date). */
const formatDateTimeValue = (value: unknown, timeZone: string): string | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? formatInstant(value, timeZone) : null;
  }
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const raw = value.trim();
  // Wall clock — print as held. See ZONE_BEARING.
  if (!ZONE_BEARING.test(raw)) return raw;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? formatInstant(parsed, timeZone) : raw;
};

/** Render one arg value for display, dispatching on the field's resolved
 *  `MetaFieldType`. */
const formatValue = (
  type: MetaFieldType,
  value: unknown,
  timeZone: string,
  whole = false,
): string => {
  // A boolean arg is binary in this form context, and absent means
  // unchecked: the webclient inbox renders `field.value === true` into a
  // checkbox, and the projection reads `input.notify_visitor === true`.
  // Rendering `(not set)` here would contradict both — and contradict the
  // unchecked box 3d-2c puts on this very page.
  if (type === 'boolean') return value === true ? 'Yes' : 'No';

  // Absence and emptiness are decided ONCE, before the type dispatch — an
  // empty `datetime` and an empty `string` are the same fact about the held
  // operation and must not read differently because of their declared type.
  const blank = blankKind(type, value);
  if (blank === 'absent') return ABSENT_VALUE;
  if (blank === 'empty') return EMPTY_VALUE;

  // Only a number or a string can name an instant. An unformattable one
  // echoes its raw value rather than falling through, where
  // `JSON.stringify(NaN)` would print the word `null` — a value the
  // operation does not hold.
  if (type === 'datetime' && (typeof value === 'number' || typeof value === 'string')) {
    return truncate(formatDateTimeValue(value, timeZone) ?? String(value));
  }

  if (typeof value === 'string') {
    if (!whole || value.length <= MAX_VALUE_CHARS) return truncate(value);
    return value.length <= WHOLE_VALUE_CHARS ? value : `${value.slice(0, WHOLE_VALUE_CHARS)}…`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (isPlainList(value)) return formatList(value);

  try {
    return truncate(JSON.stringify(value) ?? String(value));
  } catch {
    // A cyclic / unserialisable value. Say so rather than throw the page
    // away or print `[object Object]`, which reads as a real value.
    return '(unreadable value)';
  }
};

/** A `string`/`json` value wide or multi-line enough to deserve a textarea
 *  rather than a one-line input. */
const NEEDS_TEXTAREA_CHARS = 120;

/** Resolve one field's form control (3d-2c), or null when the field must
 *  stay read-only on this page.
 *
 *  ⛔ `options_source` fields are NOT editable here. They are pickers over a
 *  live list (calendar list, destination Source list) and this page has no
 *  resolver for one — a `<select>` with no options is a control that cannot
 *  express a valid answer, and the webclient's own fallback for the same
 *  case renders a DISABLED "picker unavailable" select. Offering an empty
 *  picker would be worse than not offering the field. */
const resolveEditControl = (
  field: ArgEditField,
  value: unknown,
  timeZone: string,
): AskLandingEditControl | null => {
  if (field.options_source !== undefined && field.options_source.length > 0) {
    return null;
  }
  const base = {
    key: field.key,
    ...(field.required === true ? { required: true } : {}),
  };
  switch (field.type) {
    case 'boolean':
      return { ...base, control: 'checkbox', value: 'on', checked: value === true };
    case 'datetime': {
      // The value attribute is the wall clock IN `timeZone` — the same zone
      // the read-only row names and the same zone the submitted value is
      // parsed back in. An ISO/UTC value here would move the booking by the
      // offset on every approve.
      const wall =
        typeof value === 'number' ? epochMsToZonedWallClock(value, timeZone) : null;
      return { ...base, control: 'datetime-local', value: wall ?? '' };
    }
    case 'number':
      return {
        ...base,
        control: 'number',
        value: typeof value === 'number' && Number.isFinite(value) ? String(value) : '',
        ...(field.validation?.min !== undefined ? { min: field.validation.min } : {}),
        ...(field.validation?.max !== undefined ? { max: field.validation.max } : {}),
      };
    case 'json': {
      let text = '';
      try {
        text = value === undefined || value === null ? '' : (JSON.stringify(value) ?? '');
      } catch {
        // Unserialisable — the read-only row already says so; an editable
        // control pre-filled with nothing would invite overwriting a value
        // the page could not show.
        return null;
      }
      return { ...base, control: 'textarea', value: text };
    }
    case 'string': {
      const text = typeof value === 'string' ? value : '';
      const multiline = /[\r\n]/.test(text) || text.length > NEEDS_TEXTAREA_CHARS;
      return {
        ...base,
        control: multiline ? 'textarea' : 'text',
        value: text,
        ...(field.validation?.pattern !== undefined && !multiline
          ? { pattern: field.validation.pattern }
          : {}),
      };
    }
  }
};

/** Project one held `InboxItem` to the landing page's detail rows. Pure.
 *
 *  `editable` adds the 3d-2c form controls. Off ⇒ the 3d-2b read-only rows,
 *  which is still the honest rendering for any page that cannot accept a
 *  submission for this hold. */
export const buildAskLandingDetails = (
  // ⚠ D-270 WIDENED THIS PARAMETER TO EXACTLY WHAT THE BODY READS, and no
  // further. It took a full `InboxItem` — a reception-shaped projection — while
  // touching only these three members, which meant a caller with the same three
  // facts about a NON-reception hold could not reuse it and would have written a
  // second row-builder. Two builders is two places the `datetime` zone rule and
  // the label fallback can drift. The narrowing is honest rather than
  // permissive: `InboxItem` still satisfies it structurally.
  item: Pick<InboxItem, 'args' | 'arg_schema' | 'proposed_action'>,
  opts: {
    readonly timeZone: string;
    readonly editable?: boolean;
    /** Name the fields that carry nothing on one `Not set` row and one `Empty`
     *  row, instead of a row each (the approval card). Ignored with `editable`:
     *  there a row is the field's control, and folding it would take that away. */
    readonly foldBlank?: boolean;
    /** D-409 slice 2 — the keys an AI step wrote, as the hold recorded them: their text is shown whole, and their
     *  row says so (`ai_written`). */
    readonly ai_written?: ReadonlySet<string>;
  },
): AskLandingHeldOpDetails => {
  const details: AskLandingDetail[] = [];
  const fold = opts.foldBlank === true && opts.editable !== true;
  const absent: string[] = [];
  const empty: string[] = [];
  for (const field of item.arg_schema.fields) {
    if (typeof field.key !== 'string' || field.key.length === 0) continue;
    const label =
      typeof field.label === 'string' && field.label.length > 0
        ? field.label
        : field.key;
    const raw = readArgPath(item.args, field.key);
    const blank = fold ? blankKind(field.type, raw) : null;
    if (blank !== null) {
      (blank === 'absent' ? absent : empty).push(label);
      continue;
    }
    const edit =
      opts.editable === true ? resolveEditControl(field, raw, opts.timeZone) : null;
    details.push({
      label,
      ...(edit !== null ? { edit } : {}),
      // `ArgEditField.type` is REQUIRED on the contract and
      // `resolveArgEditSchema` always resolves one, so there is no display
      // default to fall back to — a `?? 'string'` here would be dead code
      // hiding a contract change behind a cast.
      value: formatValue(field.type, raw, opts.timeZone, opts.ai_written?.has(field.key) === true),
      ...(opts.ai_written?.has(field.key) === true ? { ai_written: true as const } : {}),
    });
  }
  // ⛔ FOLDED, NEVER DROPPED. Each name survives, so the block still accounts
  // for every field (one left out would read as a field the call does not
  // carry), and the two rows stay apart as the ask text keeps them: "nothing
  // filled it" and "deliberately blank" are different facts about what approve
  // commits. The names are part of the VALUE, which no client rewrites, so they
  // are named here by the rule the cards use for a row's label.
  if (absent.length > 0) {
    details.push({ label: 'Not set', value: formatList(absent.map(askDetailLabel)) });
  }
  if (empty.length > 0) {
    details.push({ label: 'Empty', value: formatList(empty.map(askDetailLabel)) });
  }
  return {
    ...(item.proposed_action.length > 0 ? { heading: item.proposed_action } : {}),
    details,
  };
};

export interface AskLandingDetailResolverDeps {
  /** Read the held reception op by `hold_id` (= `checkpoint_id`) —
   *  `findReceptionHoldItem` over the composed inbox deps. Returns null for
   *  an unknown / consumed / NON-RECEPTION hold, which is the fence that
   *  keeps an AI agent's held MCP write off a URL-bearer page. */
  readonly findHoldItem: (hold_id: string) => Promise<InboxItem | null>;
  /** IANA zone every `datetime` renders in and NAMES. Defaults to the
   *  server's own resolved zone — on a self-hosted box that is the owner's
   *  zone — but injected so it is pinnable, and so tests can prove a
   *  non-UTC host renders correctly. */
  readonly timeZone?: string;
  /** D-210 A.8 3d-2c — render form controls instead of static rows.
   *
   *  ⚠ MUST be true only when the POST side can actually accept an edited
   *  submission for this hold. An editable control the submit path cannot
   *  honour is the worst of both: the owner retimes the slot, approves, and
   *  the original value lands. The composer binds this together with the
   *  approve closure, off the same bundle, so they cannot come apart. */
  readonly editable?: boolean;
  /** LIVE member count for a batch-registered ask — `batchAskStore.get`.
   *
   *  🔑 Read at RENDER time, never stamped at ask-build time. A batch row in
   *  `open` state ACCUMULATES members, so a count captured when the ask was
   *  built goes stale in exactly the direction that matters: a batch that
   *  starts at one member and gains a second would keep rendering member one's
   *  values as though they were the whole approval — the precise failure the
   *  suppression below exists to prevent.
   *
   *  ⛔ Absent ⇒ every batched ask suppresses its details, which is the
   *  pre-fix behaviour. A composition that cannot count members must not start
   *  rendering them. */
  readonly getBatch?: (
    batch_id: string,
  ) => Promise<{ readonly members: readonly unknown[] } | null>;
}

const resolveDefaultTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** Build the `/ask` port's `resolveDetails` closure.
 *
 *  Returns null — no block — for every ask whose details cannot honestly be
 *  resolved, and each null is a distinct fact rather than a fallback:
 *
 *    - not a `gateway.preflight` ask: it holds no operation at all;
 *    - a MULTI-MEMBER batched preflight ask: `buildPreflightAsk` stamps ONE
 *      `checkpoint_id` on a payload covering N members, so rendering "the"
 *      args would show one member's values as if they were the whole
 *      approval. The prose already enumerates a batch's items;
 *    - no `checkpoint_id`, or a hold that is unknown / consumed / not
 *      reception-origin;
 *    - a held loop item whose approval runs the remaining items too: the
 *      inbox projection offers it no fields (`holdCoversSeveralItems`), since
 *      an edit would reach every item. The prose lists them.
 *
 *  ⛔ THE SECOND BULLET USED TO KEY ON `batch_id` PRESENCE, and that predicate
 *  was far wider than its own reason. `buildPreflightAsk` stamps `batch_id` for
 *  ANY batch including a SINGLE member, and `deriveOriginUnit` maps `reception`
 *  to a run-scoped unit — so every reception hold is a degenerate one-member
 *  batch and this returned null for all of them. The `/ask` page rendered no
 *  details and no edit controls on its own main path (D-210 A.8 3d-2b/3d-2c),
 *  while the messenger text for the same hold DID enumerate the args: the
 *  richest surface showed least. "One member's values as if they were the whole
 *  approval" is true for N>1 and vacuous for N=1, so the gate now counts
 *  members instead of detecting a batch. */
export const createAskLandingDetailResolver = (
  deps: AskLandingDetailResolverDeps,
): ((ask: PendingAsk) => Promise<AskLandingHeldOpDetails | null>) => {
  const timeZone = deps.timeZone ?? resolveDefaultTimeZone();
  return async (ask: PendingAsk): Promise<AskLandingHeldOpDetails | null> => {
    if (ask.handler_kind !== PREFLIGHT_HANDLER_KIND) return null;
    const batch_id = ask.handler_payload.batch_id;
    if (batch_id !== undefined) {
      // Fail closed on every uncertainty: a non-string id, no reader wired, a
      // throwing or missing row, or more than one member. Only a row we can
      // read AND that holds exactly one member may render.
      if (typeof batch_id !== 'string' || batch_id.length === 0) return null;
      if (deps.getBatch === undefined) return null;
      let row: { readonly members: readonly unknown[] } | null;
      try {
        row = await deps.getBatch(batch_id);
      } catch {
        return null;
      }
      if (row === null || row.members.length !== 1) return null;
    }
    const hold_id = ask.handler_payload.checkpoint_id;
    if (typeof hold_id !== 'string' || hold_id.length === 0) return null;
    const item = await deps.findHoldItem(hold_id);
    if (item === null) return null;
    const built = buildAskLandingDetails(item, {
      timeZone,
      ...(deps.editable === true ? { editable: true } : {}),
    });
    return built.details.length > 0 ? built : null;
  };
};
