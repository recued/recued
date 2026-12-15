import { once } from 'node:events';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { DAY_MS, type CanonicalEvent } from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection } from '@recued/storage';
import { createCalendarBusyShares } from '../../calendar-busy-share.js';
import { createCalendarBusyShareReader } from '../../collections/calendar/busy-share-reader.js';
import { createCalendarTable } from '../../collections/calendar/calendar-table.js';
import { LOCAL_CALENDAR_CAPS } from '../../collections/calendar/local-provider.js';
import { createInstanceStore } from '../../collections/instance-store.js';
import { createReceptionPortHandler } from '../../ports/reception/handler.js';
import { createPreviewHashStore } from '../../ports/reception/preview-hash.js';
import { createReceptionRateLimiter } from '../../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../../ports/reception/registry-cache.js';
import { createPublicEndpointRegistryStore } from '../../storage/public-endpoint-registry-store.js';
import { ensureReceptionSchema } from '../../storage/reception-store.js';
import type { WsClient } from '../../ws-server.js';

export const BUSY_SHARE_NOW = Date.parse('2026-10-31T19:00:00Z');

export const startCalendarBusyShareFixture = async () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const previewStore = createPreviewHashStore();
  const cache = createReceptionRegistryCache();
  const limit = createReceptionRateLimiter({ db });
  const auditLog = createAuditLogStore(createInMemoryCollection(), createInMemoryCollection());
  const getStore = () => registry;
  let at = BUSY_SHARE_NOW, base = '', paused = false, availableUntil = at + 40 * DAY_MS;
  const now = () => at;
  const getPepper = () => Buffer.alloc(32, 6);
  const getShareBaseUrl = () => base;
  const instance = { platform: 'calendar', slug: 'team', adapter_type: 'graph', config: {},
    caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: now() } as const;
  const instances = createInstanceStore({ db, now });
  instances.upsert(instance);
  const local = createCalendarTable({ db, slug: 'local' });
  const outlook = createCalendarTable({ db, slug: 'team' });
  const calendars = createCalendarBusyShareReader(instances, slug => {
    if (slug === 'local') return { stopped: false, table: local, provider: { kind: 'local' } };
    if (slug !== 'team') return undefined;
    return { stopped: false, table: outlook, provider: {
      kind: 'graph',
      bookingAvailability: () => [{ calendar_id: 'people-private', name: 'People Ops', synced: {
        start: BUSY_SHARE_NOW - DAY_MS, end: availableUntil, stale_at: now() + DAY_MS,
      } }],
    } };
  }, now);
  const shares = createCalendarBusyShares({ db, calendars, getPepper, getShareBaseUrl, now, auditLog });
  const rpcDeps = {
    calendarBusyShares: shares, getStore, getPreviewStore: () => previewStore,
    getPepper, getShareBaseUrl, auditLog, broadcast: () => {}, now,
  };
  const client = { instance_id: 'busy-share-owner', client_kind: 'webclient' } as WsClient;
  const handler = createReceptionPortHandler({
    calendarBusyShares: shares, getStore, getCache: () => cache, getRateLimiter: () => limit, getPepper, now,
    isPaused: () => paused,
  });
  const server = createServer((req, res) => {
    void handler(req, res).catch(cause => res.destroy(cause instanceof Error ? cause : undefined));
  });
  const add = (
    table: 'local' | 'outlook', source_id: string, start: string, end: string, fields: Partial<CanonicalEvent> = {},
  ) => {
    const event: CanonicalEvent = {
      calendar_id: table === 'local' ? 'local' : 'people-private',
      source_id, ical_uid: source_id + '@example.test', summary: 'Private ' + source_id,
      description: 'Private event notes', location: 'Room 97',
      organizer: { email: 'organizer@example.test', display_name: 'Event Host' },
      attendees: [{ email: 'guest@example.test', display_name: 'Private Guest', response_status: 'accepted' }],
      start_at: Date.parse(start), end_at: Date.parse(end), timezone: 'America/Los_Angeles',
      is_all_day: false, status: 'confirmed', created_at: now(), updated_at: now(), ...fields,
    };
    (table === 'local' ? local : outlook).upsert({
      event, size_bytes: Buffer.byteLength(event.description ?? ''), body_inline: event.description, now: now(),
    });
  };
  const close = async () => {
    try {
      if (server.listening) await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    } finally { db.close(); }
  };
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No calendar subscription listener.');
    base = 'http://127.0.0.1:' + address.port;
    return {
      db, shares, rpcDeps, client, auditLog, now, add, close,
      advance: (ms: number) => { at += ms; },
      pause: (value: boolean) => { paused = value; },
      coverThrough: (time: number) => { availableUntil = time; },
      replaceOutlook: () => { instances.delete('calendar', 'team'); instances.upsert(instance); },
    };
  } catch (cause) { await close(); throw cause; }
};
