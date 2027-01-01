/** D-270 — the approval CARD's read of one held op's resolved arguments.
 *
 *  The sibling of `createAskLandingDetailResolver`, and it exists because that
 *  one is fenced for a threat this surface does not have.
 *
 *  ⛔⛔ WHY A SIBLING AND NOT A FLAG ON THE ORIGINAL. `findReceptionHoldItem`
 *  returns null for a NON-RECEPTION hold — *"the fence that keeps an AI agent's
 *  held MCP write off a URL-bearer page."* That is exactly right for `/ask`,
 *  whose whole credential is an unguessable URL. The card is a PAIRED client
 *  with a real identity, so the threat does not exist there — and inheriting the
 *  fence anyway would render details for reception holds and **nothing at all
 *  for an agent's held write**, which is the approval an owner most needs the
 *  values of. The richest surface would show least, for a reason that does not
 *  apply to it.
 *
 *  ⛔ Relaxing the existing function with a boolean was the wrong shape: it
 *  would widen the URL-bearer page along with the card the first time someone
 *  passed the flag from the wrong composition. Two functions put the difference
 *  in threat model at the call site, where it is read.
 *
 *  🔑🔑 EVERY VALUE THE CALL SENDS IS A ROW (the owner, 2026-12-23: "yes to all",
 *  asked "Should every approval show all the values being sent, as a goal's now
 *  do?"). Until then only a pack's `editable_args` were projected, so a card could
 *  leave out a `bcc`. Those fields still come first, under the pack's labels and in
 *  its order; what else the call carries follows (`withEveryValue`). ⛔ A checkpoint
 *  keeps its call's args UN-REDACTED, so a value with a secret's name reads as hidden,
 *  and the `/ask` page, whose credential is a URL, keeps the allowlist.
 *
 *  ⛔ READ-ONLY, AND `editable` IS NEVER PASSED. The card has no submit path for
 *  edits (owner ruling 2026-09-13: the link owns editing), and the landing
 *  resolver's own warning says why a control the submit path cannot honour is
 *  the worst of both — *"the owner retimes the slot, approves, and the original
 *  value lands."*
 *
 *  Spec: D-270. */

import { PREFLIGHT_GATHERED_HANDLER_KIND, PREFLIGHT_HANDLER_KIND, preflightAskHolds, readForeachCover } from '@recued/gateway';
import {
  acceptsVisitorRequest, allDayEventDays, ANY_ARGUMENT, approvalValueLabel, askDetailLabel, briefShortArgs, briefValue, describeEncodedEmail, gatheredWarnings, isApprovalWarning, isInternalReference, isVisitorRequestNote, kernelWriteStaysInRecued,
  MAIL_SOURCE_LABEL, nameValuesIn, readAiWrittenArgs,
  RUN_QUESTION_ASK_KIND, runQuestionCallRows, tier1CallDetails, tier1CallsDetails, tier1DetailLabel, WORKFLOW_NOTES_LABEL,
  type ApprovalValueLabels, type ArgEditField, type ArgEditSchema,
  type Checkpoint, type ExecutionSource, type RunQuestion, type ServerPendingAskDetail,
  HIDDEN_SECRET_VALUE, hidesAValue, mergeArgEdits, mergeValueLabels, rowsWithUnseenSaid, valuesAreCovered, visitorRequestTimeZone, withHiddenValuesShown, withoutSecrets, withoutSecretsOf,
} from '@recued/contracts';
import type { AuditEntry } from '@recued/storage';
import type { PendingAsk } from '@recued/notification';

import { messageGapRows } from './message-gaps.js';
import { listedBrowserSteps } from './held-browser-approval.js';
import { emptiesForCall, emptiesRow, type ApprovalManifest } from './approval-empties.js';
import { readableCallRows } from './ask-card-value-rows.js';
import { buildAskLandingDetails, readArgPath } from './ask-landing-held-op-details.js';
import { defaultReviewDetails, isRetryKey, reviewField } from './ask-card-default-details.js';
import { kernelReviewDetails, kernelSlugOf, mailSourceOf, withoutPassedOver } from './ask-card-kernel-details.js';
import { bringsItsNote, changedSinceWritten, keepsOnlyItsNote, notesItsNewRecord, type ReadRecordNow, type RecordNow } from './changed-since-written.js';
import { holdCoversSeveralItems } from './foreach-approval-items.js';
import { isSharedRecordWrite } from './held-record-labels.js';
// ⛔ THE OPERATION ID IS IMPORTED, NOT RE-DERIVED. It selects the
// `editable_args` allowlist, so a second copy drifting would have the card and
// the `/ask` page resolving different allowlists for the same hold.
import { heldOperationId } from './reception-inbox-handler.js';

export interface AskCardDetailResolverDeps {
  /** Held checkpoint by id (= `PendingAsk.handler_payload.checkpoint_id`). */
  readonly getCheckpoint: (checkpoint_id: string) => Promise<Checkpoint | null>;
  /** The run anchor, for the `awaiting_approval` gate and the operation id. */
  readonly getAnchor: (run_id: string) => Promise<AuditEntry | null>;
  /** SHARED SEAM (N.6) — the operation's editable-args allowlist. The SAME
   *  resolver the reception path binds, deliberately: the allowlist is the
   *  fence, so a second implementation of it would be a second fence. */
  readonly resolveArgEditSchema: (
    operation_id: string,
    prefilled_args: Record<string, unknown>,
  ) => ArgEditSchema;
  /** LIVE members of a batch-registered ask, each with its own held call, and
   *  the batch's live ask. ⛔ Read at RESOLVE time, never stamped: an `open`
   *  batch ACCUMULATES members, so a list captured earlier goes stale in the one
   *  direction that matters. Absent ⇒ every batched ask resolves to null, which
   *  is the fail-closed floor. */
  readonly getBatch?: (
    batch_id: string,
  ) => Promise<{
    readonly members: ReadonlyArray<{ readonly checkpoint_id?: unknown }>;
    readonly current_ask_id?: string;
  } | null>;
  /** IANA zone every `datetime` row renders in and NAMES. A function is read
   *  per ask, so the owner's zone setting applies without a restart. Absent ⇒
   *  the host's zone. */
  readonly timeZone?: string | (() => string);
  /** The installed action's `request_schema`, for the rows of an action whose
   *  pack declares no reviewable fields (`ask-card-default-details.ts`). Absent
   *  ⇒ such an action shows no block, the behaviour before the default. */
  readonly lookupRequestSchema?: (operation_id: string) => unknown;
  /** A file id as the owner reads it: its name and where it lives
   *  (`describeFileView`), or undefined when the server cannot place it. Absent
   *  ⇒ a file shows as its id, the behaviour before. */
  readonly describeFileRef?: (record_id: string) => string | undefined;
  /** D-336 (spec §50) — a held raw op's installed `operation_id`, from its catalog and its
   *  operation key: the identity its resume binds (`raw-op-dispatch.ts`). Absent ⇒ the key. */
  readonly rawOpOperationId?: (catalog_slug: string, operation: string) => string | undefined;
  /** 2026-12-25 — the commitment, booking or calendar event a held change would write to, as it is now (`changed-since-written.ts`).
   *  Absent ⇒ the card says what the call writes, not what is there. */
  readonly recordNow?: ReadRecordNow;
  /** D-429 §3.2 — the binding that decides which blank fields actually go out. */
  readonly manifest?: ApprovalManifest;
}

/** A file id, whole: a saved file's, or a connected source's or a watched
 *  folder's (two base64url parts). Text that only starts like one is text. */
const FILE_ID = /^file:(?:[0-9a-f]{32}|(?:remote|local):[A-Za-z0-9_-]+:[A-Za-z0-9_-]+)$/;

/** ⛔ A FILE READS AS THE FILE, NOT AS ITS ID. A held send's attachments showed
 *  as `["file:local:Y2xpZW50cw:U2Fu…"]` — the one row an owner reads to decide
 *  whether the right file is leaving, and nothing in it they could check (live
 *  drive, 2026-10-10). A value that is a file id, or a list of them, is shown by
 *  name and where it lives; one the server cannot place says so. Display only:
 *  the held call is untouched, and its raw ids stay in the technical details. */
const nameFileRefs = (
  fields: readonly ArgEditSchema['fields'][number][],
  shown: Record<string, unknown>,
  describe: (record_id: string) => string | undefined,
): { fields: ArgEditSchema['fields']; args: Record<string, unknown> } => {
  const args: Record<string, unknown> = { ...shown };
  const named = fields.map((field) => {
    // The value the row would show, read by the row's own rule.
    const value = readArgPath(shown, field.key);
    const ids = typeof value === 'string' && FILE_ID.test(value) ? [value]
      : Array.isArray(value) && value.length > 0
        && value.every((v) => typeof v === 'string' && FILE_ID.test(v)) ? value as string[]
        : null;
    if (ids === null) return field;
    const names = ids.map((id) => {
      let name: string | undefined;
      try { name = describe(id); } catch { name = undefined; }
      return name ?? `${id} (not found)`;
    });
    // A long row is cut at the display cap; the count survives the cut.
    args[field.key] = names.length === 1 ? names[0] : `${names.length} files: ${names.join('; ')}`;
    return { ...field, type: 'string' as const };
  });
  return { fields: named, args };
};

/** ⛔ A MAILBOX READS AS ITS ADDRESS, NOT ITS NAME. A held send's row read
 *  `Sender mail instance: recueddev`, the name the call passes rather than what
 *  the owner knows the mailbox by (live, 2026-10-19). The server recorded each
 *  sending mailbox's address when it held the run (`value_labels`), and the ask
 *  text's argument lines read the same record. Display only, like the file
 *  names above. */
const nameKnownValues = (
  fields: readonly ArgEditSchema['fields'][number][],
  shown: Record<string, unknown>,
  labels: unknown,
  /** The values as they are sent. What is typed into a field for a password is known by its exact text, and hiding a secret
   *  inside it changes that. */
  sent: Record<string, unknown> = shown,
): { fields: ArgEditSchema['fields']; args: Record<string, unknown> } => {
  const args: Record<string, unknown> = { ...shown };
  const named = fields.map((field) => {
    const value = readArgPath(shown, field.key);
    if (value === HIDDEN_SECRET_VALUE) return field;
    const typed = readArgPath(sent, field.key);
    // D-336 (spec §42) — an email passed encoded reads as whom it goes to and its subject.
    const label = approvalValueLabel(labels, field.key, value)
      ?? (typeof typed === 'string' ? approvalValueLabel(labels, field.key, typed) : undefined)
      ?? describeEncodedEmail(value, (address) => approvalValueLabel(labels, ANY_ARGUMENT, address));
    if (label === undefined) {
      // D-336 (spec §41) — the people inside a structure by name, a calendar event's attendees.
      const inside = nameValuesIn(value, labels);
      if (inside !== value) args[field.key] = inside;
      return field;
    }
    args[field.key] = label;
    return { ...field, type: 'string' as const };
  });
  return { fields: named, args };
};

const resolveDefaultTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

const asRecord = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

/** The held call's current arguments, covering BOTH checkpoint shapes.
 *
 *  ⚠ The reception resolver reads only the recipe-step shape and says why — a
 *  raw-op door checkpoint *"never reaches here"*. This resolver is reached by
 *  exactly the holds that one refuses, so it must read both or the agent case
 *  it exists for resolves to `{}` and renders nothing.
 *
 *  `arg_overrides` last: a hold the owner already edited through the link
 *  carries its edits there, and the card must show what will ACTUALLY run
 *  rather than what was originally proposed. D-348 reads a held call's pins
 *  through it too (`chain-signature.ts`). */
export const heldArgs = (checkpoint: Checkpoint): Record<string, unknown> => {
  const raw = (checkpoint as { raw_op?: { op_args?: unknown } }).raw_op;
  const base = raw?.op_args !== undefined
    ? asRecord(raw.op_args)
    : asRecord(
      (() => {
        const id = checkpoint.gated_step_id;
        if (id === undefined) return undefined;
        const step = asRecord(checkpoint.step_state?.[id]);
        return step.input ?? step.args;
      })(),
    );
  const overrides = asRecord(
    (checkpoint as { arg_overrides?: unknown }).arg_overrides,
  );
  return Object.keys(overrides).length > 0 ? mergeArgEdits(base, overrides) : base;
};

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Each value a call carries, by its path: a plain object's, each on its own. One left undefined is not sent: an update
 *  that leaves the due date as it is said "Not set: Promised for at". */
const valuesOf = (args: Record<string, unknown>, prefix = ''): ReadonlyArray<readonly [path: string, value: unknown]> =>
  Object.entries(args).flatMap(([key, value]) => (value === undefined ? [] : isObject(value) && Object.keys(value).length > 0
    ? valuesOf(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value] as const]));

/** 2026-12-23 — `fields` with a row for every value of the call that none of them shows: what a yes sends is what is read,
 *  whatever the pack marks reviewable. Help Scout marks a reply's text and not its `bcc`, and 346 writing actions mark nothing
 *  at all. It began as a goal's rule (D-419 §5.6). `leaves_out`: what says nothing to approve. */
const withEveryValue = (
  fields: readonly ArgEditField[], shown: Record<string, unknown>, args: Record<string, unknown>, leaves_out: (path: string) => boolean,
  hide: ReturnType<typeof withoutSecretsOf>,
): { fields: ArgEditField[]; args: Record<string, unknown> } => {
  const values = valuesOf(args).filter(([path]) => !leaves_out(path));
  // A declared field that holds nothing itself, over a value inside it ("body.data", of "body.data.text"), is not "Not set".
  const out = fields.filter(({ key }) => readArgPath(shown, key) !== undefined || !values.some(([path]) => path.startsWith(`${key}.`)));
  const next = { ...shown };
  const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);
  const leaf = (path: string): string => path.slice(path.lastIndexOf('.') + 1);
  for (const [path, value] of values) {
    const row = reviewField(path, value, typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : typeof value === 'object' && value !== null ? 'json' : 'string', hide);
    const covers = ({ key }: ArgEditField): boolean => {
      if (key === path) return true;
      const inside = path.startsWith(`${key}.`) ? readArgPath(shown, key) : undefined;
      // The same fact twice (`event.calendar_id` beside `calendar_id`) is one row.
      return (isObject(inside) && same(readArgPath(inside, path.slice(key.length + 1)), row.value)) || (leaf(key) === leaf(path) && same(readArgPath(args, key), value));
    };
    if (out.some(covers)) continue;
    out.push(row.field);
    next[path] = row.value;
  }
  return { fields: out, args: next };
};

/** The values with those of these fields as an approval shows them (`withoutSecretsOf`). */
const withHidden = (
  shown: Record<string, unknown>, fields: readonly ArgEditField[], hide: ReturnType<typeof withoutSecretsOf>,
): Record<string, unknown> => ({ ...shown, ...Object.fromEntries(fields.flatMap(({ key }) => {
  const value = readArgPath(shown, key);
  return value === undefined ? [] : [[key, hide(key, value)] as const];
})) });

/** An AI tool's call, as an approval of one or of several names its fields. */
type NamedCall = ReturnType<typeof tier1CallDetails>;
/** The AI tool's call a checkpoint holds, as the owner may have changed it. */
const heldTier1Call = (checkpoint: Checkpoint) => checkpoint.raw_op?.tier1_tool === undefined ? undefined
  : { tool: checkpoint.raw_op.tier1_tool, args: heldArgs(checkpoint), labels: checkpoint.preflight_context?.value_labels, conflicts: checkpoint.preflight_context?.memory_conflicts };
/** An AI tool's call, every value whole and named as its card names it.
 *  A memory it would save says which saved ones it contradicts. */
const wholeCallRows = (tool: string, args: Record<string, unknown>, call: NamedCall, zone: string): ServerPendingAskDetail[] => {
  const hide = withoutSecretsOf(call.args, tool);
  const days = args.is_all_day === true && typeof args.start_at === 'number'
    ? allDayEventDays({ start_at: args.start_at, end_at: typeof args.end_at === 'number' ? args.end_at : args.start_at + 86_400_000 }) : undefined;
  const shown = Object.fromEntries(valuesOf(call.args).map(([path, value]) => [path, days !== undefined && path === 'start_at' ? days.first
    : days !== undefined && path === 'end_at' ? days.last : hide(path, value)]));
  const known = nameKnownValues(Object.entries(shown).map(([key, value]) => ({
    key, label: tier1DetailLabel(key),
    // Recued's own `*_at` is a moment in milliseconds.
    type: typeof value === 'number' ? (/_at$/u.test(key) && value >= 1e11 && value < 1e14 ? 'datetime' : 'number')
      : typeof value === 'boolean' ? 'boolean' : typeof value === 'object' && value !== null ? 'json' : 'string',
  })), shown, call.labels);
  return buildAskLandingDetails({ args: known.args, arg_schema: { fields: known.fields }, proposed_action: '' },
    { timeZone: zone, foldBlank: true, whole_text: true, whole_values: true }).details.map(({ label, value }) => ({ label, value }));
};

/** 2026-12-25 — a change to a commitment, a booking or a calendar event, with what the record holds now after each value the
 *  call would put in its place. A bill's new amount read "40.00", and nothing said the owner had set 35.00. A value changed
 *  since the automation last wrote it says so, with what it wrote. A closing names what it closes: its approval was an ID. */
const withPresentValues = (
  rows: readonly ServerPendingAskDetail[], fields: readonly ArgEditField[], now: RecordNow, operation_id: string, zone: string, labels: unknown,
): ServerPendingAskDetail[] => {
  const { sends, inside } = now;
  // Each value written as the row of the new one is, so the two read alike and an equal one is no row.
  const textsOf = (values: Readonly<Record<string, unknown>>): ReadonlyMap<string, string> => {
    const theirs = Object.fromEntries(Object.keys(sends)
      .filter((key) => values[key] !== undefined && values[key] !== null).map((key) => [key, values[key]]));
    const read = kernelReviewDetails(operation_id, inside === undefined ? theirs : { [inside]: theirs });
    const named = read === null ? { fields: [], args: {} } : nameKnownValues(read.fields, read.args, labels);
    return new Map(named.fields.map((field) => [field.key, buildAskLandingDetails(
      { args: named.args, arg_schema: { fields: [field] }, proposed_action: '' }, { timeZone: zone, whole_text: true, whole_values: true },
    ).details[0]!.value]));
  };
  const held = textsOf(now.values), wrote = textsOf(now.written ?? {});
  const changed = new Set(changedSinceWritten(now));
  const keys = new Map(fields.map((field) => [field.label ?? field.key, field.key]));
  // Which one it is, when the call leaves its name as it is: "Slot start: 18 Jan" was of no booking. An event is named already.
  const [what, name] = typeof now.values.title === 'string' ? ['booking', now.values.title] : ['commitment', now.values.statement];
  const named = inside === undefined && sends.title === undefined && sends.statement === undefined && typeof name === 'string'
    ? [{ label: what as string, value: name }] : [];
  const opened = now.closes === true && changed.size > 0 ? [{ label: 'In Recued now', value: 'Open again, after this automation closed it' }] : [];
  return [...named, ...opened, ...rows.flatMap((row) => {
    const key = keys.get(row.label), top = (inside === undefined ? key : key?.slice(inside.length + 1))?.split('.')[0];
    if (key === undefined || top === undefined || !CHANGEABLE.has(top) || held.get(key) === row.value) return [row];
    // An event that is no longer there: what was added before, where the new one says otherwise.
    if (inside === 'event') return !wrote.has(key) || wrote.get(key) === row.value ? [row] : [row, { label: 'When it was added before', value: wrote.get(key)! }];
    const since = !changed.has(top) ? '' : wrote.has(key) ? `, changed since this automation wrote ${wrote.get(key)!}` : ', changed since this automation last wrote it';
    return [row, { label: inside === undefined ? 'In Recued now' : 'In your calendar now', value: `${held.get(key) ?? 'Not set'}${since}` }];
  })];
};
/** What of a commitment, a booking or an event its owner reads and may change. */
const CHANGEABLE: ReadonlySet<string> = new Set(['statement', 'title', 'promised_for_at', 'slot_start_at', 'slot_end_at', 'lifecycle_state',
  'monetary_value', 'expiry_policy', 'summary', 'location', 'start_at', 'end_at', 'status']);

/** The card's rows for a held call, from its installed operation's declared fields
 *  (`createAskCardDetailResolver` reads them per ask). D-336 (spec §52) — exported so a hold
 *  can record them when it is made, for the ask every channel receives. */
export const heldCallDetailRows = (
  deps: Pick<AskCardDetailResolverDeps, 'resolveArgEditSchema' | 'lookupRequestSchema' | 'describeFileRef' | 'recordNow' | 'manifest'>,
  owner_zone: string,
  checkpoint: Checkpoint,
  operation_id: string,
  opts: { readonly source?: ExecutionSource | undefined; readonly hideSecrets?: boolean; /** One call of several, in place of the held one's arguments. */ readonly args?: Record<string, unknown>; readonly index?: number;
    readonly labels?: ApprovalValueLabels; readonly several?: boolean;
    /** The fields among them that stand in rows of their own: neither shown here nor said to be missing. */ readonly apart?: readonly string[];
    /** Long values of the call that are not among `args`, by how they begin: a name can stand beside one. */ readonly beside?: Readonly<Record<string, unknown>> } = {},
): readonly ServerPendingAskDetail[] | null => {
  const item = checkpoint.preflight_context?.foreach_call;
  const input = opts.args ?? (item ? mergeArgEdits(item, asRecord(checkpoint.arg_overrides)) : heldArgs(checkpoint));
  // A single sequence lists its steps below the rows. A grouped approval needs them
  // here too. A loop's display copy already has them numbered and safe to show.
  const slug = kernelSlugOf(operation_id) ?? operation_id;
  // 2026-12-28 — and here to whoever asked for what the listing covers.
  const several = opts.several === true || !valuesAreCovered(), listedSteps = slug === 'dom-act' && (several || opts.labels !== undefined);
  const sent = listedSteps && several && Array.isArray(input.steps)
    ? { ...input, steps: listedBrowserSteps(input.steps, checkpoint.preflight_context?.browser_target) } : input;
  // 2026-12-26 — an appointment someone asked for through a link reads in the zone they picked it in.
  const zone = visitorRequestTimeZone(operation_id, sent) ?? owner_zone;
  const gaps = messageGapRows(checkpoint, sent, opts.index);
  const aiArgs = readAiWrittenArgs(checkpoint.preflight_context);
  // A recipe's own retry key says nothing to approve. One that an AI or an AI app wrote is a value like any other.
  const byRecipe = (path: string): boolean =>
    checkpoint.raw_op === undefined && !aiArgs.some((key) => path === key || path.startsWith(`${key}.`));
  const now = deps.recordNow?.(slug, sent);
  const inRecued = checkpoint.preflight_context?.stays_in_recued === true || kernelWriteStaysInRecued(operation_id, [sent]);
  // 2026-12-25 — a record's side notes, sent back as they are with the note of what the call writes, are one row under
  // the technical bits: a new bill amount came with eight rows of them. So is the note a calendar call brings, and so are
  // those a workflow writes on a record it makes in Recued.
  const kept = bringsItsNote(slug, sent) ? 'last_written'
    : keepsOnlyItsNote(now, sent) || (inRecued && notesItsNewRecord(slug, sent)) ? 'source_extension_blob' : undefined;
  const note = kept !== undefined && byRecipe(kept) ? kept : undefined;
  const args = withoutPassedOver(operation_id, note === undefined ? sent : Object.fromEntries(Object.entries(sent).filter(([key]) => key !== note)));
  // 2026-12-26 — by what the whole call says of a value: the name beside it, and what the action makes.
  const hide = withoutSecretsOf({ ...args, ...opts.beside }, operation_id);
  let arg_schema: ArgEditSchema;
  let shown = args;
  try {
    arg_schema = deps.resolveArgEditSchema(operation_id, args);
    // A pack that marks a field with a secret's name says on purpose that it is to be read: a meeting's password. One it marks
    // under any other name ("value", "config") it marked without knowing what a call puts there.
    if (arg_schema.fields.length > 0) shown = withHidden(args, arg_schema.fields.filter(({ key }) => withoutSecrets(key, readArgPath(args, key)) !== HIDDEN_SECRET_VALUE), hide);
    // A Recued built-in action is never installed, so neither lookup above
    // or below can see it: its rows come from its bundled manifest.
    const kernel = arg_schema.fields.length === 0
      ? kernelReviewDetails(operation_id, args, listedSteps)
      : null;
    if (kernel !== null) {
      arg_schema = { fields: kernel.fields };
      shown = kernel.args;
    } else if (arg_schema.fields.length === 0 && deps.lookupRequestSchema !== undefined) {
      // A pack that declared nothing reviewable still says what the call will
      // change: the action's own declared fields, secrets hidden. Display only.
      const fallback = defaultReviewDetails(deps.lookupRequestSchema(operation_id), args, hide);
      if (fallback !== null) {
        arg_schema = { fields: fallback.fields };
        shown = fallback.args;
      }
    }
  } catch {
    return gaps.length ? gaps : null;
  }
  // A group with a field in it that stands apart is no row: its other fields are, each of its own.
  const whole = arg_schema.fields.filter(({ key }) => opts.apart?.some((path) => path.startsWith(`${key}.`)) !== true);
  const every = withEveryValue(whole, shown, args, (path) => byRecipe(path) && isRetryKey(path), hide);
  // Such a request's own start, where its pack lists none to change, is a time and no number.
  const fields = !acceptsVisitorRequest(operation_id) ? every.fields : every.fields.map((field) => (field.key === 'start_at' && field.type === 'number'
    ? { ...field, label: 'starts', type: 'datetime' as const } : field));
  arg_schema = { ...arg_schema, fields: fields.filter(({ key }) => opts.apart?.some((path) => `${key}.`.startsWith(`${path}.`)) !== true) };
  shown = every.args;
  if (deps.describeFileRef !== undefined) {
    const named = nameFileRefs(arg_schema.fields, shown, deps.describeFileRef);
    arg_schema = { ...arg_schema, fields: named.fields };
    shown = named.args;
  }
  // D-336 (spec §52) — the rows an ask carries off Recued hide a secret-named field's value,
  // as the request-schema rows always do (`defaultReviewDetails`). 2026-12-26 — and one inside a field's value.
  if (opts.hideSecrets === true) shown = withHidden(shown, arg_schema.fields, hide);
  // Read even with no labels: an encoded email is described all the same (D-336 §42).
  // What is typed into a password field has its cover as a name.
  const named = checkpoint.preflight_context?.value_labels;
  const labels = !valuesAreCovered() && Object.values(named?.value ?? {}).some(hidesAValue) ? { ...named, value: {} } : named;
  const known = nameKnownValues(arg_schema.fields, shown, opts.labels ? mergeValueLabels(opts.labels, labels) : labels, args);
  arg_schema = { ...arg_schema, fields: known.fields };
  shown = known.args;
  const empties = emptiesForCall({ checkpoint, source: opts.source ?? checkpoint.raw_op?.execution_source, slug, args, fields: arg_schema.fields, zone, now, recordNow: deps.recordNow, manifest: deps.manifest });
  const built = buildAskLandingDetails(
    { args: shown, arg_schema, proposed_action: '' },
    // D-402 ruling 19 — every text whole: an AI app writes an email's body as one of the run's settings, no AI step
    // having written it, and it was cut at 400 characters above the button that sends it. A list and a structure too.
    { timeZone: zone, foldBlank: true, emptied: empties.keys, whole_text: true, whole_values: true, ...(aiArgs.length > 0 ? { ai_written: new Set(aiArgs) } : {}),
      // 2026-12-24 — an id or a hash of Recued's own, in a recipe's write that stays in Recued: a value no person can read.
      // 2026-12-26 — and what Recued notes on a request someone sent through a link.
      ...(inRecued || acceptsVisitorRequest(operation_id) ? { internal: (key: string, value: unknown) => byRecipe(key)
        && (isVisitorRequestNote(operation_id, key) || (inRecued && isInternalReference(key, value))) } : {}) },
  );
  if (!built.details.length && !empties.rows.length) return gaps.length ? gaps : null;
  const details = built.details.map((d) => ({ label: d.label, value: d.value, ...(d.ai_written === true ? { ai_written: true as const } : {}),
    ...(d.detail === true ? { detail: true as const } : {}) }));
  const rows = readableCallRows(details, arg_schema.fields, shown, slug, checkpoint.preflight_context?.stays_in_recued === true, byRecipe);
  const source = mailSourceOf(operation_id, args);
  // 2026-12-25 — a record of the shared store is shown by its name (`heldSharedRecordLabels`); its whole key stays too.
  const key = typeof args.key === 'string' && shown.key !== args.key && isSharedRecordWrite(slug) ? args.key : undefined;
  // 2026-12-25 — what a value hides (letters that draw nothing) is a row before it. The source below is said by its words.
  return [...gaps, ...empties.rows, ...rowsWithUnseenSaid(now === undefined ? rows : withPresentValues(rows, arg_schema.fields, now, operation_id, zone, checkpoint.preflight_context?.value_labels)),
    ...(source === undefined ? [] : [{ label: MAIL_SOURCE_LABEL, value: hide('body', source) as string, detail: true as const }]),
    ...rowsWithUnseenSaid([...(key === undefined ? [] : [{ label: 'key', value: key, detail: true as const }]),
      ...(note === undefined ? [] : [{ label: WORKFLOW_NOTES_LABEL, value: JSON.stringify(withoutSecrets(note, sent[note])), detail: true as const }])])];
};

/** D-336 (spec §52) — the rows a hold's approval card will show, read from its checkpoint as
 *  the hold writes it, so the ask every channel receives can say them. The card's own rules
 *  over the same checkpoint: none for a hold that covers several calls (its ask lists them), a
 *  raw op's operation by the id its resume binds, a run's by the one it held. A run is read by
 *  the recipe its checkpoint names, which its anchor names too. */
/** D-410 slice 4a, part 2 — rows a hold recorded (`preflight_context.held_details`, `ai_automation_rows`), read
 *  defensively: stored JSON, display only. Whole, as a card shows them; a message clips them
 *  (`renderHeldDetailsBlock`, `@recued/gateway`). */
export const readRecordedAskRows = (rows: unknown): ServerPendingAskDetail[] => {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown): ServerPendingAskDetail[] => {
    if (row === null || typeof row !== 'object') return [];
    const { label, value, ai_written, detail } = row as { label?: unknown; value?: unknown; ai_written?: unknown; detail?: unknown };
    if (typeof label !== 'string' || typeof value !== 'string' || label.trim() === '' || value.trim() === '') return [];
    if (isApprovalWarning(row)) return [row];
    return [{ label, value, ...(ai_written === true ? { ai_written: true as const } : {}), ...(detail === true ? { detail: true as const } : {}) }];
  });
};

/** D-410 slice 4a, part 2 — a held AI tool call's rows as they were written when it was held (`buildRawOpHold`): by its
 *  host where it has them (an AI automation's reply, its text whole with its line breaks, whom it goes to and its
 *  thread), and by the rules below for any other since 2026-12-23. Not once the call was changed (`arg_overrides`,
 *  from its card in Chat): the rows describe the call as it was written. */
const hostWrittenRows = (checkpoint: Checkpoint): ServerPendingAskDetail[] => {
  if (checkpoint.raw_op?.tier1_tool === undefined) return [];
  const overrides = (checkpoint as { arg_overrides?: unknown }).arg_overrides;
  if (overrides !== null && typeof overrides === 'object' && Object.keys(overrides).length > 0) return [];
  return readRecordedAskRows(checkpoint.preflight_context?.held_details);
};

export const heldCheckpointDetails = (
  deps: Pick<
    AskCardDetailResolverDeps,
    'resolveArgEditSchema' | 'lookupRequestSchema' | 'describeFileRef' | 'rawOpOperationId' | 'recordNow' | 'manifest'
  >,
  zone: string | undefined,
  checkpoint: Checkpoint,
  opts: { readonly source?: ExecutionSource | undefined; readonly hideSecrets?: boolean; readonly several?: boolean; /** One of several: its rows beside the others' (`tier1CallsDetails`). */ readonly among?: NamedCall } = {},
): readonly ServerPendingAskDetail[] | null => {
  const at = zone ?? resolveDefaultTimeZone();
  const written = hostWrittenRows(checkpoint);
  const rawOp = checkpoint.raw_op;
  const call = heldTier1Call(checkpoint);
  const alone = call === undefined ? undefined : tier1CallDetails(call.tool, call.args, call.labels, call.conflicts);
  // Its hold wrote them down with their covers on: once the owner asks, the call itself is read.
  if (written.length > 0 && (valuesAreCovered() || !written.some(({ value }) => hidesAValue(value)))) {
    // 2026-12-28 — and for it alone: beside others, what its own title says is a row too (which one is ticked off, a record's day).
    const said = Object.entries(opts.among?.args ?? {}).map(([key, value], index) => ({ key, value, leads: index === 0 }))
      .filter(({ key }) => !Object.hasOwn(alone?.args ?? {}, key));
    const rowsOf = (leads: boolean) => said.filter((row) => row.leads === leads).map(({ key, value }) => ({ label: key, value: String(value) }));
    return [...rowsOf(true), ...rowsWithUnseenSaid(written), ...rowsOf(false)];
  }
  if (call !== undefined && alone !== undefined) return [
    ...emptiesRow({ checkpoint, slug: call.tool, args: call.args, fields: [], zone: at, recordNow: deps.recordNow }),
    ...rowsWithUnseenSaid(wholeCallRows(call.tool, call.args, opts.among ?? alone, at)),
  ];
  const operation_id = rawOp !== undefined
    ? deps.rawOpOperationId?.(rawOp.catalog_slug, rawOp.operation) ?? rawOp.operation
    : heldOperationId({ recipe_id: checkpoint.recipe_id ?? '' }, checkpoint);
  // An approval for one item of a loop has its call, however many items are left: each asks for itself.
  if (checkpoint.preflight_context?.foreach_call !== undefined || !holdCoversSeveralItems(checkpoint)) {
    return heldCallDetailRows(deps, at, checkpoint, operation_id, opts);
  }
  // ⛔ A HELD FOREACH IS SEVERAL CALLS. One approval runs every remaining item of the step (the engine's "remaining
  // same-target aggregate"), so the rows are each call's, as an approval of several has them, or none. Found live: they
  // named one recipient of a mail-out that went to everyone. A chunked gate covers its one item only.
  const calls = readForeachCover(checkpoint.preflight_context?.foreach_cover)?.items ?? [];
  const overrides = asRecord(checkpoint.arg_overrides);
  const each = calls.map(({ args_preview, args_brief = [], labels }, index) => {
    const rowsOf = (args: Record<string, unknown>, beside: Record<string, unknown> = {}) => heldCallDetailRows(deps, at, checkpoint, operation_id,
      { ...opts, index, args: mergeArgEdits(args, overrides), apart: Object.keys(beside), beside, ...(labels ? { labels } : {}) }) ?? [];
    if (args_preview !== undefined) return rowsOf(args_preview);
    // 2026-12-25 — a loop of more than a card holds whole: each call's short values, and how each long one begins.
    const long = args_brief.flatMap((field) => field.begins === undefined || field.path[0]! in overrides ? [] : [{ key: field.path.join('.'), begins: field.begins, hides: field.hides, stands: briefValue(field) }]);
    const short = briefShortArgs(args_brief), beside = Object.fromEntries(long.map(({ key, stands }) => [key, stands]));
    // Kept by a version that did not hide it yet.
    const hide = withoutSecretsOf({ ...short, ...beside }, operation_id), secret = (key: string, stands: unknown) => hide(key, stands) === HIDDEN_SECRET_VALUE;
    return [...rowsOf(short, beside), ...long.flatMap(({ key, begins, hides, stands }) => [
      ...(hides === undefined || secret(key, stands) ? [] : [{ label: `Hidden in “${askDetailLabel(key)}”`, value: hides }]),
      { label: `${askDetailLabel(key)}, how it begins`, value: secret(key, stands) ? HIDDEN_SECRET_VALUE : begins }])];
  });
  // A mailing can exceed the list or the per-call preview. Its warning came from the
  // full resolved messages and stays with the hold, even when only the count fits.
  const gaps = readRecordedAskRows(checkpoint.preflight_context?.held_details)
    .filter((row) => isApprovalWarning(row) && row.warning === 'message_gap');
  if (!each.length || each.some((rows) => !rows.length)) return gaps.length ? gaps : null;
  return [...gaps, ...gatheredDetailRows(each, calls.some((call) => call.labels !== undefined))];
};

/** D-402 ruling 19 — the rows of the question before a run: the calls its answer lets go ahead that its hold could
 *  read, for the one run or for each run a round's question is about (numbered as a gathered approval's are). ⛔ Every
 *  run's or none's: one run's email alone would read as all that the yes sends. */
export const runQuestionRows = (questions: ReadonlyArray<Pick<RunQuestion, 'calls'>>): readonly ServerPendingAskDetail[] => {
  const each = questions.map(runQuestionCallRows);
  if (each.length === 0 || each.some((rows) => rows.length === 0)) return [];
  return each.length === 1 ? each[0]! : gatheredDetailRows(each);
};

/** Build the card's `resolveDetails` closure.
 *
 *  Returns null — **no block, and the card renders exactly as it did before** —
 *  for every ask whose rows cannot be honestly resolved. Each null is a distinct
 *  fact, and none of them earns copy (owner ruling: *"it should just default as
 *  normal ask because that's honestly out of current capacity"*):
 *
 *    - neither a `gateway.preflight` ask nor the question before a run (D-402
 *      ruling 19) — it holds no operation at all;
 *    - an approval of several (a batch of an AI app's held calls, or a round's
 *      gathered approval) with a member it cannot read: its rows are each
 *      member's, and one missing would cover less than the yes runs. ⛔ Never
 *      ONE member's rows: the ask's own `checkpoint_id` is one member, so
 *      rendering it would show that member's values as the whole approval;
 *    - a batched ask that is not its batch's live ask: a superseded version
 *      lists fewer members than the batch now holds;
 *    - a held `foreach` step with items still to come that the gate could not
 *      list (`foreach_cover`): its approval covers them all;
 *    - no `checkpoint_id`, an unknown checkpoint, a missing anchor, or a run no
 *      longer `awaiting_approval`;
 *    - a call that carries nothing.
 *
 *  ⛔ AND NEVER A PARTIAL BLOCK: every value the call sends is accounted for
 *  (`withEveryValue`), and every field a pack marks reviewable. Four rows
 *  where five values exist is a lie about completeness: absent sends the owner
 *  to the link, partial tells them they have already read it. A field that
 *  carries nothing is NAMED on one `Not set` or `Empty` row rather than given
 *  a row of its own (`foldBlank`): a held send showed six such rows among
 *  twelve (live drive, 2026-10-10), and the folded row still names each. */
export const createAskCardDetailResolver = (
  deps: AskCardDetailResolverDeps,
): ((ask: PendingAsk, shown?: boolean) => Promise<readonly ServerPendingAskDetail[] | null>) => {
  const zoneOf = (): string => {
    const zone = typeof deps.timeZone === 'function' ? deps.timeZone() : deps.timeZone;
    return zone ?? resolveDefaultTimeZone();
  };

  /** A held call that still waits, or null when nothing can be shown of it. */
  type OpenHold = { checkpoint: Checkpoint; source: ExecutionSource | undefined };
  const openHold = async (checkpoint_id: string): Promise<OpenHold | null> => {
    let checkpoint: Checkpoint | null;
    let anchor: AuditEntry | null;
    try {
      checkpoint = await deps.getCheckpoint(checkpoint_id);
      if (checkpoint === null) return null;
      anchor = await deps.getAnchor(checkpoint.run_id);
    } catch {
      // A store that cannot answer renders no block. It must never fail the
      // whole `pending_asks` read — the owner losing the ask list because a
      // detail could not resolve is strictly worse than losing the detail.
      return null;
    }
    // D-336 (spec §50) — ⛔ A HELD RAW OP HAS NO RUN ANCHOR AND NO APPROVED TARGET: the
    // door holds the call itself (`buildRawOpHold`), writing its checkpoint and its ask and
    // nothing to the audit log. Read through the anchor gate below, every raw op's card was
    // empty (live, 2026-11-02: an AI's held HubSpot deal update showed no rows), though the
    // test of this shape handed it an anchor. Its ask, still pending, is what says it is held.
    const rawOp = checkpoint.raw_op;
    if (rawOp === undefined && anchor === null) return null;
    // ⚠ THE SAME GATE THE RECEPTION LOOKUP APPLIES, kept because it is about the
    // HOLD and not about the transport: a run that is no longer awaiting
    // approval has nothing held, so its "what will happen" is already history.
    if (rawOp === undefined && (anchor === null || anchor.commit_status !== 'awaiting_approval')) return null;
    return { checkpoint, source: rawOp?.execution_source ?? anchor?.execution_source };
  };
  /** `shown`: the owner pressed "Show hidden values". */
  const covering = (shown: boolean): (<T>(read: () => T) => T) => (shown ? withHiddenValuesShown : (read) => read());
  /** One held call's rows, as its own ask shows them. */
  const holdRows = async (checkpoint_id: string, shown: boolean): Promise<readonly ServerPendingAskDetail[] | null> => {
    const hold = await openHold(checkpoint_id);
    // D-336 (spec §52) — the rows the hold recorded for its ask are these, read by one rule.
    return hold === null ? null : covering(shown)(() => heldCheckpointDetails(deps, zoneOf(), hold.checkpoint, { source: hold.source }));
  };
  /** D-177 §N.15.9 — an approval of several held calls: each one's rows, read as its own ask's would
   *  be, the rows every member shows alike once and the rest numbered by member. One member it cannot
   *  read and it shows none: a list missing a member would say the approval covers less than it does. */
  const severalRows = async (
    checkpoint_ids: readonly unknown[],
    shown: boolean,
  ): Promise<readonly ServerPendingAskDetail[] | null> => {
    if (checkpoint_ids.length < 2) return null;
    const holds: OpenHold[] = [];
    for (const checkpoint_id of checkpoint_ids) {
      if (typeof checkpoint_id !== 'string' || checkpoint_id.length === 0) return null;
      const hold = await openHold(checkpoint_id);
      if (hold === null) return null;
      holds.push(hold);
    }
    // An AI's own writes read as their message lists them together: which one is ticked off, and each record's day.
    const calls = holds.flatMap(({ checkpoint }) => heldTier1Call(checkpoint) ?? []);
    const among = calls.length === holds.length ? tier1CallsDetails(calls).each : [];
    const each: Array<readonly ServerPendingAskDetail[]> = [];
    for (const [index, { checkpoint, source }] of holds.entries()) {
      const rows = covering(shown)(() => heldCheckpointDetails(deps, zoneOf(), checkpoint, { source, several: true, ...(among[index] !== undefined ? { among: among[index] } : {}) }));
      if (rows === null || rows.length === 0) return null;
      each.push(rows);
    }
    return gatheredDetailRows(each, holds.some(({ checkpoint }) => checkpoint.preflight_context?.browser_target !== undefined));
  };
  return async (ask: PendingAsk, shown = false): Promise<readonly ServerPendingAskDetail[] | null> => {
    // A round's gathered approval lists its members' holds (§N.15.9).
    if (ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND) {
      return severalRows(preflightAskHolds(ask).map((hold) => hold.checkpoint_id), shown);
    }
    // D-402 ruling 19 — the question before a run: what its holds recorded, as its text lists it.
    if (ask.handler_kind === RUN_QUESTION_ASK_KIND) {
      const ids = Array.isArray(ask.handler_payload.checkpoint_ids) ? ask.handler_payload.checkpoint_ids : [];
      const questions: RunQuestion[] = [];
      for (const id of ids) {
        const checkpoint = typeof id === 'string' ? await deps.getCheckpoint(id).catch(() => null) : null;
        if (checkpoint?.run_question === undefined) return null;
        const { question, open_calls } = checkpoint.run_question;
        questions.push(shown && open_calls !== undefined ? { ...question, calls: open_calls } : question);
      }
      const rows = runQuestionRows(questions);
      return rows.length > 0 ? rows : null;
    }
    if (ask.handler_kind !== PREFLIGHT_HANDLER_KIND) return null;
    const batch_id = ask.handler_payload.batch_id;
    if (batch_id !== undefined) {
      // Fail closed on every uncertainty: a non-string id, no reader wired, a
      // throwing or missing row, or an ask that is not the batch's live one.
      if (typeof batch_id !== 'string' || batch_id.length === 0) return null;
      if (deps.getBatch === undefined) return null;
      let row: Awaited<ReturnType<NonNullable<AskCardDetailResolverDeps['getBatch']>>>;
      try {
        row = await deps.getBatch(batch_id);
      } catch {
        return null;
      }
      if (row === null || row.members.length === 0) return null;
      // A batch records its live ask once that ask is raised (`setCurrentAsk`); until then it reads ''.
      const live = row.current_ask_id;
      if (typeof live === 'string' && live.length > 0 && live !== ask.ask_id) return null;
      // An AI app's batch of several: each member holds its own call, read as a gathered
      // approval's members are (the owner, 2026-11-10: "yes same fix there").
      if (row.members.length > 1) return severalRows(row.members.map((member) => member.checkpoint_id), shown);
    }
    const checkpoint_id = ask.handler_payload.checkpoint_id;
    if (typeof checkpoint_id !== 'string' || checkpoint_id.length === 0) return null;
    return holdRows(checkpoint_id, shown);
  };
};

/** D-177 §N.15.9 — the rows of an approval of several (a gathered approval, a batch): those every
 *  member shows alike, once, then each member's others with its number before the label ("2 · To"),
 *  as the approval's text lists them ("All 3 share", "2."). Every member's rows are shown, so the card
 *  covers what the approval does.
 *  A numbered label is named here (`askDetailLabel`): the card names only a label that is a bare
 *  field name, and "2 · to" is not one. */
export const gatheredDetailRows = (
  each: ReadonlyArray<readonly ServerPendingAskDetail[]>,
  // Browser rows can look alike for different inputs, including two hidden passwords.
  keepSeparate = false,
): ServerPendingAskDetail[] => {
  const warnings = gatheredWarnings(each);
  if (warnings.length) each = each.map((rows) => rows.filter((row) => !isApprovalWarning(row)));
  const same = (a: ServerPendingAskDetail, b: ServerPendingAskDetail): boolean => a.label === b.label && a.value === b.value;
  // 2026-12-26 — nor is a secret said to be shared: two hidden ones look alike and need not be the same.
  const shared = keepSeparate ? [] : (each[0] ?? []).filter((row) => !row.value.includes(HIDDEN_SECRET_VALUE)
    && each.every((rows) => rows.some((other) => same(other, row))));
  const rows: ServerPendingAskDetail[] = [...warnings, ...shared];
  each.forEach((memberRows, index) => {
    for (const row of memberRows) {
      if (!shared.some((kept) => same(kept, row))) {
        rows.push({ label: `${String(index + 1)} · ${askDetailLabel(row.label)}`, value: row.value, ...(row.detail === true ? { detail: true as const } : {}) });
      }
    }
  });
  return rows;
};
