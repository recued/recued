import {
  RpcError, type AvailabilityPollCreateInput, type AvailabilityPollEventDraft,
  type AvailabilityPollRescheduleReview, type AvailabilityPollRescheduleTarget,
  type AvailabilityPollTime, type CalendarEventRef, type CalendarEventSnapshot,
} from '@recued/contracts';
import type { CalendarDispatcherDeps } from './calendar-dispatcher.js';
import { listCalendarEventDestinations } from './event-create-handler.js';
import { readCalendarOverlaps } from './event-overlaps.js';
import { readCalendarEventForEdit, updateOwnerCalendarEvent } from './remote-event-handler.js';

const checkTimeAvailable = (
  deps: CalendarDispatcherDeps, slug: string, time: AvailabilityPollTime, timezone: string,
  exclude?: CalendarEventRef & { expected_incarnation: string },
): void => {
  const conflicts = readCalendarOverlaps(deps, { ...time, timezone, is_all_day: false, exclude });
  const source = conflicts.sources.find(item => item.slug === slug);
  if (source?.status !== 'synced' || conflicts.truncated) {
    throw new RpcError('unavailable', 'Calendar availability could not be checked for this time. Refresh the calendar and try again.', 503);
  }
  if (conflicts.events.length) {
    throw new RpcError('conflict', `This time overlaps with ${conflicts.events[0]!.summary}. Choose another offered time or review Calendar and try again.`, 409);
  }
};

export const checkAvailabilityPollCalendar = async (
  deps: CalendarDispatcherDeps, event: AvailabilityPollEventDraft,
): Promise<void> => {
  const { destinations } = await listCalendarEventDestinations(deps);
  if (deps.isPaused?.()) throw new RpcError('server_paused', 'Resume the server before checking this time.', 409);
  const { slug, calendar_id, incarnation } = event.calendar;
  if (!destinations.some(calendar => calendar.slug === slug && calendar.calendar_id === calendar_id
    && calendar.incarnation === incarnation && calendar.can_invite)) {
    throw new RpcError('resource_changed', 'Reload calendars and choose one that can send invitations.', 409);
  }
  checkTimeAvailable(deps, slug, event.time, event.timezone);
};

const reviewedEventChanged = (): never => {
  throw new RpcError('resource_changed', 'The original meeting changed. Review the latest meeting details before continuing.', 409);
};
const sameTime = (a: AvailabilityPollTime, b: AvailabilityPollTime): boolean =>
  a.start_at === b.start_at && a.end_at === b.end_at;

export const createAvailabilityPollRescheduleCalendar = (deps: CalendarDispatcherDeps) => {
  const ensureRunning = () => {
    if (deps.isPaused?.()) throw new RpcError('server_paused', 'Resume the server before checking this meeting.', 409);
  };
  const ensureFuture = (time: AvailabilityPollTime) => {
    ensureRunning();
    if (time.start_at <= (deps.now ?? Date.now)()) throw new RpcError('invalid_args', 'This time has already passed.', 400);
  };
  const refOf = (original: AvailabilityPollRescheduleTarget) => ({
    slug: original.calendar.slug, source_id: original.source_id, expected_incarnation: original.calendar.incarnation,
  });
  const boundRef = (original: AvailabilityPollRescheduleTarget) => {
    const ref = refOf(original);
    if (deps.instances.getIncarnation?.('calendar', ref.slug) !== ref.expected_incarnation
      || deps.getCollection(ref.slug)?.provider.kind !== 'gcal') reviewedEventChanged();
    return ref;
  };
  const verify = (original: AvailabilityPollRescheduleTarget, snapshot: CalendarEventSnapshot) => {
    const { event } = snapshot;
    if (snapshot.incarnation !== original.calendar.incarnation || event.calendar_id !== original.calendar.calendar_id
      || event.source_id !== original.source_id) return reviewedEventChanged();
    if (!snapshot.provider_verified) {
      throw new RpcError('upstream_error', snapshot.refresh_error ?? 'The meeting could not be verified with Google.', 502);
    }
    if (!snapshot.availability_poll) {
      throw new RpcError('forbidden', 'Only an editable, one-off Google meeting you organize with invited guests can be rescheduled by poll.', 403);
    }
    return snapshot.availability_poll.guests;
  };
  const read = async (original: AvailabilityPollRescheduleTarget) => {
    ensureRunning();
    const { view } = await readCalendarEventForEdit(deps, boundRef(original));
    ensureRunning();
    const guests = verify(original, view);
    return { view, guests };
  };
  const checkSlot = (original: AvailabilityPollRescheduleTarget, time: AvailabilityPollTime, snapshot: CalendarEventSnapshot) => {
    ensureFuture(time);
    if (!sameTime(snapshot.event, time)) {
      checkTimeAvailable(deps, original.calendar.slug, time, snapshot.event.timezone, refOf(original));
    }
  };
  return {
    async verifyCreate(original: NonNullable<AvailabilityPollCreateInput['reschedule']>,
      poll: Pick<AvailabilityPollCreateInput, 'guests' | 'times'>): Promise<void> {
      const { view, guests } = await read(original);
      const sameGuests = poll.guests.length === guests.length
        && guests.every(guest => poll.guests.some(candidate => candidate.email === guest.email));
      const duration = view.event.end_at - view.event.start_at;
      if (view.resource_version !== original.expected_version || !sameGuests
        || poll.times.some(time => time.end_at - time.start_at !== duration)) reviewedEventChanged();
    },
    async review(original: AvailabilityPollRescheduleTarget, time: AvailabilityPollTime): Promise<AvailabilityPollRescheduleReview> {
      const { view, guests } = await read(original);
      checkSlot(original, time, view);
      const { record_id, summary, start_at, end_at, timezone } = view.event;
      return { expected_version: view.resource_version, record_id, summary, current: { start_at, end_at, timezone }, guests };
    },
    async save(original: AvailabilityPollRescheduleTarget, time: AvailabilityPollTime, expected_version: string): Promise<void> {
      ensureFuture(time);
      // Use the organizer edit and its provider ETag to write the chosen times.
      const saved = await updateOwnerCalendarEvent(deps, { ...boundRef(original), expected_version, patch: time }, {
        check(fresh) {
          verify(original, fresh);
          if (fresh.resource_version !== expected_version) reviewedEventChanged();
          checkSlot(original, time, fresh);
        },
        beforeSend: () => ensureFuture(time),
      });
      if (saved.event.calendar_id !== original.calendar.calendar_id || !sameTime(saved.event, time)) {
        throw new RpcError('upstream_error', 'Google could not confirm the reviewed time. Review the calendar event before continuing.', 502);
      }
    },
  };
};

export type AvailabilityPollRescheduleCalendar = ReturnType<typeof createAvailabilityPollRescheduleCalendar>;
