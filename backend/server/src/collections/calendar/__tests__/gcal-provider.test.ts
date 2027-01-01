/** D-117 Phase 3 — Google Calendar adapter tests.
 *
 *  Covers:
 *    - Canonical mapping for timed + all-day + cancelled events,
 *      recurrence + conference URL + reminders + attendees.
 *    - connect: cached access token vs token-refresh path.
 *    - initialScan: timeMin/timeMax window, streaming onEvent, abort,
 *      pagination, sync-token persistence, cancelled skipping.
 *    - startSync: sync-token use, 410 expiration → full rescan,
 *      'deleted' event emission, new cursor persisted, the window listed
 *      again as it moves.
 *    - Write-back (create / update / delete / rsvp): verified-success,
 *      scope handling, self-attendee detection, error-code mapping.
 *    - Factory probe: full caps sheet on 2xx, auth error on 401.
 *
 *  No live network — a routing fetcher returns canned responses per URL.
 */

import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CalendarAdapterError, calendarEventRepeatRule } from '@recued/contracts';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../../mail/oauth.js';
import {
  canonicalizeGcalEvent,
  createGcalAdapterFactory,
  createGcalProvider,
  type GcalEvent,
  type GcalEventAttendee,
  type GcalProviderConfig,
} from '../gcal-provider.js';
import type { CalendarSyncEvent, CalendarSyncOutcome } from '../provider.js';

// ────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────

const makeStore = (
  seed: Record<string, string> = {},
): OAuthAccountStore & { data: Map<string, string> } => {
  const data = new Map<string, string>(Object.entries(seed));
  return {
    data,
    async get(k) {
      return data.get(k) ?? null;
    },
    async set(k, v) {
      data.set(k, v);
    },
    async delete(k) {
      data.delete(k);
    },
  };
};

const providerConfig: OAuthProviderConfig = {
  tokenUrl: 'https://oauth2.googleapis.com/token',
  clientId: 'cid',
  clientSecret: 'csecret',
};

interface Route {
  match: (url: string, init?: { method?: string }) => boolean;
  response: { status: number; body: unknown };
}

const makeRouter = (
  routes: Route[],
): { fetcher: HttpFetcher; calls: Array<{ url: string; method: string }> } => {
  const calls: Array<{ url: string; method: string }> = [];
  const fetcher: HttpFetcher = async (url, init) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method });
    for (const r of routes) {
      if (r.match(url, init)) {
        const body = r.response.body;
        return {
          status: r.response.status,
          ok: r.response.status >= 200 && r.response.status < 300,
          async json() {
            return body;
          },
          async text() {
            return typeof body === 'string' ? body : JSON.stringify(body);
          },
        };
      }
    }
    return {
      status: 404,
      ok: false,
      async json() {
        return { error: 'unmapped', url };
      },
      async text() {
        return `unmapped ${url}`;
      },
    };
  };
  return { fetcher, calls };
};

const mkConfig = (o: Partial<GcalProviderConfig> = {}): GcalProviderConfig => ({
  account_slug: 'work',
  expansion_future_days: 30,
  expansion_past_days: 7,
  poll_seconds: 60,
  ...o,
});

const seedStore = () =>
  makeStore({
    'gcal.work.access_token': 'at-seed',
    'gcal.work.expires_at': String(Date.now() + 3600_000),
    'gcal.work.refresh_token': 'rt-seed',
  });

const calendarListRoute = (entries: Array<{ id: string; summary?: string }>): Route => ({
  match: (u) => u.includes('/users/me/calendarList'),
  response: { status: 200, body: { items: entries } },
});

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup) await fn();
  cleanup = [];
});

// ────────────────────────────────────────────────────────────────
// canonicalizeGcalEvent
// ────────────────────────────────────────────────────────────────

describe('canonicalizeGcalEvent', () => {
  it('maps a timed event with organizer + attendees + recurrence', () => {
    const ev: GcalEvent = {
      id: 'evt-1_20260423T120000Z',
      iCalUID: 'uid-1@example.com',
      status: 'confirmed',
      summary: 'Weekly sync',
      description: 'body',
      location: 'Conf Rm A',
      start: { dateTime: '2026-04-23T12:00:00Z', timeZone: 'America/New_York' },
      end: { dateTime: '2026-04-23T13:00:00Z', timeZone: 'America/New_York' },
      organizer: { email: 'alice@x.com', displayName: 'Alice' },
      attendees: [
        { email: 'alice@x.com', self: true, responseStatus: 'accepted' },
        { email: 'bob@x.com', displayName: 'Bob', responseStatus: 'needsAction' },
      ],
      recurrence: ['RRULE:FREQ=WEEKLY'],
      recurringEventId: 'evt-1',
      hangoutLink: 'https://meet.google.com/xyz',
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 10 },
          { method: 'email', minutes: 60 },
        ],
      },
      created: '2026-04-20T00:00:00Z',
      updated: '2026-04-21T12:00:00Z',
    };
    const c = canonicalizeGcalEvent(ev, 'alice@x.com', 'Work');
    expect(c.source_id).toBe('evt-1_20260423T120000Z');
    expect(c.ical_uid).toBe('uid-1@example.com');
    expect(c.calendar_id).toBe('alice@x.com');
    expect(c.calendar_name).toBe('Work');
    expect(c.summary).toBe('Weekly sync');
    expect(c.start_at).toBe(Date.parse('2026-04-23T12:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-04-23T13:00:00Z'));
    expect(c.timezone).toBe('America/New_York');
    expect(c.is_all_day).toBe(false);
    expect(c.organizer).toEqual({ email: 'alice@x.com', display_name: 'Alice' });
    expect(c.attendees).toHaveLength(2);
    expect(c.attendees?.[0]).toEqual({
      email: 'alice@x.com',
      is_self: true,
      response_status: 'accepted',
    });
    expect(c.attendees?.[1].response_status).toBe('needs_action');
    expect(c.recurrence_rule).toBe('RRULE:FREQ=WEEKLY');
    expect(c.recurring_event_id).toBe('evt-1');
    expect(c.conference_url).toBe('https://meet.google.com/xyz');
    expect(c.reminders).toEqual([
      { method: 'popup', minutes: 10 },
      { method: 'email', minutes: 60 },
    ]);
    // 2026-12-24 — "no alert" is not "its calendar's default", which has none of its own either.
    const remindersOf = (reminders?: GcalEvent['reminders']) => canonicalizeGcalEvent({ ...ev, reminders }, 'alice@x.com').reminders;
    expect(remindersOf({ useDefault: false })).toEqual([]);
    expect(remindersOf({ useDefault: false, overrides: [] })).toEqual([]);
    expect(remindersOf({ useDefault: true })).toBeUndefined();
    expect(remindersOf()).toBeUndefined();
    expect(c.status).toBe('confirmed');
    expect(c.created_at).toBe(Date.parse('2026-04-20T00:00:00Z'));
    expect(c.updated_at).toBe(Date.parse('2026-04-21T12:00:00Z'));
  });

  it('maps an all-day event as midnight UTC with is_all_day=true', () => {
    const ev: GcalEvent = {
      id: 'birthday-1',
      iCalUID: 'bday@x.com',
      status: 'confirmed',
      summary: "Alice's birthday",
      start: { date: '2026-05-01', timeZone: 'America/Los_Angeles' },
      end: { date: '2026-05-02' },
      created: '2026-04-01T00:00:00Z',
      updated: '2026-04-01T00:00:00Z',
    };
    const c = canonicalizeGcalEvent(ev, 'primary');
    expect(c.is_all_day).toBe(true);
    expect(c.start_at).toBe(Date.parse('2026-05-01T00:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-05-02T00:00:00Z'));
    expect(c.timezone).toBe('America/Los_Angeles');
  });

  it('preserves cancelled status', () => {
    const ev: GcalEvent = {
      id: 'evt-cancelled',
      iCalUID: 'uid-c@x',
      status: 'cancelled',
      start: { dateTime: '2026-04-23T12:00:00Z' },
      end: { dateTime: '2026-04-23T13:00:00Z' },
      created: '2026-04-01T00:00:00Z',
      updated: '2026-04-20T00:00:00Z',
    };
    const c = canonicalizeGcalEvent(ev, 'primary');
    expect(c.status).toBe('cancelled');
  });

  it('falls back to event.id when iCalUID is missing', () => {
    const ev: GcalEvent = {
      id: 'evt-noical',
      status: 'confirmed',
      start: { dateTime: '2026-04-23T12:00:00Z' },
      end: { dateTime: '2026-04-23T13:00:00Z' },
    };
    const c = canonicalizeGcalEvent(ev, 'primary');
    expect(c.ical_uid).toBe('evt-noical');
  });

  it('prefers hangoutLink over conferenceData entry points', () => {
    const ev: GcalEvent = {
      id: 'evt',
      iCalUID: 'u',
      status: 'confirmed',
      start: { dateTime: '2026-04-23T12:00:00Z' },
      end: { dateTime: '2026-04-23T13:00:00Z' },
      hangoutLink: 'https://meet.google.com/abc',
      conferenceData: {
        entryPoints: [{ entryPointType: 'video', uri: 'https://zoom.us/j/x' }],
      },
    };
    const c = canonicalizeGcalEvent(ev, 'primary');
    expect(c.conference_url).toBe('https://meet.google.com/abc');
  });

  it('falls back to conferenceData entry point when hangoutLink missing', () => {
    const ev: GcalEvent = {
      id: 'evt',
      iCalUID: 'u',
      status: 'confirmed',
      start: { dateTime: '2026-04-23T12:00:00Z' },
      end: { dateTime: '2026-04-23T13:00:00Z' },
      conferenceData: {
        entryPoints: [{ entryPointType: 'video', uri: 'https://zoom.us/j/x' }],
      },
    };
    const c = canonicalizeGcalEvent(ev, 'primary');
    expect(c.conference_url).toBe('https://zoom.us/j/x');
  });

  it('drops attendees missing email and rewrites needsAction → needs_action', () => {
    const ev: GcalEvent = {
      id: 'evt',
      iCalUID: 'u',
      status: 'confirmed',
      start: { dateTime: '2026-04-23T12:00:00Z' },
      end: { dateTime: '2026-04-23T13:00:00Z' },
      attendees: [
        { email: 'a@x', responseStatus: 'needsAction' },
        { email: undefined, displayName: 'Group' },
      ],
    };
    const c = canonicalizeGcalEvent(ev, 'primary');
    expect(c.attendees).toHaveLength(1);
    expect(c.attendees?.[0].response_status).toBe('needs_action');
  });
});

// ────────────────────────────────────────────────────────────────
// connect
// ────────────────────────────────────────────────────────────────

describe('GcalProvider — connect', () => {
  it('uses cached access token when still valid', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.connect();
    expect(calls).toHaveLength(0);
  });

  it('refreshes via token endpoint when cached token is expired', async () => {
    const store = makeStore({ 'gcal.work.refresh_token': 'rt-only' });
    const { fetcher, calls } = makeRouter([
      {
        match: (u) => u === 'https://oauth2.googleapis.com/token',
        response: {
          status: 200,
          body: { access_token: 'fresh', expires_in: 3600 },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.connect();
    expect(calls).toHaveLength(1);
    expect(store.data.get('gcal.work.access_token')).toBe('fresh');
  });
});

// ────────────────────────────────────────────────────────────────
// initialScan
// ────────────────────────────────────────────────────────────────

describe('GcalProvider — initialScan', () => {
  it('learns the account\'s address as it reads the calendar list: Google names the primary calendar by it', async () => {
    const { fetcher } = makeRouter([
      {
        match: (u) => u.includes('/users/me/calendarList'),
        response: { status: 200, body: { items: [
          { id: 'team@group.calendar.google.com', summary: 'Team' },
          { id: 'me@gmail.test', summary: 'Me', primary: true },
        ] } },
      },
      {
        match: (u) => u.includes('/events') && u.includes('singleEvents=true'),
        response: { status: 200, body: { items: [], nextSyncToken: 'tok-1' } },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    // Not before the list is read.
    expect(provider.accountEmail).toBe('');
    await provider.initialScan({
      backfill_days: 7, expansion_future_days: 30, expansion_past_days: 7, onEvent: async () => true,
    });
    expect(provider.accountEmail).toBe('me@gmail.test');
  });

  it('streams expanded instances across the expansion window and saves syncToken', async () => {
    const store = seedStore();
    const events: GcalEvent[] = [
      {
        id: 'e1',
        iCalUID: 'u1',
        status: 'confirmed',
        summary: 'A',
        start: { dateTime: '2026-04-23T10:00:00Z' },
        end: { dateTime: '2026-04-23T11:00:00Z' },
        created: '2026-04-20T00:00:00Z',
        updated: '2026-04-20T00:00:00Z',
      },
      {
        id: 'e2',
        iCalUID: 'u2',
        status: 'confirmed',
        summary: 'B',
        start: { dateTime: '2026-04-24T10:00:00Z' },
        end: { dateTime: '2026-04-24T11:00:00Z' },
        created: '2026-04-20T00:00:00Z',
        updated: '2026-04-20T00:00:00Z',
      },
    ];
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary', summary: 'Primary' }]),
      {
        match: (u) =>
          u.includes('/calendars/primary/events') &&
          u.includes('singleEvents=true'),
        response: {
          status: 200,
          body: { items: events, nextSyncToken: 'tok-1' },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const got: string[] = [];
    await provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async (p) => {
        got.push(p.event.summary);
        return true;
      },
    });
    expect(got).toEqual(['A', 'B']);
    // Sync token persisted under the calendar-id-scoped key
    const tokenKey = `gcal.work.sync_token.${hashId('primary')}`;
    const kept = [...store.data].filter(([k]) => k.startsWith('gcal.work.sync_token.'));
    expect(kept).toEqual([[tokenKey, 'tok-1'], [`${tokenKey}.listed_at`, expect.stringMatching(/^\d+$/)]]);
  });

  // A restart's scan replaced the token the last poll left, and that token is
  // the one that reports what was deleted while the server was down: the scan
  // lists no deleted event, so those rows stayed for good.
  it('keeps the token the last poll left, so the first poll reports what was deleted while down', async () => {
    const store = seedStore();
    const tokenKey = `gcal.work.sync_token.${hashId('primary')}`;
    store.data.set(tokenKey, 'tok-before-shutdown');
    store.data.set(`${tokenKey}.listed_at`, String(Date.now()));
    const { fetcher, calls } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events') && u.includes('syncToken=tok-before-shutdown'),
        response: {
          status: 200,
          body: {
            items: [{ id: 'deleted-while-down', iCalUID: 'gone', status: 'cancelled', start: {}, end: {} }],
            nextSyncToken: 'tok-after-catch-up',
          },
        },
      },
      {
        match: (u) => u.includes('/calendars/primary/events') && !u.includes('syncToken='),
        response: {
          status: 200,
          body: {
            items: [{
              id: 'still-there',
              iCalUID: 'kept',
              status: 'confirmed',
              summary: 'Still there',
              start: { dateTime: '2026-04-23T10:00:00Z' },
              end: { dateTime: '2026-04-23T11:00:00Z' },
            }],
            nextSyncToken: 'tok-from-the-scan',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const scanned: string[] = [];
    await provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async (p) => { scanned.push(p.event.source_id); return true; },
    });
    expect(scanned).toEqual(['still-there']);
    expect(store.data.get(tokenKey)).toBe('tok-before-shutdown');

    const emitted: CalendarSyncEvent[] = [];
    const stop = await provider.startSync(async (e) => { emitted.push(e); });
    expect(emitted).toEqual([{ kind: 'deleted', source_id: 'deleted-while-down' }]);
    expect(store.data.get(tokenKey)).toBe('tok-after-catch-up');
    expect(calls.filter((c) => c.url.includes('syncToken=tok-from-the-scan'))).toHaveLength(0);
    await stop();
  });

  it('puts the series master’s RRULE on its listed instances, one read per series per pass', async () => {
    const instance = (id: string, day: string, recurringEventId?: string): GcalEvent => ({
      id, iCalUID: `${recurringEventId ?? id}@google.com`, status: 'confirmed', summary: id,
      start: { dateTime: `${day}T10:00:00Z` }, end: { dateTime: `${day}T11:00:00Z` },
      ...(recurringEventId ? { recurringEventId } : {}),
      created: '2026-04-20T00:00:00Z', updated: '2026-04-20T00:00:00Z',
    });
    const { fetcher, calls } = makeRouter([
      calendarListRoute([{ id: 'primary', summary: 'Primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events/bday?') && u.includes('fields=recurrence'),
        response: { status: 200, body: { recurrence: ['EXDATE;VALUE=DATE:20250424', 'RRULE:FREQ=YEARLY'] } },
      },
      {
        match: (u) => u.includes('/calendars/primary/events') && u.includes('singleEvents=true'),
        response: { status: 200, body: { items: [instance('bday_1', '2026-04-24', 'bday'),
          instance('bday_2', '2027-04-24', 'bday'), instance('standup_1', '2026-04-25', 'standup'),
          instance('lunch', '2026-04-26')], nextSyncToken: 'tok-1' } },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const rules = new Map<string, string | undefined>();
    const scan = () => provider.initialScan({
      backfill_days: 7, expansion_future_days: 30, expansion_past_days: 7,
      onEvent: async (p) => { rules.set(p.event.source_id, p.event.recurrence_rule); return true; },
    });
    await scan();
    expect(Object.fromEntries(rules)).toEqual({ bday_1: 'RRULE:FREQ=YEARLY', bday_2: 'RRULE:FREQ=YEARLY',
      standup_1: undefined, lunch: undefined });
    const masterReads = () => calls.filter(call => /\/events\/(?:bday|standup)\?/u.test(call.url)).map(call => call.url.split('?')[0]!.split('/').at(-1));
    expect(masterReads()).toEqual(['bday', 'standup']);
    await scan();
    expect(masterReads()).toEqual(['bday', 'standup', 'bday', 'standup']);
  });

  it('rejects a repeated nextPageToken before refetching it forever', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      calendarListRoute([{ id: 'primary', summary: 'Primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: {
          status: 200,
          body: { items: [], nextPageToken: 'P2' },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async () => true,
    })).rejects.toThrow('repeated a page reference');
    expect(calls.filter((call) => call.url.includes('/calendars/primary/events')))
      .toHaveLength(2);
  });

  it('rejects a non-string nextPageToken instead of persisting terminal sync state', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary', summary: 'Primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: {
          status: 200,
          body: { items: [], nextPageToken: 0, nextSyncToken: 'must-not-land' },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async () => true,
    })).rejects.toThrow('non-string continuation');
    expect(Array.from(store.data.keys()).some((key) => key.startsWith('gcal.work.sync_token.')))
      .toBe(false);
  });

  it('rejects a non-string terminal sync token instead of poisoning durable state', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary', summary: 'Primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: {
          status: 200,
          body: { items: [], nextSyncToken: 0 },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async () => true,
    })).rejects.toThrow('non-string continuation');
    expect(Array.from(store.data.keys()).some((key) => key.startsWith('gcal.work.sync_token.')))
      .toBe(false);
  });

  it('aborts when onEvent returns false and does not persist syncToken', async () => {
    const store = seedStore();
    const events: GcalEvent[] = [
      {
        id: 'e1',
        iCalUID: 'u1',
        status: 'confirmed',
        summary: 'A',
        start: { dateTime: '2026-04-23T10:00:00Z' },
        end: { dateTime: '2026-04-23T11:00:00Z' },
      },
      {
        id: 'e2',
        iCalUID: 'u2',
        status: 'confirmed',
        summary: 'B',
        start: { dateTime: '2026-04-24T10:00:00Z' },
        end: { dateTime: '2026-04-24T11:00:00Z' },
      },
    ];
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: {
          status: 200,
          body: { items: events, nextSyncToken: 'tok-x' },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const got: string[] = [];
    await provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async (p) => {
        got.push(p.event.summary);
        return false;
      },
    });
    expect(got).toEqual(['A']);
    const tokens = Array.from(store.data.entries()).filter(([k]) =>
      k.startsWith('gcal.work.sync_token.'),
    );
    expect(tokens).toHaveLength(0);
  });

  it('skips cancelled events during initial scan', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: {
          status: 200,
          body: {
            items: [
              {
                id: 'cancel',
                iCalUID: 'c',
                status: 'cancelled',
                start: { dateTime: '2026-04-23T10:00:00Z' },
                end: { dateTime: '2026-04-23T11:00:00Z' },
              } as GcalEvent,
              {
                id: 'keep',
                iCalUID: 'k',
                status: 'confirmed',
                summary: 'Keep',
                start: { dateTime: '2026-04-23T12:00:00Z' },
                end: { dateTime: '2026-04-23T13:00:00Z' },
              } as GcalEvent,
            ],
            nextSyncToken: 'tok',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const got: string[] = [];
    await provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async (p) => {
        got.push(p.event.source_id);
        return true;
      },
    });
    expect(got).toEqual(['keep']);
  });

  it('honors calendar_filter to limit the calendars scanned', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      calendarListRoute([
        { id: 'primary' },
        { id: 'holidays@group.v.calendar.google.com', summary: 'Holidays' },
      ]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: {
          status: 200,
          body: {
            items: [
              {
                id: 'p',
                iCalUID: 'p',
                status: 'confirmed',
                summary: 'P',
                start: { dateTime: '2026-04-23T10:00:00Z' },
                end: { dateTime: '2026-04-23T11:00:00Z' },
              },
            ],
            nextSyncToken: 't',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig({ calendar_filter: ['primary'] }),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const got: string[] = [];
    await provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async (p) => {
        got.push(p.event.source_id);
        return true;
      },
    });
    expect(got).toEqual(['p']);
    // Only one events.list call — holidays calendar skipped.
    const eventCalls = calls.filter((c) => c.url.includes('/events'));
    expect(eventCalls).toHaveLength(1);
  });
});

// ────────────────────────────────────────────────────────────────
// startSync
// ────────────────────────────────────────────────────────────────

describe('GcalProvider — startSync', () => {
  it('a clean poll reports a sync, though it delivered nothing', async () => {
    const store = seedStore();
    store.data.set(`gcal.work.sync_token.${hashId('primary')}`, 'tok-quiet');
    store.data.set(`gcal.work.sync_token.${hashId('primary')}.listed_at`, String(Date.now()));
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events') && u.includes('syncToken=tok-quiet'),
        response: { status: 200, body: { items: [], nextSyncToken: 'tok-quiet' } },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const synced: CalendarSyncOutcome[] = [];
    provider.onSyncOutcome!((outcome) => { synced.push(outcome); });
    const stop = await provider.startSync(async () => {});
    expect(synced).toEqual([{ ok: true, at: expect.any(Number) }]);
    expect(provider.health().last_successful_sync_at).toBe(synced[0]!.at);
    await stop();
  });

  it('a poll whose change the collection rejects reports a transient failure, not a sync', async () => {
    const store = seedStore();
    store.data.set(`gcal.work.sync_token.${hashId('primary')}`, 'tok-prev');
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events') && u.includes('syncToken=tok-prev'),
        response: {
          status: 200,
          body: {
            items: [{
              id: 'e1', iCalUID: 'e1', status: 'confirmed', summary: 'One',
              start: { dateTime: '2026-04-23T10:00:00Z' }, end: { dateTime: '2026-04-23T11:00:00Z' },
            }],
            nextSyncToken: 'tok-next',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const synced: CalendarSyncOutcome[] = [];
    provider.onSyncOutcome!((outcome) => { synced.push(outcome); });
    const stop = await provider.startSync(async () => { throw new Error('collection write failed'); });
    expect(synced).toEqual([{ ok: false, failure: 'transient', at: expect.any(Number) }]);
    await stop();
  });

  it('a poll refused for its credential reports an auth failure', async () => {
    const store = seedStore();
    store.data.set(`gcal.work.sync_token.${hashId('primary')}`, 'tok-refused');
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events') && u.includes('syncToken=tok-refused'),
        response: { status: 403, body: { error: { errors: [{ reason: 'insufficientPermissions' }] } } },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const synced: CalendarSyncOutcome[] = [];
    provider.onSyncOutcome!((outcome) => { synced.push(outcome); });
    await expect(provider.startSync(async () => {})).rejects.toMatchObject({ code: 'auth_expired' });
    expect(synced).toEqual([{ ok: false, failure: 'auth', at: expect.any(Number) }]);
  });

  it('uses the stored syncToken and emits updated + deleted events', async () => {
    const store = seedStore();
    store.data.set(
      `gcal.work.sync_token.${hashId('primary')}`,
      'tok-prev',
    );
    store.data.set(`gcal.work.sync_token.${hashId('primary')}.listed_at`, String(Date.now()));
    const { fetcher, calls } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) =>
          u.includes('/calendars/primary/events') && u.includes('syncToken=tok-prev'),
        response: {
          status: 200,
          body: {
            items: [
              {
                id: 'live',
                iCalUID: 'live',
                status: 'confirmed',
                summary: 'Live',
                start: { dateTime: '2026-04-23T10:00:00Z' },
                end: { dateTime: '2026-04-23T11:00:00Z' },
              },
              {
                id: 'gone',
                iCalUID: 'gone',
                status: 'cancelled',
                start: {},
                end: {},
              },
            ],
            nextSyncToken: 'tok-next',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const emitted: CalendarSyncEvent[] = [];
    const stop = await provider.startSync(async (e) => {
      emitted.push(e);
    });
    expect(emitted.map((e) => e.kind)).toEqual(['updated', 'deleted']);
    expect(emitted[0].source_id).toBe('live');
    expect(emitted[1].source_id).toBe('gone');
    expect(store.data.get(`gcal.work.sync_token.${hashId('primary')}`)).toBe(
      'tok-next',
    );
    expect(calls.filter((c) => c.url.includes('/events'))).toHaveLength(1);
    await stop();
  });

  it('holds and replays the syncToken after a collection callback rejects', async () => {
    const store = seedStore();
    const tokenKey = `gcal.work.sync_token.${hashId('primary')}`;
    store.data.set(tokenKey, 'tok-prior');
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) =>
          u.includes('/calendars/primary/events') && u.includes('syncToken=tok-prior'),
        response: {
          status: 200,
          body: {
            items: [{
              id: 'retry-event',
              iCalUID: 'retry-event',
              status: 'confirmed',
              summary: 'Must replay',
              start: { dateTime: '2026-04-23T10:00:00Z' },
              end: { dateTime: '2026-04-23T11:00:00Z' },
            } as GcalEvent],
            nextSyncToken: 'tok-next',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());

    let attempts = 0;
    const firstStop = await provider.startSync(async () => {
      attempts++;
      throw new Error('collection write failed');
    });
    await firstStop();
    expect(store.data.get(tokenKey)).toBe('tok-prior');

    const secondStop = await provider.startSync(async () => { attempts++; });
    await secondStop();
    expect(attempts).toBe(2);
    expect(store.data.get(tokenKey)).toBe('tok-next');
  });

  it('clears the cached token and re-scans when gcal returns 410', async () => {
    const store = seedStore();
    store.data.set(
      `gcal.work.sync_token.${hashId('primary')}`,
      'tok-old',
    );
    let callCount = 0;
    const fetcher: HttpFetcher = async (url, _init) => {
      if (url.includes('/users/me/calendarList')) {
        return {
          status: 200,
          ok: true,
          async json() {
            return { items: [{ id: 'primary' }] };
          },
          async text() {
            return '{}';
          },
        };
      }
      if (url.includes('/calendars/primary/events')) {
        callCount++;
        if (callCount === 1) {
          return {
            status: 410,
            ok: false,
            async json() {
              return { error: { code: 410 } };
            },
            async text() {
              return '{"error":{"code":410,"message":"Sync token is no longer valid, a full sync is required."}}';
            },
          };
        }
        return {
          status: 200,
          ok: true,
          async json() {
            return {
              items: [
                {
                  id: 'post-reset',
                  iCalUID: 'p',
                  status: 'confirmed',
                  summary: 'Post reset',
                  start: { dateTime: '2026-04-23T10:00:00Z' },
                  end: { dateTime: '2026-04-23T11:00:00Z' },
                },
              ],
              nextSyncToken: 'tok-fresh',
            };
          },
          async text() {
            return '{}';
          },
        };
      }
      return {
        status: 404,
        ok: false,
        async json() {
          return {};
        },
        async text() {
          return '';
        },
      };
    };
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const emitted: CalendarSyncEvent[] = [];
    const stop = await provider.startSync(async (e) => {
      emitted.push(e);
    });
    // The listing that replaced the token reports no deletion, so the
    // calendar's rows in its window are checked against what it listed: the
    // window less a day at each end (7 days back, 30 ahead).
    expect(emitted.map((e) => e.kind)).toEqual(['updated', 'calendar']);
    expect(emitted[0].source_id).toBe('post-reset');
    expect(emitted[1].calendar).toMatchObject({ calendar_id: 'primary', keep: ['post-reset'] });
    const window = emitted[1].calendar!.window;
    expect(window.end - window.start).toBe((7 + 30 - 2) * 86_400_000);
    expect(store.data.get(`gcal.work.sync_token.${hashId('primary')}`)).toBe(
      'tok-fresh',
    );
    await stop();
  });

  it('stores no token when the collection rejects the check, so the next tick lists the window again', async () => {
    const store = seedStore();
    const tokenKey = `gcal.work.sync_token.${hashId('primary')}`;
    store.data.set(tokenKey, 'tok-old');
    const listings: string[] = [];
    const fetcher: HttpFetcher = async (url) => {
      const reply = (status: number, body: unknown) => ({
        status, ok: status < 300, async json() { return body; }, async text() { return JSON.stringify(body); },
      });
      if (url.includes('/users/me/calendarList')) return reply(200, { items: [{ id: 'primary' }] });
      const token = new URL(url).searchParams.get('syncToken');
      if (token === 'tok-old') return reply(410, { error: { code: 410, message: 'Sync token is no longer valid' } });
      listings.push(token ?? 'window');
      return reply(200, {
        items: [{
          id: 'kept', iCalUID: 'k', status: 'confirmed', summary: 'Kept',
          start: { dateTime: '2026-04-23T10:00:00Z' }, end: { dateTime: '2026-04-23T11:00:00Z' },
        }],
        nextSyncToken: 'tok-fresh',
      });
    };
    let tick: (() => unknown) | undefined;
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: (fn) => { tick = fn; return () => undefined; },
    });
    cleanup.push(() => provider.close());
    let refuse = true;
    const checks: CalendarSyncEvent[] = [];
    const stop = await provider.startSync(async (e) => {
      if (e.kind !== 'calendar') return;
      checks.push(e);
      if (refuse) throw new Error('collection is closing');
    });
    expect(checks).toHaveLength(1);
    expect(store.data.has(tokenKey)).toBe(false);
    refuse = false;
    await tick?.();
    expect(listings).toEqual(['window', 'window']);
    expect(checks).toHaveLength(2);
    expect(store.data.get(tokenKey)).toBe('tok-fresh');
    await stop();
  });

  // ⛔ A sync token tells of changed events only, so an unchanged meeting's dates ended where the last start's
  // listing did: after 90 days without a restart a weekly meeting had none left (2026-12-23).
  describe('the window moves', () => {
    const DAY = 86_400_000;
    const NOW = Date.parse('2026-12-21T12:00:00Z');
    const tokenKey = `gcal.work.sync_token.${hashId('primary')}`;
    const listedKey = `${tokenKey}.listed_at`;
    const timed = (id: string, at: number, series?: string): GcalEvent => ({
      id, iCalUID: `${series ?? id}@google.com`, status: 'confirmed', summary: id,
      ...(series ? { recurringEventId: series } : {}),
      start: { dateTime: new Date(at).toISOString() }, end: { dateTime: new Date(at + 3_600_000).toISOString() },
    } as GcalEvent);

    /** Google as documented: a request with no token lists its window; one with a token, what changed since. A weekly
     *  meeting runs from two weeks ago, and a dentist's appointment is 150 days ahead. Neither ever changes. */
    const follow = async (seed: Record<string, string> = {}, calendars = ['primary']) => {
      const store = seedStore();
      for (const [key, value] of Object.entries(seed)) store.data.set(key, value);
      let now = NOW;
      store.data.set('gcal.work.expires_at', String(NOW + 1_000 * DAY));
      const requests: string[] = [];
      const answer: { listing: 'ok' | 'down' | 'held' } = { listing: 'ok' };
      let issued = 0;
      const events = [
        ...Array.from({ length: 80 }, (_, week) => timed(`team-${week}`, NOW + (week - 2) * 7 * DAY, 'team')),
        timed('dentist', NOW + 150 * DAY),
      ];
      const fetcher: HttpFetcher = async (url, init) => {
        const parsed = new URL(url);
        const reply = (status: number, body: unknown) => ({ status, ok: status < 300, async json() { return body; }, async text() { return JSON.stringify(body); } });
        if (parsed.pathname.endsWith('/calendarList')) return reply(200, { items: calendars.map((id) => ({ id, summary: id })) });
        if (!parsed.pathname.endsWith('/events')) return reply(200, { recurrence: ['RRULE:FREQ=WEEKLY'] });
        const calendar = parsed.pathname.split('/').at(-2)!;
        const token = parsed.searchParams.get('syncToken');
        requests.push(`${calendar} ${token === null ? 'window' : token}`);
        if (token !== null) return reply(200, { items: [], nextSyncToken: token });
        if (answer.listing === 'down') return reply(503, { error: { code: 503, message: 'busy' } });
        if (answer.listing === 'held') await new Promise((_, reject) => { init!.signal!.addEventListener('abort', () => { reject(new Error('aborted')); }); });
        const from = Date.parse(parsed.searchParams.get('timeMin')!), until = Date.parse(parsed.searchParams.get('timeMax')!);
        issued += 1;
        return reply(200, {
          items: events.filter((e) => Date.parse(e.start!.dateTime!) >= from && Date.parse(e.start!.dateTime!) < until),
          nextSyncToken: `listed-${issued}`,
        });
      };
      let tick: (() => unknown) | undefined;
      const provider = createGcalProvider({
        slug: 'work', config: mkConfig({ expansion_future_days: 90, expansion_past_days: 30 }), accountStore: store,
        providerConfig, fetcher, now: () => now, scheduler: (poll) => { tick = poll; return () => undefined; },
      });
      cleanup.push(() => provider.close());
      const held = new Map<string, number>();
      const emitted: CalendarSyncEvent[] = [];
      const outcomes: CalendarSyncOutcome[] = [];
      provider.onSyncOutcome!((outcome) => { outcomes.push(outcome); });
      return {
        store, requests, held, emitted, outcomes, answer, provider,
        scan: () => provider.initialScan({
          backfill_days: 30, expansion_future_days: 90, expansion_past_days: 30,
          onEvent: async (p) => { held.set(p.event.source_id, p.event.start_at); return true; },
        }),
        start: (on: (event: CalendarSyncEvent) => void = () => {}) => provider.startSync(async (e) => {
          on(e);
          emitted.push(e);
          if (e.payload) held.set(e.source_id, e.payload.event.start_at);
        }),
        pollOnDay: async (day: number) => { now = NOW + day * DAY; await tick!(); },
        listings: () => requests.filter((r) => r.endsWith(' window')).length,
      };
    };

    it('a repeating event never runs out of dates, and one far ahead comes in when its time does', async () => {
      const h = await follow();
      await h.scan();
      await h.start();
      // The first listing's token stands on today's window: the poll that follows it lists nothing.
      expect(h.requests).toEqual(['primary window', 'primary listed-1']);
      expect(h.held.has('dentist')).toBe(false);
      for (let day = 1; day <= 200; day++) {
        await h.pollOnDay(day);
        // The window ends 90 days ahead: at most a week since it was listed, and a week between two meetings.
        expect(Math.max(...h.held.values())).toBeGreaterThan(NOW + (day + 90 - 14) * DAY);
      }
      expect(h.held.has('dentist')).toBe(true);
      expect(h.listings()).toBe(1 + 28);
    });

    it('reads the token to its end, then lists today\'s window and checks the rows against it', async () => {
      const h = await follow({ [tokenKey]: 'old', [listedKey]: String(NOW - 7 * DAY) });
      await h.start();
      expect(h.requests).toEqual(['primary old', 'primary window']);
      const updated = h.emitted.filter((e) => e.kind === 'updated').map((e) => e.source_id);
      expect(updated).toEqual(Array.from({ length: 15 }, (_, week) => `team-${week}`));
      expect(h.emitted.at(-1)).toEqual({
        kind: 'calendar', source_id: 'primary',
        calendar: { calendar_id: 'primary', keep: updated, window: { start: NOW - 29 * DAY, end: NOW + 89 * DAY } },
      });
      expect(h.store.data.get(tokenKey)).toBe('listed-1');
      expect(h.store.data.get(listedKey)).toBe(String(NOW));
      await h.pollOnDay(1);
      expect(h.requests.at(-1)).toBe('primary listed-1');
    });

    it('leaves a window listed less than a week ago alone', async () => {
      const h = await follow({ [tokenKey]: 'old', [listedKey]: String(NOW - 7 * DAY + 1) });
      await h.start();
      expect(h.requests).toEqual(['primary old']);
    });

    it('lists once for a token from before this rule, which says not when it was listed', async () => {
      const h = await follow({ [tokenKey]: 'old' });
      await h.scan();
      // The scan keeps the token the last poll left, so it says nothing of that token's window.
      expect(h.store.data.has(listedKey)).toBe(false);
      await h.start();
      await h.pollOnDay(1);
      expect(h.requests).toEqual(['primary window', 'primary old', 'primary window', 'primary listed-2']);
    });

    it('a listing that fails keeps the token, holds up no other calendar, and is tried again', async () => {
      const h = await follow({ [tokenKey]: 'old', [`gcal.work.sync_token.${hashId('team')}`]: 'team-old' }, ['primary', 'team']);
      h.answer.listing = 'down';
      await h.start();
      expect(h.requests).toEqual(['primary old', 'primary window', 'team team-old', 'team window']);
      expect(h.emitted).toEqual([]);
      expect(h.store.data.get(tokenKey)).toBe('old');
      expect(h.store.data.has(listedKey)).toBe(false);
      expect(h.outcomes).toEqual([{ ok: false, failure: 'transient', at: NOW }]);
      h.answer.listing = 'ok';
      await h.pollOnDay(0.01);
      expect(h.store.data.get(tokenKey)).toBe('listed-1');
      expect(h.outcomes.at(-1)).toMatchObject({ ok: true });
    });

    it('stopped in the middle of the listing, it checks no row and keeps the token', async () => {
      const h = await follow({ [tokenKey]: 'old' });
      await expect(h.start(() => { void h.provider.close(); })).rejects.toThrow();
      expect(h.emitted.map((e) => e.kind)).toEqual(['updated']);
      expect(h.store.data.get(tokenKey)).toBe('old');
      expect(h.store.data.has(listedKey)).toBe(false);
    });

    it('stopped while it waits for the listing, it counts no error', async () => {
      const h = await follow({ [tokenKey]: 'old' });
      h.answer.listing = 'held';
      const starting = h.start();
      starting.catch(() => {});
      await vi.waitFor(() => expect(h.requests).toEqual(['primary old', 'primary window']));
      await h.provider.close();
      await expect(starting).rejects.toThrow();
      expect(h.provider.health().error_count_24h).toBe(0);
      expect(h.outcomes).toEqual([]);
      expect(h.store.data.get(tokenKey)).toBe('old');
    });
  });

  it('stop function halts the poll scheduler', async () => {
    const store = seedStore();
    let scheduled = 0;
    let stopped = 0;
    const scheduler = (_cb: () => Promise<void>, _ms: number): (() => void) => {
      scheduled++;
      return () => {
        stopped++;
      };
    };
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
      {
        match: (u) => u.includes('/calendars/primary/events'),
        response: { status: 200, body: { items: [], nextSyncToken: 't' } },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler,
    });
    cleanup.push(() => provider.close());
    const stop = await provider.startSync(async () => {});
    expect(scheduled).toBe(1);
    await stop();
    expect(stopped).toBe(1);
  });
});

// ────────────────────────────────────────────────────────────────
// Write-back
// ────────────────────────────────────────────────────────────────

describe('GcalProvider — createEvent', () => {
  it('checks organizer permission and addresses a conditional edit to the exact occurrence', async () => {
    const id = 'weekly_20261030T160000Z';
    const current: GcalEvent = { id, recurringEventId: 'weekly', etag: '"e1"', iCalUID: 'same-uid', summary: 'Planning',
      organizer: { email: 'owner@example.com', self: true }, attendees: [{ email: 'guest@example.com', responseStatus: 'accepted' }],
      start: { dateTime: '2026-10-30T16:00:00Z', timeZone: 'UTC' }, end: { dateTime: '2026-10-30T17:00:00Z', timeZone: 'UTC' } };
    let guardCalled = false;
    const writes: Array<{ url: string; etag?: string; body: Record<string, unknown> }> = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (init?.method === 'PATCH') {
        expect(guardCalled).toBe(true);
        writes.push({ url, etag: init.headers?.['If-Match'], body: JSON.parse(init.body as string) });
      }
      const body = url.includes('/users/me/calendarList') ? { items: [{ id: 'team', summary: 'Team', accessRole: 'writer' }] } : current;
      return { status: 200, ok: true, async json() { return body; }, async text() { return JSON.stringify(body); } };
    };
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher });
    cleanup.push(() => provider.close());
    expect(await provider.readEventForEdit!('team', id)).toMatchObject({
      payload: { event: { source_id: id, recurring_event_id: 'weekly' } },
      editable_fields: expect.arrayContaining(['description']),
    });
    current.organizer!.self = false;
    expect((await provider.readEventForEdit!('team', id)).editable_fields).toEqual([]);
    current.guestsCanModify = true;
    expect((await provider.readEventForEdit!('team', id)).editable_fields).toContain('summary');
    current.locked = true;
    expect((await provider.readEventForEdit!('team', id)).editable_fields).toEqual([]);
    current.locked = false;
    await provider.updateEvent({ calendar_id: 'team', source_id: id, scope: 'this_instance', patch: { summary: 'Review' }, expected_etag: '"e1"',
      notify_attendees: true, before_send: () => { guardCalled = true; } });
    expect(writes).toEqual([{ url: `https://www.googleapis.com/calendar/v3/calendars/team/events/${id}?sendUpdates=all`, etag: '"e1"', body: { summary: 'Review' } }]);
  });

  it('offers only selected calendars with a writable access role', async () => {
    const { fetcher } = makeRouter([{ match: url => url.includes('/users/me/calendarList'), response: { status: 200, body: { items: [
      { id: 'work', summary: 'Work', accessRole: 'writer' }, { id: 'shared', summary: 'Shared', accessRole: 'writerWithoutPrivateAccess' },
      { id: 'read', accessRole: 'reader' }, { id: 'unknown' }, { id: 'outside', accessRole: 'owner' },
    ] } } }]);
    const provider = createGcalProvider({ slug: 'work', config: mkConfig({ calendar_filter: ['work', 'shared', 'read', 'unknown'] }),
      accountStore: seedStore(), providerConfig, fetcher });
    cleanup.push(() => provider.close());
    expect(await provider.listWritableCalendars!()).toEqual([
      { calendar_id: 'work', name: 'Work', can_invite: true, can_repeat_weekly: true },
      { calendar_id: 'shared', name: 'Shared', can_invite: true, can_repeat_weekly: true },
    ]);
  });

  it('marks the primary calendar as the account\'s main one (D-336 spec §48)', async () => {
    const { fetcher } = makeRouter([{ match: url => url.includes('/users/me/calendarList'), response: { status: 200, body: { items: [
      { id: 'team', summary: 'Team', accessRole: 'writer' },
      { id: 'me@example.com', summary: 'Me', accessRole: 'owner', primary: true },
    ] } } }]);
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher });
    cleanup.push(() => provider.close());
    expect(await provider.listWritableCalendars!()).toEqual([
      { calendar_id: 'team', name: 'Team', can_invite: true, can_repeat_weekly: true },
      { calendar_id: 'me@example.com', name: 'Me', can_invite: true, can_repeat_weekly: true, is_default: true },
    ]);
  });

  it('POSTs events.insert and returns a canonical payload', async () => {
    const store = seedStore();
    const posted: Array<Record<string, unknown>> = [];
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.includes('/calendars/primary/events') && init?.method === 'POST',
        response: {
          status: 200,
          body: {
            id: 'new-1',
            iCalUID: 'new-1@x',
            status: 'confirmed',
            summary: 'Made it',
            attendees: [{ email: 'guest@example.com', displayName: 'Guest', responseStatus: 'needsAction' }],
            start: { dateTime: '2026-04-23T15:00:00Z' },
            end: { dateTime: '2026-04-23T16:00:00Z' },
            created: '2026-04-23T14:59:00Z',
            updated: '2026-04-23T14:59:00Z',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher: (url, init) => {
        if (init?.method === 'POST') posted.push(JSON.parse(init.body ?? '{}'));
        return fetcher(url, init);
      },
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const payload = await provider.createEvent('primary', {
      calendar_id: 'primary',
      summary: 'Made it',
      start_at: Date.parse('2026-04-23T15:00:00Z'),
      end_at: Date.parse('2026-04-23T16:00:00Z'),
      timezone: 'UTC',
      is_all_day: false,
      status: 'confirmed', send_invitations: true,
      attendees: [{ email: 'guest@example.com', display_name: 'Guest', response_status: 'needs_action' }],
    });
    expect(payload.event.source_id).toBe('new-1');
    expect(payload.event.summary).toBe('Made it');
    const postCall = calls.find((c) => c.method === 'POST');
    expect(postCall?.url).toMatch(/\/events\?sendUpdates=all$/);
    expect(posted).toEqual([expect.objectContaining({ attendees: [{ email: 'guest@example.com', displayName: 'Guest', responseStatus: 'needsAction' }] })]);
  });

  it.each([
    { allDay: false, start: '2026-10-25T16:00:00.000Z', end: '2026-10-25T17:00:00.000Z', until: '20261102T075959Z',
      googleStart: { dateTime: '2026-10-25T16:00:00.000Z' }, googleEnd: { dateTime: '2026-10-25T17:00:00.000Z' } },
    { allDay: true, start: '2026-10-25T00:00:00.000Z', end: '2026-10-27T00:00:00.000Z', until: '20261101',
      googleStart: { date: '2026-10-25' }, googleEnd: { date: '2026-10-27' } },
  ])('sends the event time zone and an inclusive weekly cutoff (all-day $allDay)', async row => {
    const zone = 'America/Los_Angeles';
    const posts: unknown[] = [];
    const fetcher: HttpFetcher = async (_url, init) => {
      expect(init?.method).toBe('POST');
      const body = JSON.parse(init?.body ?? '{}');
      posts.push(body);
      return new Response(JSON.stringify({ ...body, id: 'series', iCalUID: 'series@example.test' }), { status: 200 });
    };
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher });
    cleanup.push(() => provider.close());
    const event = { calendar_id: 'primary', summary: 'Weekly review', start_at: Date.parse(row.start), end_at: Date.parse(row.end),
      timezone: zone, is_all_day: row.allDay, status: 'confirmed' as const };
    const recurrence_rule = calendarEventRepeatRule({ frequency: 'weekly', until_date: '2026-11-01' }, event);
    const saved = await provider.createEvent('primary', { ...event, recurrence_rule });
    expect(posts).toEqual([expect.objectContaining({
      start: { ...row.googleStart, timeZone: zone }, end: { ...row.googleEnd, timeZone: zone },
      recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${row.until}`],
    })]);
    expect(saved.event).toMatchObject({ source_id: 'series', start_at: event.start_at, end_at: event.end_at, recurrence_rule });
  });

  it("D-315 slice 7 — an event that keeps an emailed invite's UID is IMPORTED, with the UID", async () => {
    const store = seedStore();
    const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (init?.method === 'POST' && url.includes('/calendars/primary/events')) {
        const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
        posts.push({ url, body });
        const reply = {
          id: 'imported-1',
          iCalUID: (body.iCalUID as string | undefined) ?? 'google-own@google.com',
          status: 'confirmed',
          summary: body.summary,
          start: { dateTime: '2026-10-15T14:00:00Z' },
          end: { dateTime: '2026-10-15T15:00:00Z' },
          created: '2026-10-01T10:00:00Z',
          updated: '2026-10-01T10:00:00Z',
        };
        return { status: 200, ok: true, async json() { return reply; }, async text() { return JSON.stringify(reply); } };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'unmapped'; } };
    };
    const provider = createGcalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher, scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const event = {
      calendar_id: 'primary', summary: 'Quarterly planning', start_at: Date.parse('2026-10-15T14:00:00Z'),
      end_at: Date.parse('2026-10-15T15:00:00Z'), timezone: 'UTC', is_all_day: false, status: 'confirmed' as const,
    };
    const imported = await provider.createEvent('primary', { ...event, ical_uid: 'abc123@google.com', send_invitations: true,
      attendees: [{ email: 'guest@example.com', response_status: 'needs_action' }] });
    expect(posts[0]!.url).toMatch(/\/calendars\/primary\/events\/import$/);
    expect(posts[0]!.body).toMatchObject({ iCalUID: 'abc123@google.com', summary: 'Quarterly planning' });
    expect(imported.event.ical_uid).toBe('abc123@google.com');
    // Without one, an ordinary insert, as before.
    await provider.createEvent('primary', event);
    expect(posts[1]!.url).toMatch(/\/calendars\/primary\/events$/);
    expect(posts[1]!.body).not.toHaveProperty('iCalUID');
  });

  it('maps 404 to event_not_found', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u, init) =>
          u.includes('/calendars/missing/events') && init?.method === 'POST',
        response: { status: 404, body: '{"error":"not found"}' },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.createEvent('missing', {
        calendar_id: 'missing',
        summary: 'X',
        start_at: 1,
        end_at: 2,
        timezone: 'UTC',
        is_all_day: false,
        status: 'confirmed',
      }),
    ).rejects.toMatchObject({
      name: 'CalendarAdapterError',
      code: 'event_not_found',
    });
  });

  it.each([
    [429, '{"error":"rate"}'],
    // Google's documentation gives both statuses for the same limits. As `auth_expired` the calendar asked for a new sign-in.
    [403, '{"error":{"code":403,"errors":[{"domain":"usageLimits","reason":"rateLimitExceeded"}]}}'],
  ])('maps a reached limit (%i) to quota_exceeded', async (status, body) => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u, init) =>
          u.includes('/calendars/primary/events') && init?.method === 'POST',
        response: { status, body },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.createEvent('primary', {
        calendar_id: 'primary',
        summary: 'X',
        start_at: 1,
        end_at: 2,
        timezone: 'UTC',
        is_all_day: false,
        status: 'confirmed',
      }),
    ).rejects.toMatchObject({ code: 'quota_exceeded' });
  });
});

describe('GcalProvider — updateEvent', () => {
  it('PATCHes the event and returns canonical payload', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.includes('/calendars/primary/events/evt-1') &&
          init?.method === 'PATCH',
        response: {
          status: 200,
          body: {
            id: 'evt-1',
            iCalUID: 'u',
            status: 'confirmed',
            summary: 'Renamed',
            start: { dateTime: '2026-04-23T15:00:00Z' },
            end: { dateTime: '2026-04-23T16:00:00Z' },
            created: '2026-04-20T00:00:00Z',
            updated: '2026-04-23T12:00:00Z',
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const payload = await provider.updateEvent({
      calendar_id: 'primary',
      source_id: 'evt-1',
      patch: { summary: 'Renamed' },
    });
    expect(payload.event.summary).toBe('Renamed');
    expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy();
  });

  it('strips instance suffix when scope is series', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.endsWith('/events/series-parent') && init?.method === 'PATCH',
        response: {
          status: 200,
          body: {
            id: 'series-parent',
            iCalUID: 'u',
            status: 'confirmed',
            start: { dateTime: '2026-04-23T15:00:00Z' },
            end: { dateTime: '2026-04-23T16:00:00Z' },
          },
        },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.updateEvent({
      calendar_id: 'primary',
      source_id: 'series-parent_20260423T150000Z',
      patch: { summary: 'Whole series rename' },
      scope: 'series',
    });
    expect(
      calls.some(
        (c) =>
          c.method === 'PATCH' && c.url.endsWith('/events/series-parent'),
      ),
    ).toBe(true);
  });

  it("rejects scope='this_and_future' with rrule_unsupported", async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.updateEvent({
        calendar_id: 'primary',
        source_id: 'evt_1',
        patch: { summary: 'x' },
        scope: 'this_and_future',
      }),
    ).rejects.toMatchObject({ code: 'rrule_unsupported' });
  });
});

describe('GcalProvider — deleteEvent', () => {
  it('DELETEs the event', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.includes('/calendars/primary/events/evt-1') &&
          init?.method === 'DELETE',
        response: { status: 204, body: '' },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.deleteEvent({
      calendar_id: 'primary',
      source_id: 'evt-1',
    });
    expect(calls.find((c) => c.method === 'DELETE')).toBeTruthy();
    // D-336 (spec §48) — the guests are told only when the delete asks Google to.
    expect(calls.find((c) => c.method === 'DELETE')!.url).not.toContain('sendUpdates');
    await provider.deleteEvent({ calendar_id: 'primary', source_id: 'evt-1', notify_attendees: true });
    expect(calls.filter((c) => c.method === 'DELETE')[1]!.url).toMatch(/\/events\/evt-1\?sendUpdates=all$/);
  });

  it('surfaces 404 as event_not_found', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u, init) =>
          u.includes('/calendars/primary/events/gone') &&
          init?.method === 'DELETE',
        response: { status: 404, body: '' },
      },
    ]);
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.deleteEvent({
        calendar_id: 'primary',
        source_id: 'gone',
      }),
    ).rejects.toMatchObject({ code: 'event_not_found' });
  });

  it('D-336 (spec §58): checks the owner\'s delete at its handoff, sends the reviewed version, and a refusal there sends nothing', async () => {
    const order: string[] = [];
    const { fetcher, calls } = makeRouter([{
      match: (u, init) => {
        if (!(u.includes('/calendars/primary/events/evt-1') && init?.method === 'DELETE')) return false;
        // The router's type names the method only; the fetcher hands it the whole request.
        order.push(`sent ${(init as { headers?: Record<string, string> } | undefined)?.headers?.['If-Match']}`);
        return true;
      },
      response: { status: 204, body: '' },
    }]);
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    await provider.deleteEvent({ calendar_id: 'primary', source_id: 'evt-1', expected_etag: '"v7"',
      before_send: () => { order.push('checked'); } });
    expect(order).toEqual(['checked', 'sent "v7"']);
    await expect(provider.deleteEvent({ calendar_id: 'primary', source_id: 'evt-1',
      before_send: () => { throw new Error('This calendar connection does not allow deleting events.'); } }))
      .rejects.toThrow('does not allow deleting');
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });
});

it('cancels the organizer’s exact occurrence with its reviewed ETag and checks the sparse cancellation later', async () => {
  const target = { calendar_id: 'owner@example.com', source_id: 'weekly_20261030T160000Z', series_id: 'weekly' };
  const cancelled = { id: target.source_id, recurringEventId: target.series_id, status: 'cancelled',
    originalStartTime: { dateTime: '2026-10-30T16:00:00Z' } } as const;
  const current: GcalEvent = { id: target.source_id, recurringEventId: target.series_id, etag: '"reviewed"', status: 'confirmed',
    organizer: { email: 'owner@example.com', self: true }, attendees: [{ email: 'guest@example.com' }],
    start: { dateTime: '2026-10-30T16:00:00Z' }, end: { dateTime: '2026-10-30T17:00:00Z' } };
  const writes: Array<{ url: string; etag?: string; body: unknown }> = [];
  let guard = false, live: unknown = current;
  const fetcher: HttpFetcher = async (url, init) => {
    if (url.includes('/users/me/calendarList')) return mkJson(200, { items: [{ id: target.calendar_id, primary: true, accessRole: 'owner' }] });
    if (url.endsWith('/weekly?fields=recurrence')) return mkJson(200, { recurrence: ['RRULE:FREQ=WEEKLY'] });
    if (init?.method === 'PATCH') {
      expect(guard).toBe(true);
      writes.push({ url, etag: init.headers?.['If-Match'], body: JSON.parse(init.body as string) });
      live = cancelled;
    }
    return mkJson(200, live);
  };
  const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher });
  cleanup.push(() => provider.close());
  const review = () => provider.readEventForEdit!(target.calendar_id, target.source_id);
  expect(await review()).toMatchObject({ can_cancel_occurrence: true, notify_attendees: true, payload: { etag: '"reviewed"' } });
  current.organizer = { email: 'host@example.com', self: false };
  current.guestsCanModify = true;
  expect((await review()).editable_fields).toContain('summary');
  expect((await review()).can_cancel_occurrence).toBeUndefined();
  current.organizer = { email: 'owner@example.com', self: true };
  current.privateCopy = true;
  expect((await review()).can_cancel_occurrence).toBeUndefined();
  delete current.privateCopy;
  await provider.cancelOccurrence!({ ...target, expected_etag: '"reviewed"', notify_attendees: true, before_send: () => { guard = true; } });
  expect(writes).toEqual([{
    url: `https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events/${target.source_id}?sendUpdates=all`,
    etag: '"reviewed"', body: { status: 'cancelled' },
  }]);
  expect(await provider.readOccurrenceForCancellation!(target)).toBeNull();
  await expect(provider.readOccurrenceForCancellation!({ ...target, series_id: 'other-series' })).rejects.toThrow('different calendar occurrence');
  expect(writes).toHaveLength(1);
});

it('grants a poll only on a one-off invitation with a complete guest list from the organizing Google account', async () => {
  const event: GcalEvent = { id: 'poll-meeting', etag: '"current"', status: 'confirmed',
    organizer: { email: 'owner@example.com', self: true },
    attendees: [{ email: 'guest@example.com' }, { email: 'room@example.com', resource: true }],
    start: { dateTime: '2026-10-30T16:00:00Z' }, end: { dateTime: '2026-10-30T17:00:00Z' } };
  const fetcher: HttpFetcher = async url => url.includes('/users/me/calendarList')
    ? mkJson(200, { items: [{ id: 'owner@example.com', primary: true, accessRole: 'owner' }] })
    : mkJson(200, event);
  const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher });
  cleanup.push(() => provider.close());
  const review = () => provider.readEventForEdit!('owner@example.com', event.id);
  expect(await review()).toMatchObject({ poll_guest_emails: ['guest@example.com'], notify_attendees: true });
  event.attendeesOmitted = true;
  expect((await review()).poll_guest_emails).toBeUndefined();
  delete event.attendeesOmitted;
  event.recurringEventId = 'weekly';
  expect((await review()).poll_guest_emails).toBeUndefined();
  delete event.recurringEventId;
  event.organizer = { email: 'host@example.com', self: false };
  event.guestsCanModify = true;
  expect((await review()).editable_fields).toContain('start_at');
  expect((await review()).poll_guest_emails).toBeUndefined();
});

describe('GcalProvider — rsvpEvent', () => {
  const seed: GcalEvent = {
    id: 'evt-rsvp',
    iCalUID: 'u',
    status: 'confirmed',
    summary: 'Sync',
    start: { dateTime: '2026-04-23T10:00:00Z' },
    end: { dateTime: '2026-04-23T11:00:00Z' },
    attendees: [
      { email: 'alice@x.com', self: true, responseStatus: 'needsAction' },
      { email: 'bob@x.com', responseStatus: 'accepted' },
    ],
  };

  it('qualifies organizer propagation, a private copy from outside Google included, and rejects organizer copies', async () => {
    let current = { ...seed, organizer: { email: 'host@x.com', self: false }, privateCopy: false };
    let accessRole = 'owner';
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig,
      fetcher: async url => url.includes('/calendarList')
        ? mkJson(200, { items: [{ id: 'alice@x.com', primary: true, accessRole }] }) : mkJson(200, current), scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    expect((await provider.readInvitation!('primary', seed.id)).notification_supported).toBe(true);
    accessRole = 'reader';
    expect((await provider.readInvitation!('primary', seed.id)).notification_supported).toBe(false);
    accessRole = 'owner';
    current = { ...current, privateCopy: true }; // an invitation from outside Google: Google emails the reply
    expect((await provider.readInvitation!('primary', seed.id)).notification_supported).toBe(true);
    current = { ...current, organizer: { email: 'alice@x.com', self: true } };
    expect((await provider.readInvitation!('primary', seed.id)).notification_supported).toBe(false);
    current = { ...current, privateCopy: false };
    expect((await provider.readInvitation!('primary', seed.id)).notification_supported).toBe(false);
  });

  // An invitation from outside Google reaches its organizer only as the reply Google
  // emails, which it sends when asked; a Google organizer's event shares the response.
  it("answers its copy of an invitation from outside Google asking Google to send the reply, a Google organizer's as before", async () => {
    let current: GcalEvent = { ...seed, etag: '"inv-v1"', organizer: { email: 'host@elsewhere.com' }, privateCopy: true };
    const patches: string[] = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('/users/me/calendarList')) return mkJson(200, { items: [{ id: 'alice@x.com', primary: true, accessRole: 'owner' }] });
      if ((init?.method ?? 'GET') === 'PATCH') {
        patches.push(url);
        const body = JSON.parse(init?.body as string) as { attendees: Array<{ responseStatus: GcalEventAttendee['responseStatus'] }> };
        current = { ...current, attendees: [{ ...seed.attendees![0], responseStatus: body.attendees[0].responseStatus }, seed.attendees![1]] };
      }
      return mkJson(200, current);
    };
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    const answer = (response: 'accepted' | 'tentative' | 'declined', owner = true) => provider.rsvpEvent({ calendar_id: 'primary',
      source_id: 'evt-rsvp', response, self_email: 'alice@x.com', ...(owner ? { before_send: () => undefined } : {}) });
    for (const response of ['accepted', 'tentative', 'declined'] as const) {
      const payload = await answer(response);
      if ('removed' in payload) throw new Error('Expected the answered copy back.');
      expect(payload.event.attendees?.[0].response_status).toBe(response);
    }
    await answer('accepted', false); // a recipe's answer is the same request
    expect(patches).toHaveLength(4);
    for (const url of patches) expect(url).toMatch(/\/calendars\/primary\/events\/evt-rsvp\?sendUpdates=all$/);
    current = { ...current, privateCopy: false, organizer: { email: 'host@x.com', self: false } };
    await answer('declined');
    expect(patches[4]).toMatch(/\/calendars\/primary\/events\/evt-rsvp$/);
    current = { ...current, privateCopy: true, organizer: { email: 'alice@x.com', self: true } };
    await expect(answer('accepted')).rejects.toMatchObject({ code: 'permission_denied' });
    expect(patches).toHaveLength(5);
  });

  // Google keeps an invitation from outside Google as a private copy, which shares nothing with
  // the organizer's event: deleting it tells nobody (live 2026-11-26, an Outlook organizer).
  it('offers a decline without a reply only on its copy of an invitation from outside Google', async () => {
    let current: GcalEvent = { ...seed, organizer: { email: 'host@elsewhere.com' }, privateCopy: true };
    let accessRole = 'owner';
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig,
      fetcher: async url => url.includes('/calendarList')
        ? mkJson(200, { items: [{ id: 'alice@x.com', primary: true, selected: true, accessRole }] }) : mkJson(200, current),
      scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    const offered = async () => [(await provider.readInvitation!('primary', seed.id)).decline_without_reply,
      (await provider.readEventForEdit!('primary', seed.id)).decline_without_reply];
    expect(await offered()).toEqual([true, true]);
    expect((await provider.readInvitation!('primary', seed.id)).notification_supported).toBe(true);
    expect((await provider.readEventForEdit!('primary', seed.id)).notification_supported).toBe(true);
    current = { ...current, privateCopy: false }; // a Google organizer's invitation
    expect(await offered()).toEqual([false, false]);
    current = { ...current, privateCopy: true, organizer: { email: 'alice@x.com', self: true } }; // its own event
    expect(await offered()).toEqual([false, false]);
    current = { ...current, organizer: { email: 'host@elsewhere.com' } };
    accessRole = 'reader';
    expect(await offered()).toEqual([false, false]);
  });

  it('declines its copy of an invitation from outside Google without a reply: deletes it, and Google notifies nobody', async () => {
    let current: GcalEvent = { ...seed, etag: '"inv-v1"', organizer: { email: 'host@elsewhere.com' }, privateCopy: true };
    const order: string[] = [];
    const writes: Array<{ method: string; url: string; ifMatch: string | null }> = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('/users/me/calendarList')) return mkJson(200, { items: [{ id: 'alice@x.com', primary: true, accessRole: 'owner' }] });
      const method = init?.method ?? 'GET';
      if (method === 'GET') return mkJson(200, current);
      writes.push({ method, url, ifMatch: new Headers(init?.headers).get('If-Match') });
      order.push('sent');
      return { status: 204, ok: true, async json() { return {}; }, async text() { return ''; } };
    };
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    const quiet = { calendar_id: 'primary', source_id: 'evt-rsvp', response: 'declined' as const, send_reply: false as const,
      self_email: 'alice@x.com', expected_etag: '"inv-v1"', before_send: () => { order.push('checked'); } };
    expect(await provider.rsvpEvent(quiet)).toEqual({ removed: true, source_id: 'evt-rsvp', response_status: 'declined' });
    expect(writes).toEqual([{ method: 'DELETE', url: expect.stringMatching(/\/calendars\/primary\/events\/evt-rsvp\?sendUpdates=none$/),
      ifMatch: '"inv-v1"' }]);
    expect(order).toEqual(['checked', 'sent']);
    // A Google organizer's invitation, and any answer but a decline, are refused before anything is sent.
    current = { ...current, privateCopy: false };
    await expect(provider.rsvpEvent(quiet)).rejects.toMatchObject({ code: 'permission_denied' });
    current = { ...current, privateCopy: true };
    await expect(provider.rsvpEvent({ ...quiet, response: 'accepted' } as never)).rejects.toMatchObject({ code: 'permission_denied' });
    expect(writes).toHaveLength(1);
  });

  it('PATCHes the self attendee with the mapped response', async () => {
    const store = seedStore();
    let patchBody: unknown;
    let ifMatch: string | null = null;
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('/users/me/calendarList')) {
        return mkJson(200, { items: [{ id: 'alice@x.com', primary: true, accessRole: 'owner' }] });
      }
      if (
        url.endsWith('/events/evt-rsvp') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return mkJson(200, { ...seed, etag: 'invitation-v1', attendees: patchBody ? [{ ...seed.attendees![0], responseStatus: 'accepted' }, seed.attendees![1]] : [{ ...seed.attendees![0], self: false }, { ...seed.attendees![1], self: true }] });
      }
      if (
        url.endsWith('/events/evt-rsvp') &&
        init?.method === 'PATCH'
      ) {
        patchBody = JSON.parse(init?.body as string);
        ifMatch = new Headers(init?.headers).get('If-Match');
        return mkJson(200, {
          ...seed,
          attendees: [
            { ...seed.attendees![0], responseStatus: 'accepted' },
            seed.attendees![1],
          ],
        });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const payload = await provider.rsvpEvent({
      calendar_id: 'primary',
      source_id: 'evt-rsvp',
      response: 'accepted',
      before_send: () => undefined,
      self_email: 'alice@x.com',
    });
    if ('removed' in payload) throw new Error('Expected a retained event.');
    expect(payload.event.attendees?.[0].response_status).toBe('accepted');
    expect(payload.event.attendees).toHaveLength(2);
    expect(ifMatch).toBe('invitation-v1');
    expect(patchBody).toMatchObject({ attendeesOmitted: true, attendees: [{ email: 'alice@x.com', responseStatus: 'accepted' }] });
    expect((patchBody as { attendees: Array<{ responseStatus: string }> }).attendees[0].responseStatus)
      .toBe('accepted');
  });

  it('throws attendee_not_self when the signed-in user is not in the list', async () => {
    const store = seedStore();
    const withoutSelf: GcalEvent = {
      ...seed,
      attendees: [{ email: 'bob@x.com', self: true, responseStatus: 'accepted' }],
    };
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('/users/me/calendarList')) {
        return mkJson(200, { items: [{ id: 'alice@x.com', primary: true, accessRole: 'owner' }] });
      }
      if (
        url.endsWith('/events/evt-rsvp') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return mkJson(200, withoutSelf);
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.rsvpEvent({
        calendar_id: 'primary',
        source_id: 'evt-rsvp',
        response: 'accepted',
      }),
    ).rejects.toMatchObject({ code: 'attendee_not_self' });
  });

  it('falls back to self_email matching when no self flag is set', async () => {
    const store = seedStore();
    const noSelfFlag: GcalEvent = {
      ...seed,
      attendees: [
        { email: 'Alice@X.com', responseStatus: 'needsAction' },
        { email: 'bob@x.com', responseStatus: 'accepted' },
      ],
    };
    let responded = false;
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('/users/me/calendarList')) {
        return mkJson(200, { items: [{ id: 'alice@x.com', primary: true, accessRole: 'owner' }] });
      }
      if (
        url.endsWith('/events/evt-rsvp') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return mkJson(200, { ...noSelfFlag, attendees: responded ? [{ ...noSelfFlag.attendees![0], responseStatus: 'tentative' }, noSelfFlag.attendees![1]] : noSelfFlag.attendees });
      }
      if (
        url.endsWith('/events/evt-rsvp') &&
        init?.method === 'PATCH'
      ) {
        responded = true;
        return mkJson(200, {
          ...noSelfFlag,
          attendees: [
            { ...noSelfFlag.attendees![0], responseStatus: 'tentative' },
          ],
        });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGcalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const payload = await provider.rsvpEvent({
      calendar_id: 'primary',
      source_id: 'evt-rsvp',
      response: 'tentative',
      self_email: 'alice@x.com',
    });
    if ('removed' in payload) throw new Error('Expected a retained event.');
    expect(payload.event.attendees?.[0].response_status).toBe('tentative');
    expect(payload.event.attendees).toHaveLength(2);
  });
});

// ────────────────────────────────────────────────────────────────
// Factory
// ────────────────────────────────────────────────────────────────

describe('createGcalAdapterFactory', () => {
  it('probe returns the full cap sheet after a successful calendarList call', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarListRoute([{ id: 'primary' }]),
    ]);
    const factory = createGcalAdapterFactory({
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    const caps = await factory.probeCaps({
      slug: 'work',
      config: { account_slug: 'work' },
      getAccountValue: async () => null,
    });
    expect(caps).toMatchObject({
      read: 'yes',
      list_calendars: 'yes',
      create_event: 'yes',
      update_event: 'yes',
      delete_event: 'yes',
      rsvp: 'yes',
      search: 'remote',
      watch: 'poll',
      auth: 'oauth',
      recurrence: 'server',
    });
  });

  it('probe surfaces auth_expired on 401', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u) => u.includes('/users/me/calendarList'),
        response: { status: 401, body: '{"error":"auth"}' },
      },
    ]);
    const factory = createGcalAdapterFactory({
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await expect(
      factory.probeCaps({
        slug: 'work',
        config: { account_slug: 'work' },
        getAccountValue: async () => null,
      }),
    ).rejects.toMatchObject({ code: 'auth_expired' });
  });

  it('probe surfaces an actionable hint on 403 when the Calendar API is disabled', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u) => u.includes('/users/me/calendarList'),
        response: {
          status: 403,
          body:
            '{"error":{"code":403,"message":"Google Calendar API has not been used in project 123 before or it is disabled.","errors":[{"reason":"accessNotConfigured"}]}}',
        },
      },
    ]);
    const factory = createGcalAdapterFactory({
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await expect(
      factory.probeCaps({
        slug: 'work',
        config: { account_slug: 'work' },
        getAccountValue: async () => null,
      }),
    ).rejects.toThrow(/Google Calendar API is not enabled/);
  });

  it('probe surfaces a scope hint on 403 insufficient authentication scopes', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u) => u.includes('/users/me/calendarList'),
        response: {
          status: 403,
          body:
            '{"error":{"code":403,"message":"Request had insufficient authentication scopes.","status":"PERMISSION_DENIED"}}',
        },
      },
    ]);
    const factory = createGcalAdapterFactory({
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await expect(
      factory.probeCaps({
        slug: 'work',
        config: { account_slug: 'work' },
        getAccountValue: async () => null,
      }),
    ).rejects.toThrow(/did not grant calendar access/);
  });

  it('rejects config missing account_slug', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([]);
    const factory = createGcalAdapterFactory({
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await expect(
      factory.probeCaps({
        slug: 'work',
        config: {},
        getAccountValue: async () => null,
      }),
    ).rejects.toThrow(/account_slug/);
  });

  it('create returns a live CalendarProvider bound to the adapter context', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([]);
    const factory = createGcalAdapterFactory({
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    const provider = factory.create({
      slug: 'work',
      config: { account_slug: 'work' },
      getAccountValue: async () => null,
    });
    cleanup.push(() => provider.close());
    expect(provider.kind).toBe('gcal');
    expect(provider.slug).toBe('work');
  });
});

// ────────────────────────────────────────────────────────────────
// Local helpers
// ────────────────────────────────────────────────────────────────

function hashId(id: string): string {
  // Mirror calendarIdKeySuffix in gcal-provider.ts: sha1 truncated to 16
  // hex chars. Kept local so tests don't import the private helper.
  return createHash('sha1').update(id).digest('hex').slice(0, 16);
}

function mkJson(
  status: number,
  body: unknown,
): {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
} {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

// Keep CalendarAdapterError referenced so the error-class import doesn't
// drop on ts-prune cleanups — `toMatchObject({ code })` above runs against
// the same shape.
void CalendarAdapterError;

describe('Google Calendar reviewed writes', () => {
  it.each(['update', 'delete'] as const)('carries the reviewed ETag across token refresh for %s and never rebases a 412', async verb => {
    const requests: Array<{ method: string; etag?: string }> = [];
    let writes = 0;
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('/token')) return {
        status: 200, ok: true, async json() { return { access_token: 'fresh', expires_in: 3600 }; }, async text() { return ''; },
      };
      requests.push({ method: init?.method ?? 'GET', etag: init?.headers?.['If-Match'] });
      writes += 1;
      return { status: writes === 1 ? 401 : 412, ok: false,
        async json() { return {}; }, async text() { return 'changed'; } };
    };
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(),
      providerConfig, fetcher, scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    const call = { calendar_id: 'primary', source_id: 'meeting', expected_etag: '"reviewed-v1"' };
    await expect(verb === 'update' ? provider.updateEvent({ ...call, patch: { summary: 'New' } })
      : provider.deleteEvent(call)).rejects.toMatchObject({ code: 'version_conflict' });
    expect(requests).toEqual([
      { method: verb === 'update' ? 'PATCH' : 'DELETE', etag: '"reviewed-v1"' },
      { method: verb === 'update' ? 'PATCH' : 'DELETE', etag: '"reviewed-v1"' },
    ]);
  });

  it('retains the verified response ETag for the next review', async () => {
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(),
      providerConfig, scheduler: () => () => undefined,
      fetcher: async () => ({ status: 200, ok: true,
        async json() { return { id: 'meeting', etag: '"next-v2"', summary: 'New',
          start: { dateTime: '2026-10-17T14:00:00Z' }, end: { dateTime: '2026-10-17T15:00:00Z' } }; },
        async text() { return ''; } }) });
    cleanup.push(() => provider.close());
    const result = await provider.updateEvent({ calendar_id: 'primary', source_id: 'meeting',
      expected_etag: '"reviewed-v1"', patch: { summary: 'New' } });
    expect(result.etag).toBe('"next-v2"');
  });
});

// D-407 slice 4 — an occasion's own event: private at Google (`visibility`), and its one alert as given (an empty list is
// none; absent, the calendar's default), on create and on update.
describe('D-407 slice 4 — GcalProvider writes the private marking and the alerts as given', () => {
  const event = { id: 'occ-1', iCalUID: 'occ-1@google.com', summary: 'Dr. Lee', status: 'confirmed', etag: '"e1"',
    start: { dateTime: '2026-12-12T10:30:00Z' }, end: { dateTime: '2026-12-12T11:30:00Z' }, created: '2026-11-21T00:00:00Z', updated: '2026-11-21T00:00:00Z' };
  const writer = () => {
    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    const fetcher: HttpFetcher = async (_url, init) => {
      if (init?.method === 'POST' || init?.method === 'PATCH') sent.push({ method: init.method, body: JSON.parse(String(init.body ?? '{}')) });
      return { status: 200, ok: true, async json() { return event; }, async text() { return JSON.stringify(event); } };
    };
    const provider = createGcalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher, scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    return { provider, sent };
  };
  const base = { calendar_id: 'primary', summary: 'Dr. Lee', start_at: Date.parse('2026-12-12T10:30:00Z'), end_at: Date.parse('2026-12-12T11:30:00Z'),
    timezone: 'UTC', is_all_day: false, status: 'confirmed' as const };

  it('create: private with one alert; no alert; the calendar\'s default when none is given', async () => {
    const { provider, sent } = writer();
    await provider.createEvent('primary', { ...base, marked_private: true, reminders: [{ method: 'popup', minutes: 120 }] });
    await provider.createEvent('primary', { ...base, reminders: [] });
    await provider.createEvent('primary', base);
    expect(sent[0]!.body).toMatchObject({ visibility: 'private', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 120 }] } });
    expect(sent[1]!.body).toMatchObject({ reminders: { useDefault: false, overrides: [] } });
    expect(sent[1]!.body).not.toHaveProperty('visibility');
    expect(sent[2]!.body).not.toHaveProperty('reminders');
  });

  it('update: the marking taken away or set, the alert changed', async () => {
    const { provider, sent } = writer();
    await provider.updateEvent({ calendar_id: 'primary', source_id: 'occ-1', patch: { marked_private: false, reminders: [{ method: 'popup', minutes: 30 }] } });
    await provider.updateEvent({ calendar_id: 'primary', source_id: 'occ-1', patch: { marked_private: true } });
    expect(sent[0]).toEqual({ method: 'PATCH', body: { visibility: 'default', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] } } });
    expect(sent[1]).toEqual({ method: 'PATCH', body: { visibility: 'private' } });
  });
});
