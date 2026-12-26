import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { CalendarEventCreateRequest, CalendarEventUpdateRequest, CalendarLocalSeriesChangeRequest, CalendarOverlapRequest, CalendarTaskIdentity, CollectionRecord, Task } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../../backend/server/src/storage/blob-store.js';
import { createCalendarEventCreationStore } from '../../../../backend/server/src/storage/calendar-event-creations.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../../../../backend/server/src/storage/work-entity-store.js';
import { createInstanceStore } from '../../../../backend/server/src/collections/instance-store.js';
import { createCalendarCollection } from '../../../../backend/server/src/collections/calendar/calendar-collection.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../../../../backend/server/src/collections/calendar/local-provider.js';
import { createOwnerCalendarEvent, listCalendarEventDestinations } from '../../../../backend/server/src/collections/calendar/event-create-handler.js';
import { getCalendarEvent, updateCalendarEvent } from '../../../../backend/server/src/collections/calendar/local-event-handler.js';
import { changeLocalWeeklySeries } from '../../../../backend/server/src/collections/calendar/local-weekly-series.js';
import { readCalendarAvailability, readCalendarOverlaps } from '../../../../backend/server/src/collections/calendar/event-overlaps.js';
import { readTaskCalendarBlocks } from '../../../../backend/server/src/collections/calendar/task-block-reader.js';
import { createSessionSignupCalendarSource } from '../../../../backend/server/src/collections/calendar/session-signup-events.js';

/** Actual creation handler, calendar mirror and SQLite receipts survive browser
 * reload. Only the calendar provider and transport interruptions are controlled. */
export const installCalendarRecoveryFixture = async (page: Page,
  other?: (method: string, args: Record<string, unknown>) => unknown | Promise<unknown>,
  options?: { local?: true; availability?: true; readTask?: (id: string) => Task | null }) => {
  const dir = mkdtempSync(join(tmpdir(), 'recued-calendar-recovery-provider-')), db = new Database(':memory:');
  const bus = createWarehouseEventBus(), instances = createInstanceStore({ db });
  const creations = createCalendarEventCreationStore(db);
  let work: WorkEntityStore | undefined;
  const writeBooking: WorkEntityStore['writeBooking'] = (input, at) => {
    if (!work) {
      ensureWorkEntitySchema(db);
      work = createWorkEntityStore(db);
      work.registerSource({ id: 'recued.booking', top_tier_kind: 'booking', source_kind: 'builtin', source_label: 'Bookings', write_capable: true });
    }
    return work.writeBooking(input, at);
  };
  const now = () => Date.parse('2026-10-31T12:00:00Z');
  const enroll = () => instances.upsert({ platform: 'calendar', slug: 'work', adapter_type: options?.local ? 'local' : 'gcal', config: {},
    caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: now() });
  enroll();
  let available = true, inviteSupported = true, listFailure = false, loseReply = false, providerCalls = 0;
  let repeatSupported = false;
  let loseSeriesReply = false;
  let hold = false, release: (() => void) | undefined;
  let holdOverlap = false, failOverlap = false, releaseOverlap: (() => void) | undefined;
  const overlapRequests: CalendarOverlapRequest[] = [];
  const sources: string[] = [], requests: CalendarEventCreateRequest[] = [];
  const local = createLocalCalendarProvider({ slug: 'work', readEvent: (id): import('@recued/contracts').CanonicalEvent | null => collection.table.get(id)?.event ?? null, now });
  const provider = options?.local ? local : { ...local, kind: 'gcal' as const,
    listWritableCalendars: async () => available ? [{
      calendar_id: 'primary', name: 'Work calendar',
      ...(inviteSupported ? { can_invite: true as const } : {}),
      ...(repeatSupported ? { can_repeat_weekly: true as const } : {}),
    }] : [],
    createEvent: async (calendar: string, event: Parameters<ReturnType<typeof createLocalCalendarProvider>['createEvent']>[1], beforeSend?: () => void) => {
      beforeSend?.(); const number = ++providerCalls;
      if (hold) { hold = false; await new Promise<void>(done => { release = done; }); }
      const source_id = `event-${number}`; sources.push(source_id);
      return { description_bytes: Buffer.byteLength(event.description ?? ''), event: { ...event,
        calendar_id: calendar, source_id, ical_uid: `${source_id}@fixture`, summary: event.summary ?? '',
        start_at: event.start_at!, end_at: event.end_at!, timezone: event.timezone!, is_all_day: event.is_all_day!,
        status: 'confirmed' as const, created_at: 1, updated_at: 1 } };
    },
  };
  const collection = createCalendarCollection({ db, slug: 'work', provider, bus, blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: 4 * 1024 * 1024, reservePct: 10, surface: 'collection:calendar:work' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 4 * 1024 * 1024, expansion_past_days: 30, expansion_future_days: 90 }) });
  const deps = { instances, getCollection: (slug: string) => slug === 'work' ? collection : undefined, usualAlertMinutes: () => 15, ...(options?.local ? { now } : {}) };
  const records = (): CollectionRecord[] => {
    const ids = options?.local ? collection.table.list({}).map(row => row.source_id) : sources.filter(id => collection.table.get(id));
    return ids.map(source_id => getCalendarEvent(deps, { slug: 'work', source_id }).record);
  };
  const rpc = async (method: string, raw: unknown) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    try {
      const extra = await other?.(method, args);
      if (extra !== undefined) return extra;
      if (method === 'server.timezone.get') return { result: { resolved_zone: 'America/Los_Angeles' } };
      if (method === 'collection.calendar.event.availability' && options?.availability)
        return { result: readCalendarAvailability({ ...deps, now }, raw as CalendarOverlapRequest, work?.listConfirmedBookingOverlaps ?? (() => [])) };
      if (method === 'collection.calendar.event.overlaps') {
        overlapRequests.push(structuredClone(raw as CalendarOverlapRequest));
        if (holdOverlap) { holdOverlap = false; await new Promise<void>(done => { releaseOverlap = done; }); }
        if (failOverlap) throw Error('The calendar read was interrupted.');
        return { result: readCalendarOverlaps(deps, raw as CalendarOverlapRequest, work?.listConfirmedBookingOverlaps) };
      }
      if (work && method === 'work_entity.get' && args.kind === 'booking' && typeof args.id === 'string') {
        const booking = work.readBooking(args.id);
        return { result: { entity: booking ? { ...booking, _kind: 'booking' } : null } };
      }
      if (work && method === 'work_entity.list' && args.kind === 'booking')
        return { result: { entities: work.listBookings().map(booking => ({ ...booking, _kind: 'booking' })), total: work.countBookings() } };
      if (work && method === 'work_entity.source.list') return { result: { sources: work.listSources() } };
      if (method === 'collection.calendar.event.destinations') {
        if (listFailure) throw Error('The calendar list was interrupted.');
        return { result: { ...await listCalendarEventDestinations(deps), ...(options?.readTask ? { task_blocks_available: true } : {}) } };
      }
      if (method === 'collection.calendar.event.create') {
        requests.push(structuredClone(raw as CalendarEventCreateRequest));
        const result = await createOwnerCalendarEvent(deps, creations, raw as CalendarEventCreateRequest, undefined, options?.readTask);
        if (loseReply) { loseReply = false; return { error: { code: 'timeout', message: 'The creation reply was lost.' } }; }
        return { result };
      }
      if (method === 'collection.calendar.event.get') return { result: getCalendarEvent(deps, { slug: 'work', source_id: String(args.source_id) }) };
      if (method === 'collection.calendar.event.update' && options?.local) return { result: await updateCalendarEvent(deps, raw as CalendarEventUpdateRequest) };
      if (method === 'collection.calendar.event.series.change' && options?.local) {
        const request = raw as CalendarLocalSeriesChangeRequest;
        const ids = await changeLocalWeeklySeries(deps, request);
        if (loseSeriesReply) { loseSeriesReply = false; return { error: { code: 'timeout', message: 'The series reply was lost.' } }; }
        const snapshot = getCalendarEvent(deps, request);
        return { result: request.action === 'reschedule'
          ? { snapshot, cancelled_record_ids: [], rescheduled_record_ids: ids }
          : request.action === 'alert' ? { snapshot, cancelled_record_ids: [], alerted_record_ids: ids }
          : { snapshot, cancelled_record_ids: ids } };
      }
      if (method === 'collection.listInstances' && (args.platform === undefined || args.platform === 'calendar')) return { result: { instances: instances.list('calendar') } };
      if (method === 'collection.list' && args.platform === 'calendar') {
        const range = args.calendar_window as { from: number; before: number } | undefined, filters = args.filters as { is_all_day?: boolean } | undefined;
        const matched = records().filter(record => (!range || Number(record.hot_fields.start_at) < range.before && Number(record.hot_fields.end_at) > range.from)
          && (filters?.is_all_day === undefined || record.hot_fields.is_all_day === filters.is_all_day));
        const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 100);
        return { result: { records: matched.slice(offset, offset + limit), total: matched.length } };
      }
      if (method === 'collection.get' && args.platform === 'calendar') return { result: { record: records().find(record => record.record_id === args.record_id) ?? null } };
      return undefined;
    } catch (error) { return { error: { code: String((error as { code?: string }).code ?? 'unavailable'), message: error instanceof Error ? error.message : String(error) } }; }
  };
  await page.exposeFunction('__calendarRecoveryRpc', rpc);
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __calendarRecoveryRpc(method: string, args: unknown): Promise<unknown> }).__calendarRecoveryRpc(method, args) });
  });
  return { rpc, requests, records, overlapRequests, writeBooking,
    signupCalendar: createSessionSignupCalendarSource(instances, deps.getCollection),
    scheduledTime: (task: CalendarTaskIdentity, limit: number, offset: number) => readTaskCalendarBlocks({ ...deps, now }, creations, task, limit, offset),
    holdNextOverlap: () => { holdOverlap = true; }, failOverlaps: (value: boolean) => { failOverlap = value; },
    overlapPending: () => releaseOverlap !== undefined, releaseOverlap: () => { const done = releaseOverlap; releaseOverlap = undefined; done?.(); },
    setInvitations: (value: boolean) => { inviteSupported = value; }, providerCalls: () => providerCalls, loseNextReply: () => { loseReply = true; }, holdNextProvider: () => { hold = true; },
    setWeeklyRepeat: (value: boolean) => { repeatSupported = value; },
    loseNextSeriesReply: () => { loseSeriesReply = true; },
    seed: async (input: Partial<Pick<CalendarEventCreateRequest, 'summary' | 'description' | 'location' | 'start_at' | 'end_at' | 'timezone' | 'is_all_day'>> = {}) => {
      const destination = (await listCalendarEventDestinations(deps)).destinations[0]!;
      const result = await createOwnerCalendarEvent(deps, creations, { slug: destination.slug, calendar_id: destination.calendar_id,
        expected_incarnation: destination.incarnation, creation_id: randomUUID(), summary: 'Original planning', description: 'Original notes', location: 'Room 2',
        start_at: Date.parse('2026-10-28T16:00:00Z'), end_at: Date.parse('2026-10-28T17:00:00Z'), timezone: 'America/New_York', is_all_day: false, ...input });
      if (!('snapshot' in result)) throw new Error('Seed a single event.');
      return result;
    },
    get: (source_id: string) => getCalendarEvent(deps, { slug: 'work', source_id }),
    pending: () => release !== undefined, release: () => { const done = release; release = undefined; done?.(); },
    setAvailable: (value: boolean) => { available = value; }, failCalendarList: (value: boolean) => { listFailure = value; },
    async dispose() { release?.(); releaseOverlap?.(); await collection.close(); bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
};
