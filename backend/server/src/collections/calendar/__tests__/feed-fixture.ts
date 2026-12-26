import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../storage/blob-store.js';
import { makeCollectionHandlers } from '../../collection-handler.js';
import { createCollectionRegistry } from '../../registry.js';
import { composeCalendarStack } from '../compose.js';
import { createCalendarFeedAdapterFactory, createCalendarFeedReader } from '../feed-provider.js';
import type { CalendarCollection } from '../calendar-collection.js';
import { createCalendarTimeBlocks } from '../time-blocks.js';
import { createLocalCalendarAdapterFactory, LOCAL_CALENDAR_CAPS } from '../local-provider.js';

export const FEED_URL = 'https://calendar.example.test/term.ics?key=fixture';
export const FEED_NOW = Date.parse('2026-12-01T12:00:00Z');

export const calendarFeed = (...events: string[][]): string => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Recued//Feed fixture//EN',
  ...events.flatMap(properties => ['BEGIN:VEVENT', ...properties, 'END:VEVENT']), 'END:VCALENDAR', '',
].join('\r\n');

export const feedEvent = (uid: string, title: string, start: string, end: string): string[] =>
  [`UID:${uid}`, `SUMMARY:${title}`, `DTSTART:${start}`, `DTEND:${end}`];

export const initialFeed = () => calendarFeed(
  feedEvent('assembly', 'School assembly', '20261202T140000Z', '20261202T150000Z'),
  feedEvent('practice', 'Team practice', '20261202T160000Z', '20261202T170000Z'),
);
export const changedFeed = () => calendarFeed(
  feedEvent('assembly', 'School assembly moved', '20261202T180000Z', '20261202T190000Z'),
  ['UID:practice', 'STATUS:CANCELLED'],
);

export const newCalendarFeedFixture = (pollMs?: number, options?: {
  timeBlocks?: boolean;
  readBookingsForCalendar?: NonNullable<Parameters<typeof makeCollectionHandlers>[0]>['readBookingsForCalendar'];
  usualCalendarAlertMinutes?: () => number | null;
  /** Kinds of calendar beside a feed and Recued's own. */
  factories?: Parameters<typeof composeCalendarStack>[2]['factories'];
}) => {
  const temp = mkdtempSync(join(tmpdir(), 'calendar-feed-fixture-'));
  const db = new Database(':memory:');
  const registry = createCollectionRegistry();
  const bus = createWarehouseEventBus();
  const secrets = new Map<string, string>();
  const calls: string[] = [];
  let body = initialFeed(), status = 200, clock = FEED_NOW;
  const now = () => clock;
  const read = createCalendarFeedReader({ now, timeZone: () => 'UTC', fetch: async url => {
    calls.push(url);
    return { url, status, status_text: '', headers: {}, redirects: [], truncated: false, body: Buffer.from(body) };
  } });
  const stack = composeCalendarStack(db, {
    blobs: createBlobStore(join(temp, 'blobs')), bus,
    getGate: () => createStorageGate({ surface: 'calendar-feed-fixture', quota: 32 * 1024 * 1024, reservePct: 0 }),
  }, {
    now, factories: [createCalendarFeedAdapterFactory(read, now, pollMs), createLocalCalendarAdapterFactory({
      now,
      readEvent: (slug, source_id) => (registry.get('calendar', slug) as CalendarCollection | undefined)?.table.get(source_id)?.event ?? null,
    }), ...(options?.factories ?? [])],
    readCalendarFeed: read, getCollectionRegistry: () => registry,
    accountStore: {
      async get(key) { return secrets.get(key) ?? null; },
      async set(key, value) { secrets.set(key, value); },
      async delete(key) { secrets.delete(key); },
    },
  });
  const handlers = makeCollectionHandlers({ registry, calendarEnroll: stack.enrollDeps, now,
    ...(options?.timeBlocks ? { calendarTimeBlocks: createCalendarTimeBlocks(db) } : {}),
    ...(options?.readBookingsForCalendar ? { readBookingsForCalendar: options.readBookingsForCalendar } : {}),
    ...(options?.usualCalendarAlertMinutes ? { usualCalendarAlertMinutes: options.usualCalendarAlertMinutes } : {}),
  })!.handlers;
  const client = { instance_id: 'calendar-feed-webclient', client_kind: 'webclient' } as
    Parameters<typeof handlers['collection.calendar.feed.enroll']>[1];
  return {
    db, stack, secrets, calls, client, handlers, read,
    async startLocalCalendar() {
      stack.instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {},
        caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: null });
      await stack.startAll();
    },
    setFeed(text: string) { body = text; status = 200; },
    fail() { status = 503; },
    advance(ms: number) { clock += ms; },
    async close() {
      try { await stack.disposeAll(); }
      finally { bus.dispose(); db.close(); rmSync(temp, { recursive: true, force: true }); }
    },
  };
};
