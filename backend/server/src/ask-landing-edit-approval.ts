/** D-210 A.8 slice 3d-2c — the `/ask` landing page's EDIT-then-APPROVE leg.
 *
 *  3d-2b made the page show what the approval commits to. This makes the
 *  submit BE the approval, per the owner's design:
 *
 *    > "the reschedule_link is a url + standard approval buttons … the UI
 *    >  allows changing the detail → submit is approve, which then saves to
 *    >  the booking table. In Recued's view: an approval (in reschedule or
 *    >  in the message) is a confirmation of the booking record."
 *
 *  Read (3d-2b) and write (here) are separate modules on purpose: this side
 *  carries the authority decision and the coercion, and both deserve to be
 *  read without the rendering around them.
 *
 *  ── WHAT THE PAGE IS ALLOWED TO DO ──────────────────────────────────
 *
 *  The bearer capability is the unguessable `ask_id` in the URL, and the
 *  owner ruled it carries the edit (2026-07-19): *the link is the owner's
 *  private link travelling over public transport, and the owner should have
 *  the exact info.* Possession already lets you approve, which already
 *  creates the booking; the delta is "at the asked time" vs "at a time you
 *  type", the blast radius is one held reservation either way, and every
 *  edit is schema-validated server-side by the same funnel the rpc uses.
 *
 *  🔑 THE HOLD IS NEVER NAMED BY THE CALLER. `hold_id` is derived from the
 *  ask's own `handler_payload.checkpoint_id`, so possession of ONE ask can
 *  only ever edit-and-approve the operation THAT ask was raised for. A form
 *  field naming the hold would turn a capability for one decision into a
 *  handle on every held operation on the server.
 *
 *  ⛔ It does NOT fabricate an `instance_id` to satisfy the rpc's admin
 *  predicate. That would launder a URL bearer into the audit trail as a
 *  paired admin client. The approver is a distinct, named authority
 *  (`ReceptionInboxApprover`) and the audit row says which one acted.
 *
 *  Spec: D-210 § A.8 slice 3d. */

import { PREFLIGHT_HANDLER_KIND } from '@recued/gateway';
import { TRIGGER_PREAPPROVAL_OPTION_ID, type ArgEditField, type InboxItem } from '@recued/contracts';
import { resolveAskLandingVia, type ChannelName, type PendingAsk } from '@recued/notification';
import { askLandingTimeZone, asksAboutOneCall, readArgPath, type AskLandingDetailResolverDeps } from './ask-landing-held-op-details.js';
import { epochMsToZonedWallClock, zonedWallClockToEpochMs } from './ports/reception/processors/intake-destination-mapping.js';

/** The approve option id on a `gateway.preflight` ask. Edits only mean
 *  anything alongside it — see `submitEditedApproval`. */
const ASK_APPROVE_OPTION = 'approve';

export interface AskLandingEditApprovalResult {
  ok: boolean;
  /** Owner-facing refusal, rendered on the re-served form. Present iff
   *  `ok` is false. Written to be actionable on a phone: it names the
   *  field and what was wrong with it. */
  message?: string;
}

/** Coerce one submitted form STRING to the typed value
 *  `enforceFieldShape` requires (`datetime`/`number` → a finite number,
 *  `boolean` → a boolean, `json` → a parsed object/array).
 *
 *  ⚠ THE ZONE IS THE WHOLE GAME for `datetime`. An
 *  `<input type="datetime-local">` submits a ZONE-LESS wall clock, and
 *  `Date.parse` would read it in the SERVER's zone. `zonedWallClockToEpochMs`
 *  resolves deliberate changes in the SAME zone `epochMsToZonedWallClock`
 *  used to render the control. `buildEditsFromSubmission` preserves the
 *  original instant when that minute-level control is unchanged: its text
 *  cannot retain seconds or distinguish a repeated local hour. */
export const coerceSubmittedEdit = (
  field: ArgEditField,
  raw: string | undefined,
  timeZone: string,
): { ok: true; value: unknown } | { ok: false; message: string } => {
  const label = field.label !== undefined && field.label.length > 0 ? field.label : field.key;
  // An unchecked checkbox submits NOTHING — that is the browser's encoding
  // of `false`, not of "unspecified", and it is the same reading the
  // webclient inbox and the projection already use.
  if (field.type === 'boolean') return { ok: true, value: raw !== undefined };
  if (raw === undefined) return { ok: true, value: undefined };

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    // Empty on a non-required field clears it; on a required one the funnel
    // refuses, and saying so here names the field instead of failing deeper
    // with a less specific message.
    if (field.required === true) return { ok: false, message: `${label} is required.` };
    return { ok: true, value: undefined };
  }

  switch (field.type) {
    case 'string':
      // Un-trimmed on purpose: leading / trailing whitespace inside a body
      // is the owner's text, not noise for this layer to edit.
      return { ok: true, value: raw };
    case 'number': {
      const n = Number(trimmed);
      if (!Number.isFinite(n)) return { ok: false, message: `${label} must be a number.` };
      return { ok: true, value: n };
    }
    case 'datetime': {
      const ms = zonedWallClockToEpochMs(trimmed, timeZone);
      if (ms === null) {
        return {
          ok: false,
          message: `${label} must be a date and time (in ${timeZone}).`,
        };
      }
      return { ok: true, value: ms };
    }
    case 'json':
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (typeof parsed !== 'object' || parsed === null) {
          return { ok: false, message: `${label} must be a JSON object or array.` };
        }
        return { ok: true, value: parsed };
      } catch {
        return { ok: false, message: `${label} must be valid JSON.` };
      }
  }
};

const normalizeLineEndings = (text: string): string => text.replace(/\r\n?/g, '\n');

const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

/** Turn the raw submitted strings into the `edits` payload the approve
 *  funnel takes — CHANGED FIELDS ONLY.
 *
 *  Unchanged fields are dropped rather than echoed back: `edited_keys` and
 *  the audit diff are then a record of what the owner actually altered, and
 *  approving an untouched form writes no overrides at all — the same shape
 *  the webclient inbox submits.
 *
 *  ⛔ A submitted key the schema does not declare is REFUSED, not ignored.
 *  Ignoring it would let a tampered body look accepted; and the funnel's
 *  own `validateEditsAgainstSchema` refuses it anyway — this just refuses it
 *  with a message the owner can read. */
export const buildEditsFromSubmission = (
  item: InboxItem,
  rawEdits: Record<string, string>,
  timeZone: string,
): { ok: true; edits: Record<string, unknown> } | { ok: false; message: string } => {
  const byKey = new Map<string, ArgEditField>(
    item.arg_schema.fields.map((f) => [f.key, f]),
  );
  for (const key of Object.keys(rawEdits)) {
    if (!byKey.has(key)) {
      return { ok: false, message: `'${key}' is not an editable field of this request.` };
    }
  }
  const edits: Record<string, unknown> = {};
  for (const field of item.arg_schema.fields) {
    // A field the page rendered read-only (a picker with no resolver) is
    // absent from the body by construction; skipping it here keeps its
    // authored value, rather than clearing it as an "empty submission".
    const control = field.options_source !== undefined && field.options_source.length > 0;
    if (control) continue;
    const raw = Object.hasOwn(rawEdits, field.key) ? rawEdits[field.key] : undefined;
    // A non-boolean field absent from the body was not rendered — leave it
    // alone. (A boolean absent from the body IS the false answer.)
    if (raw === undefined && field.type !== 'boolean') continue;
    const prefill = readArgPath(item.args, field.key);
    // The datetime control carries only local minutes. Parsing an unchanged
    // value would lose seconds/milliseconds or choose a different occurrence
    // of a repeated hour. Compare with the same server-side renderer first;
    // only a deliberate change needs a newly parsed instant.
    if (field.type === 'datetime' && typeof prefill === 'number' && raw !== undefined
      && raw.trim() === epochMsToZonedWallClock(prefill, timeZone)) {
      continue;
    }
    const coerced = coerceSubmittedEdit(field, raw, timeZone);
    if (!coerced.ok) return { ok: false, message: coerced.message };
    // Native textareas display LF and submit CRLF. That encoding change
    // alone is not an edit: keep the held bytes, including optional blank
    // text. Check required validation above and compare without trimming,
    // so content/whitespace changes still reach the approval validator.
    if (field.type === 'string' && typeof prefill === 'string' && raw !== undefined
      && normalizeLineEndings(raw) === normalizeLineEndings(prefill)) {
      continue;
    }
    // ⚠ Compare against the prefill AS THE FIELD'S TYPE READS IT. For a
    // boolean, an ABSENT arg and `false` are the same fact — the projection
    // reads `=== true` and the page renders an unchecked box for both. A raw
    // `undefined` vs `false` comparison would record an override, an
    // `edited_keys` entry, and an audit diff line every time an owner
    // approved an untouched form. Same equivalence the read half states.
    const normalized = field.type === 'boolean' ? prefill === true : prefill;
    if (sameValue(coerced.value, normalized)) continue;
    // A box that was empty before is no change. The workflow may send that
    // value empty on purpose, and the approval said so.
    if (coerced.value === undefined && (prefill === null || prefill === '')) continue;
    // ⛔ An emptied field is `null`, as from the app: `undefined` is lost when
    // the hold is saved, and the value the owner deleted would be sent.
    edits[field.key] = coerced.value === undefined ? null : coerced.value;
  }
  return { ok: true, edits };
};

export interface AskLandingEditApprovalDeps {
  /** Read the held reception op by `hold_id` — the same
   *  `findReceptionHoldItem` the read half uses, so the schema the page
   *  rendered and the schema the edits are checked against are one schema. */
  readonly findHoldItem: (hold_id: string) => Promise<InboxItem | null>;
  /** The approve funnel — `handleReceptionInboxApprove` pre-bound to the
   *  composed inbox deps. It re-derives the hold server-side, scan-gates,
   *  validates and captures edits with the winning answer, then projects
   *  its audit. The gateway applies that durable snapshot before resume. This module supplies
   *  authority + coercion and nothing else. */
  readonly approve: (input: {
    hold_id: string;
    edits: Record<string, unknown>;
    ask_id: string;
    via: ChannelName;
    /** The owner chose what also allows later ones; which of the two the ask offers, the funnel reads from the ask. */
    allow?: true;
  }) => Promise<{ released: boolean; reason?: string; /** Why not, for the owner to read. */ message?: string }>;
  /** The owner's zone and the batch reader, as the read half has them (`AskLandingDetailResolverDeps`). */
  readonly timeZone?: AskLandingDetailResolverDeps['timeZone'];
  readonly getBatch?: AskLandingDetailResolverDeps['getBatch'];
}

/** Build the `/ask` port's `submitEditedApproval` closure.
 *
 *  Every refusal is an owner-readable sentence, because the page IS the
 *  surface: a bare `bad_request` on a phone is a dead end. */
export const createAskLandingEditApproval = (
  deps: AskLandingEditApprovalDeps,
): ((input: {
  ask: PendingAsk;
  option: string;
  rawEdits: Record<string, string>;
  via?: ChannelName;
}) => Promise<AskLandingEditApprovalResult>) => {
  return async ({ ask, option, rawEdits, via }): Promise<AskLandingEditApprovalResult> => {
    // Edits ride ONLY an approve. `deny` with edits is incoherent (there is
    // nothing to commit), and allowing later ones with edits is refused by the
    // funnel itself (D-177 N.14 — an edited approval is proof the pipe's
    // output wasn't right, so it earns no standing trust). Saying that below
    // turns a 400 into an instruction.
    const allow = option === 'allow_session' || option === TRIGGER_PREAPPROVAL_OPTION_ID;
    if (option !== ASK_APPROVE_OPTION && !allow) {
      return { ok: false, message: 'Changes can only be submitted with Approve.' };
    }
    if (ask.handler_kind !== PREFLIGHT_HANDLER_KIND) {
      return { ok: false, message: 'This request cannot be edited.' };
    }
    // A batch of several covers N members behind ONE checkpoint_id — the same
    // fence the read half applies, asked again here. It renders no controls
    // there, so reaching this is a tampered body.
    if (!await asksAboutOneCall(ask, deps.getBatch)) {
      return { ok: false, message: 'This request cannot be edited.' };
    }
    // 🔑 The hold is DERIVED from the ask, never accepted from the body.
    const hold_id = ask.handler_payload.checkpoint_id;
    if (typeof hold_id !== 'string' || hold_id.length === 0) {
      return { ok: false, message: 'This request cannot be edited.' };
    }

    const item = await deps.findHoldItem(hold_id);
    if (item === null) {
      return {
        ok: false,
        message: 'This request is no longer waiting for a decision.',
      };
    }

    const built = buildEditsFromSubmission(item, rawEdits, askLandingTimeZone(item, deps.timeZone));
    if (!built.ok) return { ok: false, message: built.message };
    // ⛔ ONLY WHERE SOMETHING WAS CHANGED. A form posts its boxes with every choice, so until 2026-12-26 "Allow this session"
    // said this to an owner who had touched nothing, and could not be chosen on the page at all.
    if (allow && Object.keys(built.edits).length > 0) {
      return { ok: false, message: option === 'allow_session'
        ? 'Changing a value cannot be combined with allowing this session — approve the edited request instead.'
        : 'Changing a value cannot be combined with allowing later requests — approve the edited request instead.' };
    }

    const result = await deps.approve({ hold_id, edits: built.edits, ask_id: ask.ask_id,
      via: resolveAskLandingVia(via), ...(allow ? { allow } : {}) });
    if (!result.released) {
      return {
        ok: false,
        message: result.message ??
          (result.reason === 'not_configured'
            ? 'This server cannot release the request right now.'
            : 'The request could not be approved.'),
      };
    }
    return { ok: true };
  };
};
