import {
  AVAILABILITY_POLL_LIMITS, CALENDAR_EVENT_EDIT_LIMITS, DAY_MS, RpcError, normalizeCalendarEventGuests,
  type CalendarCollectionCaps, type CalendarEventPatch,
  type CalendarEventRef, type CalendarEventSnapshot, type CalendarEventUpdateRequest,
  type CalendarEventDeleteRequest, type CalendarEventDeleteResult,
  type CalendarEventDeletionCheckRequest, type CalendarEventDeletionState, type CanonicalEvent,
} from '@recued/contracts';
import type { CalendarDispatcherDeps } from './calendar-dispatcher.js';
import type { CalendarCollection } from './calendar-collection.js';
import { eventAlertsIn, type ProviderEventEditContext, type ProviderEventPayload, type ProviderOccurrenceTarget } from './provider.js';
import {
  checkCalendarEventDeletion, deleteCalendarEvent, getCalendarEvent, refOf, updateCalendarEvent,
  validateCalendarEventPatch,
} from './local-event-handler.js';
import { changesOnlyAlert, normalizeCalendarMutationPatch } from './mutation-patch.js';
import { callCalendarAdapter } from './errors.js';

const fields: Array<keyof CalendarEventPatch> = ['summary', 'description', 'location', 'start_at', 'end_at', 'marked_private', 'alert_minutes'];
/** Whether the event already says what the patch would write: a lost acknowledgement recovered as a read. The private
 *  marking and the one alert are read from the event as stored (`marked_private`, `reminders`).
 *  ⛔ Never from the snapshot the owner reviews (`CalendarEventDetails`): it carries no marking (and carried no alert), so read
 *  there "not private" and "no alert" always looked written, and taking a marking or an alert away was never sent to Google,
 *  Outlook or CalDAV (found live on Outlook, 2026-11-21, by D-407 slice 4a.2). ⛔ And a Google event with its calendar's default
 *  alert has none of its own: "no alert" there is a change (2026-12-24, it was never sent). */
const calendarPatchApplied = (kind: string, details: object, stored: Pick<CanonicalEvent, 'marked_private' | 'reminders'>, patch: CalendarEventPatch): boolean => {
  const event = details as Record<string, unknown>;
  return Object.entries(patch).every(([key, value]) => {
    if (key === 'marked_private') return (stored.marked_private === true) === value;
    if (key === 'alert_minutes') {
      const alerts = eventAlertsIn(kind, stored);
      return value === null ? alerts?.length === 0 : alerts?.length === 1 && alerts[0] === value;
    }
    return event[key] === value;
  });
};
/** Owner edits and invitation responses share one in-process event write fence. */
export const ownerCalendarWrites = new WeakMap<CalendarCollection, Set<string>>();
const changed = (): never => { throw new RpcError('resource_changed', 'This event or calendar changed. Your draft is kept. Check the saved event before continuing.', 409); };
/** A provider's refusal in the owner's words; any other error passes through. */
const ownerWriteError = (copy: Record<string, [string, number]>) => (error: unknown): never => {
  // Provider version conflicts use RESOURCE_CHANGED rather than CALENDAR_.
  if (error instanceof RpcError && error.code !== 'resource_conflict' && !error.message.startsWith('CALENDAR_')) throw error;
  const code = error instanceof RpcError ? error.code : 'upstream_error';
  const [message, status] = copy[code] ?? copy.upstream_error!;
  throw new RpcError(code, message, status);
};
const updateError = ownerWriteError({
  resource_conflict: ['This event changed in its calendar. Check the saved event before trying again.', 409],
  unauthorized: ['Reconnect this calendar, then check the saved event before trying again.', 401],
  forbidden: ['Your calendar no longer permits this change. Your draft is kept.', 403],
  not_found: ['This event is no longer available in its calendar. Your draft is kept.', 404],
  quota_exceeded: ['Your calendar is busy. Check the saved event before trying again.', 429],
  upstream_error: ['The calendar could not confirm the save. Check the saved event before trying again.', 502],
});
// The event surface adds the status check to each of these errors.
const deleteError = (occurrence = false) => ownerWriteError({
  resource_conflict: ['This event changed in its calendar.', 409],
  unauthorized: ['Reconnect this calendar.', 401],
  forbidden: [occurrence ? 'Google no longer allows cancelling this occurrence.' : 'Your calendar no longer allows deleting this event.', 403],
  not_found: ['Its calendar no longer has this event.', 404],
  quota_exceeded: ['Your calendar is busy.', 429],
  upstream_error: [occurrence ? 'Google could not confirm the cancellation.' : 'The calendar could not confirm the deletion.', 502],
});
const binding = (deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection, incarnation: string | null, version?: string) => {
  const row = collection.table.get(ref.source_id);
  if (!incarnation || deps.getCollection(ref.slug) !== collection || !row
    || deps.instances.getIncarnation?.('calendar', ref.slug) !== incarnation
    || version !== undefined && row.resource_version !== version) changed();
};
const writeReason = (deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection): string | undefined => {
  const instance = deps.instances.get('calendar', ref.slug);
  return !instance || instance.adapter_type !== collection.provider.kind || !collection.provider.readEventForEdit
    ? 'This connection cannot verify event editing.'
    : instance.auth_state !== 'healthy' ? 'Reconnect this calendar before editing.'
    : instance.config.native_write_enabled === false || (instance.caps as CalendarCollectionCaps).update_event !== 'yes'
      ? 'This calendar connection does not allow event updates.' : undefined;
};
/** D-336 (spec §58) — whether this connection may delete an event, as `writeReason` says for a
 *  change. */
const deleteReason = (deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection): string | undefined => {
  const instance = deps.instances.get('calendar', ref.slug);
  return !instance || instance.adapter_type !== collection.provider.kind || !collection.provider.readEventForEdit
    ? 'This connection cannot verify deleting an event.'
    : collection.stopped ? 'This calendar is unavailable. Check again when it is running.'
    : instance.auth_state !== 'healthy' ? 'Reconnect this calendar before deleting an event.'
    : instance.config.native_write_enabled === false || (instance.caps as CalendarCollectionCaps).delete_event !== 'yes'
      ? 'This calendar connection does not allow deleting events.' : undefined;
};
/** Only the organizer's delete calls a meeting off. A guest's would only take it off their own
 *  calendar, which Decline does and tells the organizer. With no guests there is no one else. */
const organizes = (collection: CalendarCollection, event: CanonicalEvent): boolean => {
  if (!event.attendees?.length) return true;
  const self = collection.provider.accountEmail?.trim().toLowerCase();
  return Boolean(self) && event.organizer?.email?.trim().toLowerCase() === self;
};
/** What a delete does, in the owner's words. Google tells guests when asked (`sendUpdates`),
 *  Outlook tells them itself, a CalDAV server as it is set up to. */
const deleteNotice = (kind: CalendarCollection['provider']['kind'], tellsGuests: boolean): string =>
  kind === 'gcal' ? `This deletes the event from your Google calendar${tellsGuests ? ' and emails its guests that it is cancelled' : ''}.`
  : kind === 'graph' ? `This deletes the event from your Outlook calendar.${tellsGuests ? ' Outlook sends its guests a cancellation.' : ''}`
  : `This deletes the event from your calendar server.${tellsGuests ? ' Your server decides whether its guests are told.' : ''}`;
const checkPayload = (ref: CalendarEventRef, calendar: string, payload: ProviderEventPayload) => {
  if (payload.event.source_id !== ref.source_id || payload.event.calendar_id !== calendar) {
    throw new RpcError('upstream_error', 'The calendar returned a different event. Your draft is kept.', 502);
  }
};
const googleOccurrenceParent = (collection: CalendarCollection, event: CanonicalEvent): string | undefined => {
  const parent = event.recurring_event_id;
  return collection.provider.kind === 'gcal' && typeof parent === 'string' && parent.trim() && parent !== event.source_id
    ? parent : undefined;
};
const occurrenceTarget = (input: CalendarEventDeletionCheckRequest): ProviderOccurrenceTarget | undefined => {
  const target = input?.occurrence;
  if (target === undefined) return undefined;
  if (!target || Array.isArray(target) || typeof target.calendar_id !== 'string' || !target.calendar_id.trim()
    || target.calendar_id.length > 4096 || typeof target.series_id !== 'string' || !target.series_id.trim()
    || target.series_id.length > 4096 || target.series_id === input.source_id) {
    throw new RpcError('invalid_args', 'Review a single Google Calendar occurrence.', 400);
  }
  return { calendar_id: target.calendar_id, series_id: target.series_id, source_id: input.source_id };
};
const notifyEditGuests = (context: ProviderEventEditContext, event: CanonicalEvent): boolean =>
  context.notify_attendees ?? Boolean(event.attendees?.length);

const availabilityPollGuests = (event: CanonicalEvent, emails: readonly string[]) => {
  const duration = event.end_at - event.start_at;
  if (duration <= 0 || duration > DAY_MS || duration % 60_000 !== 0) return undefined;
  try {
    const organizer = event.organizer?.email.trim().toLowerCase();
    const guests = normalizeCalendarEventGuests(emails.filter(email => email.trim().toLowerCase() !== organizer)
      .map(email => ({ email })));
    return guests.length && guests.length <= AVAILABILITY_POLL_LIMITS.max_guests ? guests : undefined;
  } catch { return undefined; }
};

export const calendarEventEditView = (deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection, context: ProviderEventEditContext): CalendarEventSnapshot => {
  const base = getCalendarEvent(deps, ref), { read_only_reason: _old, ...view } = base;
  const occurrence = googleOccurrenceParent(collection, context.payload.event);
  const recurringReadOnly = 'Edit recurring events in their connected calendar.';
  let allowed = fields.filter(key => context.editable_fields.includes(key));
  let validZone = true;
  try { new Intl.DateTimeFormat('en', { timeZone: base.event.timezone }); } catch { validZone = false; }
  if (!validZone && !base.event.is_all_day) allowed = allowed.filter(key => key !== 'start_at' && key !== 'end_at');
  const oversized = (['summary', 'description', 'location'] as const).some(key => allowed.includes(key)
    && Buffer.byteLength(collection.table.get(ref.source_id)!.event[key] ?? '', 'utf8') > CALENDAR_EVENT_EDIT_LIMITS[key]);
  const versionUsable = (collection.provider.kind === 'graph' ? /^(?:W\/)?"[^"\r\n]+"$/ : /^"[^"\r\n]+"$/).test(context.payload.etag ?? '');
  const reason = writeReason(deps, ref, collection) ?? context.read_only_reason
    ?? (base.event.status === 'cancelled' ? 'Cancelled events cannot be edited.' : undefined)
    ?? (base.event.is_recurring && !occurrence ? recurringReadOnly : undefined)
    ?? (!base.incarnation || !versionUsable ? 'This event has no verifiable provider version. Refresh its calendar before editing.' : undefined)
    ?? (oversized ? 'This event exceeds the editor’s text limit. Edit it in its connected calendar.' : undefined)
    ?? (!allowed.length ? 'This event does not allow these changes.' : undefined);
  const row = collection.table.get(ref.source_id)!.event;
  const occurrenceNotice = notifyEditGuests(context, row)
    ? 'Google will be asked to notify existing guests, unless only the alert changes.'
    : 'Guest notification request is off for this save.';
  const editNotice = occurrence ? occurrenceNotice : context.edit_notice;
  const notices = [editNotice, !validZone && !base.event.is_all_day ? 'Date editing is unavailable for this event’s time zone.' : undefined].filter(Boolean);
  const guests = Boolean(row.attendees?.length);
  const pollGuests = !reason && collection.provider.kind === 'gcal' && context.poll_guest_emails
    && !base.event.is_recurring && !row.is_all_day && organizes(collection, row)
    && allowed.includes('start_at') && allowed.includes('end_at') ? availabilityPollGuests(row, context.poll_guest_emails) : undefined;
  const canDelete = deleteReason(deps, ref, collection) === undefined && context.read_only_reason === undefined
    && base.event.status !== 'cancelled' && Boolean(base.incarnation) && versionUsable;
  const cancellable = canDelete && occurrence && context.can_cancel_occurrence === true
    && collection.provider.cancelOccurrence && collection.provider.readOccurrenceForCancellation;
  // Older clients only understand unscoped edits. The occurrence grant
  // identifies the instance even when permissions no longer allow a save.
  const unscopedReason = reason ?? (occurrence ? recurringReadOnly : undefined);
  return { ...view, editable: !unscopedReason, editable_fields: allowed, provider_verified: true,
    ...(pollGuests ? { availability_poll: { guests: pollGuests } } : {}),
    ...(occurrence ? { occurrence_edit: reason ? 'read_only' : 'allowed' } : {}),
    ...(cancellable ? { occurrence_cancel: { series_id: occurrence, notify_attendees: notifyEditGuests(context, row) } } : {}),
    ...(canDelete && !base.event.is_recurring && organizes(collection, row) ? { provider_delete: { notice: deleteNotice(collection.provider.kind,
      collection.provider.kind === 'gcal' ? context.notify_attendees ?? guests : guests) } } : {}),
    ...(unscopedReason ? { read_only_reason: unscopedReason } : {}), ...(notices.length ? { edit_notice: notices.join(' ') } : {}) };
};

export const readCalendarEventForEdit = async (deps: CalendarDispatcherDeps, ref: CalendarEventRef): Promise<{
  view: CalendarEventSnapshot; context?: ProviderEventEditContext;
  /** The calendar answered that it has no such event (spec §58). */
  missing?: true;
}> => {
  const before = getCalendarEvent(deps, ref), collection = deps.getCollection(ref.slug)!;
  if (collection.provider.kind === 'local') return { view: before };
  if (!collection.provider.readEventForEdit) return { view: before };
  let context: ProviderEventEditContext;
  try {
    context = await callCalendarAdapter(ref.slug, 'read-event', () => collection.provider.readEventForEdit!(before.event.calendar_id, ref.source_id));
  } catch (error) {
    binding(deps, ref, collection, before.incarnation, before.resource_version);
    const missing = error instanceof RpcError && error.code === 'not_found' && error.message.startsWith('CALENDAR_EVENT_NOT_FOUND');
    return { view: { ...before, editable: false, editable_fields: [],
      read_only_reason: 'Refresh this event from its connected calendar before editing.',
      refresh_error: 'The calendar could not be refreshed. Showing the last synced details.' },
    ...(missing ? { missing: true as const } : {}) };
  }
  binding(deps, ref, collection, before.incarnation, before.resource_version);
  checkPayload(ref, before.event.calendar_id, context.payload);
  await collection.applyVerifiedUpsert(context.payload, before.resource_version, () => {
    binding(deps, ref, collection, before.incarnation); return true;
  });
  binding(deps, ref, collection, before.incarnation);
  return { view: calendarEventEditView(deps, ref, collection, context), context };
};

/** Editing retains the event's calendar and identity. It never creates, deletes,
 * moves, changes guests, or replaces the provider's unedited rich fields. */
export const updateOwnerCalendarEvent = async (
  deps: CalendarDispatcherDeps, input: CalendarEventUpdateRequest,
  review?: { check(fresh: CalendarEventSnapshot): void; beforeSend(): void },
): Promise<CalendarEventSnapshot> => {
  const before = getCalendarEvent(deps, input), collection = deps.getCollection(input.slug)!;
  if (input.scope !== undefined && (input.scope !== 'occurrence' || collection.provider.kind !== 'gcal')) {
    throw new RpcError('invalid_args', 'This calendar does not support the selected edit scope.', 400);
  }
  if (collection.provider.kind === 'local') return updateCalendarEvent(deps, input);
  if (typeof input.expected_version !== 'string' || !input.expected_version
    || typeof input.expected_incarnation !== 'string' || !input.expected_incarnation) {
    throw new RpcError('invalid_args', 'The event’s current version and connection are required.', 400);
  }
  binding(deps, input, collection, input.expected_incarnation);
  const patch = validateCalendarEventPatch(before, input.patch);
  if (patch.alert_minutes === 'usual') throw new RpcError('invalid_args', 'Choose this event’s own alert, or None. Its calendar sends it.', 400);
  const denied = writeReason(deps, input, collection);
  if (denied) throw new RpcError('forbidden', denied, 403);
  let pending = ownerCalendarWrites.get(collection);
  if (!pending) { pending = new Set(); ownerCalendarWrites.set(collection, pending); }
  if (pending.has(input.source_id)) throw new RpcError('conflict', 'An event update is already in progress. Check the saved event before trying again.', 409);
  pending.add(input.source_id);
  try {
    const fresh = await readCalendarEventForEdit(deps, input);
    binding(deps, input, collection, input.expected_incarnation);
    if (!fresh.context || !fresh.view.provider_verified) throw new RpcError('upstream_error', fresh.view.refresh_error ?? 'The event could not be verified.', 502);
    const row = collection.table.get(input.source_id)!;
    const occurrence = googleOccurrenceParent(collection, fresh.context.payload.event);
    if (input.scope === 'occurrence' && !occurrence) changed();
    if (occurrence && input.scope !== 'occurrence') {
      throw new RpcError('invalid_args', 'Open Edit this occurrence to review the scope of these changes.', 400);
    }
    review?.check(fresh.view);
    // Recover a lost acknowledgement as a read, without notifying guests again.
    if (calendarPatchApplied(collection.provider.kind, fresh.view.event, row.event, patch)) return fresh.view;
    if (before.resource_version !== input.expected_version || fresh.view.resource_version !== input.expected_version) changed();
    if (!fresh.view.editable && fresh.view.occurrence_edit !== 'allowed') throw new RpcError('forbidden', fresh.view.read_only_reason!, 403);
    if (Object.keys(patch).some(key => !fresh.view.editable_fields?.includes(key as keyof CalendarEventPatch))) {
      throw new RpcError('forbidden', 'One of these fields must be edited in the connected calendar. Your draft is kept.', 403);
    }
    validateCalendarEventPatch(fresh.view, patch);
    const beforeSend = () => {
      binding(deps, input, collection, input.expected_incarnation, fresh.view.resource_version);
      const reason = writeReason(deps, input, collection);
      if (reason) throw new RpcError('forbidden', reason, 403);
    };
    const beforeProviderSend = () => { beforeSend(); review?.beforeSend(); };
    beforeProviderSend();
    const received = await callCalendarAdapter(input.slug, 'calendar-update', () => collection.provider.updateEvent({
      calendar_id: before.event.calendar_id, source_id: input.source_id,
      expected_etag: fresh.context!.payload.etag, before_send: beforeProviderSend,
      notify_attendees: !changesOnlyAlert(patch) && notifyEditGuests(fresh.context!, row.event),
      patch: normalizeCalendarMutationPatch(patch, row.event), scope: 'this_instance',
    })).catch(updateError);
    // An event PATCH response has no hosting-calendar display name. Keep the
    // name verified by the calendar listing immediately before this write.
    const payload = received.event.calendar_name === undefined && fresh.view.event.calendar_name !== undefined
      ? { ...received, event: { ...received.event, calendar_name: fresh.view.event.calendar_name } } : received;
    beforeSend(); checkPayload(input, before.event.calendar_id, payload);
    if (occurrence && googleOccurrenceParent(collection, payload.event) !== occurrence) {
      throw new RpcError('upstream_error', 'The calendar could not confirm the saved occurrence. Check the saved event.', 502);
    }
    await collection.applyVerifiedUpsert(payload, fresh.view.resource_version, () => {
      binding(deps, input, collection, input.expected_incarnation); return true;
    });
    binding(deps, input, collection, input.expected_incarnation);
    return calendarEventEditView(deps, input, collection, { ...fresh.context, payload });
  } finally { pending.delete(input.source_id); }
};

/** D-336 (spec §58) — the owner deletes a single event from its connected calendar, the way an
 *  edit is saved: read fresh from the calendar, the version the owner reviewed sent as `If-Match`,
 *  and the connection rechecked at the provider handoff. A local calendar's event goes the local
 *  way. ⛔ Data → Calendar's Delete was local-only: nothing in it could delete a Google, Outlook
 *  or CalDAV event. */
export const deleteOwnerCalendarEvent = async (deps: CalendarDispatcherDeps, input: CalendarEventDeleteRequest): Promise<CalendarEventDeleteResult> => {
  const occurrence = occurrenceTarget(input);
  const ensureRunning = () => {
    if (occurrence && deps.isPaused?.()) throw new RpcError('server_paused', 'Resume the server before cancelling this occurrence.', 409);
  };
  ensureRunning();
  const collection = deps.getCollection(input?.slug);
  if (!collection || collection.provider.kind === 'local') return deleteCalendarEvent(deps, input);
  const before = getCalendarEvent(deps, input);
  if (typeof input.expected_version !== 'string' || !input.expected_version
    || typeof input.expected_incarnation !== 'string' || !input.expected_incarnation) {
    throw new RpcError('invalid_args', 'The event’s current version and connection are required.', 400);
  }
  binding(deps, input, collection, input.expected_incarnation);
  const denied = deleteReason(deps, input, collection);
  if (denied) throw new RpcError('forbidden', denied, 403);
  let pending = ownerCalendarWrites.get(collection);
  if (!pending) { pending = new Set(); ownerCalendarWrites.set(collection, pending); }
  if (pending.has(input.source_id)) throw new RpcError('conflict', 'A change to this event is already in progress.', 409);
  pending.add(input.source_id);
  try {
    const fresh = await readCalendarEventForEdit(deps, input);
    binding(deps, input, collection, input.expected_incarnation);
    if (!fresh.context || !fresh.view.provider_verified) throw new RpcError('upstream_error', fresh.view.refresh_error ?? 'The event could not be verified.', 502);
    if (before.resource_version !== input.expected_version || fresh.view.resource_version !== input.expected_version) {
      throw new RpcError('resource_changed', 'This event changed since you reviewed it.', 409);
    }
    const grant = fresh.view.occurrence_cancel;
    if (occurrence && (fresh.view.event.calendar_id !== occurrence.calendar_id
      || googleOccurrenceParent(collection, fresh.context.payload.event) !== occurrence.series_id)) changed();
    if (occurrence ? !grant : !fresh.view.provider_delete) {
      throw new RpcError('forbidden', occurrence ? 'Google does not allow cancelling this occurrence from this connection.'
        : 'This event cannot be deleted here. Delete it in its connected calendar.', 403);
    }
    const beforeSend = () => {
      ensureRunning();
      binding(deps, input, collection, input.expected_incarnation, fresh.view.resource_version);
      const reason = deleteReason(deps, input, collection);
      if (reason) throw new RpcError('forbidden', reason, 403);
    };
    beforeSend();
    if (occurrence) {
      await callCalendarAdapter(input.slug, 'cancel-occurrence', () => collection.provider.cancelOccurrence!({
        ...occurrence, expected_etag: fresh.context!.payload.etag!, before_send: beforeSend, notify_attendees: grant!.notify_attendees,
      })).catch(deleteError(true));
    } else {
      const tellsGuests = fresh.context.notify_attendees ?? Boolean(collection.table.get(input.source_id)!.event.attendees?.length);
      await callCalendarAdapter(input.slug, 'calendar-delete', () => collection.provider.deleteEvent({
        calendar_id: before.event.calendar_id, source_id: input.source_id, scope: 'this_instance',
        expected_etag: fresh.context!.payload.etag, before_send: beforeSend,
        ...(tellsGuests ? { notify_attendees: true } : {}),
      })).catch(deleteError());
    }
    // The calendar has deleted it. A sync may already have dropped the row; a replaced calendar
    // holds another event under this id.
    if (deps.getCollection(input.slug) !== collection
      || deps.instances.getIncarnation?.('calendar', input.slug) !== input.expected_incarnation) {
      throw new RpcError('resource_changed', 'This calendar was removed or replaced.', 409);
    }
    if (!occurrence || collection.table.get(input.source_id)) collection.applyVerifiedDelete(input.source_id, fresh.view.resource_version);
    return { slug: input.slug, source_id: input.source_id, incarnation: input.expected_incarnation, deleted: true };
  } finally { pending.delete(input.source_id); }
};

/** D-336 (spec §58) — a read, never a retry of the delete: is the event still in its connected
 *  calendar? Only the calendar proves it gone: it answers it has no such event, or, on Google,
 *  which keeps a deleted event to read back, that the event is cancelled. A row a sync already
 *  dropped was proven so by that sync. A calendar that cannot be read proves nothing. */
export const checkOwnerCalendarEventDeletion = async (
  deps: CalendarDispatcherDeps, input: CalendarEventDeletionCheckRequest,
): Promise<CalendarEventDeletionState> => {
  const occurrence = occurrenceTarget(input);
  const collection = deps.getCollection(input?.slug);
  if (!collection || collection.provider.kind === 'local') return checkCalendarEventDeletion(deps, input);
  const ref = refOf(input);
  if (typeof input.expected_incarnation !== 'string' || !input.expected_incarnation) {
    throw new RpcError('invalid_args', 'The calendar identity is required.', 400);
  }
  if (deps.instances.getIncarnation?.('calendar', ref.slug) !== input.expected_incarnation) {
    throw new RpcError('resource_changed', 'This calendar was removed or replaced. Reopen it before deleting an event.', 409);
  }
  if (collection.stopped) throw new RpcError('unavailable', 'This calendar is unavailable. Check again when it is running.', 503);
  const gone: CalendarEventDeletionState = { ...ref, incarnation: input.expected_incarnation, snapshot: null };
  if (occurrence) {
    if (collection.provider.kind !== 'gcal' || deps.instances.get('calendar', ref.slug)?.adapter_type !== 'gcal'
      || !collection.provider.readOccurrenceForCancellation) {
      throw new RpcError('forbidden', 'This connection cannot verify the Google Calendar occurrence.', 403);
    }
    const row = collection.table.get(ref.source_id);
    if (row && (row.event.calendar_id !== occurrence.calendar_id
      || googleOccurrenceParent(collection, row.event) !== occurrence.series_id)) changed();
    const stillCurrent = () => {
      if (deps.getCollection(ref.slug) !== collection || deps.instances.getIncarnation?.('calendar', ref.slug) !== input.expected_incarnation
        || collection.stopped) changed();
      return true;
    };
    // Retention can remove the mirror row while the occurrence still exists.
    const context = await callCalendarAdapter(ref.slug, 'read-occurrence', () => collection.provider.readOccurrenceForCancellation!(occurrence))
      .catch(() => { throw new RpcError('upstream_error', 'Google could not verify the occurrence. Check again before retrying.', 502); });
    stillCurrent();
    if (!context) {
      const current = collection.table.get(ref.source_id);
      if (current) {
        if (current.resource_version !== row?.resource_version) changed();
        collection.applyVerifiedDelete(ref.source_id, current.resource_version);
      }
      return gone;
    }
    checkPayload(ref, occurrence.calendar_id, context.payload);
    if (googleOccurrenceParent(collection, context.payload.event) !== occurrence.series_id) changed();
    await collection.applyVerifiedUpsert(context.payload, row?.resource_version ?? null, stillCurrent);
    binding(deps, ref, collection, input.expected_incarnation);
    return { ...gone, snapshot: calendarEventEditView(deps, ref, collection, context) };
  }
  if (!collection.table.get(ref.source_id)) return gone;
  const fresh = await readCalendarEventForEdit(deps, ref);
  if (fresh.missing || collection.provider.kind === 'gcal' && fresh.context?.payload.event.status === 'cancelled') {
    collection.applyVerifiedDelete(ref.source_id);
    return gone;
  }
  if (!fresh.context) throw new RpcError('upstream_error', fresh.view.refresh_error ?? 'The calendar could not confirm the event.', 502);
  return { ...ref, incarnation: input.expected_incarnation, snapshot: fresh.view };
};
