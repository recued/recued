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
 *  🔑🔑 AND THE REAL FENCE IS NOT THE ORIGIN — IT IS THE ALLOWLIST. Only the
 *  operation's pack-declared `editable_args` keys (D-170 N.7, resolved through
 *  the SAME `resolveArgEditSchema` seam the reception path uses) are ever
 *  projected. The raw held args are never enumerated, which matters because a
 *  checkpoint retains its call's args UN-REDACTED by design and a
 *  `RawOpCheckpoint`'s `op_args` are frozen AS DISPATCHED. ⇒ a value reaches
 *  this card only because a pack author declared that field reviewable, and that
 *  declaration is the thing that was reviewed.
 *
 *  ⛔ READ-ONLY, AND `editable` IS NEVER PASSED. The card has no submit path for
 *  edits (owner ruling 2026-09-13: the link owns editing), and the landing
 *  resolver's own warning says why a control the submit path cannot honour is
 *  the worst of both — *"the owner retimes the slot, approves, and the original
 *  value lands."*
 *
 *  Spec: D-270. */

import { PREFLIGHT_GATHERED_HANDLER_KIND, PREFLIGHT_HANDLER_KIND, preflightAskHolds } from '@recued/gateway';
import {
  ANY_ARGUMENT, approvalValueLabel, askDetailLabel, describeEncodedEmail, nameValuesIn, readAiWrittenArgs,
  type ArgEditField, type ArgEditSchema,
  type Checkpoint, type ServerPendingAskDetail,
} from '@recued/contracts';
import type { AuditEntry } from '@recued/storage';
import type { PendingAsk } from '@recued/notification';

import { buildAskLandingDetails, readArgPath } from './ask-landing-held-op-details.js';
import { defaultReviewDetails, HIDDEN_SECRET_VALUE, isSecretShapedKey } from './ask-card-default-details.js';
import { kernelReviewDetails } from './ask-card-kernel-details.js';
import { holdCoversSeveralItems } from './foreach-approval-items.js';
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
): { fields: ArgEditSchema['fields']; args: Record<string, unknown> } => {
  const args: Record<string, unknown> = { ...shown };
  const named = fields.map((field) => {
    const value = readArgPath(shown, field.key);
    // D-336 (spec §42) — an email passed encoded reads as whom it goes to and its subject.
    const label = approvalValueLabel(labels, field.key, value)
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
  return Object.keys(overrides).length > 0 ? { ...base, ...overrides } : base;
};

/** D-409 slice 2 — `fields` with a row for each argument an AI wrote that none of them shows yet (shown under its
 *  own key, a key inside it, or the key it is inside). Display only, typed by its value. */
const withAiWrittenFields = (
  fields: readonly ArgEditField[],
  shown: Record<string, unknown>,
  args: Record<string, unknown>,
  aiArgs: readonly string[],
): { fields: ArgEditField[]; args: Record<string, unknown> } => {
  const out = [...fields];
  let values = shown;
  for (const key of aiArgs) {
    const value = readArgPath(args, key);
    if (value === undefined) continue;
    if (out.some((field) => field.key === key || field.key.startsWith(`${key}.`) || key.startsWith(`${field.key}.`))) continue;
    out.push({
      key,
      type: typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number'
        : typeof value === 'boolean' ? 'boolean' : 'json',
    });
    if (readArgPath(values, key) === undefined) values = { ...values, [key]: value };
  }
  return { fields: out, args: values };
};

/** The card's rows for a held call, from its installed operation's declared fields
 *  (`createAskCardDetailResolver` reads them per ask). D-336 (spec §52) — exported so a hold
 *  can record them when it is made, for the ask every channel receives. */
export const heldCallDetailRows = (
  deps: Pick<AskCardDetailResolverDeps, 'resolveArgEditSchema' | 'lookupRequestSchema' | 'describeFileRef'>,
  zone: string,
  checkpoint: Checkpoint,
  operation_id: string,
  opts: { readonly hideSecrets?: boolean } = {},
): readonly ServerPendingAskDetail[] | null => {
  const args = heldArgs(checkpoint);
  const aiArgs = readAiWrittenArgs(checkpoint.preflight_context);
  let arg_schema: ArgEditSchema;
  let shown = args;
  try {
    arg_schema = deps.resolveArgEditSchema(operation_id, args);
    // A Recued built-in action is never installed, so neither lookup above
    // or below can see it: its rows come from its bundled manifest.
    const kernel = arg_schema.fields.length === 0
      ? kernelReviewDetails(operation_id, args)
      : null;
    if (kernel !== null) {
      arg_schema = { fields: kernel.fields };
      shown = kernel.args;
    } else if (arg_schema.fields.length === 0 && deps.lookupRequestSchema !== undefined) {
      // A pack that declared nothing reviewable still says what the call will
      // change: the action's own declared fields, secrets hidden. Display only.
      const fallback = defaultReviewDetails(deps.lookupRequestSchema(operation_id), args);
      if (fallback !== null) {
        arg_schema = { fields: fallback.fields };
        shown = fallback.args;
      } else if (aiArgs.length === 0) {
        return null;
      }
    }
  } catch {
    return null;
  }
  // D-409 slice 2 (spec §3) — the AI's values, whatever the operation marks reviewable: a pack that names only a
  // send's recipient, or nothing at all, still shows the message its AI wrote.
  if (aiArgs.length > 0) {
    const added = withAiWrittenFields(arg_schema.fields, shown, args, aiArgs);
    arg_schema = { ...arg_schema, fields: added.fields };
    shown = added.args;
  }
  if (deps.describeFileRef !== undefined) {
    const named = nameFileRefs(arg_schema.fields, shown, deps.describeFileRef);
    arg_schema = { ...arg_schema, fields: named.fields };
    shown = named.args;
  }
  // D-336 (spec §52) — the rows an ask carries off Recued hide a secret-named field's value,
  // as the request-schema rows always do (`defaultReviewDetails`).
  if (opts.hideSecrets === true) {
    shown = { ...shown };
    for (const field of arg_schema.fields) {
      if (isSecretShapedKey(field.key) && readArgPath(shown, field.key) !== undefined) shown[field.key] = HIDDEN_SECRET_VALUE;
    }
  }
  // Read even with no labels: an encoded email is described all the same (D-336 §42).
  const known = nameKnownValues(arg_schema.fields, shown, checkpoint.preflight_context?.value_labels);
  arg_schema = { ...arg_schema, fields: known.fields };
  shown = known.args;
  const built = buildAskLandingDetails(
    { args: shown, arg_schema, proposed_action: '' },
    { timeZone: zone, foldBlank: true, ...(aiArgs.length > 0 ? { ai_written: new Set(aiArgs) } : {}) },
  );
  return built.details.length > 0
    ? built.details.map((d) => ({ label: d.label, value: d.value, ...(d.ai_written === true ? { ai_written: true as const } : {}) }))
    : null;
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
    const { label, value, ai_written } = row as { label?: unknown; value?: unknown; ai_written?: unknown };
    if (typeof label !== 'string' || typeof value !== 'string' || label.trim() === '' || value.trim() === '') return [];
    return [{ label, value, ...(ai_written === true ? { ai_written: true as const } : {}) }];
  });
};

/** D-410 slice 4a, part 2 — a held AI tool call's rows as its host wrote them: an AI automation's reply, its text
 *  whole with its line breaks, whom it goes to and its thread. A held AI tool call records rows only when its host
 *  wrote them (`buildRawOpHold`), since no installed operation declares its fields. Not once the call was changed
 *  (`arg_overrides`, from its card in Chat): the rows describe the call as it was written. */
const hostWrittenRows = (checkpoint: Checkpoint): ServerPendingAskDetail[] => {
  if (checkpoint.raw_op?.tier1_tool === undefined) return [];
  const overrides = (checkpoint as { arg_overrides?: unknown }).arg_overrides;
  if (overrides !== null && typeof overrides === 'object' && Object.keys(overrides).length > 0) return [];
  return readRecordedAskRows(checkpoint.preflight_context?.held_details);
};

export const heldCheckpointDetails = (
  deps: Pick<
    AskCardDetailResolverDeps,
    'resolveArgEditSchema' | 'lookupRequestSchema' | 'describeFileRef' | 'rawOpOperationId'
  >,
  zone: string | undefined,
  checkpoint: Checkpoint,
  opts: { readonly hideSecrets?: boolean } = {},
): readonly ServerPendingAskDetail[] | null => {
  if (holdCoversSeveralItems(checkpoint)) return null;
  const written = hostWrittenRows(checkpoint);
  if (written.length > 0) return written;
  const rawOp = checkpoint.raw_op;
  const operation_id = rawOp !== undefined
    ? deps.rawOpOperationId?.(rawOp.catalog_slug, rawOp.operation) ?? rawOp.operation
    : heldOperationId({ recipe_id: checkpoint.recipe_id ?? '' }, checkpoint);
  return heldCallDetailRows(deps, zone ?? resolveDefaultTimeZone(), checkpoint, operation_id, opts);
};

/** Build the card's `resolveDetails` closure.
 *
 *  Returns null — **no block, and the card renders exactly as it did before** —
 *  for every ask whose rows cannot be honestly resolved. Each null is a distinct
 *  fact, and none of them earns copy (owner ruling: *"it should just default as
 *  normal ask because that's honestly out of current capacity"*):
 *
 *    - not a `gateway.preflight` ask — it holds no operation at all;
 *    - an approval of several (a batch of an AI app's held calls, or a round's
 *      gathered approval) with a member it cannot read: its rows are each
 *      member's, and one missing would cover less than the yes runs. ⛔ Never
 *      ONE member's rows: the ask's own `checkpoint_id` is one member, so
 *      rendering it would show that member's values as the whole approval;
 *    - a batched ask that is not its batch's live ask: a superseded version
 *      lists fewer members than the batch now holds;
 *    - a held `foreach` step with items still to come — the same thing inside
 *      one checkpoint: its approval covers them all, and the prose lists them;
 *    - no `checkpoint_id`, an unknown checkpoint, a missing anchor, or a run no
 *      longer `awaiting_approval`;
 *    - an operation whose allowlist is empty and whose declared inputs cannot
 *      be read — not a Recued built-in (`ask-card-kernel-details.ts`) and no
 *      installed `request_schema` (`ask-card-default-details.ts`) — so there
 *      is nothing this block may honestly show.
 *
 *  ⛔ AND NEVER A PARTIAL BLOCK. `buildAskLandingDetails` accounts for every
 *  ALLOWLIST field, so the set is the allowlist or it is nothing. Four rows
 *  where five values exist is a lie about completeness: absent sends the owner
 *  to the link, partial tells them they have already read it. A field that
 *  carries nothing is NAMED on one `Not set` or `Empty` row rather than given
 *  a row of its own (`foldBlank`): a held send showed six such rows among
 *  twelve (live drive, 2026-10-10), and the folded row still names each. */
export const createAskCardDetailResolver = (
  deps: AskCardDetailResolverDeps,
): ((ask: PendingAsk) => Promise<readonly ServerPendingAskDetail[] | null>) => {
  const zoneOf = (): string => {
    const zone = typeof deps.timeZone === 'function' ? deps.timeZone() : deps.timeZone;
    return zone ?? resolveDefaultTimeZone();
  };

  /** One held call's rows, as its own ask shows them. */
  const holdRows = async (checkpoint_id: string): Promise<readonly ServerPendingAskDetail[] | null> => {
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
    // ⛔ A HELD FOREACH IS SEVERAL CALLS. One approval runs every remaining item
    // of the step (the engine's "remaining same-target aggregate"), and the
    // prose lists them all; this block would show the ONE item the run paused
    // on as though it were the whole approval — the multi-member batch rule
    // above, for the same reason. Found live: Details named one recipient of a
    // mail-out that went to everyone. A chunked gate covers its one item only.
    if (holdCoversSeveralItems(checkpoint)) return null;
    // ⚠ THE SAME GATE THE RECEPTION LOOKUP APPLIES, kept because it is about the
    // HOLD and not about the transport: a run that is no longer awaiting
    // approval has nothing held, so its "what will happen" is already history.
    if (rawOp === undefined && (anchor === null || anchor.commit_status !== 'awaiting_approval')) return null;
    // D-336 (spec §52) — the rows the hold recorded for its ask are these, read by one rule.
    return heldCheckpointDetails(deps, zoneOf(), checkpoint);
  };
  /** D-177 §N.15.9 — an approval of several held calls: each one's rows, read as its own ask's would
   *  be, the rows every member shows alike once and the rest numbered by member. One member it cannot
   *  read and it shows none: a list missing a member would say the approval covers less than it does. */
  const severalRows = async (
    checkpoint_ids: readonly unknown[],
  ): Promise<readonly ServerPendingAskDetail[] | null> => {
    if (checkpoint_ids.length < 2) return null;
    const each: Array<readonly ServerPendingAskDetail[]> = [];
    for (const checkpoint_id of checkpoint_ids) {
      if (typeof checkpoint_id !== 'string' || checkpoint_id.length === 0) return null;
      const rows = await holdRows(checkpoint_id);
      if (rows === null || rows.length === 0) return null;
      each.push(rows);
    }
    return gatheredDetailRows(each);
  };
  return async (ask: PendingAsk): Promise<readonly ServerPendingAskDetail[] | null> => {
    // A round's gathered approval lists its members' holds (§N.15.9).
    if (ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND) {
      return severalRows(preflightAskHolds(ask).map((hold) => hold.checkpoint_id));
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
      if (row.members.length > 1) return severalRows(row.members.map((member) => member.checkpoint_id));
    }
    const checkpoint_id = ask.handler_payload.checkpoint_id;
    if (typeof checkpoint_id !== 'string' || checkpoint_id.length === 0) return null;
    return holdRows(checkpoint_id);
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
): ServerPendingAskDetail[] => {
  const same = (a: ServerPendingAskDetail, b: ServerPendingAskDetail): boolean => a.label === b.label && a.value === b.value;
  const shared = (each[0] ?? []).filter((row) => each.every((rows) => rows.some((other) => same(other, row))));
  const rows: ServerPendingAskDetail[] = [...shared];
  each.forEach((memberRows, index) => {
    for (const row of memberRows) {
      if (!shared.some((kept) => same(kept, row))) rows.push({ label: `${String(index + 1)} · ${askDetailLabel(row.label)}`, value: row.value });
    }
  });
  return rows;
};
