/** Paired-owner RSVP: the mirror alone is never proof of a sendable invitation. */
import {
  CALENDAR_TIME_PROPOSAL_NOTE_MAX, RpcError, collectionSourceFreshnessOf, localDayAsDateOnly,
  type CalendarCollectionCaps, type CalendarEventRef, type CalendarEventSnapshot,
  type CalendarEventRespondRequest, type CalendarEventRespondResult, type CalendarEventTimeProposal, type CanonicalEvent,
  type CalendarNeedsReplyRequest, type CalendarNeedsReplyResult,
} from '@recued/contracts';
import type { CalendarDispatcherDeps } from './calendar-dispatcher.js';
import type { CalendarCollection } from './calendar-collection.js';
import type { ProviderEventPayload } from './provider.js';
import { getCalendarEvent } from './local-event-handler.js';
import { callCalendarAdapter } from './errors.js';
import { calendarEventEditView, ownerCalendarWrites, readCalendarEventForEdit } from './remote-event-handler.js';

const changed = (): never => { throw new RpcError('resource_changed', 'The invitation changed. Refresh its details before responding.', 409); };
const ownInvitation = (collection: CalendarCollection, event: CanonicalEvent) => {
  const email = collection.provider.accountEmail?.trim().toLowerCase();
  const organizer = event.organizer;
  if (!email || !organizer?.email || organizer.email.toLowerCase() === email) return undefined;
  const attendees = event.attendees?.filter(a => a.email.toLowerCase() === email) ?? [];
  return attendees.length === 1 ? { organizer, self: attendees[0]! } : undefined;
};

const INVITATION_PAGE_SIZE = 50;

/** A local listing. Provider checks belong to the event opened by the owner. */
export const listCalendarNeedsReply = (deps: CalendarDispatcherDeps, input: CalendarNeedsReplyRequest): CalendarNeedsReplyResult => {
  const zone = input?.time_zone, after = input?.after;
  if (typeof zone !== 'string' || !zone || zone.length > 100
    || after !== undefined && (!after || !Number.isSafeInteger(after.start_at) || Math.abs(after.start_at) > 8.64e15
      || typeof after.record_id !== 'string' || !after.record_id || after.record_id.length > 120)) {
    throw new RpcError('bad_input', 'Choose a valid invitation page and time zone.', 400);
  }
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); }
  catch { throw new RpcError('bad_input', 'Choose a valid time zone.', 400); }
  const now = (deps.now ?? Date.now)();
  const query = { now, today: localDayAsDateOnly(now, zone), ...(after ? { after } : {}) };
  const items: CalendarNeedsReplyResult['items'] = [];
  const sources: CalendarNeedsReplyResult['sources'] = [];
  for (const instance of deps.instances.list('calendar')) {
    if (instance.adapter_type !== 'gcal' && instance.adapter_type !== 'graph') continue;
    const { slug } = instance;
    const collection = deps.getCollection(slug);
    if (!collection || collection.provider.kind !== instance.adapter_type || !collection.provider.accountEmail?.trim()) {
      sources.push({ slug, state: 'unavailable' });
      continue;
    }
    const stale = instance.auth_state !== 'healthy' || collectionSourceFreshnessOf(collection.health, now).stale;
    sources.push({ slug, state: stale ? 'stale' : 'current' });
    const stopAt = items.length + INVITATION_PAGE_SIZE + 1;
    for (const { record_id, event } of collection.table.invitationCandidates(query)) {
      const invitation = ownInvitation(collection, event);
      if (invitation?.self.response_status !== 'needs_action') continue;
      items.push({ slug, record_id, title: event.summary, calendar_name: event.calendar_name || slug,
        organizer: invitation.organizer, is_all_day: event.is_all_day, start_at: event.start_at, end_at: event.end_at });
      if (items.length === stopAt) break;
    }
  }
  items.sort((a, b) => a.start_at - b.start_at || (a.record_id < b.record_id ? -1 : Number(a.record_id > b.record_id)));
  if (items.length <= INVITATION_PAGE_SIZE) return { items, sources };
  const page = items.slice(0, INVITATION_PAGE_SIZE);
  const { record_id, start_at } = page[page.length - 1]!;
  return { items: page, sources, next: { record_id, start_at } };
};
const unavailable = (deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection): string | undefined => {
  const instance = deps.instances.get('calendar', ref.slug);
  if (!instance || instance.adapter_type !== collection.provider.kind
    || !['gcal', 'graph'].includes(collection.provider.kind) || !collection.provider.readInvitation) {
    return 'This calendar has no verified way to notify the organizer from Recued.';
  }
  if (instance.auth_state !== 'healthy') return 'Reconnect this calendar before responding.';
  if (instance.config.native_write_enabled === false || (instance.caps as CalendarCollectionCaps).rsvp !== 'yes') {
    return 'This calendar does not allow invitation responses.';
  }
  return undefined;
};
const checkBinding = (
  deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection,
  incarnation: string | null, version?: string,
) => {
  if (!incarnation || deps.getCollection(ref.slug) !== collection
    || deps.instances.getIncarnation?.('calendar', ref.slug) !== incarnation
    || (version !== undefined && collection.table.get(ref.source_id)?.resource_version !== version)) changed();
};
const mirror = async (
  deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection,
  payload: ProviderEventPayload, incarnation: string | null, version: string,
): Promise<void> => {
  checkBinding(deps, ref, collection, incarnation, version);
  const name = collection.table.get(ref.source_id)?.event.calendar_name;
  const named = payload.event.calendar_name === undefined && name !== undefined
    ? { ...payload, event: { ...payload.event, calendar_name: name } } : payload;
  await collection.applyVerifiedUpsert(named, version, () => {
    checkBinding(deps, ref, collection, incarnation);
    return true;
  });
  checkBinding(deps, ref, collection, incarnation);
};
const checkPayload = (ref: CalendarEventRef, calendar_id: string, payload: ProviderEventPayload) => {
  if (payload.event.source_id !== ref.source_id || payload.event.calendar_id !== calendar_id) {
    throw new RpcError('upstream_error', 'The calendar returned a different invitation.', 502);
  }
};
/** What a fresh read of the invitation in its calendar proved. */
interface InvitationSupport {
  /** A response reaches the organizer. */
  notify: boolean;
  /** A decline can go without one (`decline_without_reply`). */
  quiet: boolean;
  propose: boolean;
}
const UNPROVEN: InvitationSupport = { notify: false, quiet: false, propose: false };
const supportOf = (context: { notification_supported?: boolean; decline_without_reply?: boolean; time_proposal_supported?: true } | undefined): InvitationSupport =>
  ({ notify: context?.notification_supported === true, quiet: context?.decline_without_reply === true,
    propose: context?.time_proposal_supported === true });
const NOT_NOTIFIABLE = 'Organizer notification could not be verified for this invitation.';
const invitationView = (
  deps: CalendarDispatcherDeps, ref: CalendarEventRef, collection: CalendarCollection,
  support: InvitationSupport,
  view: CalendarEventSnapshot = getCalendarEvent(deps, ref),
): CalendarEventSnapshot => {
  const row = collection.table.get(ref.source_id)!;
  const invitation = ownInvitation(collection, row.event);
  if (!invitation) return view;
  const { organizer, self } = invitation;
  // What stops any change to the invitation, a decline without a reply too.
  const blocked = unavailable(deps, ref, collection)
    ?? (row.event.status === 'cancelled' ? 'This invitation was cancelled.' : undefined);
  const stale = !view.incarnation ? 'Refresh this calendar before responding.' : undefined;
  const reason = blocked ?? (!support.notify ? NOT_NOTIFIABLE : undefined) ?? stale;
  // Outlook declines without a reply when asked (`sendResponse: false`) and
  // still takes the invitation off the calendar. Google does it only for an
  // invitation from outside Google, its private copy (`decline_without_reply`).
  // CalDAV has no quiet path.
  const quiet = blocked === undefined && stale === undefined
    && (collection.provider.kind === 'graph' ? support.notify : collection.provider.kind === 'gcal' && support.quiet);
  const scope = row.event.recurring_event_id ? 'occurrence' : row.event.recurrence_rule ? 'series' : 'event';
  const canPropose = reason === undefined && scope === 'event' && !row.event.is_all_day
    && row.event.end_at > (deps.now ?? Date.now)() && row.event.end_at > row.event.start_at
    && collection.provider.kind === 'graph' && Boolean(collection.provider.proposeEventTime) && support.propose;
  return { ...view, invitation: {
    organizer, attendee_email: self.email, response: self.response_status,
    scope,
    can_respond: reason === undefined, ...(reason ? { unavailable_reason: reason } : {}),
    ...(quiet ? { can_decline_without_reply: true as const } : {}),
    ...(canPropose ? { can_propose_time: true as const } : {}),
  } };
};

/** D-188 — what a paused server says on an event it shows from its last sync. */
export const CALENDAR_EVENT_PAUSED = {
  refresh: 'The server is paused. Showing the last synced details.',
  edit: 'The server is paused. Resume it to change this event.',
  respond: 'The server is paused. Resume it to respond.',
} as const;

export const getOwnerCalendarEvent = async (deps: CalendarDispatcherDeps, ref: CalendarEventRef): Promise<CalendarEventSnapshot> => {
  const before = getCalendarEvent(deps, ref);
  const collection = deps.getCollection(ref.slug)!;
  if (collection.provider.kind === 'local') return before;
  // D-188 — the emergency stop: nothing reaches the calendar. The owner still sees the event as
  // last synced, read-only, the shape a calendar that cannot be reached already gives.
  if (deps.isPaused?.() === true) {
    const view = invitationView(deps, ref, collection, UNPROVEN, { ...before, editable: false, editable_fields: [],
      read_only_reason: CALENDAR_EVENT_PAUSED.edit, refresh_error: CALENDAR_EVENT_PAUSED.refresh });
    return view.invitation
      ? { ...view, invitation: { ...view.invitation, can_respond: false, unavailable_reason: CALENDAR_EVENT_PAUSED.respond } }
      : view;
  }
  if (collection.provider.readEventForEdit) {
    const result = await readCalendarEventForEdit(deps, ref);
    return invitationView(deps, ref, collection, supportOf(result.context), result.view);
  }
  if (unavailable(deps, ref, collection)) return invitationView(deps, ref, collection, UNPROVEN);
  let context: Awaited<ReturnType<NonNullable<typeof collection.provider.readInvitation>>>;
  try {
    context = await callCalendarAdapter(ref.slug, 'read-invitation', () =>
      collection.provider.readInvitation!(before.event.calendar_id, ref.source_id));
  } catch (error) {
    // A failed remote read must neither hide the mirror nor certify its RSVP.
    checkBinding(deps, ref, collection, before.incarnation, before.resource_version);
    const message = error instanceof RpcError && error.code === 'not_found'
      ? 'This event is unavailable in its connected calendar. Showing the last synced details.'
      : 'The calendar could not be refreshed. Showing the last synced details.';
    return { ...invitationView(deps, ref, collection, UNPROVEN), refresh_error: message };
  }
  checkBinding(deps, ref, collection, before.incarnation, before.resource_version);
  checkPayload(ref, before.event.calendar_id, context.payload);
  await mirror(deps, ref, collection, context.payload, before.incarnation, before.resource_version);
  checkBinding(deps, ref, collection, before.incarnation);
  return { ...invitationView(deps, ref, collection, supportOf(context)), provider_verified: true };
};

const MAX_PROPOSAL_END_AT = Date.parse('9999-12-31T23:59:59.999Z');
const checkProposal = (proposal: CalendarEventTimeProposal, now: number): void => {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)
    || !Number.isSafeInteger(proposal.start_at) || !Number.isSafeInteger(proposal.end_at)
    || proposal.start_at <= now || proposal.end_at <= proposal.start_at || proposal.end_at > MAX_PROPOSAL_END_AT
    || proposal.note !== undefined && (typeof proposal.note !== 'string' || proposal.note.length > CALENDAR_TIME_PROPOSAL_NOTE_MAX)) {
    throw new RpcError('invalid_args', `Choose a future time and a note of up to ${CALENDAR_TIME_PROPOSAL_NOTE_MAX.toLocaleString('en-US')} characters.`, 400);
  }
};

export const respondToCalendarEvent = async (
  deps: CalendarDispatcherDeps, input: CalendarEventRespondRequest,
): Promise<CalendarEventRespondResult> => {
  if (!input || !['accepted', 'tentative', 'declined', 'propose_time'].includes(input.response)
    || typeof input.expected_version !== 'string' || !input.expected_version
    || typeof input.expected_incarnation !== 'string' || !input.expected_incarnation) {
    throw new RpcError('invalid_args', 'An invitation response and its current version are required.', 400);
  }
  if (input.send_reply !== undefined && (input.send_reply !== false || input.response !== 'declined')) {
    throw new RpcError('invalid_args', 'Only a decline can be sent without a reply.', 400);
  }
  const now = deps.now ?? Date.now;
  if (input.response === 'propose_time') checkProposal(input.proposal, now());
  else if (input.proposal !== undefined) throw new RpcError('invalid_args', 'Use Propose a new time to send an alternate time.', 400);
  const before = getCalendarEvent(deps, input);
  const collection = deps.getCollection(input.slug)!;
  checkBinding(deps, input, collection, input.expected_incarnation, input.expected_version);
  const reason = unavailable(deps, input, collection);
  if (reason) throw new RpcError('forbidden', reason, 403);
  let pending = ownerCalendarWrites.get(collection);
  if (!pending) { pending = new Set(); ownerCalendarWrites.set(collection, pending); }
  if (pending.has(input.source_id)) throw new RpcError('conflict', 'An event change is already in progress. Check the saved event before trying again.', 409);
  pending.add(input.source_id);
  try {
    const context = await callCalendarAdapter(input.slug, 'read-invitation', async () => collection.provider.readEventForEdit
      ? collection.provider.readEventForEdit(before.event.calendar_id, input.source_id)
      : collection.provider.readInvitation!(before.event.calendar_id, input.source_id));
    checkBinding(deps, input, collection, input.expected_incarnation, input.expected_version);
    checkPayload(input, before.event.calendar_id, context.payload);
    await mirror(deps, input, collection, context.payload, input.expected_incarnation, input.expected_version);
    const editContext = 'editable_fields' in context ? context : undefined;
    const view = invitationView(deps, input, collection, supportOf(context),
      editContext ? calendarEventEditView(deps, input, collection, editContext) : undefined);
    const invitation = view.invitation;
    if (!invitation) throw new RpcError('forbidden', 'The connected account is not an invited attendee.', 403);
    // A decline without a reply needs no word to reach the organizer, so only
    // what stops every change refuses it.
    if (input.send_reply === false ? invitation.can_decline_without_reply !== true : !invitation.can_respond) {
      throw new RpcError('forbidden', input.send_reply === false && (invitation.can_respond || invitation.unavailable_reason === NOT_NOTIFIABLE)
        ? 'This invitation cannot be declined without telling the organizer. Decline it, or remove it in its calendar.'
        : invitation.unavailable_reason ?? 'This invitation cannot be answered from Recued.', 403);
    }
    // A lost reply followed by another request must not send the same RSVP twice.
    if (input.response !== 'propose_time' && invitation.response === input.response) {
      return { removed: false, snapshot: { ...view, provider_verified: true } };
    }
    if (view.resource_version !== input.expected_version) changed();
    const beforeSend = () => {
      checkBinding(deps, input, collection, input.expected_incarnation, view.resource_version);
      const denied = unavailable(deps, input, collection);
      if (denied) throw new RpcError('forbidden', denied, 403);
    };
    beforeSend();
    if (input.response === 'propose_time') {
      if (!invitation.can_propose_time || !collection.provider.proposeEventTime || !context.payload.etag) {
        throw new RpcError('forbidden', 'This invitation does not allow a new time proposal.', 403);
      }
      const proposal = input.proposal;
      const { start_at, end_at, calendar_id } = view.event;
      if (proposal.start_at === start_at || proposal.end_at - proposal.start_at !== end_at - start_at) {
        throw new RpcError('invalid_args', 'Choose a different time with the invitation’s original duration.', 400);
      }
      await callCalendarAdapter(input.slug, 'propose-time', () => collection.provider.proposeEventTime!({
        calendar_id, source_id: input.source_id, expected_etag: context.payload.etag!,
        proposal: { start_at: proposal.start_at, end_at: proposal.end_at,
          ...(proposal.note?.trim() ? { note: proposal.note.trim() } : {}) },
        before_send: () => {
          beforeSend();
          checkProposal(proposal, now());
          if (end_at <= now()) changed();
        },
      }));
      checkBinding(deps, input, collection, input.expected_incarnation);
      // Outlook's acceptance of the proposal and the later calendar read are
      // separate. A refresh failure must leave the confirmed handoff visible.
      const refreshed = await getOwnerCalendarEvent(deps, input).catch(() => null);
      checkBinding(deps, input, collection, input.expected_incarnation);
      const snapshot = refreshed ?? invitationView(deps, input, collection, UNPROVEN, {
        ...view, provider_verified: undefined, refresh_error: 'Refresh the invitation to check its current response.',
      });
      return { removed: false, snapshot, proposal_submitted: true };
    }
    const result = await callCalendarAdapter(input.slug, 'calendar-rsvp', () => collection.provider.rsvpEvent({
      calendar_id: view.event.calendar_id, source_id: input.source_id, response: input.response,
      self_email: invitation.attendee_email, before_send: beforeSend,
      ...(input.send_reply === false ? { send_reply: false as const } : {}),
      ...(context.payload.etag ? { expected_etag: context.payload.etag } : {}),
    }));
    checkBinding(deps, input, collection, input.expected_incarnation);
    if ('removed' in result) {
      if (input.response !== 'declined' || result.source_id !== input.source_id) throw new RpcError('upstream_error', 'The calendar response could not be confirmed.', 502);
      collection.applyVerifiedDelete(input.source_id, view.resource_version);
      return { removed: true, source_id: input.source_id, response: 'declined' };
    }
    checkPayload(input, view.event.calendar_id, result);
    await mirror(deps, input, collection, result, input.expected_incarnation, view.resource_version);
    checkBinding(deps, input, collection, input.expected_incarnation);
    const saved = invitationView(deps, input, collection, supportOf(context),
      editContext ? calendarEventEditView(deps, input, collection, { ...editContext, payload: result }) : undefined);
    if (saved.invitation?.response !== input.response) throw new RpcError('upstream_error', 'The calendar has not confirmed your response. Check its status before sending again.', 502);
    return { removed: false, snapshot: { ...saved, provider_verified: true } };
  } finally { pending.delete(input.source_id); }
};
