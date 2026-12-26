/** What someone sent through one of the owner's links (a form, a booking link, a drop link, an approval link), waiting for
 *  the owner's yes: how it reads wherever the owner decides, on the approval's card, in a message, on the page behind the
 *  message's link and on the request's own page.
 *
 *  2026-12-26 — a request for an appointment asked for a yes to "Slot start: 13:00", in another zone than the one the
 *  visitor had picked it in. How long it takes stood only under "You cannot change these: booking_binding,
 *  booking_request_id, duration_minutes, …", by its name and without its value. */

import { calendarWallClockValue } from './calendar-wall-clock.js';

/** What Recued itself puts into the call that accepts each of the four: to find the request again, and to check that it
 *  is still the one that was sent. None of it is for a person to approve.
 *  ⛔ BY ACTION AND BY NAME, NEVER BY A PATTERN. A visitor's own answers and the name they gave stand in the same
 *  `metadata`: a pattern that folds one of those away hides what the yes is about. The drains stamp these names after the
 *  visitor's answers, so an answer cannot take one (`intake-form-processor.ts`). A dropped file's name is here too: it is
 *  the request's title, and the file's own row says it again. */
const OWN_NOTES: Readonly<Record<string, readonly string[]>> = {
  'recued-core/reception-scheduling.scheduling.materialize':
    ['top_tier_kind', 'id', 'booking_request_id', 'booking_binding', 'reject_if_slot_past'],
  'recued-core/reception-intake.intake.materialize':
    ['id', 'metadata.reception_form_submission_id', 'metadata.reception_endpoint_id', 'metadata.form_definition_id'],
  'recued-core/reception-drop.drop.materialize':
    ['id', 'metadata.reception_drop_blob_id', 'metadata.reception_endpoint_id', 'metadata.reception_filename'],
  'recued-core/reception-approval.approval.materialize':
    ['id', 'metadata.reception_approval_intent_id', 'metadata.reception_endpoint_id', 'metadata.reception_action_kind'],
};

/** Whether the call accepts what someone sent through one of the owner's links. */
export const acceptsVisitorRequest = (operation_id: string): boolean => Object.hasOwn(OWN_NOTES, operation_id);

/** Whether a value of such a call is Recued's own note on the request, for "The technical bits". */
export const isVisitorRequestNote = (operation_id: string, key: string): boolean =>
  acceptsVisitorRequest(operation_id) && OWN_NOTES[operation_id]!.includes(key);

/** The zone such a request names its time in: the one the owner's link offered its times in, and the visitor picked one
 *  in. The owner reads and changes the time in it too, whatever zone the server or the phone in their hand is in.
 *  Undefined for a request that names none, or one that is no zone. */
export const visitorRequestTimeZone = (operation_id: string, args: Readonly<Record<string, unknown>>): string | undefined => {
  const zone = acceptsVisitorRequest(operation_id) ? args.timezone : undefined;
  return typeof zone === 'string' && calendarWallClockValue(0, zone) !== '' ? zone : undefined;
};
