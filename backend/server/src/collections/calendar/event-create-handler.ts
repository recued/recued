import { randomUUID } from 'node:crypto';
import {
  CALENDAR_EVENT_EDIT_LIMITS, DAY_MS, RpcError, calendarAlertReminders, calendarEventRepeatRule, canScheduleTask, calendarTaskIdentity, calendarTaskIdentityKey, isCalendarEventAlertMinutes,
  normalizeCalendarEventGuests, normalizeCalendarEventRepeat, readCalendarTaskIdentity,
  type CalendarEventCreateRequest, type CalendarEventCreateResult, type CalendarEventDestinations,
  type CalendarEventRepeat, type CalendarEventSeriesCreated, type CanonicalEvent, type Task,
} from '@recued/contracts';
import { resourceReviewHash } from '../../resource-review.js';
import type { CalendarEventCreationStore } from '../../storage/calendar-event-creations.js';
import { checkCalendarCreate, createCalendarAtProvider, defaultCalendarFor, handleCalendarCreate, type CalendarDispatcherDeps } from './calendar-dispatcher.js';
import { getCalendarEvent } from './local-event-handler.js';
import { localSeriesOf, saveLocalSeries } from './local-weekly-series.js';
import type { CalendarCollection } from './calendar-collection.js';

const invalid = (message: string): never => { throw new RpcError('invalid_args', message, 400); };
const changed = (): never => { throw new RpcError('resource_changed', 'This calendar connection changed. Reload calendars before saving.', 409); };
const unknown = (): never => { throw new RpcError('outcome_unknown', 'The save could not be confirmed. Check the selected calendar before creating another event. Checking this save will not create a second event.', 409); };
const writableCollection = (deps: CalendarDispatcherDeps, slug: string): CalendarCollection => {
  const { collection } = checkCalendarCreate(deps, { slug });
  const instance = deps.instances.get('calendar', slug);
  if (instance?.adapter_type !== collection.provider.kind || instance.config.native_write_enabled === false) {
    throw new RpcError('forbidden', 'This calendar connection does not allow event creation.', 403);
  }
  return collection;
};
const assertBinding = (deps: CalendarDispatcherDeps, slug: string, incarnation: string, collection: CalendarCollection): void => {
  if (deps.getCollection(slug) !== collection || deps.instances.getIncarnation?.('calendar', slug) !== incarnation) changed();
  writableCollection(deps, slug);
};
/** A calendar that repeats an event every week repeats it every month too. */
const canRepeat = (collection: CalendarCollection, supported?: true): boolean =>
  supported === true && (collection.provider.kind === 'gcal'
    || collection.provider.kind === 'local' && !!collection.prepareVerifiedUpsert && !collection.stopped);

export const listCalendarEventDestinations = async (deps: CalendarDispatcherDeps): Promise<CalendarEventDestinations> => {
  const results = await Promise.all(deps.instances.list('calendar').map(async instance => {
    const unavailable = (reason: string) => ({ destinations: [], unavailable: [{ slug: instance.slug, reason }] });
    try {
      const collection = writableCollection(deps, instance.slug);
      const incarnation = deps.instances.getIncarnation?.('calendar', instance.slug);
      if (!incarnation || !collection.provider.listWritableCalendars) return unavailable('Event creation is unavailable for this calendar.');
      const calendars = await collection.provider.listWritableCalendars();
      assertBinding(deps, instance.slug, incarnation, collection);
      const destinations = calendars.filter(cal => typeof cal.calendar_id === 'string' && cal.calendar_id.length > 0
        && cal.calendar_id.length <= 4096 && typeof cal.name === 'string').map(cal => ({
        slug: instance.slug, calendar_id: cal.calendar_id, name: cal.name.slice(0, 1024),
        provider: collection.provider.kind, incarnation,
        ...(cal.can_invite === true && collection.provider.kind !== 'local' ? { can_invite: true as const } : {}),
        ...(canRepeat(collection, cal.can_repeat_weekly) ? { can_repeat_weekly: true as const, can_repeat_monthly: true as const } : {}),
        ...(cal.invitation_unavailable_reason ? { invitation_unavailable_reason: cal.invitation_unavailable_reason } : {}),
      }));
      return destinations.length ? { destinations, unavailable: [] } : unavailable('No writable calendars are available on this connection.');
    } catch {
      return unavailable('Writable calendars could not be verified. Check this connection or reload calendars.');
    }
  }));
  return { destinations: results.flatMap(result => result.destinations), unavailable: results.flatMap(result => result.unavailable),
    ...(deps.usualAlertMinutes ? { usual_alert_minutes: deps.usualAlertMinutes() } : {}) };
};

const validate = (input: CalendarEventCreateRequest): CalendarEventCreateRequest => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid('Enter the event details.');
  for (const key of ['slug', 'calendar_id', 'expected_incarnation', 'creation_id'] as const) {
    if (typeof input[key] !== 'string' || !input[key] || input[key].length > (key === 'calendar_id' ? 4096 : 256)) return invalid('Choose a calendar and reload its current details.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.creation_id)) return invalid('Open a new event form before saving.');
  for (const key of ['summary', 'description', 'location'] as const) {
    if (typeof input[key] !== 'string' || Buffer.byteLength(input[key], 'utf8') > CALENDAR_EVENT_EDIT_LIMITS[key]) return invalid('The event title, location or notes exceed the text limit.');
  }
  if (!input.summary.trim()) return invalid('Enter an event title.');
  // D-407 slice 4 — a private marking, and its one alert (`null`: none; absent: the calendar's default).
  if (input.marked_private !== undefined && input.marked_private !== true) return invalid('Choose whether the event is private.');
  if (input.alert_minutes !== undefined && input.alert_minutes !== null && !isCalendarEventAlertMinutes(input.alert_minutes)) {
    return invalid('Choose an alert from the start up to four weeks before.');
  }
  if (typeof input.timezone !== 'string' || !input.timezone || input.timezone.length > 256) return invalid('Choose a valid time zone.');
  try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }); } catch { return invalid('Choose a valid time zone.'); }
  for (const at of [input.start_at, input.end_at]) {
    if (!Number.isSafeInteger(at) || !Number.isFinite(new Date(at).getTime())) return invalid('Choose valid event dates and times.');
  }
  if (input.end_at <= input.start_at) return invalid('The end must be after the start.');
  if (typeof input.is_all_day !== 'boolean' || input.is_all_day && (input.start_at % DAY_MS !== 0 || input.end_at % DAY_MS !== 0)) return invalid('All-day events must use whole calendar dates.');
  let guests: NonNullable<CalendarEventCreateRequest['guests']>;
  let repeat: CalendarEventCreateRequest['repeat'];
  try {
    guests = normalizeCalendarEventGuests(input.guests ?? []);
    if (input.repeat !== undefined) repeat = normalizeCalendarEventRepeat(input.repeat);
  } catch (cause) { return invalid(cause instanceof Error ? cause.message : 'Check the event details.'); }
  if ((input.send_invitations !== undefined && input.send_invitations !== true)
    || Boolean(guests.length) !== (input.send_invitations === true)) {
    return invalid('Review the guests and choose Create and send invitations.');
  }
  const task = input.task === undefined ? null : readCalendarTaskIdentity(input.task);
  if (input.task !== undefined && (!task || input.is_all_day || repeat)) return invalid('Schedule a single timed event for the saved task.');
  // Bind only the owner form's supported fields, including its structured repeat.
  return { slug: input.slug, calendar_id: input.calendar_id, expected_incarnation: input.expected_incarnation,
    creation_id: input.creation_id, summary: input.summary, description: input.description, location: input.location,
    start_at: input.start_at, end_at: input.end_at, timezone: input.timezone, is_all_day: input.is_all_day,
    ...(repeat ? { repeat } : {}), ...(task ? { task } : {}),
    ...(guests.length ? { guests, send_invitations: true as const } : {}),
    ...(input.marked_private ? { marked_private: true as const } : {}), ...(input.alert_minutes !== undefined ? { alert_minutes: input.alert_minutes } : {}) };
};

/** The event as it was asked for, and the calendar connection it goes on. */
const readCreate = (deps: CalendarDispatcherDeps, raw: CalendarEventCreateRequest) => {
  const input = validate(raw);
  const collection = deps.getCollection(input.slug);
  if (!collection) throw new RpcError('not_found', 'This calendar is unavailable. Reload calendars.', 404);
  const local = collection.provider.kind === 'local';
  let recurrenceRule: string | undefined;
  try {
    if (input.repeat && !local) recurrenceRule = calendarEventRepeatRule(input.repeat, input);
  } catch (cause) { return invalid(cause instanceof Error ? cause.message : 'Check the repeat dates.'); }
  return { input, collection, local, recurrenceRule, binding: () => assertBinding(deps, input.slug, input.expected_incarnation, collection) };
};

/** The chosen calendar can still take this event: written to, repeated, sent to guests. */
const checkDestination = async ({ input, collection, binding }: ReturnType<typeof readCreate>): Promise<void> => {
  binding();
  if (!collection.provider.listWritableCalendars) throw new RpcError('forbidden', 'Event creation is unavailable for this calendar.', 403);
  const calendars = await collection.provider.listWritableCalendars();
  binding();
  const destination = calendars.find(cal => cal.calendar_id === input.calendar_id);
  if (!destination) throw new RpcError('forbidden', 'This calendar is no longer writable. Reload calendars and choose another.', 403);
  if (input.repeat && !canRepeat(collection, destination.can_repeat_weekly)) {
    throw new RpcError('forbidden', 'Choose a calendar that supports repeating events, or turn off repeat.', 403);
  }
  if (input.send_invitations && (collection.provider.kind === 'local' || destination.can_invite !== true)) {
    throw new RpcError('forbidden', 'This calendar cannot send guest invitations here. Reload calendars and choose a calendar that supports invitations.', 403);
  }
};

export const createOwnerCalendarEvent = async (
  deps: CalendarDispatcherDeps, store: CalendarEventCreationStore, raw: CalendarEventCreateRequest,
  beforeClaim?: (input: CalendarEventCreateRequest) => Promise<void>,
  readTask?: (id: string) => Task | null,
): Promise<CalendarEventCreateResult> => {
  const asked = readCreate(deps, raw);
  const { input, collection, local, recurrenceRule, binding } = asked;
  const hash = resourceReviewHash(input);
  const invitations = input.send_invitations ? { invitations_requested: true as const } : {};
  const task = input.task;
  const taskBlock = task ? { task_block: true as const } : {};
  const confirmedSeries = (source_id: string): CalendarEventSeriesCreated => ({
    slug: input.slug,
    series: { source_id, calendar_id: input.calendar_id, incarnation: input.expected_incarnation,
      creation_id: input.creation_id, start_at: input.start_at, is_all_day: input.is_all_day, ...(local ? { local: true as const } : {}) },
    ...invitations,
  });
  const priorResult = (): CalendarEventCreateResult | undefined => {
    const receipt = store.get(input.creation_id);
    if (!receipt) return undefined;
    if (receipt.input_hash !== hash) throw new RpcError('conflict', 'This save belongs to different event details. Open a new event form.', 409);
    if (!receipt.source_id) return unknown();
    // A completed request is a read, so it remains recoverable if write access
    // was revoked after the save. It must still refer to the same connection.
    if (deps.instances.getIncarnation?.('calendar', input.slug) !== input.expected_incarnation) changed();
    if (input.repeat) return confirmedSeries(receipt.source_id);
    const snapshot = getCalendarEvent(deps, { slug: input.slug, source_id: receipt.source_id });
    if (task) {
      const link = store.getTaskBlock(input.creation_id);
      if (!link || snapshot.record.record_id !== link.record_id || snapshot.record.received_at !== link.received_at
        || snapshot.event.calendar_id !== link.calendar_id) {
        throw new RpcError('resource_changed', 'The saved calendar block is no longer available. Reopen the task to see its scheduled time.', 409);
      }
    }
    return { slug: input.slug, snapshot, ...invitations, ...taskBlock };
  };
  const prior = priorResult();
  if (prior) return prior;
  await checkDestination(asked);
  if (beforeClaim) {
    await beforeClaim(input);
    binding();
  }
  if (task) {
    if (!readTask) throw new RpcError('not_configured', 'Task scheduling links are unavailable on this server.', 503);
    const current = readTask(task.id);
    if (!current || !canScheduleTask(current) || calendarTaskIdentityKey(calendarTaskIdentity(current)) !== calendarTaskIdentityKey(task)) {
      throw new RpcError('resource_changed', 'The task changed or can no longer be scheduled. Reopen it before saving a calendar block.', 409);
    }
  }
  const createInput = { slug: input.slug, calendar_id: input.calendar_id,
    event: { calendar_id: input.calendar_id, summary: input.summary, description: input.description, location: input.location,
      start_at: input.start_at, end_at: input.end_at, timezone: input.timezone, is_all_day: input.is_all_day, status: 'confirmed' as const,
      ...(recurrenceRule ? { recurrence_rule: recurrenceRule } : {}),
      ...(input.marked_private ? { marked_private: true as const } : {}),
      ...(input.alert_minutes !== undefined ? { reminders: calendarAlertReminders(input.alert_minutes) } : {}),
      ...(input.guests?.length ? { attendees: input.guests.map(guest => ({ ...guest, response_status: 'needs_action' as const })),
        send_invitations: true as const } : {}) },
    beforeSend: binding,
  };
  const now = (deps.now ?? Date.now)();
  if (local && input.repeat) {
    const series = await saveLocalSeries(store, collection, input, createInput.event, hash, now, binding);
    return series ? confirmedSeries(series) : priorResult()!;
  }
  if (!store.claim(input.creation_id, hash, now)) return priorResult()!;
  const guestsConfirmed = (attendees: CanonicalEvent['attendees'] = []): boolean =>
    (input.guests ?? []).every(guest => attendees.some(attendee => attendee.email.trim().toLowerCase() === guest.email));
  let source: string;
  try {
    if (recurrenceRule) {
      // The insert acknowledges the master. Sync reads the occurrences, so
      // mirroring the master as an event here would duplicate the first date.
      const { payload: { event } } = await createCalendarAtProvider(deps, createInput);
      if (!event.recurrence_rule || event.recurring_event_id || event.status !== 'confirmed'
        || event.start_at !== input.start_at || event.end_at !== input.end_at || event.is_all_day !== input.is_all_day
        || !guestsConfirmed(event.attendees)) return unknown();
      store.complete(input.creation_id, hash, event.source_id);
      return confirmedSeries(event.source_id);
    }
    const created = await handleCalendarCreate(deps, {
      ...createInput,
      ...(task ? { onStored: (db, row) => {
        const { event } = row;
        if (event.is_all_day || event.recurrence_rule || event.recurring_event_id || event.status === 'cancelled'
          || event.calendar_id !== input.calendar_id || event.start_at !== input.start_at || event.end_at !== input.end_at
          || !guestsConfirmed(event.attendees)) return unknown();
        store.completeTaskBlock(db, input.creation_id, hash, task, {
          slug: input.slug, incarnation: input.expected_incarnation, calendar_id: event.calendar_id,
          record_id: row.record_id, source_id: row.source_id, received_at: row.received_at,
        });
      } } : {}),
    });
    source = created.source_id;
    if (!task) {
      if (!guestsConfirmed(collection.table.get(source)?.event.attendees)) return unknown();
      store.complete(input.creation_id, hash, source);
    }
  } catch { return unknown(); }
  return { slug: input.slug, snapshot: getCalendarEvent(deps, { slug: input.slug, source_id: source }), ...invitations, ...taskBlock };
};

/** A repeating event asked for in Chat or by an AI app, on the connection's main calendar. */
export type RepeatingEventDraft = Pick<CalendarEventCreateRequest,
  'slug' | 'summary' | 'description' | 'location' | 'start_at' | 'end_at' | 'timezone' | 'is_all_day' | 'alert_minutes'> & { repeat: CalendarEventRepeat };
export interface OwnerRepeatingEvents {
  /** Refuses what `create` would, and writes nothing: asked before the owner is (D-329). */
  check(draft: RepeatingEventDraft): Promise<void>;
  /** The first date's own event id, where Recued keeps each date as an event; none where the calendar keeps one repeating event. */
  create(draft: RepeatingEventDraft): Promise<{ first_source_id?: string }>;
}
/** 2026-12-23 — a repeating event saved as the owner's New event form saves one: the same checks, receipt and series. */
export const ownerRepeatingEvents = (deps: CalendarDispatcherDeps, store: CalendarEventCreationStore): OwnerRepeatingEvents => {
  const request = async (draft: RepeatingEventDraft): Promise<CalendarEventCreateRequest> => {
    const calendar_id = await defaultCalendarFor(deps, { slug: draft.slug });
    return { ...draft, calendar_id, expected_incarnation: deps.instances.getIncarnation?.('calendar', draft.slug) ?? changed(), creation_id: randomUUID() };
  };
  return {
    check: async draft => {
      const asked = readCreate(deps, await request(draft));
      if (asked.local) localSeriesOf(asked.input);
      await checkDestination(asked);
    },
    create: async draft => {
      const made = await createOwnerCalendarEvent(deps, store, await request(draft));
      return 'series' in made && made.series.local ? { first_source_id: `${made.series.source_id}-1` } : {};
    },
  };
};
