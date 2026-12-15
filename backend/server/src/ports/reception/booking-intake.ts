import {
  RECUED_BUILTIN_SOURCE_ID,
  type Booking, type BookingIntakeSummary, type EndpointSummary,
} from '@recued/contracts';
import type { PublicEndpointRegistryStore } from '../../storage/public-endpoint-registry-store.js';
import type { FormSubmissionStore, FormSubmissionSummary } from '../../storage/reception-form-store.js';
import { BOOKING_INTAKE_LINK_TTL_MS, type ReceptionManageCredentialStore } from '../../storage/reception-manage-credential-store.js';
import { intakeSubmissionKey } from './handlers/intake-form-attachment.js';
import { parseIntakeFormConfig } from './transformations/intake-form.js';

export const RECEPTION_BOOKING_INTAKE_PATH = '/reception/booking-intake';
export const RECEPTION_BOOKING_INTAKE_ACCESS_ID = 'reception-booking-intake';

export interface BookingIntakeAccess {
  readonly booking_request_id: string;
  readonly submission_id: string;
  readonly action_path: string;
  readonly credential_id: string;
  readEndpoint(): EndpointSummary | null;
}

type GuestIntake =
  | { state: 'unavailable' | 'pending' | 'closed' | 'received' }
  | { state: 'ready'; endpoint: EndpointSummary; access: BookingIntakeAccess };

const formIdFor = (request: FormSubmissionSummary): string | null => {
  const id = request.metadata.pre_appointment_form_id;
  return request.record_kind === 'booking' && typeof id === 'string' ? id : null;
};

export const findBookingIntakeForm = (
  store: Pick<PublicEndpointRegistryStore, 'findById'>, formId: string, now: number,
): EndpointSummary | null => {
  const row = store.findById(formId);
  return row?.kind === 'intake_form' && row.enabled && row.revoked_at === null
    && (row.expires_at === null || row.expires_at > now) && parseIntakeFormConfig(row.metadata) ? row : null;
};

const responseIdFor = (formId: string, requestId: string): string =>
  intakeSubmissionKey(formId, `booking-intake:${requestId}`);

export const createReceptionBookingIntake = (deps: {
  endpoints: Pick<PublicEndpointRegistryStore, 'findById'>;
  submissions: Pick<FormSubmissionStore, 'findById'>;
  credentials: Pick<ReceptionManageCredentialStore, 'issue' | 'peek'>;
  readBooking(id: string): Booking | null | undefined;
  now(): number;
}) => {
  const { endpoints, submissions, credentials, now } = deps;
  const readResponse = (formId: string, requestId: string): FormSubmissionSummary | null => {
    const response = submissions.findById(responseIdFor(formId, requestId));
    return response?.record_kind === 'intake' && response.endpoint_id === formId
      && response.metadata.booking_intake_request_id === requestId
      && response.processing_outcome !== 'spam' && response.processing_outcome !== 'rejected_domain' ? response : null;
  };
  const isOwnBooking = (booking: Booking, requestId: string): boolean =>
    booking.source_id === RECUED_BUILTIN_SOURCE_ID('booking') && booking.reception_record_id === requestId;
  const isOpenBooking = (booking: Booking): boolean =>
    booking.lifecycle_state === 'confirmed' && booking.sync_state === 'live' && booking.deleted_at == null
      && !booking.pending_write && (booking.slot_end_at ?? 0) > now();

  const issue = (requestId: string): string | undefined => {
    const request = submissions.findById(requestId);
    const formId = request && formIdFor(request);
    if (!request || !formId || request.processing_outcome === 'rejected'
      || !findBookingIntakeForm(endpoints, formId, now()) || readResponse(formId, requestId)) return;
    try {
      const { secret } = credentials.issue({
        kind: 'scheduling_link', endpoint_id: request.endpoint_id, record_id: requestId,
        purpose: 'booking_intake', now: now(), ttl_ms: BOOKING_INTAKE_LINK_TTL_MS,
      });
      return `${RECEPTION_BOOKING_INTAKE_PATH}/${secret}`;
    } catch {
      // The booking is already saved. Do not fail its receipt or confirmation email.
      return undefined;
    }
  };

  const resolve = (secret: string) => {
    const credential = credentials.peek(secret, now(), 'booking_intake');
    if (credential.status !== 'ok' || credential.scope.kind !== 'scheduling_link') return null;
    const request = submissions.findById(credential.scope.record_id);
    if (!request || request.endpoint_id !== credential.scope.endpoint_id) return null;
    const formId = formIdFor(request);
    if (!formId) return null;
    // Approve-time materialization establishes the authoritative appointment.
    // The request's original slot is never used to decide whether it is open.
    const booking = deps.readBooking(request.resolved_target_kind === 'booking' && request.resolved_target_id
      ? request.resolved_target_id : `reception_${request.submission_id}`);
    if (booking && !isOwnBooking(booking, request.submission_id)) return null;
    return { credential, request, formId, booking };
  };

  const open = (secret: string): GuestIntake => {
    const bound = resolve(secret);
    if (!bound) return { state: 'unavailable' };
    const { credential, request, formId, booking } = bound;
    if (request.processing_outcome === 'rejected') return { state: 'closed' };
    if (!booking || booking.lifecycle_state === 'pending') return { state: 'pending' };
    if (!isOpenBooking(booking)) return { state: 'closed' };
    if (readResponse(formId, request.submission_id)) return { state: 'received' };
    const endpoint = findBookingIntakeForm(endpoints, formId, now());
    if (!endpoint) return { state: 'unavailable' };
    return {
      state: 'ready', endpoint,
      access: {
        booking_request_id: request.submission_id,
        submission_id: responseIdFor(formId, request.submission_id),
        action_path: `${RECEPTION_BOOKING_INTAKE_PATH}/${secret}`,
        credential_id: credential.credential_id,
        readEndpoint() {
          const live = resolve(secret);
          if (!live?.booking || live.booking.id !== booking.id || live.booking.created_at !== booking.created_at
            || live.formId !== formId || live.request.processing_outcome === 'rejected' || !isOpenBooking(live.booking)) return null;
          return findBookingIntakeForm(endpoints, formId, now());
        },
      },
    };
  };

  const view = (booking: Booking): BookingIntakeSummary | undefined => {
    const requestId = booking.reception_record_id;
    if (!requestId || !isOwnBooking(booking, requestId)) return undefined;
    const request = submissions.findById(requestId);
    const formId = request && formIdFor(request);
    if (!formId) return undefined;
    const endpoint = endpoints.findById(formId);
    const title = endpoint?.kind === 'intake_form' ? endpoint.metadata.display_name : undefined;
    const form_name = typeof title === 'string' && title.trim() ? title : 'Pre-appointment form';
    const response = readResponse(formId, requestId);
    if (response) return { form_name, state: 'received', response_id: response.submission_id };
    return { form_name, state: !isOpenBooking(booking) ? 'closed'
      : findBookingIntakeForm(endpoints, formId, now()) ? 'awaiting_response' : 'unavailable' };
  };

  return { issue, open, view };
};

export type ReceptionBookingIntake = ReturnType<typeof createReceptionBookingIntake>;
