import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalendarAdapterError, type CalendarEventUpdateRequest, type CalendarEventCreateRequest } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createCalendarCollection, type CalendarCollection } from '../calendar-collection.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../local-provider.js';
import type { CalendarProvider, ProviderEventEditContext, ProviderEventPayload } from '../provider.js';
import { getOwnerCalendarEvent } from '../invitation-handler.js';
import { checkOwnerCalendarEventDeletion, deleteOwnerCalendarEvent, updateOwnerCalendarEvent } from '../remote-event-handler.js';
import { createOwnerCalendarEvent, listCalendarEventDestinations, ownerRepeatingEvents } from '../event-create-handler.js';
import { createCalendarEventCreationStore } from '../../../storage/calendar-event-creations.js';
import { createPreapprovalCodec } from '../../../storage/preapproval-codec.js';
import { createReceptionAvailabilityPolls } from '../../../reception-availability-poll.js';
import { checkAvailabilityPollCalendar, createAvailabilityPollRescheduleCalendar } from '../availability-poll-calendar.js';
import { createCalendarReminderReader } from '../../../reminders/calendar-event-reminders.js';
import { createReminderDelivery } from '../../../reminders/reminder-delivery.js';
import { makeReminderHandlers } from '../../../reminders/reminder-rpc-handler.js';
import { wireReminderDispatchers } from '../../../composition/bin/wire-reminders.js';
import { createReminderStore } from '../../../storage/reminder-store.js';
import { ownerCalendarWriter } from '../../../situations/occasion-calendar-sync.js';

const NOW = Date.parse('2026-10-30T16:00:00Z');
const ref = { slug: 'work', source_id: 'event-1' };
let db: Database.Database, dir: string, collection: CalendarCollection, provider: CalendarProvider;
let instances: ReturnType<typeof createInstanceStore>, remote: ProviderEventPayload;
let context: Omit<ProviderEventEditContext, 'payload'>;
/** The calendar has deleted the event: it answers a read with "not found". */
let removed = false;
const deps = () => ({ instances, getCollection: (slug: string) => slug === 'work' ? collection : undefined });
const request = async (patch: CalendarEventUpdateRequest['patch'] = { summary: 'Customer review' }): Promise<CalendarEventUpdateRequest> => {
  const view = await getOwnerCalendarEvent(deps(), ref);
  return { ...ref, expected_version: view.resource_version, expected_incarnation: view.incarnation!, patch };
};
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'calendar-remote-edit-')); db = new Database(':memory:');
  instances = createInstanceStore({ db });
  instances.upsert({ platform: 'calendar', slug: 'work', adapter_type: 'gcal', config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: NOW });
  remote = { etag: '"e1"', description_bytes: 6, event: { source_id: 'event-1', ical_uid: 'meeting@example.com', calendar_id: 'team', calendar_name: 'Team',
    summary: 'Planning', description: 'Agenda', location: 'Room 2', start_at: NOW, end_at: NOW + 3_600_000,
    timezone: 'America/Los_Angeles', is_all_day: false, status: 'confirmed', created_at: NOW - 1, updated_at: NOW,
    organizer: { email: 'me@example.com' }, attendees: [{ email: 'guest@example.com', response_status: 'accepted' }],
    conference_url: 'https://meeting.example.com/original', reminders: [{ method: 'popup', minutes: 15 }] } };
  context = { editable_fields: ['summary', 'description', 'location', 'start_at', 'end_at'], edit_notice: 'Changes are saved to Team.' };
  removed = false;
  provider = { ...createLocalCalendarProvider({ slug: 'work', now: () => NOW, readEvent: () => null }), kind: 'gcal', accountEmail: 'me@example.com',
    readEventForEdit: vi.fn(async () => {
      if (removed) throw new CalendarAdapterError('event_not_found', 'Gone');
      return { ...context, payload: structuredClone(remote) };
    }),
    deleteEvent: vi.fn(async input => {
      input.before_send?.();
      if (input.expected_etag !== remote.etag) throw new CalendarAdapterError('version_conflict', 'Changed');
      removed = true;
    }),
    updateEvent: vi.fn(async input => {
      input.before_send?.();
      if (input.expected_etag !== remote.etag) throw new CalendarAdapterError('version_conflict', 'Changed');
      remote = { ...remote, etag: '"e2"', event: { ...remote.event, ...input.patch, updated_at: NOW + 1 } };
      return structuredClone(remote);
    }),
  };
  collection = createCalendarCollection({ db, slug: 'work', provider, bus: createWarehouseEventBus(), blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: 1024 * 1024, reservePct: 10, surface: 'collection:calendar:work' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1024 * 1024, expansion_past_days: 30, expansion_future_days: 90 }) });
  await collection.applyVerifiedUpsert(remote);
});
afterEach(async () => { await collection?.close(); db?.close(); rmSync(dir, { recursive: true, force: true }); });

const HOUR = 3_600_000;
const owner = { instance_id: 'owner', client_kind: 'webclient' } as never;
const setRemoteTime = (start_at: number) => {
  remote = { ...remote, etag: `"${start_at}"`, event: { ...remote.event, start_at, end_at: start_at + HOUR } };
};
const calendarReminderFixture = async () => {
  let current = NOW;
  const now = () => current;
  const calendar = createCalendarReminderReader({ instances, listLive: () => [collection] });
  const rpc = () => makeReminderHandlers({ dispatchers: wireReminderDispatchers({ db, calendar, now }) })!.handlers;
  const sends: string[] = [];
  const delivery = () => createReminderDelivery({
    store: createReminderStore(db), calendar, now, isQuiet: () => false,
    send: async message => { sends.push(message.ui_link_url); return { delivered_to: ['ui'] }; },
  });
  setRemoteTime(NOW + 2 * HOUR);
  await collection.applyVerifiedUpsert(remote);
  const event = (await getOwnerCalendarEvent(deps(), ref)).reminder_event!;
  const input = { event, lead_minutes: 60, text: 'Review the proposal', creation_id: 'event-reminder' };
  return { rpc, sends, delivery, input, advance: (at: number) => { current = at; } };
};

it('keeps one reminder as an exact remote event moves before and after its initial reminder time', async () => {
  const f = await calendarReminderFixture();
  const rpc = f.rpc();
  await expect(rpc['reminder.create_for_event'](f.input, { instance_id: 'bridge', client_kind: 'bridge' } as never))
    .rejects.toMatchObject({ code: 'unauthorized' });
  await expect(rpc['reminder.create_for_event']({ ...f.input, event: { ...f.input.event, incarnation: 'replaced' } }, owner))
    .rejects.toMatchObject({ code: 'bad_request' });
  const { reminder } = await rpc['reminder.create_for_event'](f.input, owner);
  expect(reminder).toMatchObject({ at: NOW + HOUR, event_anchor: { ...f.input.event, lead_minutes: 60 } });
  const id = reminder.reminder_id;
  // The calendar moves before its next sync. Delivery must refresh the exact
  // event before the old time can ring.
  setRemoteTime(NOW + 4 * HOUR);
  f.advance(NOW + HOUR);
  expect((await f.delivery().tick()).delivered).toBe(0);
  expect(f.sends).toEqual([]);
  expect((await f.rpc()['reminder.create_for_event'](f.input, owner)).reminder)
    .toMatchObject({ reminder_id: id, at: NOW + 3 * HOUR });
  await expect(rpc['reminder.update']({ reminder_id: id, at: NOW + 2 * HOUR }, owner))
    .rejects.toMatchObject({ code: 'bad_request' });
  const edited = await rpc['reminder.update']({ reminder_id: id, lead_minutes: 30 }, owner);
  expect(edited.reminder).toMatchObject({ reminder_id: id, at: NOW + 3.5 * HOUR, event_anchor: { lead_minutes: 30 } });

  // An earlier synced start must be found before the former due time, even
  // by a newly composed timer.
  setRemoteTime(NOW + 2.5 * HOUR);
  await collection.applyVerifiedUpsert(remote);
  f.advance(NOW + 2 * HOUR);
  expect((await f.delivery().tick()).delivered).toBe(1);
  expect((await f.delivery().tick()).delivered).toBe(0);
  expect(f.sends).toEqual([`#data/reminder/${id}`]);
  expect((await f.rpc()['reminder.get']({ reminder_id: id }, owner)).reminder)
    .toMatchObject({ reminder_id: id, at: NOW + 2 * HOUR, state: 'delivered' });
});

it('holds an unverified event at delivery and retires the reminder only after confirmed removal', async () => {
  const f = await calendarReminderFixture();
  const { reminder } = await f.rpc()['reminder.create_for_event'](f.input, owner);
  const reminder_id = reminder.reminder_id;
  vi.mocked(provider.readEventForEdit!).mockRejectedValueOnce(new CalendarAdapterError('io_error', 'Unavailable'));
  f.advance(NOW + HOUR);
  await f.delivery().tick();
  const held = await f.rpc()['reminder.list']({ page: { state: 'pending' } }, owner);
  expect(held.reminders).toEqual([expect.objectContaining({ reminder_id, state: 'pending', event_issue: 'unconfirmed' })]);
  expect(f.sends).toEqual([]);

  removed = true;
  // An ordinary sync may already have removed the mirror when the provider
  // confirms that the event was deleted.
  collection.applyVerifiedDelete(ref.source_id);
  f.advance(NOW + HOUR + 60_000);
  await f.delivery().tick();
  expect((await f.rpc()['reminder.get']({ reminder_id }, owner)).reminder)
    .toMatchObject({ state: 'cancelled', event_issue: 'event_cancelled' });
  expect((await f.rpc()['reminder.create_for_event'](f.input, owner)).reminder)
    .toMatchObject({ reminder_id, state: 'cancelled' });
  expect(f.sends).toEqual([]);
});

it('writes only supported fields to the original calendar and preserves event, guest and conference identity', async () => {
  const create = vi.spyOn(provider, 'createEvent'), remove = vi.spyOn(provider, 'deleteEvent');
  const original = structuredClone(remote.event), input = await request({ summary: 'Customer review', end_at: NOW + 5_400_000 });
  const saved = await updateOwnerCalendarEvent(deps(), input);
  expect(saved).toMatchObject({ editable: true, provider_verified: true, event: { source_id: 'event-1', calendar_id: 'team', summary: 'Customer review', end_at: input.patch.end_at } });
  expect(provider.updateEvent).toHaveBeenCalledWith(expect.objectContaining({ calendar_id: 'team', source_id: 'event-1', expected_etag: '"e1"', notify_attendees: true,
    patch: { summary: 'Customer review', end_at: NOW + 5_400_000, timezone: original.timezone, is_all_day: false } }));
  expect(collection.table.get('event-1')?.event).toMatchObject({ ical_uid: original.ical_uid, organizer: original.organizer,
    attendees: original.attendees, conference_url: original.conference_url, reminders: original.reminders });
  expect(create).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

it('sends an alert changed alone with no mail to the guests, and "no alert" to an event on its calendar’s default', async () => {
  context.editable_fields = [...context.editable_fields!, 'alert_minutes'];
  const { reminders: _default, ...event } = remote.event;
  remote = { ...remote, event };
  await collection.applyVerifiedUpsert(remote);
  const none = await request({ alert_minutes: null });
  expect((await updateOwnerCalendarEvent(deps(), none)).event.alerts).toEqual([]);
  expect(provider.updateEvent).toHaveBeenLastCalledWith(expect.objectContaining({ patch: { reminders: [] }, notify_attendees: false }));
  // Said again, as after a lost answer, it is read and not sent.
  expect((await updateOwnerCalendarEvent(deps(), none)).event.alerts).toEqual([]);
  expect(provider.updateEvent).toHaveBeenCalledTimes(1);
  await updateOwnerCalendarEvent(deps(), await request({ alert_minutes: 30, location: 'Room 4' }));
  expect(provider.updateEvent).toHaveBeenLastCalledWith(expect.objectContaining({ patch: { reminders: [{ method: 'popup', minutes: 30 }], location: 'Room 4' }, notify_attendees: true }));
  // Recued's usual alert is not this calendar's to keep.
  await expect(updateOwnerCalendarEvent(deps(), await request({ alert_minutes: 'usual' }))).rejects.toMatchObject({ code: 'invalid_args' });
  expect(provider.updateEvent).toHaveBeenCalledTimes(2);
});

it('is told that an occasion with no alert of its own has none, or its default would come as well', async () => {
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team' }]);
  const write = vi.spyOn(provider, 'createEvent').mockImplementation(async (_calendar, event, beforeSend) => { beforeSend?.(); return invitationPayload(event); });
  const writer = ownerCalendarWriter({ calendar: deps(), creations: createCalendarEventCreationStore(db) });
  expect(writer.noAlert('work')).toBeNull();
  await writer.create({ slug: 'work', calendar_id: 'team', name: 'Team' }, '1f0e0d0c-0b0a-4908-8706-050403020100', { summary: 'Lunch', description: '', location: '',
    start_at: NOW, end_at: NOW + HOUR, timezone: 'UTC', is_all_day: false, marked_private: false, alert_minutes: null });
  expect(write.mock.calls[0]?.[1]).toMatchObject({ summary: 'Lunch', reminders: [] });
  context.editable_fields = [...context.editable_fields!, 'alert_minutes'];
  await writer.update('work', 'event-1', { alert_minutes: null });
  expect(provider.updateEvent).toHaveBeenLastCalledWith(expect.objectContaining({ patch: { reminders: [] } }));
});

it('takes no alert on Outlook for none, which is how Outlook says it', async () => {
  Object.assign(provider, { kind: 'graph' });
  instances.upsert({ platform: 'calendar', slug: 'work', adapter_type: 'graph', config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: NOW });
  context.editable_fields = [...context.editable_fields!, 'alert_minutes'];
  const { reminders: _none, ...event } = remote.event;
  remote = { ...remote, event };
  await collection.applyVerifiedUpsert(remote);
  expect((await getOwnerCalendarEvent(deps(), ref)).event.alerts).toEqual([]);
  await updateOwnerCalendarEvent(deps(), await request({ alert_minutes: null }));
  expect(provider.updateEvent).not.toHaveBeenCalled();
});

it('moves only the reviewed Google occurrence and reads back the series and neighboring week unchanged', async () => {
  const parent = { slug: 'work', source_id: 'series-1' };
  const nextWeek = { slug: 'work', source_id: 'series-1_20261106T160000Z' };
  const week = 7 * 86_400_000;
  const master: ProviderEventPayload = { ...remote, etag: '"master"', event: {
    ...remote.event, source_id: parent.source_id, recurrence_rule: 'RRULE:FREQ=WEEKLY',
  } };
  remote = { ...remote, event: { ...remote.event, recurring_event_id: parent.source_id } };
  const neighbor: ProviderEventPayload = { ...remote, etag: '"next"', event: {
    ...remote.event, source_id: nextWeek.source_id, start_at: NOW + week, end_at: NOW + week + 3_600_000,
  } };
  const others = new Map([[parent.source_id, master], [nextWeek.source_id, neighbor]]);
  vi.mocked(provider.readEventForEdit!).mockImplementation(async (_calendar, id) => ({
    ...context, payload: structuredClone(others.get(id) ?? remote),
  }));
  for (const value of [remote, master, neighbor]) await collection.applyVerifiedUpsert(value);
  const start_at = NOW + 86_400_000, end_at = start_at + 3_600_000;
  const view = await getOwnerCalendarEvent(deps(), ref);
  expect(view).toMatchObject({ editable: false, occurrence_edit: 'allowed', provider_verified: true,
    edit_notice: 'Google will be asked to notify existing guests, unless only the alert changes.' });
  const input = await request({ start_at, end_at });
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'invalid_args' });
  expect(provider.updateEvent).not.toHaveBeenCalled();
  const scoped = { ...input, scope: 'occurrence' as const };
  const saved = await updateOwnerCalendarEvent(deps(), scoped);
  expect(saved).toMatchObject({ occurrence_edit: 'allowed', event: { ...view.event, start_at, end_at, updated_at: NOW + 1 } });
  expect(provider.updateEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    calendar_id: 'team', source_id: ref.source_id, expected_etag: '"e1"', scope: 'this_instance', notify_attendees: true,
    patch: { start_at, end_at, timezone: 'America/Los_Angeles', is_all_day: false },
  }));
  const reloaded = await getOwnerCalendarEvent(deps(), ref);
  expect(reloaded.event).toMatchObject({ source_id: ref.source_id, start_at, end_at, is_recurring: true });
  expect((await getOwnerCalendarEvent(deps(), nextWeek)).event).toMatchObject({
    start_at: neighbor.event.start_at, end_at: neighbor.event.end_at,
  });
  expect((await getOwnerCalendarEvent(deps(), parent)).editable).toBe(false);
  expect(collection.table.get(parent.source_id)?.event).toEqual(master.event);
  expect((await updateOwnerCalendarEvent(deps(), scoped)).event.start_at).toBe(start_at);
  expect(provider.updateEvent).toHaveBeenCalledTimes(1);
});

it('requires current permission and instance identity for a scoped edit', async () => {
  remote.event.recurring_event_id = 'series-1';
  context.notify_attendees = false;
  const scoped = { ...await request(), scope: 'occurrence' as const };
  expect((await getOwnerCalendarEvent(deps(), ref)).edit_notice).toBe('Guest notification request is off for this save.');
  context.read_only_reason = 'The organizer has not allowed changes to this event.';
  expect(await getOwnerCalendarEvent(deps(), ref)).toMatchObject({ editable: false, occurrence_edit: 'read_only' });
  await expect(updateOwnerCalendarEvent(deps(), scoped)).rejects.toMatchObject({ code: 'forbidden' });
  delete context.read_only_reason;
  delete remote.event.recurring_event_id;
  remote.event.recurrence_rule = 'RRULE:FREQ=WEEKLY';
  remote.etag = '"master-2"';
  const master = await getOwnerCalendarEvent(deps(), ref);
  expect(master.occurrence_edit).toBeUndefined();
  await expect(updateOwnerCalendarEvent(deps(), { ...scoped, expected_version: master.resource_version }))
    .rejects.toMatchObject({ code: 'resource_changed' });
  expect(provider.updateEvent).not.toHaveBeenCalled();
});

it('D-407 — takes a private marking and an alert away: neither is read as already written', async () => {
  // The snapshot the owner reviews carries neither field; read there, both looked done and nothing was sent (live, Outlook).
  remote = { ...remote, event: { ...remote.event, marked_private: true } }; await collection.applyVerifiedUpsert(remote);
  context = { ...context, editable_fields: [...context.editable_fields, 'marked_private', 'alert_minutes'] };
  await updateOwnerCalendarEvent(deps(), await request({ marked_private: false, alert_minutes: null }));
  expect(provider.updateEvent).toHaveBeenCalledWith(expect.objectContaining({ patch: expect.objectContaining({ marked_private: false, reminders: [] }) }));
  expect(collection.table.get('event-1')?.event.marked_private).not.toBe(true);
  expect(collection.table.get('event-1')?.event.reminders ?? []).toEqual([]);
  // Once written, the same edit is what the calendar already says: recovered as a read, not sent again.
  vi.mocked(provider.updateEvent).mockClear();
  await updateOwnerCalendarEvent(deps(), await request({ marked_private: false, alert_minutes: null }));
  expect(provider.updateEvent).not.toHaveBeenCalled();
});

it('refuses calendar switching and fields the live provider cannot preserve', async () => {
  const input = await request();
  for (const patch of [{ calendar_id: 'local' }, { slug: 'local' }, { attendees: [] }, { is_all_day: true }, { recurrence_rule: 'FREQ=DAILY' }]) {
    await expect(updateOwnerCalendarEvent(deps(), { ...input, patch: { ...input.patch, ...patch } })).rejects.toMatchObject({ code: 'invalid_args' });
  }
  context.editable_fields = ['summary', 'location', 'start_at', 'end_at'];
  await expect(updateOwnerCalendarEvent(deps(), { ...input, patch: { description: 'Flattened notes' } })).rejects.toMatchObject({ code: 'forbidden' });
  expect(provider.updateEvent).not.toHaveBeenCalled(); expect(remote.event.calendar_id).toBe('team');
});

it('uses current connection and event permissions rather than a previous writable view', async () => {
  const input = await request();
  context.read_only_reason = 'The organizer has locked this event.'; context.editable_fields = [];
  expect((await getOwnerCalendarEvent(deps(), ref)).editable).toBe(false);
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  delete context.read_only_reason; context.editable_fields = ['summary'];
  instances.updateCaps('calendar', 'work', { ...LOCAL_CALENDAR_CAPS, update_event: 'no' });
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  instances.updateCaps('calendar', 'work', LOCAL_CALENDAR_CAPS); instances.updateAuthState('calendar', 'work', { auth_state: 'expired' });
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(provider.updateEvent).not.toHaveBeenCalled();
});

it('refreshes a provider change into the mirror and rejects the stale draft without overwriting it', async () => {
  const input = await request(); remote.event.summary = 'Changed elsewhere'; remote.etag = '"new"';
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get('event-1')?.event.summary).toBe('Changed elsewhere');
  expect(provider.updateEvent).not.toHaveBeenCalled();
});

it('returns plain owner copy when the provider rejects a version changed after the fresh read', async () => {
  const input = await request();
  vi.mocked(provider.updateEvent).mockImplementationOnce(async args => {
    args.before_send?.();
    remote = { ...remote, etag: '"new"', event: { ...remote.event, summary: 'Changed elsewhere' } };
    throw new CalendarAdapterError('version_conflict', 'HTTP 412 Precondition Failed: provider version mismatch');
  });
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({
    code: 'resource_conflict', status: 409,
    message: 'This event changed in its calendar. Check the saved event before trying again.',
  });
  expect(provider.updateEvent).toHaveBeenCalledTimes(1);
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Planning');
  expect((await getOwnerCalendarEvent(deps(), ref)).event.summary).toBe('Changed elsewhere');
});

it('recovers a lost remote acknowledgement as a read without resending the update', async () => {
  const input = await request();
  const update = provider.updateEvent;
  vi.mocked(provider.updateEvent).mockImplementationOnce(async args => {
    // This edit renames it; a patch's `marked_private: false` is a field to clear, never an event's own value.
    const { marked_private: _marking, ...patch } = args.patch;
    args.before_send?.(); remote = { ...remote, etag: '"e2"', event: { ...remote.event, ...patch, updated_at: NOW + 1 } };
    throw new CalendarAdapterError('io_error', 'Acknowledgement lost');
  });
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'upstream_error' });
  expect(collection.table.get('event-1')?.event.summary).toBe('Planning');
  const checked = await getOwnerCalendarEvent(deps(), ref);
  expect(checked).toMatchObject({ provider_verified: true, event: { summary: 'Customer review', calendar_id: 'team' } });
  const recovered = await updateOwnerCalendarEvent(deps(), input);
  expect(recovered.event.summary).toBe('Customer review'); expect(update).toHaveBeenCalledTimes(1);
});

it('blocks concurrent edits and rechecks permission at the provider handoff', async () => {
  const input = await request();
  let sent = false;
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  vi.mocked(provider.updateEvent).mockImplementationOnce(async args => {
    entered(); await new Promise<void>(resolve => { release = resolve; }); args.before_send!(); sent = true; return remote;
  });
  const saving = updateOwnerCalendarEvent(deps(), input); await started;
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'conflict' });
  instances.updateCaps('calendar', 'work', { ...LOCAL_CALENDAR_CAPS, update_event: 'no' }); release();
  await expect(saving).rejects.toMatchObject({ code: 'forbidden' });
  expect(sent).toBe(false);
  expect(collection.table.get('event-1')?.event.summary).toBe('Planning'); expect(provider.updateEvent).toHaveBeenCalledTimes(1);
});

it('fences a replacement connection and rejects cached confirmation after a provider read fails', async () => {
  const input = await request();
  vi.mocked(provider.readEventForEdit!).mockRejectedValueOnce(new CalendarAdapterError('io_error', 'Offline'));
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'upstream_error' });
  const prior = instances.get('calendar', 'work')!; instances.delete('calendar', 'work'); instances.upsert(prior);
  await expect(updateOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(provider.updateEvent).not.toHaveBeenCalled();
});

const meeting = (): CalendarEventCreateRequest => ({ slug: 'work', calendar_id: 'team',
  expected_incarnation: instances.getIncarnation!('calendar', 'work')!,
  creation_id: '7865c879-d028-4093-bbd3-107986e7841d', summary: 'New meeting', description: 'Agenda', location: 'Room 2',
  start_at: NOW, end_at: NOW + 3_600_000, timezone: 'America/Los_Angeles', is_all_day: false,
  guests: [{ email: 'Ada@Example.com', display_name: 'Ada' }, { email: 'ada@example.com' }], send_invitations: true });
const invitationPayload = (event: Parameters<CalendarProvider['createEvent']>[1]): ProviderEventPayload => ({
  event: { ...remote.event, source_id: 'created-meeting', ical_uid: 'created-meeting@example.com',
    summary: event.summary, description: event.description, location: event.location,
    start_at: event.start_at, end_at: event.end_at, timezone: event.timezone, is_all_day: event.is_all_day,
    attendees: event.attendees }, description_bytes: Buffer.byteLength(event.description ?? ''),
});

it('creates only the reviewed guests once and recovers a completed invitation without sending again', async () => {
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const }]);
  let release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  const write = vi.spyOn(provider, 'createEvent').mockImplementation(async (_calendar, event, beforeSend) => {
    await held; beforeSend?.(); return invitationPayload(event);
  });
  const input = meeting(), store = createCalendarEventCreationStore(db);
  expect((await listCalendarEventDestinations(deps())).destinations[0]?.can_invite).toBe(true);
  const first = createOwnerCalendarEvent(deps(), store, input);
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  release(); const saved = await first;
  expect(write.mock.calls[0]?.[1]).toMatchObject({ send_invitations: true,
    attendees: [{ email: 'ada@example.com', display_name: 'Ada', response_status: 'needs_action' }] });
  expect(saved.invitations_requested).toBe(true);
  expect('snapshot' in saved && saved.snapshot.event.attendees).toEqual([{ email: 'ada@example.com', display_name: 'Ada', response_status: 'needs_action' }]);
  provider.listWritableCalendars = vi.fn(async () => []);
  expect(await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), input)).toEqual(saved);
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, guests: [{ email: 'different@example.com' }] }))
    .rejects.toMatchObject({ code: 'conflict' });
  expect(write).toHaveBeenCalledTimes(1);
});

it('claims a verified weekly series once and recovers the acknowledgment independently of synced occurrences', async () => {
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const }]);
  const store = createCalendarEventCreationStore(db);
  const input = { ...meeting(), repeat: { frequency: 'weekly' as const, until_date: '2026-11-06' } };
  const write = vi.spyOn(provider, 'createEvent').mockImplementation(async (_calendar, event, beforeSend) => {
    beforeSend?.();
    const confirmed = invitationPayload(event);
    confirmed.event.recurrence_rule = event.recurrence_rule;
    return confirmed;
  });
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(store.get(input.creation_id)).toBeUndefined();
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const, can_repeat_weekly: true as const }]);
  expect((await listCalendarEventDestinations(deps())).destinations[0]).toMatchObject({ can_repeat_weekly: true, can_repeat_monthly: true });
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, repeat: { ...input.repeat, until_date: '2026-10-29' } }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  expect(write).not.toHaveBeenCalled();

  const saved = await createOwnerCalendarEvent(deps(), store, input);
  expect(saved).toEqual({ slug: 'work', invitations_requested: true,
    series: { source_id: 'created-meeting', calendar_id: 'team', incarnation: input.expected_incarnation,
      creation_id: input.creation_id, start_at: NOW, is_all_day: false },
  });
  expect(write.mock.calls[0]?.[1]).toMatchObject({
    recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20261107T075959Z', send_invitations: true,
  });
  expect(collection.table.get('created-meeting')).toBeNull();
  provider.listWritableCalendars = vi.fn(async () => []);
  expect(await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), input)).toEqual(saved);
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, repeat: { frequency: 'weekly' } }))
    .rejects.toMatchObject({ code: 'conflict' });
  expect(write).toHaveBeenCalledTimes(1);
});

it('puts a weekly event asked for in Chat on the main Google calendar, as one event on its weekdays', async () => {
  const main = { calendar_id: 'team', name: 'Team', is_default: true as const };
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'other', name: 'Other' }, main]);
  const write = vi.spyOn(provider, 'createEvent').mockImplementation(async (_calendar, event, beforeSend) => {
    beforeSend?.();
    const confirmed = invitationPayload(event);
    confirmed.event.recurrence_rule = event.recurrence_rule;
    return confirmed;
  });
  const owner = ownerRepeatingEvents(deps(), createCalendarEventCreationStore(db));
  // Friday 30 October 2026, 09:00 in Los Angeles.
  const draft = { slug: 'work', summary: 'Stand-up', description: '', location: '', start_at: NOW, end_at: NOW + HOUR / 4, timezone: 'America/Los_Angeles',
    is_all_day: false, repeat: { frequency: 'weekly' as const, days: ['mon', 'fri'] as const, every_weeks: 2 } };
  await expect(owner.check(draft)).rejects.toMatchObject({ code: 'forbidden' });
  provider.listWritableCalendars = vi.fn(async () => [{ ...main, can_repeat_weekly: true as const }]);
  await expect(owner.check({ ...draft, repeat: { ...draft.repeat, days: ['mon'] } })).rejects.toMatchObject({ code: 'invalid_args' });
  await owner.check(draft);
  expect(write).not.toHaveBeenCalled();

  // It has no end: Google keeps one, and Recued has no event of its own to name until the next sync.
  expect(await owner.create(draft)).toEqual({});
  expect(write.mock.calls).toEqual([['team', expect.objectContaining({ summary: 'Stand-up', start_at: NOW,
    recurrence_rule: 'RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=MO,FR' }), expect.anything()]]);

  // Every quarter on the last Friday, which 30 October is.
  expect(await owner.create({ ...draft, summary: 'Quarter review', repeat: { frequency: 'monthly', on: [{ nth: -1, weekday: 'fri' }], every_months: 3 } })).toEqual({});
  expect(write.mock.calls[1]).toEqual(['team', expect.objectContaining({ summary: 'Quarter review', start_at: NOW,
    recurrence_rule: 'RRULE:FREQ=MONTHLY;INTERVAL=3;BYDAY=-1FR' }), expect.anything()]);
  await expect(owner.check({ ...draft, repeat: { frequency: 'monthly', on: [{ day: 15 }] } })).rejects.toMatchObject({ code: 'invalid_args' });
});

it('checks a poll time against Calendar and records only the reviewed invitation save', async () => {
  const clock = () => NOW - 60_000;
  const calendarDeps = { ...deps(), now: clock };
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const }]);
  const write = vi.spyOn(provider, 'createEvent').mockImplementation(async (_calendar, event, beforeSend) => {
    beforeSend?.();
    return invitationPayload(event);
  });
  const creations = createCalendarEventCreationStore(db);
  const polls = createReceptionAvailabilityPolls({
    db, creations, now: clock, shareBaseUrl: () => 'https://poll.example.test',
    getPepper: () => Buffer.alloc(32, 7), codec: createPreapprovalCodec(() => Buffer.alloc(32, 3)),
  });
  const row = await polls.create({
    request_id: 'a072c253-35a0-4070-a15b-64fa7e78fdd0',
    title: 'Review together', timezone: 'America/Los_Angeles',
    times: [
      { start_at: NOW, end_at: NOW + 30 * 60_000 },
      { start_at: NOW + 3_600_000, end_at: NOW + 90 * 60_000 },
    ],
    guests: [{ email: 'ada@example.com' }, { email: 'sam@example.com' }],
  });
  const input = meeting();
  const pick = { poll_id: row.poll_id, expected_revision: row.revision, time_index: 0,
    calendar: { slug: input.slug, calendar_id: input.calendar_id, incarnation: input.expected_incarnation } };
  const check = (event: Parameters<typeof checkAvailabilityPollCalendar>[1]) => checkAvailabilityPollCalendar(calendarDeps, event);
  await expect(polls.choose(pick, check)).rejects.toMatchObject({ code: 'unavailable' });
  instances.markBackfillComplete('calendar', 'work');
  vi.spyOn(collection, 'health').mockReturnValue({ ...collection.health(), last_indexed_at: clock(), state: 'idle' });
  await expect(polls.choose(pick, check)).rejects.toMatchObject({ code: 'conflict' });
  expect((await polls.get(row.poll_id)).status).toBe('open');
  const selected = await polls.choose({ ...pick, time_index: 1 }, check);
  expect(write).not.toHaveBeenCalled();
  expect(creations.get(row.poll_id)).toBeUndefined();
  const request = { ...input, ...selected.time, summary: 'Reviewed title', creation_id: row.poll_id, guests: selected.guests };
  await expect(createOwnerCalendarEvent(calendarDeps, creations, { ...request, guests: [{ email: 'other@example.com' }] }, polls.checkCalendarSave))
    .rejects.toMatchObject({ code: 'invalid_args' });
  expect(write).not.toHaveBeenCalled();
  const result = await createOwnerCalendarEvent(calendarDeps, creations, request, polls.checkCalendarSave);
  expect(await createOwnerCalendarEvent(calendarDeps, creations, request, polls.checkCalendarSave)).toEqual(result);
  expect(write).toHaveBeenCalledTimes(1);
  expect(result.invitations_requested).toBe(true);
  if (!('snapshot' in result)) throw new Error('A poll schedules one event.');
  expect(await polls.get(row.poll_id)).toMatchObject({ chosen: { event: { status: 'created', source_id: result.snapshot.event.source_id } } });
});

it('reschedules the original poll meeting once, with a fresh review of the meeting and guests', async () => {
  const clock = () => NOW - 60_000;
  const calendarDeps = { ...deps(), now: clock };
  context.poll_guest_emails = ['guest@example.com'];
  context.notify_attendees = true;
  instances.markBackfillComplete('calendar', 'work');
  vi.spyOn(collection, 'health').mockReturnValue({ ...collection.health(), last_indexed_at: clock(), state: 'idle' });
  const calendar = createAvailabilityPollRescheduleCalendar(calendarDeps);
  const creations = createCalendarEventCreationStore(db);
  const openPolls = () => createReceptionAvailabilityPolls({
    db, creations, now: clock, shareBaseUrl: () => 'https://poll.example.test',
    getPepper: () => Buffer.alloc(32, 7), codec: createPreapprovalCodec(() => Buffer.alloc(32, 3)),
  });
  const polls = openPolls();
  const snapshot = await getOwnerCalendarEvent(calendarDeps, ref);
  const target = { slug: ref.slug, calendar_id: snapshot.event.calendar_id, incarnation: snapshot.incarnation! };
  const time = { start_at: NOW + HOUR / 2, end_at: NOW + 3 * HOUR / 2 };
  const times = [time, { start_at: NOW + 2 * HOUR, end_at: NOW + 3 * HOUR }];
  const input = {
    request_id: 'a072c253-35a0-4070-a15b-64fa7e78fdd0', title: snapshot.event.summary,
    timezone: snapshot.event.timezone, times, guests: snapshot.availability_poll!.guests,
    reschedule: { calendar: target, source_id: ref.source_id, expected_version: snapshot.resource_version },
  };
  await expect(polls.create({ ...input, guests: [{ email: 'other@example.com' }] }, calendar))
    .rejects.toMatchObject({ code: 'resource_changed' });
  const poll = await polls.create(input, calendar);
  const pick = { poll_id: poll.poll_id, expected_revision: poll.revision, time_index: 0, calendar: target };
  const check = (event: Parameters<typeof checkAvailabilityPollCalendar>[1]) => checkAvailabilityPollCalendar(calendarDeps, event);
  await collection.applyVerifiedUpsert({ ...remote, event: { ...remote.event, ...time,
    source_id: 'conflict', ical_uid: 'conflict@example.com', summary: 'Other meeting' } });
  await expect(polls.choose(pick, check, calendar)).rejects.toMatchObject({ code: 'conflict' });
  expect((await polls.get(poll.poll_id)).status).toBe('open');
  collection.applyVerifiedDelete('conflict');
  const chosen = await polls.choose(pick, check, calendar);
  expect(chosen.reschedule).toMatchObject({
    summary: 'Planning', guests: [{ email: 'guest@example.com' }],
    current: { start_at: NOW, end_at: NOW + HOUR },
  });
  const create = vi.spyOn(provider, 'createEvent');
  await expect(polls.checkCalendarSave({
    ...meeting(), ...time, creation_id: poll.poll_id, guests: input.guests,
  })).rejects.toMatchObject({ code: 'invalid_args' });
  expect(provider.updateEvent).not.toHaveBeenCalled();

  // A fresh Google read at save discovers a changed meeting and guest list.
  remote = { ...remote, etag: '"changed"', event: { ...remote.event, summary: 'Planning with Sam',
    attendees: [{ email: 'sam@example.com', response_status: 'needs_action' }] } };
  context.poll_guest_emails = ['sam@example.com'];
  const save = { poll_id: poll.poll_id, expected_version: chosen.reschedule!.expected_version };
  await expect(polls.reschedule(save, calendar)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(provider.updateEvent).not.toHaveBeenCalled();
  const next = (await polls.reopenDraft(save.poll_id, calendar)).reschedule!;
  expect(next).toMatchObject({ summary: 'Planning with Sam', guests: [{ email: 'sam@example.com' }] });

  // Google commits the patch but its reply is lost. A fresh review finds the
  // chosen time and can finish the poll without another notification.
  vi.mocked(provider.updateEvent).mockImplementationOnce(async request => {
    request.before_send?.();
    remote = { ...remote, etag: '"saved"', event: { ...remote.event,
      start_at: request.patch.start_at!, end_at: request.patch.end_at! } };
    throw new CalendarAdapterError('io_error', 'Reply lost after the update');
  });
  const applied = { ...save, expected_version: next.expected_version };
  await expect(polls.reschedule(applied, calendar)).rejects.toMatchObject({ code: 'upstream_error' });
  const recovered = (await polls.reopenDraft(save.poll_id, calendar)).reschedule!;
  expect(recovered.current).toMatchObject(time);
  const confirmed = await polls.reschedule({ ...save, expected_version: recovered.expected_version }, calendar);
  expect(confirmed.chosen?.event).toEqual({ status: 'rescheduled', source_id: ref.source_id });
  expect(await openPolls().reschedule(applied, calendar)).toEqual(confirmed);
  expect(provider.updateEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    calendar_id: 'team', source_id: 'event-1', expected_etag: '"changed"', notify_attendees: true,
    patch: { ...time, timezone: snapshot.event.timezone, is_all_day: false },
  }));
  expect(remote.event).toMatchObject({ ...time, source_id: 'event-1', ical_uid: 'meeting@example.com',
    summary: 'Planning with Sam', location: 'Room 2', conference_url: 'https://meeting.example.com/original',
    attendees: [{ email: 'sam@example.com', response_status: 'needs_action' }],
  });
  expect(create).not.toHaveBeenCalled();
});

it('rechecks invitation capability before claiming a save and refuses unreviewed recipients', async () => {
  const write = vi.spyOn(provider, 'createEvent');
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const }]);
  expect((await listCalendarEventDestinations(deps())).destinations[0]?.can_invite).toBe(true);
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team' }]);
  const input = meeting(), store = createCalendarEventCreationStore(db);
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(store.get(input.creation_id)).toBeUndefined();
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const }]);
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, send_invitations: undefined })).rejects.toMatchObject({ code: 'invalid_args' });
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, guests: [{ email: 'ada@example.com, hidden@example.com' }] }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, guests: [{ email: 'ada@example.com\r\nBcc: hidden@example.com' }] }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, guests: [{ email: 'ada@example.com;' }] }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  expect(store.get(input.creation_id)).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

it('keeps an invitation save uncertain when the provider did not acknowledge the reviewed guests', async () => {
  provider.listWritableCalendars = vi.fn(async () => [{ calendar_id: 'team', name: 'Team', can_invite: true as const }]);
  const write = vi.spyOn(provider, 'createEvent').mockImplementation(async (_calendar, event, beforeSend) => {
    beforeSend?.(); const payload = invitationPayload(event); delete payload.event.attendees; return payload;
  });
  const input = meeting(), store = createCalendarEventCreationStore(db);
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  const reopened = new Database(db.serialize());
  try { await expect(createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(reopened), input)).rejects.toMatchObject({ code: 'outcome_unknown' }); }
  finally { reopened.close(); }
  expect(write).toHaveBeenCalledTimes(1);
});

// D-336 (spec §58) — Data → Calendar's Delete was local-only: nothing in it could delete a Google,
// Outlook or CalDAV event.
const deletion = async () => {
  const view = await getOwnerCalendarEvent(deps(), ref);
  return { ...ref, expected_version: view.resource_version, expected_incarnation: view.incarnation! };
};

const occurrenceDeletion = async () => {
  const occurrence = { calendar_id: 'team', series_id: 'series-1' };
  remote.event.recurring_event_id = occurrence.series_id;
  context.can_cancel_occurrence = true;
  const cancel = vi.fn<NonNullable<CalendarProvider['cancelOccurrence']>>(async args => {
    args.before_send();
    if (args.expected_etag !== remote.etag) throw new CalendarAdapterError('version_conflict', 'Changed');
    remote.event.status = 'cancelled';
  });
  const check = vi.fn<NonNullable<CalendarProvider['readOccurrenceForCancellation']>>(async () =>
    remote.event.status === 'cancelled' ? null : { ...context, payload: structuredClone(remote) });
  provider.cancelOccurrence = cancel;
  provider.readOccurrenceForCancellation = check;
  return { input: { ...await deletion(), occurrence }, cancel, check };
};

it('requires the exact reviewed organizer occurrence and cancels only that occurrence', async () => {
  const { input, cancel } = await occurrenceDeletion();
  const master = { ...remote.event, source_id: input.occurrence.series_id, recurrence_rule: 'RRULE:FREQ=WEEKLY' };
  delete master.recurring_event_id;
  const next = { ...remote.event, source_id: 'next-week', start_at: NOW + 604_800_000, end_at: NOW + 608_400_000 };
  await collection.applyVerifiedUpsert({ ...remote, event: master });
  await collection.applyVerifiedUpsert({ ...remote, event: next });
  expect(await getOwnerCalendarEvent(deps(), ref)).toMatchObject({ occurrence_cancel: { series_id: 'series-1', notify_attendees: true } });
  await expect(deleteOwnerCalendarEvent(deps(), await deletion())).rejects.toMatchObject({ code: 'forbidden' });
  await expect(deleteOwnerCalendarEvent(deps(), { ...input, occurrence: { ...input.occurrence, series_id: 'another-series' } }))
    .rejects.toMatchObject({ code: 'resource_changed' });
  delete context.can_cancel_occurrence;
  expect((await getOwnerCalendarEvent(deps(), ref)).occurrence_cancel).toBeUndefined();
  await expect(deleteOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  context.can_cancel_occurrence = true;
  remote.etag = '"e2"';
  await expect(deleteOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(cancel).not.toHaveBeenCalled();
  const reviewed = { ...await deletion(), occurrence: input.occurrence };
  expect(await deleteOwnerCalendarEvent(deps(), reviewed)).toEqual({ ...ref, incarnation: reviewed.expected_incarnation, deleted: true });
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ ...input.occurrence, source_id: ref.source_id, expected_etag: '"e2"',
    before_send: expect.any(Function), notify_attendees: true });
  expect(provider.deleteEvent).not.toHaveBeenCalled();
  expect(collection.table.get(ref.source_id)).toBeNull();
  expect(collection.table.get(master.source_id)?.event).toEqual(master);
  expect(collection.table.get(next.source_id)?.event).toEqual(next);
});

it('checks a lost cancellation with Google even after the mirror row disappears', async () => {
  const { input, cancel, check } = await occurrenceDeletion();
  // A retention or sync removal cannot prove a cancellation.
  collection.applyVerifiedDelete(ref.source_id);
  expect((await checkOwnerCalendarEventDeletion(deps(), input)).snapshot).toMatchObject({ provider_verified: true,
    event: { source_id: ref.source_id, status: 'confirmed' } });
  expect(collection.table.get(ref.source_id)).not.toBeNull();
  cancel.mockImplementationOnce(async args => {
    args.before_send(); remote.event.status = 'cancelled';
    throw new CalendarAdapterError('io_error', 'Reply lost');
  });
  const reviewed = { ...await deletion(), occurrence: input.occurrence };
  await expect(deleteOwnerCalendarEvent(deps(), reviewed)).rejects.toMatchObject({ code: 'upstream_error' });
  expect(collection.table.get(ref.source_id)).not.toBeNull();
  collection.applyVerifiedDelete(ref.source_id);
  check.mockRejectedValueOnce(new CalendarAdapterError('event_not_found', 'Unconfirmed absence'));
  await expect(checkOwnerCalendarEventDeletion(deps(), reviewed)).rejects.toMatchObject({ code: 'upstream_error' });
  expect(await checkOwnerCalendarEventDeletion(deps(), reviewed)).toEqual({ ...ref, incarnation: input.expected_incarnation, snapshot: null });
  expect(check.mock.calls.map(([target]) => target)).toEqual(Array.from({ length: 3 }, () => ({ ...input.occurrence, source_id: ref.source_id })));
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('keeps a newer sync result when a cancellation check started with an absent mirror row', async () => {
  const { input, check } = await occurrenceDeletion();
  collection.applyVerifiedDelete(ref.source_id);
  check.mockImplementationOnce(async () => {
    const before = structuredClone(remote);
    remote.event.summary = 'Updated by Google sync';
    remote.etag = '"new-sync"';
    await collection.applyVerifiedUpsert(remote);
    return { ...context, payload: before };
  });
  await expect(checkOwnerCalendarEventDeletion(deps(), input)).rejects.toMatchObject({ code: 'resource_conflict' });
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Updated by Google sync');
});

it('deletes an event the owner organizes from its connected calendar, the reviewed version, telling its guests', async () => {
  const view = await getOwnerCalendarEvent(deps(), ref);
  expect(view).toMatchObject({ provider_verified: true,
    provider_delete: { notice: 'This deletes the event from your Google calendar and emails its guests that it is cancelled.' } });
  expect(view.deletable).toBeUndefined();
  const input = { ...ref, expected_version: view.resource_version, expected_incarnation: view.incarnation! };
  expect(await deleteOwnerCalendarEvent(deps(), input)).toEqual({ ...ref, incarnation: input.expected_incarnation, deleted: true });
  expect(provider.deleteEvent).toHaveBeenCalledExactlyOnceWith({ calendar_id: 'team', source_id: 'event-1', scope: 'this_instance',
    expected_etag: '"e1"', notify_attendees: true, before_send: expect.any(Function) });
  expect(collection.table.get('event-1')).toBeNull();
  expect(await checkOwnerCalendarEventDeletion(deps(), input)).toEqual({ ...ref, incarnation: input.expected_incarnation, snapshot: null });
});

it('says what a delete does: Google emails guests unless it was told not to, Outlook tells them itself', async () => {
  const notice = async () => (await getOwnerCalendarEvent(deps(), ref)).provider_delete?.notice;
  context.notify_attendees = false;
  expect(await notice()).toBe('This deletes the event from your Google calendar.');
  delete context.notify_attendees;
  const reconnect = (kind: 'graph' | 'caldav') => {
    Object.defineProperty(collection.provider, 'kind', { value: kind });
    instances.upsert({ platform: 'calendar', slug: 'work', adapter_type: kind, config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: NOW });
  };
  reconnect('graph');
  expect(await notice()).toBe('This deletes the event from your Outlook calendar. Outlook sends its guests a cancellation.');
  remote.event.attendees = [];
  expect(await notice()).toBe('This deletes the event from your Outlook calendar.');
  reconnect('caldav');
  expect(await notice()).toBe('This deletes the event from your calendar server.');
});

it('offers no delete for an invitation, a recurring or locked event, or a connection that may not delete', async () => {
  remote.event.organizer = { email: 'boss@example.com' };
  expect((await getOwnerCalendarEvent(deps(), ref)).provider_delete).toBeUndefined();
  await expect(deleteOwnerCalendarEvent(deps(), await deletion())).rejects.toMatchObject({ code: 'forbidden' });
  remote.event.organizer = { email: 'me@example.com' }; remote.event.recurrence_rule = 'FREQ=WEEKLY';
  expect((await getOwnerCalendarEvent(deps(), ref)).provider_delete).toBeUndefined();
  delete remote.event.recurrence_rule; context.read_only_reason = 'Google has locked this event’s details.';
  expect((await getOwnerCalendarEvent(deps(), ref)).provider_delete).toBeUndefined();
  delete context.read_only_reason;
  expect((await getOwnerCalendarEvent(deps(), ref)).provider_delete).toBeDefined();
  instances.updateCaps('calendar', 'work', { ...LOCAL_CALENDAR_CAPS, delete_event: 'no' });
  expect((await getOwnerCalendarEvent(deps(), ref)).provider_delete).toBeUndefined();
  await expect(deleteOwnerCalendarEvent(deps(), await deletion())).rejects.toMatchObject({ code: 'forbidden' });
  expect(provider.deleteEvent).not.toHaveBeenCalled();
});

it('refuses a version changed since the review, in Recued or in the calendar', async () => {
  const input = await deletion(); remote.event.summary = 'Changed elsewhere'; remote.etag = '"new"';
  await expect(deleteOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(provider.deleteEvent).not.toHaveBeenCalled();
  expect(collection.table.get('event-1')?.event.summary).toBe('Changed elsewhere');
  vi.mocked(provider.deleteEvent).mockImplementationOnce(async args => {
    args.before_send?.(); throw new CalendarAdapterError('version_conflict', 'HTTP 412 Precondition Failed');
  });
  await expect(deleteOwnerCalendarEvent(deps(), await deletion()))
    .rejects.toMatchObject({ code: 'resource_conflict', status: 409, message: 'This event changed in its calendar.' });
  expect(collection.table.get('event-1')?.event.summary).toBe('Changed elsewhere');
});

it('rechecks the connection at the provider handoff, and blocks a second delete while one is in flight', async () => {
  const input = await deletion();
  let sent = false, release!: () => void, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  vi.mocked(provider.deleteEvent).mockImplementationOnce(async args => {
    entered(); await new Promise<void>(resolve => { release = resolve; }); args.before_send!(); sent = true;
  });
  const deleting = deleteOwnerCalendarEvent(deps(), input); await started;
  await expect(deleteOwnerCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'conflict' });
  instances.updateCaps('calendar', 'work', { ...LOCAL_CALENDAR_CAPS, delete_event: 'no' }); release();
  await expect(deleting).rejects.toMatchObject({ code: 'forbidden' });
  expect(sent).toBe(false); expect(collection.table.get('event-1')).not.toBeNull();
});

it('recovers a lost acknowledgement by a check, never by a second delete', async () => {
  const input = await deletion();
  vi.mocked(provider.deleteEvent).mockImplementationOnce(async args => {
    args.before_send?.(); removed = true; throw new CalendarAdapterError('io_error', 'Acknowledgement lost');
  });
  await expect(deleteOwnerCalendarEvent(deps(), input))
    .rejects.toMatchObject({ code: 'upstream_error', message: 'The calendar could not confirm the deletion.' });
  expect(collection.table.get('event-1')).not.toBeNull();
  expect(await checkOwnerCalendarEventDeletion(deps(), input)).toEqual({ ...ref, incarnation: input.expected_incarnation, snapshot: null });
  expect(collection.table.get('event-1')).toBeNull();
  expect(provider.deleteEvent).toHaveBeenCalledTimes(1);
});

it('a check proves nothing from a calendar it cannot read, and counts a Google event read back as cancelled as gone', async () => {
  const input = await deletion();
  vi.mocked(provider.readEventForEdit!).mockRejectedValueOnce(new CalendarAdapterError('io_error', 'Offline'));
  await expect(checkOwnerCalendarEventDeletion(deps(), input)).rejects.toMatchObject({ code: 'upstream_error' });
  vi.mocked(provider.readEventForEdit!).mockRejectedValueOnce(new CalendarAdapterError('calendar_not_found', 'No calendar'));
  await expect(checkOwnerCalendarEventDeletion(deps(), input)).rejects.toMatchObject({ code: 'upstream_error' });
  expect((await checkOwnerCalendarEventDeletion(deps(), input)).snapshot).toMatchObject({ provider_verified: true, event: { source_id: 'event-1' } });
  remote.event.status = 'cancelled';
  expect((await checkOwnerCalendarEventDeletion(deps(), input)).snapshot).toBeNull();
  expect(collection.table.get('event-1')).toBeNull();
  const prior = instances.get('calendar', 'work')!; instances.delete('calendar', 'work'); instances.upsert(prior);
  await expect(checkOwnerCalendarEventDeletion(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(provider.deleteEvent).not.toHaveBeenCalled();
});
