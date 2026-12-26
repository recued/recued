import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CALENDAR_IMPORT_MAX_EVENTS, calendarMeetingEntryHref, calendarTaskIdentity, RECUED_BUILTIN_SOURCE_ID, type CalendarFollowUpRef, type CanonicalEvent,
  type CalendarEventUpdateRequest, type CalendarEventCreateRequest, type CalendarLocalSeriesChangeRequest,
  type CalendarLocalSeriesDate, type Task } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createCalendarReminderReader } from '../../../reminders/calendar-event-reminders.js';
import { createInstanceStore } from '../../instance-store.js';
import { createCollectionRegistry } from '../../registry.js';
import { makeCollectionHandlers } from '../../collection-handler.js';
import type { WsClient } from '../../../ws-server.js';
import { createCalendarCollection, type CalendarCollection } from '../calendar-collection.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../local-provider.js';
import { getCalendarEvent, updateCalendarEvent, deleteCalendarEvent, checkCalendarEventDeletion } from '../local-event-handler.js';
import { checkOwnerCalendarEventDeletion, deleteOwnerCalendarEvent } from '../remote-event-handler.js';
import { createOwnerCalendarEvent, listCalendarEventDestinations } from '../event-create-handler.js';
import { applyCalendarImport, reviewCalendarImport } from '../event-import.js';
import { calendarFeed, feedEvent } from './feed-fixture.js';
import { changeLocalWeeklySeries } from '../local-weekly-series.js';
import { createCalendarEventCreationStore } from '../../../storage/calendar-event-creations.js';
import { readTaskCalendarBlocks } from '../task-block-reader.js';
import { readCalendarFollowUp } from '../meeting-follow-ups.js';
import { createSessionSignupCalendarSource } from '../session-signup-events.js';
import { createReceptionSessionSignups } from '../../../reception-session-signup.js';
import { createPreapprovalCodec } from '../../../storage/preapproval-codec.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../../../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../../../work-entity-ingredients.js';
import { makeWorkEntityCrudHandlers } from '../../../work-entity-crud-handler.js';

const NOW = Date.parse('2026-10-28T16:00:00Z');
const ref = { slug: 'local', source_id: 'event-1' };
let db: Database.Database;
let dir: string;
let collection: CalendarCollection;
let instances: ReturnType<typeof createInstanceStore>;
let events: unknown[];
const deps = () => ({ instances, getCollection: (slug: string) => slug === 'local' ? collection : undefined, now: () => NOW + 10_000 });
const base: CanonicalEvent = {
  source_id: ref.source_id, ical_uid: 'event-1@local.recued', calendar_id: 'local',
  summary: 'Planning', description: 'Bring the agenda', location: 'Room 2',
  start_at: NOW, end_at: NOW + 3_600_000, timezone: 'America/Los_Angeles',
  is_all_day: false, status: 'confirmed', created_at: NOW - 1_000, updated_at: NOW,
};
const seed = async (patch: Partial<CanonicalEvent> = {}) => collection.applyVerifiedUpsert({
  event: { ...base, ...patch }, description_bytes: Buffer.byteLength(patch.description ?? base.description!),
});
const request = (patch: CalendarEventUpdateRequest['patch']): CalendarEventUpdateRequest => {
  const view = getCalendarEvent(deps(), ref);
  return { ...ref, patch, expected_version: view.resource_version, expected_incarnation: view.incarnation! };
};
const deletion = () => {
  const view = getCalendarEvent(deps(), ref);
  return { ...ref, expected_version: view.resource_version, expected_incarnation: view.incarnation! };
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'calendar-editor-'));
  db = new Database(':memory:');
  instances = createInstanceStore({ db });
  instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {},
    caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
  const provider = createLocalCalendarProvider({ slug: 'local', now: () => NOW + 10_000,
    readEvent: id => collection.table.get(id)?.event ?? null });
  const bus = createWarehouseEventBus(); events = [];
  bus.subscribe('**', event => { events.push(event); });
  collection = createCalendarCollection({ db, slug: 'local', provider, bus,
    blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: 1024 * 1024, reservePct: 10, surface: 'collection:calendar:local' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1024 * 1024,
      expansion_past_days: 30, expansion_future_days: 90 }),
  });
  await seed(); events.length = 0;
});
afterEach(async () => { await collection?.close(); db?.close(); rmSync(dir, { recursive: true, force: true }); });

it('imports only reviewed single events and preserves source time, all-day dates and UID on repeat imports', async () => {
  const timed = ['UID:workshop', 'SUMMARY:Workshop', 'DTSTART;TZID=America/Los_Angeles:20261102T093000',
    'DTEND;TZID=America/Los_Angeles:20261102T103000', 'DESCRIPTION:Bring a laptop', 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT'];
  const allDay = ['UID:school', 'SUMMARY:School closure', 'DTSTART;VALUE=DATE:20261102', 'DTEND;VALUE=DATE:20261104'];
  const other = feedEvent('other', 'Other event', '20261102T190000Z', '20261102T200000Z');
  const alternate = [...feedEvent('series', 'Watering', '20261103T190000Z', '20261103T200000Z'), 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4'];
  const input = { text: calendarFeed(timed, allDay, other, alternate), time_zone: 'Pacific/Auckland' };
  const initial = reviewCalendarImport(deps(), input);
  expect(initial.rows.map(row => row.status)).toEqual(['ready', 'ready', 'ready', 'unavailable']);
  expect(initial.rows[3]!.reason).toContain('every few days');
  expect(collection.table.eventCount()).toBe(1);
  expect(events).toEqual([]);
  const save = { ...input, revision: initial.revision, selected: [0, 1] };
  await expect(applyCalendarImport(deps(), { ...save, text: save.text.replace('SUMMARY:Workshop', 'SUMMARY:Changed file') }))
    .rejects.toMatchObject({ code: 'resource_changed' });
  expect(await applyCalendarImport(deps(), save)).toMatchObject({ added: 2 });
  expect(collection.table.eventCount()).toBe(3);
  expect(collection.table.listSnapshots({ ical_uid: 'workshop' })[0]?.event).toMatchObject({
    ical_uid: 'workshop', start_at: Date.parse('2026-11-02T17:30:00Z'), timezone: 'America/Los_Angeles',
    marked_private: true, availability: 'free', description: 'Bring a laptop',
  });
  expect(collection.table.listSnapshots({ ical_uid: 'school' })[0]?.event).toMatchObject({
    is_all_day: true, start_at: Date.parse('2026-11-02T00:00:00Z'), end_at: Date.parse('2026-11-04T00:00:00Z'),
  });
  await expect(applyCalendarImport(deps(), save)).rejects.toMatchObject({ code: 'resource_changed' });
  const reimport = reviewCalendarImport(deps(), input);
  expect(reimport.rows.map(row => row.status)).toEqual(['duplicate', 'duplicate', 'ready', 'unavailable']);
  const adjusted = { ...input, text: input.text.replace('SUMMARY:Workshop', 'SUMMARY:Moved workshop') };
  const changed = reviewCalendarImport(deps(), adjusted);
  expect(changed.rows[0]).toMatchObject({ status: 'changed', existing: { summary: 'Workshop' } });
  await expect(applyCalendarImport(deps(), { ...adjusted, revision: changed.revision, selected: [0, 2] }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  expect(collection.table.eventCount()).toBe(3);
  expect(events).toHaveLength(2);
});

it('updates a reviewed event in place and resolves its existing reminder at the new start', async () => {
  const settings = { reminders: [{ method: 'popup' as const, minutes: 15 }], marked_private: true as const,
    availability: 'free' as const, status: 'tentative' as const };
  await seed(settings);
  const before = getCalendarEvent(deps(), ref);
  const calendar = { instances, listLive: () => [collection] };
  const reminder = createCalendarReminderReader(calendar);
  const followUp = createCalendarReminderReader(calendar, { includeEnd: true });
  const input = { text: calendarFeed([
    ...feedEvent(base.ical_uid, 'Revised planning', '20261102T100000Z', '20261102T110000Z'),
    'LOCATION:Room 5', 'DESCRIPTION:Bring the revised agenda',
  ]), time_zone: 'UTC' };
  const initial = reviewCalendarImport(deps(), input);
  expect(initial.rows[0]).toMatchObject({ status: 'changed', existing: { summary: 'Planning' }, update: { details: [
    { field: 'location', before: 'Room 2', after: 'Room 5' },
    { field: 'description', before: 'Bring the agenda', after: 'Bring the revised agenda' },
  ] } });
  const save = { ...input, revision: initial.revision, selected: [], selected_updates: [0] };
  const prepare = collection.prepareVerifiedUpsert!;
  vi.spyOn(collection, 'prepareVerifiedUpsert').mockImplementationOnce(async (payload, version) => {
    const write = await prepare(payload, version);
    await seed({ ...settings, description: 'A new saved note' });
    return write;
  });
  await expect(applyCalendarImport(deps(), save)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get(ref.source_id)?.event.description).toBe('A new saved note');
  const refreshed = reviewCalendarImport(deps(), input);
  expect(refreshed.rows[0]?.update?.details[1]).toMatchObject({ before: 'A new saved note' });
  expect(await applyCalendarImport(deps(), { ...save, revision: refreshed.revision })).toMatchObject({ added: 0, updated: 1 });
  const start = Date.parse('2026-11-02T10:00:00Z');
  expect(collection.table.eventCount()).toBe(1);
  expect(collection.table.get(ref.source_id)?.event).toMatchObject({ ...settings, source_id: ref.source_id,
    ical_uid: base.ical_uid, created_at: base.created_at, summary: 'Revised planning', start_at: start,
    location: 'Room 5', description: 'Bring the revised agenda', timezone: 'UTC' });
  expect(getCalendarEvent(deps(), ref).event.record_id).toBe(before.event.record_id);
  expect(reminder.saved(before.reminder_event!)).toEqual({ startAt: start });
  expect(await followUp.verify(before.follow_up_prompt_event!)).toMatchObject({
    startAt: start, endAt: Date.parse('2026-11-02T11:00:00Z'),
  });
  expect(reviewCalendarImport(deps(), input).rows[0]?.status).toBe('duplicate');
});

it('leaves ambiguous, recurring and cancelled matches unavailable for an import update', async () => {
  await seed({ source_id: 'copy' });
  await seed({ source_id: 'series', ical_uid: 'series', recurrence_rule: 'FREQ=WEEKLY' });
  await seed({ source_id: 'cancelled', ical_uid: 'cancelled', status: 'cancelled' });
  const revised = (uid: string) => feedEvent(uid, 'Revised event', '20261102T100000Z', '20261102T110000Z');
  // A second VEVENT past the preview cap still makes its UID ambiguous.
  const filler = Array.from({ length: CALENDAR_IMPORT_MAX_EVENTS - 4 }, (_, index) => revised(`new-${index}`));
  const input = { text: calendarFeed(revised(base.ical_uid), revised('series'), revised('cancelled'), revised('later-copy'),
    ...filler, revised('later-copy')), time_zone: 'UTC' };
  const review = reviewCalendarImport(deps(), input);
  expect(review.omitted).toBe(1);
  expect(review.rows.slice(0, 4).map(row => [row.status, row.reason, row.update])).toEqual([
    ['changed', 'More than one saved event has this ID', undefined],
    ['changed', 'The saved event belongs to a recurring series', undefined],
    ['changed', 'The saved event is cancelled', undefined],
    ['unavailable', 'This event ID appears more than once in the file', undefined],
  ]);
  await expect(applyCalendarImport(deps(), { ...input, revision: review.revision, selected: [4], selected_updates: [0] }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  expect(collection.table.eventCount()).toBe(4);
});

it('commits additions and updates as one transaction and rechecks competing imports before writing', async () => {
  const input = { text: calendarFeed(
    feedEvent('first', 'First event', '20261102T100000Z', '20261102T110000Z'),
    feedEvent(base.ical_uid, 'Moved planning', '20261102T110000Z', '20261102T120000Z'),
  ), time_zone: 'UTC' };
  const save = { ...input, revision: reviewCalendarImport(deps(), input).revision, selected: [0], selected_updates: [1] };
  const prepare = collection.prepareVerifiedUpsert!;
  const failure = vi.spyOn(collection, 'prepareVerifiedUpsert').mockImplementation(async (payload, version) => {
    const write = await prepare(payload, version);
    return payload.event.ical_uid === base.ical_uid ? { ...write, apply: () => { throw new Error('Calendar write failed'); } } : write;
  });
  await expect(applyCalendarImport(deps(), save)).rejects.toThrow('Calendar write failed');
  expect(collection.table.eventCount()).toBe(1);
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Planning');
  expect(events).toEqual([]);
  failure.mockRestore();
  const results = await Promise.allSettled([applyCalendarImport(deps(), save), applyCalendarImport(deps(), save)]);
  expect(results).toEqual(expect.arrayContaining([
    expect.objectContaining({ status: 'fulfilled', value: expect.objectContaining({ added: 1, updated: 1 }) }),
    expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ code: 'resource_changed' }) }),
  ]));
  expect(collection.table.eventCount()).toBe(2);
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Moved planning');
  expect(events).toHaveLength(2);
});

it('publishes the exact reviewed Calendar event and pauses intake when the saved session time changes', async () => {
  const nextTime = NOW + 3_600_000;
  await seed({ start_at: nextTime, end_at: nextTime + 3_600_000 });
  await seed({ source_id: 'private', marked_private: true, start_at: nextTime, end_at: nextTime + 3_600_000 });
  await seed({ source_id: 'series', recurring_event_id: 'series-1', start_at: nextTime, end_at: nextTime + 3_600_000 });
  const service = createReceptionSessionSignups({
    db, calendar: createSessionSignupCalendarSource(instances, deps().getCollection),
    codec: createPreapprovalCodec(() => Buffer.alloc(32, 2)), getPepper: () => Buffer.alloc(32, 5),
    shareBaseUrl: () => 'https://public.example.test', now: () => NOW, isPaused: () => false,
  });
  const selected = service.events();
  expect(selected.events.map(event => event.source_id)).toEqual([ref.source_id]);
  const draft = { request_id: crypto.randomUUID(), title: 'Public workshop', event: selected.events[0]!, capacity: 5 };
  await seed({ start_at: nextTime + 60_000, end_at: nextTime + 3_600_000 });
  expect(() => service.create(draft)).toThrow('This Calendar event changed');

  const request = { ...draft, event: service.events().events[0]! };
  const published = await service.create(request);
  expect(await service.create(request)).toEqual(published);
  const key = new URL(published.share_url!).searchParams.get('t')!;
  const page = await service.page(published.signup_id, key);
  expect(page?.event).toEqual({ title: 'Public workshop', start_at: nextTime + 60_000,
    end_at: nextTime + 3_600_000, timezone: 'America/Los_Angeles' });
  await seed({ status: 'cancelled', start_at: nextTime + 60_000, end_at: nextTime + 3_600_000 });
  expect(service.reserve(published.signup_id, key, page!.proof!, 'Ada', 'ada@example.test')).toEqual({ kind: 'event_changed' });
  expect(await service.get(published.signup_id)).toMatchObject({ status: 'event_changed', reserved: 0, share_url: null });
});

it('carries the original open task across earlier occurrences of the same calendar series', async () => {
  const week = 7 * 86_400_000;
  const occurrence = async (id: string, offset: number, calendar_id = 'local', series = 'weekly-planning') => {
    await seed({ source_id: id, calendar_id, recurring_event_id: series, start_at: NOW + offset, end_at: base.end_at + offset });
    return getCalendarEvent(deps(), { slug: 'local', source_id: id }).calendar_follow_up!;
  };
  expect(getCalendarEvent(deps(), ref).calendar_follow_up).toBeUndefined();
  const first = await occurrence(ref.source_id, 0);
  const next = await occurrence('event-2', week);
  const future = await occurrence('event-3', week * 2);
  const sameName = await occurrence('other-series', week, 'local', 'another-series');
  const sameSeriesIdOtherCalendar = await occurrence('another-calendar', week, 'another-calendar');

  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  const resolver = createWorkEntityResolver(store);
  const source_id = RECUED_BUILTIN_SOURCE_ID('task');
  store.registerSource({ id: source_id, top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  const calendarFollowUp = (ref: CalendarFollowUpRef) => readCalendarFollowUp({ instances, listLive: () => [collection] }, ref);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, calendarFollowUp, now: () => NOW });
  const methods = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, calendarFollowUp })!.handlers;
  const owner = { client_kind: 'webclient', instance_id: 'meeting-test' } as WsClient;
  const read = (meeting: CalendarFollowUpRef) => methods['work_entity.linked_from']({
    url: `https://client.example.test/#data/calendar/record/local/${encodeURIComponent(meeting.record_id)}`,
    meeting_follow_ups: meeting,
  }, owner).then(result => result.meeting_follow_ups);
  const create = (title: string, meeting: CalendarFollowUpRef) => methods['work_entity.upsert']({
    kind: 'task', source_id, title, due_at: NOW + 86_400_000, calendar_follow_up: meeting,
  }, owner);

  const { entity: saved } = await create('Confirm delivery', first);
  expect(saved).toMatchObject({ calendar_follow_up: first });
  const updatedDue = NOW + 2 * 86_400_000;
  await methods['work_entity.upsert']({
    kind: 'task', id: saved.id, title: 'Confirm delivery date', body: 'Updated notes.', due_at: updatedDue,
  }, owner);
  await create('Future follow-up', future);
  await create('Today’s follow-up', next);
  expect(await read(next)).toEqual({ offset: 0, more: false, items: [{
    id: saved.id, title: 'Confirm delivery date', due_at: updatedDue,
    meeting: { title: 'Planning', start_at: NOW, timezone: base.timezone, is_all_day: false },
  }] });
  for (const unrelated of [sameName, sameSeriesIdOtherCalendar]) expect((await read(unrelated))?.items).toEqual([]);

  await methods['work_entity.task.mark_done']({ id: saved.id, done: true }, owner);
  expect((await read(next))?.items).toEqual([]);
  await methods['work_entity.task.mark_done']({ id: saved.id, done: false }, owner);
  expect((await read(next))?.items.map(task => task.id)).toEqual([saved.id]);

  const retired = instances.get('calendar', 'local')!;
  instances.delete('calendar', 'local');
  instances.upsert(retired);
  await expect(read(next)).rejects.toMatchObject({ code: 'resource_changed' });
  await expect(create('Stale meeting task', first)).rejects.toMatchObject({ code: 'meeting_changed' });
  expect((await read(getCalendarEvent(deps(), { slug: 'local', source_id: 'event-2' }).calendar_follow_up!))?.items).toEqual([]);
  expect(store.listTasks()).toHaveLength(3);
});

it('links a running note by verified series and preserves the occurrence entry through a move', async () => {
  await seed({ recurring_event_id: 'weekly-planning' });
  await seed({ source_id: 'event-2', recurring_event_id: 'weekly-planning' });
  await seed({ source_id: 'other-calendar', calendar_id: 'other', recurring_event_id: 'weekly-planning' });

  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  const resolver = createWorkEntityResolver(store);
  const source = RECUED_BUILTIN_SOURCE_ID('note');
  store.registerSource({ id: source, top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  const calendarFollowUp = (ref: CalendarFollowUpRef) => readCalendarFollowUp({ instances, listLive: () => [collection] }, ref);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, calendarFollowUp });
  const methods = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, calendarFollowUp })!.handlers;
  const owner = { client_kind: 'webclient', instance_id: 'meeting-test' } as WsClient;
  const occurrence = (source_id: string) => getCalendarEvent(deps(), { slug: 'local', source_id }).calendar_follow_up!;
  const first = occurrence(ref.source_id), second = occurrence('event-2');
  const body = 'Previous decisions\n\n## [October 28, 2026](<' + calendarMeetingEntryHref(first) + '>)\n\nConfirm the schedule.';
  const note = store.writeNote({ id: 'running', title: 'Project log', body, source_id: source }, NOW);
  const replacement = store.writeNote({ id: 'replacement', body: 'New log', source_id: source }, NOW);

  const read = (event: CalendarFollowUpRef, open?: true) => methods['work_entity.meeting_note.get']({ event, open }, owner);
  const change = (event: CalendarFollowUpRef, expected_link_id: string | null, note: { id: string; created_at: number } | null) =>
    methods['work_entity.meeting_note.change']({ event, expected_link_id, note }, owner);
  await expect(methods['work_entity.meeting_note.get']({ event: first }, { ...owner, client_kind: 'bridge' }))
    .rejects.toMatchObject({ code: 'unauthorized' });

  expect(await read(first)).toEqual({ link: null });
  const { link } = await change(first, null, note);
  expect(link?.note).toEqual({ title: 'Project log', has_entry: true });
  expect(await change(first, null, note)).toEqual({ link });
  await expect(change(second, null, replacement)).rejects.toMatchObject({ code: 'conflict' });
  expect((await read(second, true)).opened?.note).toMatchObject({ id: note.id, body });
  expect((await read(second)).link?.note?.has_entry).toBe(false);
  expect(await read(occurrence('other-calendar'))).toEqual({ link: null });

  await seed({ recurring_event_id: 'weekly-planning', start_at: NOW + 86_400_000, end_at: base.end_at + 86_400_000 });
  expect(await read(occurrence(ref.source_id), true)).toMatchObject({
    link, opened: { note: { id: note.id, body }, meeting: { start_at: NOW + 86_400_000 } },
  });
  await expect(change({ ...second, received_at: second.received_at + 1 }, link!.id, replacement))
    .rejects.toMatchObject({ code: 'resource_changed' });

  expect(await change(second, link!.id, null)).toEqual({ link: null });
  expect(store.readNote(note.id)?.body).toBe(body);
  const relinked = await change(second, null, note);
  await expect(change(second, link!.id, null)).rejects.toMatchObject({ code: 'conflict' });
  expect(store.deleteNote(note.id, { tombstone: true })).toBe(true);
  expect(await read(second, true)).toEqual({ link: { id: relinked.link!.id, note: null } });
  expect((await change(second, relinked.link!.id, replacement)).link?.note?.has_entry).toBe(false);
  store.deleteNote(replacement.id);
  expect(await read(second)).toEqual({ link: null });
});

it('exposes a saved conference URL without a write and preserves it across a title edit', async () => {
  expect(getCalendarEvent(deps(), ref).event.conference_url).toBeUndefined();
  await seed({ conference_url: 'https://meet.example.test/planning' }); events.length = 0;
  const before = collection.table.get(ref.source_id);
  expect(getCalendarEvent(deps(), ref).event.conference_url).toBe('https://meet.example.test/planning');
  expect(collection.table.get(ref.source_id)).toEqual(before);
  expect(events).toEqual([]);
  const saved = await updateCalendarEvent(deps(), request({ summary: 'Updated meeting' }));
  expect(saved.event.conference_url).toBe('https://meet.example.test/planning');
  expect(collection.table.get(ref.source_id)?.event.conference_url).toBe(saved.event.conference_url);
});

it('saves through the local dispatcher and publishes the canonical change without changing identity', async () => {
  const input = request({ summary: 'Customer planning', location: '', description: 'New notes', end_at: NOW + 5_400_000 });
  const saved = await updateCalendarEvent(deps(), input);
  expect(saved.event).toMatchObject({ summary: 'Customer planning', location: '', description: 'New notes',
    start_at: NOW, end_at: NOW + 5_400_000, timezone: base.timezone, is_all_day: false });
  expect(saved.resource_version).not.toBe(input.expected_version);
  expect(collection.table.get(ref.source_id)?.event).toMatchObject({ source_id: base.source_id, ical_uid: base.ical_uid,
    calendar_id: base.calendar_id, created_at: base.created_at, updated_at: NOW + 10_000 });
  expect(events).toHaveLength(1);
  await expect(updateCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(events).toHaveLength(1);
});

it('reads the full stored description across the blob boundary and can explicitly clear it', async () => {
  const text = 'Calendar notes. '.repeat(6000);
  await seed({ description: text });
  expect(collection.table.get(ref.source_id)?.blob_hash).toBeTruthy();
  const view = getCalendarEvent(deps(), ref);
  expect(view.event.description).toBe(text);
  expect(view.record.blob_hash).toBe(collection.table.get(ref.source_id)?.blob_hash);
  expect(view.record.body_inline).toBeUndefined();
  const saved = await updateCalendarEvent(deps(), request({ description: '' }));
  expect(saved.event.description).toBe('');
  expect(saved.record.blob_hash).toBeUndefined();
  expect(saved.record.body_inline).toBeUndefined();
  expect(saved.record.size_bytes).toBe(0);
  expect(collection.table.get(ref.source_id)?.blob_hash).toBeNull();
});

it('uses exclusive UTC day boundaries for multi-day all-day events', async () => {
  const start = Date.parse('2026-11-01T00:00:00Z');
  await seed({ is_all_day: true, timezone: 'Unknown/Zone', start_at: start, end_at: start + 2 * 86_400_000 });
  const input = request({ start_at: start + 86_400_000, end_at: start + 4 * 86_400_000 });
  await expect(updateCalendarEvent(deps(), { ...input, patch: { start_at: start + 3_600_000 } })).rejects.toMatchObject({ code: 'invalid_args' });
  const saved = await updateCalendarEvent(deps(), input);
  expect(saved.event).toMatchObject({ start_at: start + 86_400_000, end_at: start + 4 * 86_400_000, is_all_day: true, timezone: 'Unknown/Zone' });
});

it('rejects a concurrent update between preparation and commit', async () => {
  const input = request({ summary: 'Old draft' });
  const original = collection.provider.updateEvent.bind(collection.provider);
  vi.spyOn(collection.provider, 'updateEvent').mockImplementationOnce(async args => {
    const payload = await original(args);
    await seed({ summary: 'A newer edit' });
    return payload;
  });
  await expect(updateCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_conflict' });
  expect(getCalendarEvent(deps(), ref).event.summary).toBe('A newer edit');
});

it('rejects a replacement calendar even when its event identity and version still match', async () => {
  const input = request({ summary: 'Draft for old calendar' });
  const original = collection.provider.updateEvent.bind(collection.provider);
  vi.spyOn(collection.provider, 'updateEvent').mockImplementationOnce(async args => {
    const payload = await original(args);
    instances.delete('calendar', 'local');
    instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {},
      caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
    return payload;
  });
  await expect(updateCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_conflict' });
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Planning');
});

it('keeps unsupported events and unavailable calendars out of the owner editor', async () => {
  const input = request({ summary: 'Not allowed' });
  for (const patch of [{ timezone: 'Unknown/Zone' }, { recurrence_rule: 'FREQ=DAILY' }, { recurring_event_id: 'series' }, { status: 'cancelled' as const }]) {
    await seed(patch);
    expect(getCalendarEvent(deps(), ref).editable).toBe(false);
    await expect(updateCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  }
  await seed();
  instances.updateAuthState('calendar', 'local', { auth_state: 'degraded' });
  await expect(updateCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  instances.updateAuthState('calendar', 'local', { auth_state: 'healthy' });
  const remote = { ...collection, provider: { ...collection.provider, kind: 'gcal' as const } };
  const connected = { ...deps(), getCollection: () => remote };
  expect(getCalendarEvent(connected, ref).read_only_reason).toMatch(/connected calendar/);
  await expect(updateCalendarEvent(connected, input)).rejects.toMatchObject({ code: 'forbidden' });
});

it('rejects unexpected fields, invalid spans and oversized UTF-8 text before provider work', async () => {
  const update = vi.spyOn(collection.provider, 'updateEvent');
  for (const patch of [{ status: 'cancelled' }, { summary: ' ' }, { end_at: NOW }, { start_at: NaN },
    { description: '💡'.repeat(70_000) }, { source_id: 'other-event' }]) {
    await expect(updateCalendarEvent(deps(), request(patch as CalendarEventUpdateRequest['patch']))).rejects.toMatchObject({ code: 'invalid_args' });
  }
  expect(update).not.toHaveBeenCalled();
});

it('requires a paired owner for calendar event RPCs before reading or writing any calendar', async () => {
  const registry = createCollectionRegistry(); registry.register(collection);
  const slice = makeCollectionHandlers({ registry })!;
  const client = { instance_id: null } as WsClient;
  await expect(slice.handlers['collection.calendar.event.get'](ref, client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.overlaps']({ start_at: NOW, end_at: NOW + 1000, is_all_day: false, timezone: 'UTC' }, client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.booking.conflicts']({ timezone: 'UTC' }, client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.destinations'](undefined, client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.create']({} as CalendarEventCreateRequest, client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.import.review']({ text: '', time_zone: 'UTC' },
    { ...client, client_kind: 'webclient' })).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.import.apply']({ text: '', time_zone: 'UTC', revision: '', selected: [] },
    { ...client, instance_id: 'bridge', client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.update'](request({ summary: 'No' }), client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.respond']({ ...ref, response: 'accepted', expected_version: 'v1', expected_incarnation: 'i1' }, client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.delete'](deletion(), client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.checkDeletion'](deletion(), client)).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(slice.handlers['collection.calendar.event.series.change']({ ...deletion(), series_id: 'series', action: 'skip' }, client)).rejects.toMatchObject({ code: 'unauthorized' });
});

it('deletes only the reviewed local event and publishes its removal after commit', async () => {
  await seed({ source_id: 'other-event', summary: 'Keep this event' }); events.length = 0;
  const input = deletion(), remove = vi.spyOn(collection.provider, 'deleteEvent');
  const result = await deleteCalendarEvent(deps(), input);
  expect(result).toEqual({ ...ref, incarnation: input.expected_incarnation, deleted: true });
  expect(remove).toHaveBeenCalledExactlyOnceWith({ calendar_id: 'local', source_id: ref.source_id, scope: 'this_instance' });
  expect(collection.table.get(ref.source_id)).toBeNull();
  expect(collection.table.get('other-event')?.event.summary).toBe('Keep this event');
  expect(events).toHaveLength(1);
  expect(checkCalendarEventDeletion(deps(), input)).toEqual({ ...ref, incarnation: input.expected_incarnation, snapshot: null });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'not_found' });
  expect(remove).toHaveBeenCalledTimes(1);
});

// D-336 (spec §58) — the rpcs now enter through the owner delete that also serves a connected
// calendar; a local calendar's event still goes the local way.
it('takes a local event the local way through the owner delete and its check', async () => {
  const input = deletion(), remove = vi.spyOn(collection.provider, 'deleteEvent');
  expect(getCalendarEvent(deps(), ref)).toMatchObject({ deletable: true });
  expect(getCalendarEvent(deps(), ref).provider_delete).toBeUndefined();
  expect(await deleteOwnerCalendarEvent(deps(), input)).toEqual({ ...ref, incarnation: input.expected_incarnation, deleted: true });
  expect(remove).toHaveBeenCalledExactlyOnceWith({ calendar_id: 'local', source_id: ref.source_id, scope: 'this_instance' });
  expect(await checkOwnerCalendarEventDeletion(deps(), input)).toEqual({ ...ref, incarnation: input.expected_incarnation, snapshot: null });
  await expect(checkOwnerCalendarEventDeletion({ ...deps(), getCollection: () => undefined }, input)).rejects.toThrow('unavailable');
});

it('rejects stale deletion reviews and replacement calendars before calling the provider', async () => {
  const input = deletion(), remove = vi.spyOn(collection.provider, 'deleteEvent');
  await seed({ summary: 'Newer details' });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  const current = deletion(), prior = instances.get('calendar', 'local')!;
  instances.delete('calendar', 'local'); instances.upsert(prior);
  await expect(deleteCalendarEvent(deps(), current)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(remove).not.toHaveBeenCalled();
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Newer details');
});

it('rechecks event version after an asynchronous deletion preparation', async () => {
  const input = deletion();
  vi.spyOn(collection.provider, 'deleteEvent').mockImplementationOnce(async () => { await seed({ summary: 'Changed during review' }); });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_conflict' });
  expect(collection.table.get(ref.source_id)?.event.summary).toBe('Changed during review');
});

it('rechecks the calendar binding and native-write permission at deletion commit', async () => {
  const input = deletion();
  vi.spyOn(collection.provider, 'deleteEvent').mockImplementationOnce(async () => {
    const current = instances.get('calendar', 'local')!;
    instances.upsert({ ...current, config: { ...current.config, native_write_enabled: false } });
  });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(collection.table.get(ref.source_id)).not.toBeNull(); expect(events).toHaveLength(0);
});

it('does not delete into a replacement calendar while preparation is pending', async () => {
  const input = deletion();
  vi.spyOn(collection.provider, 'deleteEvent').mockImplementationOnce(async () => {
    const prior = instances.get('calendar', 'local')!;
    instances.delete('calendar', 'local'); instances.upsert(prior);
  });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get(ref.source_id)).not.toBeNull(); expect(events).toHaveLength(0);
});

it('rolls back deletion and withholds its warehouse event when the local commit fails', async () => {
  const input = deletion(), prepare = collection.prepareVerifiedDelete!.bind(collection);
  vi.spyOn(collection, 'prepareVerifiedDelete').mockImplementationOnce((...args) => {
    const prepared = prepare(...args);
    return { db: prepared.db, apply: () => { prepared.apply(); throw new Error('Commit interrupted'); } };
  });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toThrow('Commit interrupted');
  expect(collection.table.get(ref.source_id)).not.toBeNull(); expect(events).toHaveLength(0);
  expect(checkCalendarEventDeletion(deps(), input).snapshot?.resource_version).toBe(input.expected_version);
});

it('offers deletion independently of text-edit limits but excludes recurring and remote events', async () => {
  const remove = vi.spyOn(collection.provider, 'deleteEvent');
  await seed({ timezone: 'Unknown/Zone', description: 'x'.repeat(300_000), status: 'cancelled' });
  expect(getCalendarEvent(deps(), ref)).toMatchObject({ editable: false, deletable: true });
  for (const patch of [{ recurrence_rule: 'FREQ=DAILY' }, { recurring_event_id: 'series-1' }]) {
    await seed(patch);
    expect(getCalendarEvent(deps(), ref).deletable).toBeUndefined();
    await expect(deleteCalendarEvent(deps(), deletion())).rejects.toMatchObject({ code: 'forbidden' });
  }
  await seed();
  Object.defineProperty(collection.provider, 'kind', { value: 'gcal' });
  expect(getCalendarEvent(deps(), ref).deletable).toBeUndefined();
  await expect(deleteCalendarEvent(deps(), deletion())).rejects.toMatchObject({ code: 'forbidden' });
  expect(remove).not.toHaveBeenCalled();
});

it('never treats a missing, stopped or replaced calendar as proof of deletion', async () => {
  const input = deletion();
  expect(checkCalendarEventDeletion(deps(), input).snapshot?.event.source_id).toBe(ref.source_id);
  expect(() => checkCalendarEventDeletion({ ...deps(), getCollection: () => undefined }, input)).toThrow('unavailable');
  instances.delete('calendar', 'local');
  expect(() => checkCalendarEventDeletion(deps(), input)).toThrow('removed or replaced');
});

it('requires current deletion permission and nonempty version arguments', async () => {
  const input = deletion(), remove = vi.spyOn(collection.provider, 'deleteEvent');
  await expect(deleteCalendarEvent(deps(), { ...input, expected_version: '' })).rejects.toMatchObject({ code: 'invalid_args' });
  expect(() => checkCalendarEventDeletion(deps(), { ...input, expected_incarnation: '' })).toThrow('identity is required');
  const prior = instances.get('calendar', 'local')!;
  instances.upsert({ ...prior, caps: { ...LOCAL_CALENDAR_CAPS, delete_event: 'no' } });
  expect(getCalendarEvent(deps(), ref).deletable).toBeUndefined();
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(remove).not.toHaveBeenCalled();
});

const newEvent = (): CalendarEventCreateRequest => ({ slug: 'local', calendar_id: 'local',
  expected_incarnation: instances.getIncarnation!('calendar', 'local')!,
  creation_id: '7865c879-d028-4093-bbd3-107986e7841d', summary: 'New planning', description: 'Agenda notes', location: 'Room 3',
  start_at: NOW, end_at: NOW + 3_600_000, timezone: 'America/Los_Angeles', is_all_day: false });

const openTask: Task = {
  id: 'task-1', source_id: 'source-1', source_record_id: 'record-1', title: 'Plan launch', done: false,
  created_at: NOW - 1_000, updated_at: NOW, last_seen_at: NOW, sync_state: 'live', conflict_policy: 'source_wins', blocks_task_ids: [],
};

it('binds a scheduled block to the original task and calendar across retries and cancellation', async () => {
  const task = calendarTaskIdentity(openTask), input = { ...newEvent(), task };
  const store = createCalendarEventCreationStore(db);
  const replacement = { ...openTask, created_at: NOW };
  const create = vi.spyOn(collection.provider, 'createEvent');
  await expect(createOwnerCalendarEvent(deps(), store, input, undefined, () => replacement)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(create).not.toHaveBeenCalled();
  expect(store.get(input.creation_id)).toBeUndefined();

  const saved = await createOwnerCalendarEvent(deps(), store, input, undefined, () => openTask);
  if (!('snapshot' in saved)) throw new Error('Expected a single calendar block.');
  const savedEvent = saved.snapshot.event;
  expect(saved.task_block).toBe(true);
  const reloaded = createCalendarEventCreationStore(db);
  const blocks = (identity = task) => readTaskCalendarBlocks(deps(), reloaded, identity, 5, 0).items;
  expect(blocks()).toMatchObject([{ source_id: savedEvent.source_id, start_at: input.start_at, end_at: input.end_at }]);
  expect(blocks(calendarTaskIdentity(replacement))).toEqual([]);
  expect(await createOwnerCalendarEvent(deps(), reloaded, input)).toEqual(saved);
  expect(create).toHaveBeenCalledTimes(1);

  const row = collection.table.get(savedEvent.source_id)!;
  await collection.applyVerifiedUpsert({ event: { ...row.event, status: 'cancelled' }, description_bytes: Buffer.byteLength(input.description) });
  expect(blocks()).toEqual([]);
});

it('rolls back the calendar mirror when a scheduled block cannot be stored', async () => {
  const task = calendarTaskIdentity(openTask), input = { ...newEvent(), task };
  const store = createCalendarEventCreationStore(db);
  const complete = store.completeTaskBlock;
  vi.spyOn(store, 'completeTaskBlock').mockImplementationOnce((...args) => { complete(...args); throw new Error('Storage failure'); });
  const create = vi.spyOn(collection.provider, 'createEvent');
  await expect(createOwnerCalendarEvent(deps(), store, input, undefined, () => openTask)).rejects.toMatchObject({ code: 'outcome_unknown' });
  expect(collection.table.list({}).map(row => row.source_id)).toEqual([ref.source_id]);
  expect(store.listTaskBlocks(task)).toEqual([]);
  expect(events).toEqual([]);
  await expect(createOwnerCalendarEvent(deps(), store, input, undefined, () => openTask)).rejects.toMatchObject({ code: 'outcome_unknown' });
  expect(create).toHaveBeenCalledTimes(1);
});

const weeklyEvent = (): CalendarEventCreateRequest => ({
  ...newEvent(), summary: 'Weekly rehearsal',
  start_at: Date.parse('2026-10-25T23:00:00Z'), end_at: Date.parse('2026-10-26T00:00:00Z'),
  repeat: { frequency: 'weekly', until_date: '2026-11-22' },
});
const openSeriesChange = (source_id: string, action: 'skip' | 'end'): Exclude<CalendarLocalSeriesChangeRequest, { action: 'reschedule' }> => {
  const view = getCalendarEvent(deps(), { slug: 'local', source_id });
  const review = view.local_weekly_series!;
  const target = { slug: 'local', source_id, series_id: review.series_id,
    expected_incarnation: view.incarnation!, expected_version: view.resource_version };
  return action === 'skip' ? { ...target, action } : { ...target, action, expected_series_revision: review.revision };
};
const rescheduleRequest = (dates: CalendarLocalSeriesDate[]): CalendarLocalSeriesChangeRequest => {
  const source_id = dates[0]!.source_id;
  const snapshot = getCalendarEvent(deps(), { slug: 'local', source_id });
  return { action: 'reschedule', slug: 'local', source_id, dates,
    series_id: snapshot.local_weekly_series!.series_id, expected_series_revision: snapshot.local_weekly_series!.revision,
    expected_incarnation: snapshot.incarnation!, expected_version: snapshot.resource_version };
};

it('moves reviewed dates across a clock change with the same records and gaps', async () => {
  const created = await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), weeklyEvent());
  if (!('series' in created)) throw new Error('Expected a weekly series.');
  const [past, first, skipped, third, last] = collection.table.listSnapshots({ recurring_event_id: created.series.source_id });
  await changeLocalWeeklySeries(deps(), openSeriesChange(skipped.source_id, 'skip'));
  const cancelled = collection.table.get(skipped.source_id);
  const target = getCalendarEvent(deps(), { slug: 'local', source_id: first.source_id });
  expect(target.local_weekly_series?.reschedule?.occurrences.map(row => row.week_offset)).toEqual([0, 2, 3]);
  const dates = [first, third, last].map((row, index) => {
    const start_at = Date.parse(['2026-10-29T23:00:00Z', '2026-11-13T00:00:00Z', '2026-11-20T00:00:00Z'][index]!);
    return { source_id: row.source_id, start_at, end_at: start_at + 3_600_000 };
  });
  const request = rescheduleRequest(dates);
  const ids = [first, third, last].map(row => row.record_id);
  const before = events.length;
  expect(await changeLocalWeeklySeries(deps(), request)).toEqual(ids);
  expect(await changeLocalWeeklySeries(deps(), request)).toEqual(ids);
  expect(events).toHaveLength(before + 3);
  for (const [index, date] of dates.entries()) {
    const moved = collection.table.get(date.source_id);
    expect(moved).toMatchObject({ record_id: ids[index], event: { ...date, status: 'confirmed',
      recurring_event_id: created.series.source_id, summary: 'Weekly rehearsal' } });
  }
  expect(collection.table.get(past.source_id)).toEqual(past);
  expect(collection.table.get(skipped.source_id)).toEqual(cancelled);
});

it('rejects different dates or a stale reschedule before moving any occurrence', async () => {
  const created = await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), weeklyEvent());
  if (!('series' in created)) throw new Error('Expected a weekly series.');
  const [, first, later, third, last] = collection.table.listSnapshots({ recurring_event_id: created.series.source_id });
  const dates = [first, later, third, last].map(row => ({
    source_id: row.source_id, start_at: row.event.start_at + 3_600_000, end_at: row.event.end_at + 3_600_000,
  }));
  const request = rescheduleRequest(dates);
  if (request.action !== 'reschedule') throw new Error('Expected a reschedule request.');
  const different = { ...dates[1]!, start_at: dates[1]!.start_at + 60_000 };
  await expect(changeLocalWeeklySeries(deps(), { ...request, dates: [dates[0]!, different, ...dates.slice(2)] }))
    .rejects.toMatchObject({ code: 'resource_changed' });
  const prepare = collection.prepareVerifiedUpsert!;
  vi.spyOn(collection, 'prepareVerifiedUpsert').mockImplementationOnce(async (payload, version) => {
    await seed({ ...later.event, summary: 'Updated rehearsal' });
    return prepare(payload, version);
  });
  await expect(changeLocalWeeklySeries(deps(), request)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get(first.source_id)).toEqual(first);
  expect(collection.table.get(later.source_id)?.event).toMatchObject({ start_at: later.event.start_at, summary: 'Updated rehearsal' });
  expect(collection.table.get(third.source_id)).toEqual(third);
  expect(collection.table.get(last.source_id)).toEqual(last);
});

it('stores a weekly series once, keeps its time across daylight saving, and skips or ends exactly the chosen occurrences', async () => {
  const input = { ...weeklyEvent(), description: 'Rehearsal notes. '.repeat(5000) };
  const store = createCalendarEventCreationStore(db);
  expect((await listCalendarEventDestinations(deps())).destinations).toMatchObject([{ provider: 'local', can_repeat_weekly: true }]);
  const created = await createOwnerCalendarEvent(deps(), store, input);
  if (!('series' in created)) throw new Error('Expected a weekly series.');
  expect(created.series.local).toBe(true);
  const rows = () => collection.table.listSnapshots({ recurring_event_id: created.series.source_id });
  const [past, skipped, keep, cutoff, last] = rows();
  expect(rows()).toHaveLength(5);
  expect(past.event).toMatchObject({ start_at: input.start_at, end_at: input.end_at });
  expect(skipped.event).toMatchObject({
    start_at: Date.parse('2026-11-02T00:00:00Z'), end_at: Date.parse('2026-11-02T01:00:00Z'),
  });
  expect(getCalendarEvent(deps(), { slug: 'local', source_id: past.source_id }).local_weekly_series).toBeUndefined();
  expect(await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), input)).toEqual(created);
  expect(events).toHaveLength(5);

  const skip = openSeriesChange(skipped.source_id, 'skip');
  expect(await changeLocalWeeklySeries(deps(), skip)).toEqual([skipped.record_id]);
  expect(collection.table.get(skipped.source_id)).toMatchObject({ blob_hash: skipped.blob_hash,
    event: { status: 'cancelled', description: input.description } });
  expect(collection.table.get(keep.source_id)).toEqual(keep);
  expect((await changeLocalWeeklySeries(deps(), skip))).toEqual([skipped.record_id]);
  const end = openSeriesChange(cutoff.source_id, 'end');
  expect(await changeLocalWeeklySeries(deps(), end)).toEqual([cutoff.record_id, last.record_id]);
  expect(await changeLocalWeeklySeries(deps(), end)).toEqual([cutoff.record_id, last.record_id]);
  expect(rows().map(row => row.event.status)).toEqual(['confirmed', 'cancelled', 'confirmed', 'cancelled', 'cancelled']);
  expect(collection.table.get(past.source_id)).toEqual(past);
  expect(collection.table.get(keep.source_id)).toEqual(keep);
  expect(events).toHaveLength(8);
});

it('requires a fresh series review if a later occurrence or the connection changes', async () => {
  const result = await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), weeklyEvent());
  if (!('series' in result)) throw new Error('Expected a weekly series.');
  const [, first, later] = collection.table.listSnapshots({ recurring_event_id: result.series.source_id });
  const request = openSeriesChange(first.source_id, 'end');
  const prepare = collection.prepareVerifiedUpsert!;
  vi.spyOn(collection, 'prepareVerifiedUpsert').mockImplementationOnce(async (payload, version) => {
    await seed({ ...later.event, summary: 'Updated rehearsal' });
    return prepare(payload, version);
  });
  await expect(changeLocalWeeklySeries(deps(), request)).rejects.toMatchObject({ code: 'resource_changed' });
  const retry = openSeriesChange(first.source_id, 'end');
  await expect(changeLocalWeeklySeries(deps(), { ...retry, expected_incarnation: 'replaced' }))
    .rejects.toMatchObject({ code: 'resource_changed' });
  expect(collection.table.get(first.source_id)?.event.status).toBe('confirmed');
  expect(collection.table.get(later.source_id)?.event).toMatchObject({ summary: 'Updated rehearsal', status: 'confirmed' });
});

it('keeps the calendar days when creating and moving a multi-day all-day series', async () => {
  const result = await createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(db), {
    ...weeklyEvent(), is_all_day: true, start_at: Date.UTC(2026, 10, 1), end_at: Date.UTC(2026, 10, 3),
    repeat: { frequency: 'weekly', until_date: '2026-11-08' },
  });
  if (!('series' in result)) throw new Error('Expected a weekly series.');
  const readSeries = () => collection.table.listSnapshots({ recurring_event_id: result.series.source_id });
  const rows = readSeries();
  expect(rows.map(({ event }) => [event.start_at, event.end_at])).toEqual([
    [Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 3)], [Date.UTC(2026, 10, 8), Date.UTC(2026, 10, 10)],
  ]);
  const dates = rows.map(({ source_id }, i) => ({
    source_id, start_at: Date.UTC(2026, 10, 3 + i * 7), end_at: Date.UTC(2026, 10, 5 + i * 7),
  }));
  await changeLocalWeeklySeries(deps(), rescheduleRequest(dates));
  expect(readSeries().map(row => row.event)).toEqual(dates.map(date => expect.objectContaining({ ...date, is_all_day: true })));
});

it('leaves a local weekly save retryable if a later occurrence fails to write', async () => {
  const input = weeklyEvent(), store = createCalendarEventCreationStore(db);
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, repeat: { frequency: 'weekly' } }))
    .rejects.toMatchObject({ code: 'invalid_args' });
  await expect(createOwnerCalendarEvent(deps(), store, {
    ...input, start_at: Date.parse('2026-03-01T10:30Z'), end_at: Date.parse('2026-03-01T11:30Z'),
    repeat: { frequency: 'weekly', until_date: '2026-03-08' },
  })).rejects.toMatchObject({ code: 'invalid_args', message: expect.stringContaining('2026-03-08 falls in a clock change') });
  db.exec(`CREATE TRIGGER reject_occurrence BEFORE INSERT ON ${collection.table.tableName}
    WHEN NEW.source_id LIKE 'local-weekly-%-3' BEGIN SELECT RAISE(ABORT, 'Occurrence write failed'); END;`);
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toThrow('Occurrence write failed');
  expect(store.get(input.creation_id)).toBeUndefined();
  expect(collection.table.list({}).map(row => row.source_id)).toEqual([ref.source_id]);
  expect(events).toEqual([]);
  db.exec('DROP TRIGGER reject_occurrence');
  expect(await createOwnerCalendarEvent(deps(), store, input)).toHaveProperty('series.local', true);
  expect(events).toHaveLength(5);
});

it('saves a weekly event on several weekdays at once, each weekday a series that moves or ends without the others', async () => {
  const input: CalendarEventCreateRequest = { ...weeklyEvent(), start_at: Date.parse('2026-11-02T17:00:00Z'), end_at: Date.parse('2026-11-02T18:00:00Z'),
    repeat: { frequency: 'weekly', days: ['mon', 'wed'], every_weeks: 2, until_date: '2026-12-02' } };
  const store = createCalendarEventCreationStore(db);
  const weekdays = () => {
    const rows = collection.table.listSnapshots({ limit: 100 }).filter(row => row.event.recurring_event_id)
      .sort((a, b) => a.event.start_at - b.event.start_at);
    return [...new Set(rows.map(row => row.event.recurring_event_id))].map(id => rows.filter(row => row.event.recurring_event_id === id));
  };
  // Nothing is kept when one weekday's dates cannot all be written.
  db.exec(`CREATE TRIGGER reject_wednesday BEFORE INSERT ON ${collection.table.tableName}
    WHEN NEW.start_at = ${Date.parse('2026-11-18T17:00:00Z')} BEGIN SELECT RAISE(ABORT, 'Occurrence write failed'); END;`);
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toThrow('Occurrence write failed');
  expect([weekdays(), store.get(input.creation_id)]).toEqual([[], undefined]);
  db.exec('DROP TRIGGER reject_wednesday');

  const created = await createOwnerCalendarEvent(deps(), store, input);
  const [monday, wednesday] = weekdays();
  expect(created).toMatchObject({ series: { source_id: monday![0]!.event.recurring_event_id, local: true, start_at: input.start_at } });
  const dates = (rows: typeof monday) => rows!.map(row => new Date(row.event.start_at).toISOString().slice(0, 13));
  expect([dates(monday), dates(wednesday)]).toEqual([['2026-11-02T17', '2026-11-16T17', '2026-11-30T17'], ['2026-11-04T17', '2026-11-18T17', '2026-12-02T17']]);
  expect(await createOwnerCalendarEvent(deps(), store, input)).toEqual(created);
  expect(events).toHaveLength(6);

  // Wednesdays end from the second one; Mondays move to an hour later, still two weeks apart.
  await changeLocalWeeklySeries(deps(), openSeriesChange(wednesday![1]!.source_id, 'end'));
  const moved = monday!.map(({ source_id, event }) => ({ source_id, start_at: event.start_at + 3_600_000, end_at: event.end_at + 3_600_000 }));
  await changeLocalWeeklySeries(deps(), rescheduleRequest(moved));
  const [mondays, wednesdays] = weekdays();
  expect(dates(mondays)).toEqual(['2026-11-02T18', '2026-11-16T18', '2026-11-30T18']);
  expect(wednesdays!.map(row => row.event.status)).toEqual(['confirmed', 'cancelled', 'cancelled']);
});

it('saves a monthly event as one series, which moves together on a weekday and only ends by date', async () => {
  // Monday 2 November 2026, 09:00 in Los Angeles.
  const input: CalendarEventCreateRequest = { ...weeklyEvent(), start_at: Date.parse('2026-11-02T17:00:00Z'), end_at: Date.parse('2026-11-02T18:00:00Z'),
    repeat: { frequency: 'monthly', on: [{ nth: 1, weekday: 'mon' }], until_date: '2027-03-31' } };
  const store = createCalendarEventCreationStore(db);
  expect((await listCalendarEventDestinations(deps())).destinations).toMatchObject([{ can_repeat_weekly: true, can_repeat_monthly: true }]);
  const rowsOf = (series: string) => collection.table.listSnapshots({ recurring_event_id: series });
  const dates = (series: string) => rowsOf(series).map(row => new Date(row.event.start_at).toISOString().slice(0, 13));
  const open = (source_id: string) => getCalendarEvent(deps(), { slug: 'local', source_id }).local_weekly_series!;

  const monday = await createOwnerCalendarEvent(deps(), store, input);
  if (!('series' in monday)) throw new Error('Expected a series.');
  const mondays = monday.series.source_id;
  expect(mondays).toBe(`local-weekly-${input.creation_id}`);
  expect(dates(mondays)).toEqual(['2026-11-02T17', '2026-12-07T17', '2027-01-04T17', '2027-02-01T17', '2027-03-01T17']);
  expect(await createOwnerCalendarEvent(deps(), store, input)).toEqual(monday);
  // From December on, an hour later.
  const later = rowsOf(mondays).slice(1);
  expect(open(later[0]!.source_id).reschedule?.occurrences.map(date => date.week_offset)).toEqual([0, 4, 8, 12]);
  await changeLocalWeeklySeries(deps(), rescheduleRequest(later.map(({ source_id, event }) => ({ source_id, start_at: event.start_at + 3_600_000, end_at: event.end_at + 3_600_000 }))));
  expect(dates(mondays)).toEqual(['2026-11-02T17', '2026-12-07T18', '2027-01-04T18', '2027-02-01T18', '2027-03-01T18']);

  const fifteenth = await createOwnerCalendarEvent(deps(), store, { ...input, creation_id: '0f5e7c1c-6d6e-4d0a-9a53-0d3c1b1a7e15',
    start_at: Date.parse('2026-11-15T17:00:00Z'), end_at: Date.parse('2026-11-15T18:00:00Z'), repeat: { frequency: 'monthly', on: [{ day: 15 }], until_date: '2027-02-28' } });
  if (!('series' in fifteenth)) throw new Error('Expected a series.');
  const byDate = fifteenth.series.source_id;
  expect(byDate).toBe('local-dates-0f5e7c1c-6d6e-4d0a-9a53-0d3c1b1a7e15');
  expect(dates(byDate)).toEqual(['2026-11-15T17', '2026-12-15T17', '2027-01-15T17', '2027-02-15T17']);
  const [, second, third] = rowsOf(byDate);
  expect(open(second!.source_id)).toMatchObject({ remaining_count: 3 });
  expect(open(second!.source_id).reschedule).toBeUndefined();
  await changeLocalWeeklySeries(deps(), openSeriesChange(second!.source_id, 'skip'));
  await changeLocalWeeklySeries(deps(), openSeriesChange(third!.source_id, 'end'));
  expect(rowsOf(byDate).map(row => row.event.status)).toEqual(['confirmed', 'cancelled', 'cancelled', 'cancelled']);
});

it('creates a canonical event once and recovers the same save through another receipt-store handle', async () => {
  const input = newEvent(), write = vi.spyOn(collection.provider, 'createEvent');
  const store = createCalendarEventCreationStore(db);
  const result = await createOwnerCalendarEvent(deps(), store, input);
  if (!('snapshot' in result)) throw new Error('A local create returns an event.');
  expect(result.snapshot.event).toMatchObject({ summary: input.summary, calendar_id: 'local', location: 'Room 3',
    description: 'Agenda notes', start_at: NOW, end_at: input.end_at, is_all_day: false });
  expect(collection.table.get(result.snapshot.event.source_id)?.event.summary).toBe(input.summary);
  expect(events).toHaveLength(1);
  const reloaded = createCalendarEventCreationStore(db);
  expect(await createOwnerCalendarEvent(deps(), reloaded, input)).toEqual(result);
  expect(write).toHaveBeenCalledTimes(1);
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, summary: 'Different draft' })).rejects.toMatchObject({ code: 'conflict' });
  expect(write).toHaveBeenCalledTimes(1);
});

it('keeps an uncertain create claimed across retries and concurrent submissions', async () => {
  const input = newEvent(), store = createCalendarEventCreationStore(db);
  let fail!: (reason: Error) => void;
  const write = vi.spyOn(collection.provider, 'createEvent').mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  const first = createOwnerCalendarEvent(deps(), store, input);
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  fail(new Error('Provider response lost.'));
  await expect(first).rejects.toMatchObject({ code: 'outcome_unknown' });
  const reopenedDb = new Database(db.serialize());
  try {
    await expect(createOwnerCalendarEvent(deps(), createCalendarEventCreationStore(reopenedDb), input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  } finally { reopenedDb.close(); }
  expect(write).toHaveBeenCalledTimes(1);
  expect(events).toHaveLength(0);
});

it('refuses unwritable destinations, changed connections and invalid dates before a create', async () => {
  const store = createCalendarEventCreationStore(db), input = newEvent();
  const write = vi.spyOn(collection.provider, 'createEvent');
  for (const patch of [{ summary: ' ' }, { end_at: NOW }, { start_at: NaN }, { is_all_day: true },
    { timezone: 'Invalid/Zone' }, { description: '💡'.repeat(70_000) }, { send_invitations: true as const },
    { guests: [{ email: 'guest@example.com' }] }]) {
    await expect(createOwnerCalendarEvent(deps(), store, { ...input, ...patch })).rejects.toMatchObject({ code: 'invalid_args' });
  }
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, calendar_id: 'not-this-calendar' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, guests: [{ email: 'guest@example.com' }], send_invitations: true }))
    .rejects.toMatchObject({ code: 'forbidden' });
  await expect(createOwnerCalendarEvent(deps(), store, { ...input, expected_incarnation: 'old' })).rejects.toMatchObject({ code: 'resource_changed' });
  instances.updateAuthState('calendar', 'local', { auth_state: 'expired' });
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(write).not.toHaveBeenCalled();
  expect(store.get(input.creation_id)).toBeUndefined();
});

it('lists live writable calendars and fences a connection replaced while its destinations load', async () => {
  expect(await listCalendarEventDestinations(deps())).toMatchObject({ destinations: [{ slug: 'local', calendar_id: 'local', name: 'On this server' }], unavailable: [] });
  vi.spyOn(collection.provider, 'listWritableCalendars').mockImplementationOnce(async () => {
    instances.delete('calendar', 'local');
    instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
    return [{ calendar_id: 'local', name: 'Old calendar' }];
  });
  const result = await listCalendarEventDestinations(deps());
  expect(result.destinations).toEqual([]);
  expect(result.unavailable).toMatchObject([{ slug: 'local' }]);
});

it('honors disabled native writes even with stale writable caps, including at provider handoff', async () => {
  const store = createCalendarEventCreationStore(db), input = newEvent();
  const disable = () => instances.upsert({ ...instances.get('calendar', 'local')!, config: { native_write_enabled: false } });
  const write = vi.spyOn(collection.provider, 'createEvent');
  disable();
  expect((await listCalendarEventDestinations(deps())).destinations).toEqual([]);
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'forbidden' });
  expect(store.get(input.creation_id)).toBeUndefined(); expect(write).not.toHaveBeenCalled();
  instances.upsert({ ...instances.get('calendar', 'local')!, config: {} });
  let sent = false;
  write.mockImplementationOnce(async (_id, _event, beforeSend) => {
    disable(); beforeSend!(); sent = true; throw new Error('Must not send after writes are disabled.');
  });
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  expect(sent).toBe(false); expect(events).toHaveLength(0);
});

it('does not mirror or resend a create whose provider response names another calendar', async () => {
  const store = createCalendarEventCreationStore(db), input = newEvent();
  const original = collection.provider.createEvent.bind(collection.provider);
  const write = vi.spyOn(collection.provider, 'createEvent').mockImplementationOnce(async (...args) => {
    const payload = await original(...args);
    return { ...payload, event: { ...payload.event, calendar_id: 'another-calendar' } };
  });
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  expect(write).toHaveBeenCalledTimes(1); expect(events).toHaveLength(0);
  expect(collection.table.list({})).toHaveLength(1);
});

it('rechecks the calendar binding at provider handoff and leaves a replacement warehouse untouched', async () => {
  const store = createCalendarEventCreationStore(db), input = newEvent();
  let sent = false;
  vi.spyOn(collection.provider, 'createEvent').mockImplementationOnce(async (_id, _event, beforeSend) => {
    instances.delete('calendar', 'local');
    instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {}, caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
    beforeSend!();
    sent = true;
    throw new Error('Must not reach the provider.');
  });
  await expect(createOwnerCalendarEvent(deps(), store, input)).rejects.toMatchObject({ code: 'outcome_unknown' });
  expect(sent).toBe(false); expect(events).toHaveLength(0);
});

it('refuses deletion when the local calendar stops during preparation', async () => {
  const input = deletion();
  vi.spyOn(collection.provider, 'deleteEvent').mockImplementationOnce(async () => { await collection.close(); });
  await expect(deleteCalendarEvent(deps(), input)).rejects.toMatchObject({ code: 'unavailable' });
  expect(collection.table.get(ref.source_id)).not.toBeNull(); expect(events).toHaveLength(0);
  expect(getCalendarEvent(deps(), ref).deletable).toBeUndefined();
});

it('does not accept absence from a stopped local calendar as deletion proof', async () => {
  const input = deletion();
  await deleteCalendarEvent(deps(), input); await collection.close();
  expect(() => checkCalendarEventDeletion(deps(), input)).toThrow('unavailable');
});
