/** 2026-12-25 — what an automation last wrote on a commitment or a booking, kept on the record itself
 *  (`source_extension_blob.written`, by the record's own field names), so a value changed since can be told from the
 *  automation's own old one. A calendar event has no side notes: its automation keeps them in the shared store, where they
 *  outlive an event the owner deleted, and its calls bring them (`last_written`).
 *
 *  "Track bills from mail" compared the record with the email. A bill's amount the owner had put right looked like news at
 *  the bill's next email, so the old amount came back: silently under "Always allow", else as an approval that never said
 *  what the record held. The five automations built the same way did it too. Now each keeps this note with every write, and
 *  leaves such a value alone while its email says what it said before. Closing a commitment is such a write
 *  (`written.lifecycle_state`): a bill the owner had opened again was closed again by an email that said "paid" once more.
 *
 *  The server reads the note for the email that does bring a new value:
 *  - a write over a value changed since asks every time, whatever the owner allowed ahead (`askOverChangedValue`). So does
 *    closing a commitment that was opened again, and adding an event again that is no longer there;
 *  - the approval shows what the record holds now beside what the write would put there (`withPresentValues`).
 *
 *  Only a call that carries a note of its own is held to it: another recipe's write to the same record says nothing about
 *  what this automation wrote. */

import { CHANGED_VALUE_LIFT_REASON, reviewedEachTime, stripCorePrefix, type AdmissionDecision, type RecordsExecutionBinding, type StepMeta } from '@recued/contracts';

import type { RecordsStore } from './records/store.js';
import type { SharedStore } from './storage/shared-store.js';
import { draftForChange, type MailDraftService } from './mail-draft-service.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

type Values = Readonly<Record<string, unknown>>;

/** A record a call would update: as it is now, and what the call would put there, by the record's own field names. */
export interface RecordNow {
  readonly values: Values;
  readonly sends: Values;
  /** What the automation last wrote there. Absent when the call keeps no note of it, or the record has none: one made by
   *  hand, or before 2026-12-25. */
  readonly written?: Values;
  /** The argument those fields are in, where they are not the call's own. `event`: one the call would add again, so
   *  `values` holds nothing. */
  readonly inside?: 'patch' | 'event';
  /** The call closes the record: `sends` is the state it puts there, which is no argument of the call. */
  readonly closes?: true;
}

/** The record a call would update, or undefined when it updates none that is read here. */
interface ReplacementStores {
  readonly shared?: Pick<SharedStore, 'readForApproval'> | undefined;
  readonly records?: Pick<RecordsStore, 'reviewMutation'> | undefined;
  readonly draft?: MailDraftService['contentForUpdate'];
}
type DisplayCall = { binding?: RecordsExecutionBinding; meta?: StepMeta };
export type ReadRecordNow = (slug: string, args: Values, forDisplay?: true, call?: DisplayCall) => RecordNow | undefined;

const isValues = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const noteOf = (blob: unknown): Values | undefined =>
  isValues(blob) && isValues(blob.written) ? blob.written : undefined;

// An empty text is no value: a calendar gives an event added with an empty place back without one.
const isNone = (value: unknown): boolean => value === undefined || value === null || value === '';
const inOrder = (value: unknown): unknown => (isValues(value)
  ? Object.fromEntries(Object.entries(value).filter(([, one]) => !isNone(one))
    .sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, inOrder(one)]))
  : isNone(value) ? null : value);
const same = (one: unknown, other: unknown): boolean => JSON.stringify(inOrder(one)) === JSON.stringify(inOrder(other));

/** The calls that close a commitment, by the state each puts there. */
const CLOSINGS: ReadonlyMap<string, string> = new Map([['commitment-fulfill', 'fulfilled'], ['commitment-cancel', 'cancelled']]);
/** The calls this is read for. */
export const isKeptRecordWrite = (slug: string): boolean => CLOSINGS.has(stripCorePrefix(slug))
  || ['commitment-update', 'booking-update', 'calendar-update', 'calendar-create'].includes(stripCorePrefix(slug));
/** The calls that bring their note in an argument of its own (`last_written`). ⛔ Their manifests do not declare it: a
 *  declared input reaches every call as null, and a reviewed change of an event then no longer matched its review
 *  ("changed after review", `resource-review.ts`), nor was a reviewed new one known by its contents
 *  (`preapproval-calendar-create.ts`). */
export const bringsItsNote = (slug: string, args: Values): boolean =>
  args.last_written !== undefined && isKeptRecordWrite(slug) && stripCorePrefix(slug).startsWith('calendar-');

/** A preview is never an admission decision. Use the store's own dry run for Records, so fields added
 *  since the recipe's version survive. Local drafts are read under the caller's update authority. */
const replacement = (stores: ReplacementStores, slug: string, args: Values, call?: DisplayCall): RecordNow | undefined => {
  if (call?.binding?.action === 'upsert' && typeof args.expected_revision === 'number') {
    const row = stores.records?.reviewMutation(call.binding, args)[0];
    return row?.after ? { values: row.before, sends: row.after } : undefined;
  }
  if (slug === 'mail-draft-update' && call?.meta && stores.draft) {
    const { before, request } = draftForChange(args, call.meta, stores.draft);
    return { values: before, sends: request.content };
  }
  if (typeof args.key !== 'string' || !args.key.startsWith('data.shared.')
    || !['shared-write', 'shared-compare-and-set', 'shared-patch'].includes(slug)) return undefined;
  const row = stores.shared?.readForApproval?.(args.key.slice('data.shared.'.length));
  if (!row || row.revision !== (slug === 'shared-compare-and-set' ? args.expected_revision : null)) return undefined;
  if (slug === 'shared-patch') {
    if (!isValues(row.value)) return undefined;
    // Patch replaces each named value as a whole, including when that value is itself an object.
    const sends = { ...row.value, ...(isValues(args.set) ? args.set : {}) };
    if (Array.isArray(args.unset)) for (const key of args.unset) if (typeof key === 'string') delete sends[key];
    return { values: row.value, sends };
  }
  return isValues(row.value)
    ? { values: row.value, sends: isValues(args.value) ? args.value : {} }
    : { values: { value: row.value }, sends: { value: args.value } };
};

export const createRecordNowReader = (
  store: () => Pick<WorkEntityStore, 'readCommitment' | 'readBooking'> | undefined,
  calendarEvent: (slug: string, source_id: string) => object | undefined,
  stores?: ReplacementStores,
): ReadRecordNow => (slug, args, forDisplay, call) => {
  if (!isKeptRecordWrite(slug)) {
    if (!forDisplay || !stores) return undefined;
    try { return replacement(stores, stripCorePrefix(slug), args, call); }
    catch { return undefined; } // Unavailable, stale or unreadable. The supplied blanks can still be shown.
  }
  if (stripCorePrefix(slug).startsWith('calendar-')) {
    const { slug: calendar, source_id, patch, event: added, last_written: written } = args;
    if (stripCorePrefix(slug) === 'calendar-create') {
      // Never added before, or its own cancellation took it off: nothing the owner changed.
      return !isValues(added) || !isValues(written) || Object.keys(written).length === 0 || written.status === 'cancelled' ? undefined
        : { values: {}, sends: added, written, inside: 'event' };
    }
    // D-429 §3.2 — only the approval can read an event without a workflow note. Keep admission unchanged.
    if (!forDisplay && !isValues(written)) return undefined;
    if (!isValues(patch) || typeof calendar !== 'string' || typeof source_id !== 'string') return undefined;
    const event = calendarEvent(calendar, source_id);
    return event === undefined ? undefined : { values: event as Values, sends: patch, ...(isValues(written) ? { written } : {}), inside: 'patch' };
  }
  if (typeof args.id !== 'string') return undefined;
  const state = CLOSINGS.get(stripCorePrefix(slug));
  const record = stripCorePrefix(slug) === 'booking-update' ? store()?.readBooking(args.id) : store()?.readCommitment(args.id);
  if (record === null || record === undefined) return undefined;
  const written = noteOf(args.source_extension_blob) === undefined ? undefined : noteOf(record.source_extension_blob);
  return { values: record as unknown as Values, ...(state === undefined ? { sends: args } : { sends: { lifecycle_state: state }, closes: true }),
    ...(written !== undefined ? { written } : {}) };
};

/** The fields a call writes whose value was changed after the automation last wrote it. Empty unless the call keeps the
 *  note itself. A value the call would leave as it is counts for nothing. */
export const changedSinceWritten = (now: RecordNow | undefined): readonly string[] => {
  const written = now?.written;
  if (now === undefined || written === undefined) return [];
  return Object.keys(now.sends).filter((key) => now.sends[key] !== undefined && Object.hasOwn(written, key)
    && !same(now.values[key], written[key]) && !same(now.values[key], now.sends[key]));
};

/** Whether a call sends the record's side notes back as they are, with only the note of what it writes: bookkeeping. */
export const keepsOnlyItsNote = (now: RecordNow | undefined, args: Values): boolean => {
  const sent = args.source_extension_blob, held = now?.values.source_extension_blob;
  return now !== undefined && isValues(sent) && noteOf(sent) !== undefined
    && same({ ...sent, written: null }, { ...(isValues(held) ? held : {}), written: null });
};

/** Whether a call makes a record and writes such notes on it (2026-12-25): the email it came from, what a later run knows the
 *  thing by, which workflow made it. "Bookings from mail" asked with ten rows of them ("Source extension blob kind"). */
export const notesItsNewRecord = (slug: string, args: Values): boolean => isValues(args.source_extension_blob)
  && /^(?:task|commitment|booking|note|project)-create$/u.test(stripCorePrefix(slug));

/** Why such a call asks, as its approval's Reason line says it. */
const CHANGED_VALUE_REASON = 'What it would replace was changed since this automation last wrote it, so it asks every time.';
const ADDED_BEFORE_REASON = 'This automation added it before and it is no longer on your calendar, so it asks every time.';
const OPENED_AGAIN_REASON = 'It was opened again after this automation closed it, so it asks every time.';

/** The gate's answer for a call, asking every time when it puts a new value over one changed since. A pure tightening, as
 *  a review is (`liftCommitmentProposal`): a refusal stands, and an ask that already carries a reason of its own that asks
 *  every time keeps it. */
export const askOverChangedValue = (decision: AdmissionDecision | null, now: RecordNow | undefined): AdmissionDecision | null => {
  if (decision === null || decision.verdict === 'deny') return decision;
  if (changedSinceWritten(now).length === 0 || reviewedEachTime(decision.authorization_provenance?.lift_reason)) return decision;
  return { risk_tier: 'write', ...decision, verdict: 'ask',
    detail: now?.closes === true ? OPENED_AGAIN_REASON : now?.inside === 'event' ? ADDED_BEFORE_REASON : CHANGED_VALUE_REASON,
    authorization_provenance: {
      pre_lift_approval: decision.authorization_provenance?.pre_lift_approval ?? 'never', lift_reason: CHANGED_VALUE_LIFT_REASON,
    } };
};
