/** D-117 Phase 4 — Microsoft Graph calendar adapter tests.
 *
 *  Covers:
 *    - Canonical mapping for timed + all-day + cancelled events,
 *      recurrence + online meeting URL + reminders + attendees +
 *      seriesMasterId → recurring_event_id.
 *    - connect: cached access token vs token-refresh path.
 *    - initialScan: calendarView window, streaming onEvent, abort,
 *      pagination via @odata.nextLink, cancelled skipping.
 *    - startSync: deltaLink seeding on first tick, reuse of stored
 *      link on subsequent ticks, 410 → seed-and-retry, @removed +
 *      isCancelled → deleted emission.
 *    - Write-back (create / update / delete / rsvp): verified-success
 *      via events.insert / patch / delete; rsvp via accept / decline /
 *      tentativelyAccept + refetch; io_error on empty create response;
 *      cap mismatches (404 → event_not_found, 429 → quota_exceeded,
 *      rrule_unsupported for this_and_future scope).
 *    - Factory probe: full caps sheet on 2xx, auth error on 401.
 *
 *  No live network — a routing fetcher returns canned responses per URL.
 */

import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  HttpFetcher,
  OAuthAccountStore,
  OAuthProviderConfig,
} from '../../mail/oauth.js';
import {
  canonicalizeGraphEvent,
  createGraphCalAdapterFactory,
  createGraphCalProvider,
  graphRecurrenceRule,
  type GraphCalDateTime,
  type GraphCalEvent,
  type GraphCalProviderConfig,
} from '../graph-provider.js';
import type { CalendarSyncEvent, CalendarSyncOutcome } from '../provider.js';
import { EXCHANGE_MADE_ID, LIVE_EXCHANGE_INVITE_ID, LIVE_INVITE_UID } from '../../../__tests__/helpers/exchange-meeting-id.js';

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
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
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

const mkConfig = (
  o: Partial<GraphCalProviderConfig> = {},
): GraphCalProviderConfig => ({
  account_slug: 'work',
  expansion_future_days: 30,
  expansion_past_days: 7,
  poll_seconds: 60,
  ...o,
});

const seedStore = () =>
  makeStore({
    'graph.work.access_token': 'at-seed',
    'graph.work.expires_at': String(Date.now() + 3600_000),
    'graph.work.refresh_token': 'rt-seed',
  });

const calendarsListRoute = (
  entries: Array<{ id: string; name?: string }>,
): Route => ({
  match: (u) => u.includes('/me/calendars?') || u.endsWith('/me/calendars'),
  response: { status: 200, body: { value: entries } },
});

const initialDeltaRoute = (calendarId: string): Route => ({
  match: (u) =>
    u.includes(`/me/calendars/${calendarId}/calendarView/delta`)
    && !u.includes('$deltatoken'),
  response: {
    status: 200,
    body: {
      value: [],
      '@odata.deltaLink':
        `https://graph.microsoft.com/v1.0/me/calendars/${calendarId}/calendarView/delta?$deltatoken=before-scan`,
    },
  },
});

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup) await fn();
  cleanup = [];
});

// ────────────────────────────────────────────────────────────────
// canonicalizeGraphEvent
// ────────────────────────────────────────────────────────────────

describe('canonicalizeGraphEvent', () => {
  it('maps a timed event with organizer + attendees + online meeting', () => {
    const ev: GraphCalEvent = {
      id: 'AAMkAEVENT1=',
      iCalUId: 'uid-1@outlook.com',
      subject: 'Weekly sync',
      body: { contentType: 'text', content: 'agenda here' },
      location: { displayName: 'Teams' },
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
      isAllDay: false,
      isCancelled: false,
      organizer: {
        emailAddress: { address: 'alice@x.com', name: 'Alice' },
      },
      attendees: [
        {
          emailAddress: { address: 'alice@x.com', name: 'Alice' },
          type: 'required',
          status: { response: 'organizer' },
        },
        {
          emailAddress: { address: 'bob@x.com' },
          type: 'required',
          status: { response: 'notResponded' },
        },
      ],
      type: 'singleInstance',
      onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup/abc' },
      originalStartTimeZone: 'America/New_York',
      isReminderOn: true,
      reminderMinutesBeforeStart: 15,
      createdDateTime: '2026-04-20T00:00:00Z',
      lastModifiedDateTime: '2026-04-21T12:00:00Z',
    };
    const c = canonicalizeGraphEvent(ev, 'cal-1', 'Work');
    expect(c.source_id).toBe('AAMkAEVENT1=');
    expect(c.ical_uid).toBe('uid-1@outlook.com');
    expect(c.calendar_id).toBe('cal-1');
    expect(c.calendar_name).toBe('Work');
    expect(c.summary).toBe('Weekly sync');
    expect(c.description).toBe('agenda here');
    expect(c.location).toBe('Teams');
    expect(c.start_at).toBe(Date.parse('2026-04-23T12:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-04-23T13:00:00Z'));
    expect(c.timezone).toBe('America/New_York');
    expect(c.is_all_day).toBe(false);
    expect(c.organizer).toEqual({ email: 'alice@x.com', display_name: 'Alice' });
    expect(c.attendees).toHaveLength(2);
    expect(c.attendees?.[0].response_status).toBe('accepted');
    expect(c.attendees?.[1].response_status).toBe('needs_action');
    expect(c.conference_url).toBe(
      'https://teams.microsoft.com/l/meetup/abc',
    );
    expect(c.reminders).toEqual([{ method: 'popup', minutes: 15 }]);
    expect(c.status).toBe('confirmed');
    expect(c.created_at).toBe(Date.parse('2026-04-20T00:00:00Z'));
    expect(c.updated_at).toBe(Date.parse('2026-04-21T12:00:00Z'));
  });

  it('maps an all-day event with isAllDay=true', () => {
    const ev: GraphCalEvent = {
      id: 'bday',
      iCalUId: 'bday@x',
      subject: 'Birthday',
      start: { dateTime: '2026-05-01T00:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-05-02T00:00:00', timeZone: 'UTC' },
      isAllDay: true,
      originalStartTimeZone: 'America/Los_Angeles',
      createdDateTime: '2026-04-01T00:00:00Z',
      lastModifiedDateTime: '2026-04-01T00:00:00Z',
    };
    const c = canonicalizeGraphEvent(ev, 'default');
    expect(c.is_all_day).toBe(true);
    expect(c.start_at).toBe(Date.parse('2026-05-01T00:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-05-02T00:00:00Z'));
    expect(c.timezone).toBe('America/Los_Angeles');
  });

  // D-336 (spec §57) — measured live 2026-11-03: a create asking for UTC was answered in the zone
  // ⛔ Graph's `iCalUId` is Exchange's meeting id in hex, never an iCalendar UID as the fixtures here write it. For an
  // event Exchange made from an emailed invite it wraps the invite's UID, and nothing joined by that UID on Outlook
  // until it was read out (measured live 2026-11-22).
  it("an event Exchange made from an emailed invite carries the invite's UID; one made in Exchange, Exchange's id", () => {
    const at = { start: { dateTime: '2026-12-10T15:30:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-12-10T16:00:00.0000000', timeZone: 'UTC' } };
    expect(canonicalizeGraphEvent({ id: 'AAMkINVITE=', iCalUId: LIVE_EXCHANGE_INVITE_ID, subject: 'Dr. Lee follow-up', ...at }, 'cal').ical_uid)
      .toBe(LIVE_INVITE_UID);
    expect(canonicalizeGraphEvent({ id: 'AAMkOWN=', iCalUId: EXCHANGE_MADE_ID, subject: 'Weekly sync', ...at }, 'cal').ical_uid)
      .toBe(EXCHANGE_MADE_ID);
    expect(canonicalizeGraphEvent({ id: 'AAMkNOUID=', subject: 'No id of its own', ...at }, 'cal').ical_uid).toBe('AAMkNOUID=');
  });

  // its request named, labelled with it. Read as UTC, a 10:00 Los Angeles event was held at 02:00.
  it('reads a clock labelled with a zone in that zone, as Outlook answers a write', () => {
    const c = canonicalizeGraphEvent({
      id: 'made', iCalUId: 'made@x', subject: 'Made in Los Angeles',
      start: { dateTime: '2026-11-07T10:00:00.0000000', timeZone: 'America/Los_Angeles' },
      end: { dateTime: '2026-11-07T10:30:00.0000000', timeZone: 'America/Los_Angeles' },
      isAllDay: false, originalStartTimeZone: 'America/Los_Angeles',
    }, 'cal');
    expect(c.start_at).toBe(Date.parse('2026-11-07T18:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-11-07T18:30:00Z'));
  });

  it('reads each date at its own offset, summer time included', () => {
    const c = canonicalizeGraphEvent({
      id: 'summer', iCalUId: 'summer@x', subject: 'x',
      start: { dateTime: '2026-07-07T10:00:00.0000000', timeZone: 'America/Los_Angeles' },
      end: { dateTime: '2026-07-07T11:00:00.0000000', timeZone: 'America/Los_Angeles' },
    }, 'cal');
    expect(c.start_at).toBe(Date.parse('2026-07-07T17:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-07-07T18:00:00Z'));
  });

  it('keeps an all-day date at midnight UTC, whatever zone labels it', () => {
    const c = canonicalizeGraphEvent({
      id: 'day', iCalUId: 'day@x', subject: 'Leave',
      start: { dateTime: '2026-11-07T00:00:00.0000000', timeZone: 'America/Los_Angeles' },
      end: { dateTime: '2026-11-08T00:00:00.0000000', timeZone: 'America/Los_Angeles' },
      isAllDay: true,
    }, 'cal');
    expect(c.start_at).toBe(Date.parse('2026-11-07T00:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-11-08T00:00:00Z'));
  });

  it('reads a label Intl cannot read as UTC, as before (Recued never sends one)', () => {
    const c = canonicalizeGraphEvent({
      id: 'win', iCalUId: 'win@x', subject: 'x',
      start: { dateTime: '2026-11-07T10:00:00.0000000', timeZone: 'Pacific Standard Time' },
      end: { dateTime: '2026-11-07T10:30:00.0000000', timeZone: 'Pacific Standard Time' },
    }, 'cal');
    expect(c.start_at).toBe(Date.parse('2026-11-07T10:00:00Z'));
    expect(c.end_at).toBe(Date.parse('2026-11-07T10:30:00Z'));
  });

  it('maps isCancelled → cancelled status', () => {
    const ev: GraphCalEvent = {
      id: 'x',
      iCalUId: 'u',
      subject: 'Cancelled',
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
      isCancelled: true,
    };
    expect(canonicalizeGraphEvent(ev, 'cal').status).toBe('cancelled');
  });

  it('maps showAs=tentative → tentative status', () => {
    const ev: GraphCalEvent = {
      id: 'x',
      iCalUId: 'u',
      subject: 'Maybe',
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
      showAs: 'tentative',
    };
    expect(canonicalizeGraphEvent(ev, 'cal').status).toBe('tentative');
  });

  it('preserves seriesMasterId as recurring_event_id', () => {
    const ev: GraphCalEvent = {
      id: 'inst1',
      iCalUId: 'u',
      subject: 'Weekly',
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
      type: 'occurrence',
      seriesMasterId: 'series-1',
      recurrence: { pattern: { type: 'weekly', interval: 1 } },
    };
    const c = canonicalizeGraphEvent(ev, 'cal');
    expect(c.recurring_event_id).toBe('series-1');
    expect(c.recurrence_rule).toBe('RRULE:FREQ=WEEKLY');
  });

  it('strips HTML bodies into plaintext description', () => {
    const ev: GraphCalEvent = {
      id: 'x',
      iCalUId: 'u',
      subject: 's',
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
      body: { contentType: 'html', content: '<p>Hello <b>world</b></p>' },
    };
    expect(canonicalizeGraphEvent(ev, 'cal').description).toBe('Hello world');
    // D-421: what Outlook shows, line by line, without styles and hidden words.
    const notes = '<html><head><style>p {margin:0}</style></head><body><p>Agenda</p><p style="display:none">Hidden</p>'
      + '<a href="https://teams.example.com/join">Join</a></body></html>';
    expect(canonicalizeGraphEvent({ ...ev, body: { contentType: 'html', content: notes } }, 'cal').description)
      .toBe('Agenda\nJoin <https://teams.example.com/join>');
  });

  it('drops attendees missing email', () => {
    const ev: GraphCalEvent = {
      id: 'x',
      iCalUId: 'u',
      subject: 's',
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
      attendees: [
        {
          emailAddress: { address: 'a@x' },
          type: 'required',
          status: { response: 'accepted' },
        },
        { emailAddress: { name: 'Group' }, type: 'resource' },
      ],
    };
    const c = canonicalizeGraphEvent(ev, 'cal');
    expect(c.attendees).toHaveLength(1);
    expect(c.attendees?.[0].email).toBe('a@x');
  });

  it('falls back to event.id when iCalUId is missing', () => {
    const ev: GraphCalEvent = {
      id: 'noical',
      subject: 's',
      start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
    };
    expect(canonicalizeGraphEvent(ev, 'cal').ical_uid).toBe('noical');
  });
});

// ────────────────────────────────────────────────────────────────
// connect
// ────────────────────────────────────────────────────────────────

describe('GraphCalProvider — connect', () => {
  it('uses cached access token when still valid', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([]);
    const provider = createGraphCalProvider({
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
    const store = makeStore({ 'graph.work.refresh_token': 'rt-only' });
    const { fetcher, calls } = makeRouter([
      {
        match: (u) => u.includes('login.microsoftonline.com'),
        response: {
          status: 200,
          body: { access_token: 'fresh', expires_in: 3600 },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(store.data.get('graph.work.access_token')).toBe('fresh');
  });
});

// ────────────────────────────────────────────────────────────────
// initialScan
// ────────────────────────────────────────────────────────────────

describe('graphRecurrenceRule', () => {
  it.each([
    [{ pattern: { type: 'absoluteYearly', interval: 1, month: 4, dayOfMonth: 15 }, range: { type: 'noEnd', startDate: '2020-04-15' } },
      'RRULE:FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=15'],
    [{ pattern: { type: 'relativeYearly', interval: 1, month: 11, daysOfWeek: ['thursday'], index: 'fourth' } },
      'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH'],
    [{ pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday', 'wednesday'] }, range: { type: 'numbered', numberOfOccurrences: 10 } },
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10'],
    [{ pattern: { type: 'relativeMonthly', interval: 1, daysOfWeek: ['friday'], index: 'last' }, range: { type: 'endDate', endDate: '2027-06-30' } },
      'RRULE:FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270630'],
    [{ pattern: { type: 'absoluteMonthly', interval: 1, dayOfMonth: 1 } }, 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1'],
    [{ pattern: { type: 'daily', interval: 3 } }, 'RRULE:FREQ=DAILY;INTERVAL=3'],
    [{ pattern: { type: 'hourly' } }, undefined],
    [null, undefined],
  ])('writes %j as %s', (recurrence, rule) => {
    expect(graphRecurrenceRule(recurrence)).toBe(rule);
  });
});

describe('GraphCalProvider — initialScan', () => {
  it('learns the account\'s address as it reads the calendar list: the default calendar\'s owner, never a shared one\'s', async () => {
    const { fetcher } = makeRouter([
      {
        match: (u) => u.includes('/me/calendars?') || u.endsWith('/me/calendars'),
        response: { status: 200, body: { value: [
          { id: 'cal-shared', name: 'Team', owner: { name: 'Bob', address: 'bob@contoso.test' } },
          { id: 'cal-1', name: 'Calendar', isDefaultCalendar: true, owner: { name: 'Me', address: 'me@outlook.test' } },
        ] } },
      },
      initialDeltaRoute('cal-shared'),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u.includes('/calendarView') && !u.includes('/delta'),
        response: { status: 200, body: { value: [] } },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    expect(provider.accountEmail).toBe('');
    await provider.initialScan({
      backfill_days: 7, expansion_future_days: 30, expansion_past_days: 7, onEvent: async () => true,
    });
    expect(provider.accountEmail).toBe('me@outlook.test');
  });

  it('puts the series master’s pattern on its occurrences, one read per series per pass', async () => {
    const occurrence = (id: string, day: string, seriesMasterId?: string): GraphCalEvent => ({
      id, iCalUId: `uid-${id}`, subject: id, type: seriesMasterId ? 'occurrence' : 'singleInstance',
      start: { dateTime: `${day}T10:00:00`, timeZone: 'UTC' }, end: { dateTime: `${day}T11:00:00`, timeZone: 'UTC' },
      recurrence: null, ...(seriesMasterId ? { seriesMasterId } : {}),
    });
    const { fetcher, calls } = makeRouter([
      calendarsListRoute([{ id: 'cal-1', name: 'Primary' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u.includes('/me/calendars/cal-1/events/bday-master?') && u.includes('select=recurrence'),
        response: { status: 200, body: { recurrence: { pattern: { type: 'absoluteYearly', interval: 1, month: 4, dayOfMonth: 24 },
          range: { type: 'noEnd', startDate: '2020-04-24' } } } },
      },
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView') && !u.includes('/delta'),
        response: { status: 200, body: { value: [occurrence('b1', '2026-04-24', 'bday-master'),
          occurrence('b2', '2027-04-24', 'bday-master'), occurrence('s1', '2026-04-25', 'standup-master'),
          occurrence('lunch', '2026-04-26')] } },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(Object.fromEntries(rules)).toEqual({ b1: 'RRULE:FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=24',
      b2: 'RRULE:FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=24', s1: undefined, lunch: undefined });
    const masterReads = () => calls.filter(call => /\/events\/[a-z-]+-master\?/u.test(call.url)).map(call => call.url.split('?')[0]!.split('/').at(-1));
    expect(masterReads()).toEqual(['bday-master', 'standup-master']);
    await scan();
    expect(masterReads()).toEqual(['bday-master', 'standup-master', 'bday-master', 'standup-master']);
  });

  it('streams expanded instances from calendarView across selected calendars', async () => {
    const store = seedStore();
    const events: GraphCalEvent[] = [
      {
        id: 'e1',
        iCalUId: 'u1',
        subject: 'A',
        start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
        end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
      },
      {
        id: 'e2',
        iCalUId: 'u2',
        subject: 'B',
        start: { dateTime: '2026-04-24T10:00:00', timeZone: 'UTC' },
        end: { dateTime: '2026-04-24T11:00:00', timeZone: 'UTC' },
      },
    ];
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1', name: 'Primary' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) =>
          u.includes('/me/calendars/cal-1/calendarView') &&
          !u.includes('/delta'),
        response: { status: 200, body: { value: events } },
      },
    ]);
    const provider = createGraphCalProvider({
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
  });

  it('captures the delta boundary before backfill so arrivals during the scan replay', async () => {
    const store = seedStore();
    const before =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=before';
    const after =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=after';
    const calls: string[] = [];
    let listStarted = false;
    const fetcher: HttpFetcher = async (url) => {
      calls.push(url);
      if (url.includes('/me/calendars?') || url.endsWith('/me/calendars')) {
        return mkJson(200, { value: [{ id: 'cal-1', name: 'Primary' }] });
      }
      if (
        url.includes('/calendarView/delta')
        && !url.includes('$deltatoken')
      ) {
        return mkJson(200, {
          value: [],
          '@odata.deltaLink': listStarted ? after : before,
        });
      }
      if (url === before) {
        return mkJson(200, {
          value: [{
            id: 'arrived-during-scan',
            iCalUId: 'arrived-during-scan',
            subject: 'New arrival',
            start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
          } as GraphCalEvent],
          '@odata.deltaLink': after,
        });
      }
      if (url.includes('/calendarView') && !url.includes('/delta')) {
        listStarted = true;
        return mkJson(200, { value: [] });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());

    await provider.initialScan({
      backfill_days: 7,
      expansion_future_days: 30,
      expansion_past_days: 7,
      onEvent: async () => true,
    });
    const emitted: CalendarSyncEvent[] = [];
    const stop = await provider.startSync(async (event) => { emitted.push(event); });

    expect(emitted.map((event) => event.source_id)).toEqual(['arrived-during-scan']);
    expect(calls.findIndex((url) => url.includes('/calendarView/delta')))
      .toBeLessThan(calls.findIndex((url) =>
        url.includes('/calendarView') && !url.includes('/delta')));
    expect(store.data.get(`graph.work.cal_delta_link.${hashId('cal-1')}`)).toBe(after);
    await stop();
  });

  it('aborts when onEvent returns false', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView'),
        response: {
          status: 200,
          body: {
            value: [
              {
                id: 'e1',
                iCalUId: 'u1',
                subject: 'A',
                start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
              },
              {
                id: 'e2',
                iCalUId: 'u2',
                subject: 'B',
                start: { dateTime: '2026-04-24T10:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-24T11:00:00', timeZone: 'UTC' },
              },
            ] as GraphCalEvent[],
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
  });

  it('skips @removed / isCancelled entries during initial scan', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView'),
        response: {
          status: 200,
          body: {
            value: [
              {
                id: 'gone',
                '@removed': { reason: 'deleted' },
              } as GraphCalEvent,
              {
                id: 'cancel',
                iCalUId: 'c',
                subject: 'Cancelled',
                isCancelled: true,
                start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
              } as GraphCalEvent,
              {
                id: 'keep',
                iCalUId: 'k',
                subject: 'Keep',
                start: { dateTime: '2026-04-23T12:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-23T13:00:00', timeZone: 'UTC' },
              } as GraphCalEvent,
            ],
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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

  it('follows @odata.nextLink to paginate', async () => {
    const store = seedStore();
    const page2Url =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView?$skiptoken=xyz';
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) =>
          u.includes('/me/calendars/cal-1/calendarView') &&
          !u.includes('skiptoken'),
        response: {
          status: 200,
          body: {
            value: [
              {
                id: 'p1',
                iCalUId: 'p1',
                subject: 'P1',
                start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
              } as GraphCalEvent,
            ],
            '@odata.nextLink': page2Url,
          },
        },
      },
      {
        match: (u) => u === page2Url,
        response: {
          status: 200,
          body: {
            value: [
              {
                id: 'p2',
                iCalUId: 'p2',
                subject: 'P2',
                start: { dateTime: '2026-04-24T10:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-24T11:00:00', timeZone: 'UTC' },
              } as GraphCalEvent,
            ],
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(got).toEqual(['p1', 'p2']);
  });

  it('refuses an off-origin nextLink before forwarding the Graph bearer', async () => {
    const store = seedStore();
    const attackerUrl = 'https://attacker.invalid/collect?cursor=calendar';
    const { fetcher, calls } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView'),
        response: {
          status: 200,
          body: { value: [], '@odata.nextLink': attackerUrl },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    })).rejects.toThrow('off-origin URL');
    expect(calls.some((call) => call.url === attackerUrl)).toBe(false);
  });

  it('rejects a repeated nextLink before refetching the same page forever', async () => {
    const store = seedStore();
    const page2Url =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView?$skiptoken=repeat';
    const { fetcher, calls } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u === page2Url,
        response: {
          status: 200,
          body: { value: [], '@odata.nextLink': page2Url },
        },
      },
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView'),
        response: {
          status: 200,
          body: { value: [], '@odata.nextLink': page2Url },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(calls.filter((call) => call.url === page2Url)).toHaveLength(1);
  });

  it('rejects a non-string nextLink instead of treating a partial list as exhausted', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      initialDeltaRoute('cal-1'),
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView'),
        response: {
          status: 200,
          body: { value: [], '@odata.nextLink': 0 },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
  });
});

// ────────────────────────────────────────────────────────────────
// startSync
// ────────────────────────────────────────────────────────────────

describe('GraphCalProvider — startSync', () => {
  it('preserves Outlook availability and publishes coverage only after an acknowledged sync', async () => {
    const now = Date.now();
    const config = mkConfig();
    const event = (id: string, showAs: GraphCalEvent['showAs']): GraphCalEvent => ({
      id, showAs, start: { dateTime: '2026-12-03T10:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-12-03T10:30:00', timeZone: 'UTC' },
    });
    const watermark = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=after';
    const delta = { status: 200, body: { value: [event('became-busy', 'busy')], '@odata.deltaLink': watermark } };
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1', name: 'Work calendar' }]),
      initialDeltaRoute('cal-1'),
      { match: url => url.includes('deltatoken'), response: delta },
      { match: url => url.includes('/calendarView?'), response: { status: 200, body: {
        value: [event('marked-free', 'free'), event('working-elsewhere', 'workingElsewhere'), event('tentative', 'tentative')],
      } } },
    ]);
    let poll!: () => Promise<void>;
    const provider = createGraphCalProvider({
      slug: 'work', config, accountStore: seedStore(), providerConfig, fetcher, now: () => now,
      scheduler: tick => { poll = () => tick(); return () => undefined; },
    });
    cleanup.push(() => provider.close());
    const seen: Array<GraphCalEvent['id'] | 'free' | 'busy' | undefined> = [];
    await provider.initialScan({
      ...config, backfill_days: 14,
      onEvent: async payload => { seen.push(payload.event.source_id, payload.event.availability); return true; },
    });
    expect(provider.bookingAvailability!()).toEqual([]);
    const stop = await provider.startSync(async change => { seen.push(change.source_id, change.payload?.event.availability); });
    expect(seen).toEqual(['marked-free', 'free', 'working-elsewhere', 'free', 'tentative', 'busy', 'became-busy', 'busy']);
    expect(provider.bookingAvailability!()).toEqual([{
      calendar_id: 'cal-1', name: 'Work calendar',
      synced: { start: now - 6 * 86_400_000, end: now + 29 * 86_400_000, stale_at: now + 120_000 },
    }]);

    delta.status = 500;
    await expect(poll()).rejects.toThrow();
    expect(provider.bookingAvailability!()).toEqual([{ calendar_id: 'cal-1', name: 'Work calendar' }]);
    await stop();
  });
  it('seeds deltaLink on first tick without emitting, then uses it on the next', async () => {
    const store = seedStore();
    const seededLink =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=seed-1';
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      {
        match: (u) =>
          u.includes('/me/calendars/cal-1/calendarView/delta') &&
          !u.includes('deltatoken'),
        response: {
          status: 200,
          body: { value: [], '@odata.deltaLink': seededLink },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(emitted).toHaveLength(0);
    const stored = store.data.get(
      `graph.work.cal_delta_link.${hashId('cal-1')}`,
    );
    expect(stored).toBe(seededLink);
    await stop();
  });

  it('refuses an off-origin deltaLink instead of persisting a poisoned watermark', async () => {
    const store = seedStore();
    const attackerUrl = 'https://attacker.invalid/collect?cursor=calendar-delta';
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView/delta'),
        response: {
          status: 200,
          body: { value: [], '@odata.deltaLink': attackerUrl },
        },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(provider.startSync(async () => undefined)).rejects.toThrow(
      'off-origin URL',
    );
    expect(store.data.has(`graph.work.cal_delta_link.${hashId('cal-1')}`)).toBe(false);
  });

  it('uses stored deltaLink and emits updated + deleted', async () => {
    const store = seedStore();
    const link = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=existing';
    store.data.set(`graph.work.cal_delta_link.${hashId('cal-1')}`, link);
    const nextLink =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=fresh';
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      {
        match: (u) => u === link,
        response: {
          status: 200,
          body: {
            value: [
              {
                id: 'live',
                iCalUId: 'live',
                subject: 'Live',
                start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
              },
              {
                id: 'gone',
                '@removed': { reason: 'deleted' },
              },
            ] as GraphCalEvent[],
            '@odata.deltaLink': nextLink,
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(
      store.data.get(`graph.work.cal_delta_link.${hashId('cal-1')}`),
    ).toBe(nextLink);
    await stop();
  });

  it('replays replacement full state on 410 before committing the new deltaLink', async () => {
    const store = seedStore();
    const expiredLink =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=old';
    store.data.set(
      `graph.work.cal_delta_link.${hashId('cal-1')}`,
      expiredLink,
    );
    const newLink =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=fresh';
    let seededCalls = 0;
    const fetcher: HttpFetcher = async (url, _init) => {
      if (url.includes('/me/calendars?') || url.endsWith('/me/calendars')) {
        return mkJson(200, { value: [{ id: 'cal-1' }] });
      }
      if (url === expiredLink) {
        return mkJson(410, { error: { code: 'gone' } });
      }
      if (
        url.includes('/me/calendars/cal-1/calendarView/delta') &&
        !url.includes('deltatoken')
      ) {
        seededCalls++;
        return mkJson(200, {
          value: [{
            id: 'recovered-event',
            iCalUId: 'recovered-event',
            subject: 'Recovered event',
            start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
          } as GraphCalEvent],
          '@odata.deltaLink': newLink,
        });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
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
    expect(seededCalls).toBe(1);
    // The walk that replaced the link reports no deletion, so the calendar's
    // rows in its window are checked against what it held.
    expect(emitted).toEqual([
      expect.objectContaining({ kind: 'updated', source_id: 'recovered-event' }),
      expect.objectContaining({
        kind: 'calendar',
        source_id: 'cal-1',
        calendar: expect.objectContaining({ calendar_id: 'cal-1', keep: ['recovered-event'] }),
      }),
    ]);
    expect(
      store.data.get(`graph.work.cal_delta_link.${hashId('cal-1')}`),
    ).toBe(newLink);
    await stop();
  });

  it('retains an expired deltaLink when the recovery replay is rejected', async () => {
    const store = seedStore();
    const tokenKey = `graph.work.cal_delta_link.${hashId('cal-1')}`;
    const expiredLink =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=expired-retry';
    store.data.set(tokenKey, expiredLink);
    const replacement =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=must-not-commit';
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/me/calendars?') || url.endsWith('/me/calendars')) {
        return mkJson(200, { value: [{ id: 'cal-1' }] });
      }
      if (url === expiredLink) return mkJson(410, { error: { code: 'gone' } });
      if (url.includes('/calendarView/delta') && !url.includes('deltatoken')) {
        return mkJson(200, {
          value: [{
            id: 'not-acked',
            iCalUId: 'not-acked',
            subject: 'Retry me',
            start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
          } as GraphCalEvent],
          '@odata.deltaLink': replacement,
        });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());

    const stop = await provider.startSync(async () => {
      throw new Error('collection unavailable');
    });
    await stop();

    expect(store.data.get(tokenKey)).toBe(expiredLink);
  });

  it('retains an expired deltaLink when only the check of the calendar\'s rows is rejected', async () => {
    const store = seedStore();
    const tokenKey = `graph.work.cal_delta_link.${hashId('cal-1')}`;
    const expiredLink =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=expired-check';
    store.data.set(tokenKey, expiredLink);
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/me/calendars?') || url.endsWith('/me/calendars')) {
        return mkJson(200, { value: [{ id: 'cal-1' }] });
      }
      if (url === expiredLink) return mkJson(410, { error: { code: 'gone' } });
      if (url.includes('/calendarView/delta') && !url.includes('deltatoken')) {
        return mkJson(200, {
          value: [{
            id: 'acked',
            iCalUId: 'acked',
            subject: 'Delivered',
            start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
          } as GraphCalEvent],
          '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=must-not-commit',
        });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());

    const kinds: string[] = [];
    const stop = await provider.startSync(async (e) => {
      kinds.push(e.kind);
      if (e.kind === 'calendar') throw new Error('collection unavailable');
    });
    await stop();

    expect(kinds).toEqual(['updated', 'calendar']);
    expect(store.data.get(tokenKey)).toBe(expiredLink);
  });

  it('a clean poll reports a sync, though it delivered nothing', async () => {
    // Live, 2026-10-15: an empty calendar delivered no event, so nothing ever
    // said it had synced, and Connections showed "First sync pending" for good.
    const store = seedStore();
    const link = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=quiet';
    store.data.set(`graph.work.cal_delta_link.${hashId('cal-1')}`, link);
    // Seeded an hour ago: its window is current, so the poll seeds nothing.
    store.data.set(`graph.work.cal_delta_link.${hashId('cal-1')}.window`, JSON.stringify({ seeded_at: 1_792_000_000_000 - 3_600_000 }));
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      { match: (u) => u === link, response: { status: 200, body: { value: [], '@odata.deltaLink': link } } },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined, now: () => 1_792_000_000_000,
    });
    cleanup.push(() => provider.close());
    const synced: CalendarSyncOutcome[] = [];
    provider.onSyncOutcome!((outcome) => { synced.push(outcome); });
    const stop = await provider.startSync(async () => {});
    expect(synced).toEqual([{ ok: true, at: 1_792_000_000_000 }]);
    expect(provider.health().last_successful_sync_at).toBe(1_792_000_000_000);
    await stop();
  });

  // Graph's calendarView delta reports changes only inside the window its link
  // was seeded with, and the link was seeded once: 90 days after enrolment no
  // new meeting arrived through a poll.
  describe('the delta window moves', () => {
    const NOW = 1_792_000_000_000;
    const DAY = 86_400_000;
    const linkKey = `graph.work.cal_delta_link.${hashId('cal-1')}`;
    const old = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=old';
    const drained = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=drained';
    const reseeded = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=reseeded';
    const event = (id: string, day: string): GraphCalEvent => ({
      id,
      iCalUId: id,
      subject: id,
      start: { dateTime: `${day}T10:00:00`, timeZone: 'UTC' },
      end: { dateTime: `${day}T11:00:00`, timeZone: 'UTC' },
    } as GraphCalEvent);
    const isSeed = (u: string): boolean =>
      u.includes('/me/calendars/cal-1/calendarView/delta') && !u.includes('$deltatoken');
    const setup = (window: string | undefined, seed: Route['response']) => {
      const store = seedStore();
      store.data.set(linkKey, old);
      if (window !== undefined) store.data.set(`${linkKey}.window`, window);
      const { fetcher, calls } = makeRouter([
        calendarsListRoute([{ id: 'cal-1' }]),
        { match: (u) => u === old, response: { status: 200, body: { value: [event('changed-meanwhile', '2026-10-01')], '@odata.deltaLink': drained } } },
        { match: (u) => u === drained, response: { status: 200, body: { value: [], '@odata.deltaLink': drained } } },
        { match: (u) => u === reseeded, response: { status: 200, body: { value: [], '@odata.deltaLink': reseeded } } },
        { match: isSeed, response: seed },
      ]);
      let tick: (() => unknown) | undefined;
      const provider = createGraphCalProvider({
        slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
        scheduler: (fn) => { tick = fn; return () => undefined; }, now: () => NOW,
      });
      cleanup.push(() => provider.close());
      return { store, calls, provider, tick: async () => { await tick?.(); } };
    };
    const seedOk = { status: 200, body: { value: [event('past-the-old-end', '2026-12-30')], '@odata.deltaLink': reseeded } };

    it('polls the old link once more, then seeds today\'s window and delivers its walk', async () => {
      const h = setup(JSON.stringify({ seeded_at: NOW - 7 * DAY }), seedOk);
      const emitted: CalendarSyncEvent[] = [];
      const stop = await h.provider.startSync(async (e) => { emitted.push(e); });
      expect(emitted.map((e) => e.source_id)).toEqual(['changed-meanwhile', 'past-the-old-end', 'cal-1']);
      // The new link's walk reports no deletion: the calendar's rows in
      // today's window, a day in from each end, are checked against it.
      expect(emitted[2]).toMatchObject({
        kind: 'calendar',
        calendar: { calendar_id: 'cal-1', keep: ['past-the-old-end'], window: { start: NOW - 6 * DAY, end: NOW + 29 * DAY } },
      });
      expect(h.store.data.get(linkKey)).toBe(reseeded);
      expect(JSON.parse(h.store.data.get(`${linkKey}.window`)!)).toEqual({
        seeded_at: NOW,
        start: new Date(NOW - 7 * DAY).toISOString(),
        end: new Date(NOW + 30 * DAY).toISOString(),
      });
      const seedUrl = new URL(h.calls.find((c) => isSeed(c.url))!.url);
      expect(seedUrl.searchParams.get('endDateTime')).toBe(new Date(NOW + 30 * DAY).toISOString());
      await stop();
    });

    it('seeds a link from before this rule once, and not on the next tick', async () => {
      const h = setup(undefined, seedOk);
      const stop = await h.provider.startSync(async () => {});
      expect(h.calls.filter((c) => isSeed(c.url))).toHaveLength(1);
      await h.tick();
      expect(h.calls.filter((c) => isSeed(c.url))).toHaveLength(1);
      expect(h.calls.filter((c) => c.url === reseeded)).toHaveLength(1);
      await stop();
    });

    it('leaves a link seeded less than a week ago alone', async () => {
      const h = setup(JSON.stringify({ seeded_at: NOW - 7 * DAY + 1 }), seedOk);
      const stop = await h.provider.startSync(async () => {});
      expect(h.calls.filter((c) => isSeed(c.url))).toHaveLength(0);
      expect(h.store.data.get(linkKey)).toBe(drained);
      await stop();
    });

    it('keeps the old link when the new seed fails, and tries again on the next tick', async () => {
      const h = setup(JSON.stringify({ seeded_at: NOW - 7 * DAY }), { status: 503, body: { error: 'busy' } });
      const synced: CalendarSyncOutcome[] = [];
      h.provider.onSyncOutcome!((outcome) => { synced.push(outcome); });
      const stop = await h.provider.startSync(async () => {});
      expect(h.store.data.get(linkKey)).toBe(drained);
      expect(synced.at(-1)).toMatchObject({ ok: false });
      await h.tick();
      expect(h.calls.filter((c) => isSeed(c.url)).length).toBeGreaterThanOrEqual(2);
      await stop();
    });

    // Seeded again after half the 90 days, the dates ahead shrank to 45 days, and a booking page's to 44 (2026-12-23).
    it('a weekly meeting keeps its dates ahead, and a booking page its days, as the days pass', async () => {
      const weekly = Array.from({ length: 45 }, (_, week) => new Date(NOW + (week * 7 + 1) * DAY).toISOString().slice(0, 10));
      let now = NOW;
      let seeds = 0;
      const fetcher: HttpFetcher = async (url) => {
        const parsed = new URL(url);
        const from = parsed.searchParams.get('startDateTime');
        const until = parsed.searchParams.get('endDateTime');
        const delta = parsed.pathname.endsWith('/calendarView/delta');
        if (delta && from !== null) seeds += 1;
        // A link tells of the events that changed, and none does here.
        const value = parsed.pathname.endsWith('/me/calendars') ? [{ id: 'cal-1', name: 'Work' }]
          : from === null ? []
          : weekly.filter((day) => `${day}T11` > from && `${day}T10` < until!).map((day) => event(`team-${day}`, day));
        const body = { value, ...(delta ? { '@odata.deltaLink': drained } : {}) };
        return { status: 200, ok: true, async json() { return body; }, async text() { return JSON.stringify(body); } };
      };
      const store = seedStore();
      store.data.set('graph.work.expires_at', String(NOW + 1_000 * DAY));
      let tick: (() => unknown) | undefined;
      const config = mkConfig({ expansion_future_days: 90, expansion_past_days: 30 });
      const provider = createGraphCalProvider({
        slug: 'work', config, accountStore: store, providerConfig, fetcher,
        scheduler: (fn) => { tick = fn; return () => undefined; }, now: () => now,
      });
      cleanup.push(() => provider.close());
      const held = new Map<string, number>();
      await provider.initialScan({
        ...config, backfill_days: 30,
        onEvent: async (p) => { held.set(p.event.source_id, p.event.start_at); return true; },
      });
      const stop = await provider.startSync(async (e) => { if (e.payload) held.set(e.source_id, e.payload.event.start_at); });
      const before = seeds;
      for (let day = 1; day <= 200; day++) {
        now = NOW + day * DAY;
        await tick!();
        // The window ends 90 days ahead: at most a week since it was seeded, and a week between two meetings.
        expect(Math.max(...held.values())).toBeGreaterThan(NOW + (day + 90 - 14) * DAY);
        // And a day in from its end, for a booking page.
        expect(provider.bookingAvailability!()[0]!.synced!.end).toBeGreaterThan(NOW + (day + 90 - 8) * DAY);
      }
      expect(seeds - before).toBe(28);
      await stop();
    });
  });

  it('a poll whose change the collection rejects reports a transient failure, not a sync', async () => {
    const store = seedStore();
    const link = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=prior';
    store.data.set(`graph.work.cal_delta_link.${hashId('cal-1')}`, link);
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      {
        match: (u) => u === link,
        response: {
          status: 200,
          body: {
            value: [{
              id: 'e1', iCalUId: 'e1', subject: 'One',
              start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
              end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
            } as GraphCalEvent],
            '@odata.deltaLink': link,
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    const link = 'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=refused';
    store.data.set(`graph.work.cal_delta_link.${hashId('cal-1')}`, link);
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      { match: (u) => u === link, response: { status: 403, body: { error: { code: 'ErrorAccessDenied' } } } },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const synced: CalendarSyncOutcome[] = [];
    provider.onSyncOutcome!((outcome) => { synced.push(outcome); });
    await expect(provider.startSync(async () => {})).rejects.toMatchObject({ code: 'auth_expired' });
    expect(synced).toEqual([{ ok: false, failure: 'auth', at: expect.any(Number) }]);
  });

  it('holds and replays the deltaLink after a collection callback rejects', async () => {
    const store = seedStore();
    const tokenKey = `graph.work.cal_delta_link.${hashId('cal-1')}`;
    const prior =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=prior';
    const next =
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=next';
    store.data.set(tokenKey, prior);
    const { fetcher } = makeRouter([
      calendarsListRoute([{ id: 'cal-1' }]),
      {
        match: (u) => u === prior,
        response: {
          status: 200,
          body: {
            value: [{
              id: 'retry-event',
              iCalUId: 'retry-event',
              subject: 'Must replay',
              start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
              end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
            } as GraphCalEvent],
            '@odata.deltaLink': next,
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    expect(store.data.get(tokenKey)).toBe(prior);

    const secondStop = await provider.startSync(async () => { attempts++; });
    await secondStop();
    expect(attempts).toBe(2);
    expect(store.data.get(tokenKey)).toBe(next);
  });

  it('stop halts the poll scheduler', async () => {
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
      calendarsListRoute([{ id: 'cal-1' }]),
      {
        match: (u) => u.includes('/calendarView/delta'),
        response: {
          status: 200,
          body: {
            value: [],
            '@odata.deltaLink':
              'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=seed',
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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

  it('honors calendar_filter', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      calendarsListRoute([
        { id: 'cal-1' },
        { id: 'cal-ignore', name: 'Holidays' },
      ]),
      {
        match: (u) => u.includes('/me/calendars/cal-1/calendarView/delta'),
        response: {
          status: 200,
          body: {
            value: [],
            '@odata.deltaLink':
              'https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=seed',
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig({ calendar_filter: ['cal-1'] }),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.startSync(async () => {});
    // Only cal-1 got a delta call — cal-ignore was filtered out.
    const deltaCalls = calls.filter((c) => c.url.includes('calendarView/delta'));
    expect(deltaCalls).toHaveLength(1);
    expect(deltaCalls[0].url).toContain('cal-1');
  });
});

// ────────────────────────────────────────────────────────────────
// Write-back
// ────────────────────────────────────────────────────────────────

describe('GraphCalProvider — createEvent', () => {
  it('offers only selected Outlook calendars with verified edit permission', async () => {
    const { fetcher } = makeRouter([{ match: url => url.includes('/me/calendars'), response: { status: 200, body: { value: [
      { id: 'work', name: 'Work', canEdit: true, isDefaultCalendar: true, owner: { address: 'me@example.com' } },
      { id: 'shared', name: 'Shared', canEdit: true, isTallyingResponses: true, owner: { address: 'someone@example.com' } },
      { id: 'secondary', name: 'Secondary', canEdit: true, isTallyingResponses: false, owner: { address: 'me@example.com' } }, { id: 'read', canEdit: false }, { id: 'unknown' }, { id: 'outside', canEdit: true },
    ] } } }]);
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig({ calendar_filter: ['work', 'shared', 'secondary', 'read', 'unknown'] }),
      accountStore: seedStore(), providerConfig, fetcher });
    cleanup.push(() => provider.close());
    expect(await provider.listWritableCalendars!()).toEqual([
      // D-336 (spec §48) — the default calendar is the account's main one.
      { calendar_id: 'work', name: 'Work', is_default: true, can_invite: true },
      { calendar_id: 'shared', name: 'Shared', invitation_unavailable_reason: 'Choose your primary Outlook calendar to send invitations and track responses.' },
      { calendar_id: 'secondary', name: 'Secondary', invitation_unavailable_reason: 'Choose your primary Outlook calendar to send invitations and track responses.' },
    ]);
  });

  it('POSTs /me/calendars/{id}/events and returns a canonical payload', async () => {
    const store = seedStore();
    const posted: Array<Record<string, unknown>> = [];
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.endsWith('/me/calendars/cal-1/events') && init?.method === 'POST',
        response: {
          status: 201,
          body: {
            id: 'new-1',
            iCalUId: 'new-1@x',
            subject: 'Made it',
            start: { dateTime: '2026-04-23T15:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-04-23T16:00:00', timeZone: 'UTC' },
            createdDateTime: '2026-04-23T14:59:00Z',
            lastModifiedDateTime: '2026-04-23T14:59:00Z',
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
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
    const payload = await provider.createEvent('cal-1', {
      calendar_id: 'cal-1',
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
    expect(calls.find((c) => c.method === 'POST')).toBeTruthy();
    expect(posted).toEqual([expect.objectContaining({ attendees: [{ emailAddress: { address: 'guest@example.com', name: 'Guest' }, type: 'required' }] })]);
  });

  it('maps 429 to quota_exceeded', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u, init) =>
          u.endsWith('/me/calendars/cal-1/events') && init?.method === 'POST',
        response: { status: 429, body: '{"error":"rate"}' },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.createEvent('cal-1', {
        calendar_id: 'cal-1',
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

describe('GraphCalProvider — updateEvent', () => {
  it('keeps rich notes and meeting details outside owner patches and scopes conditional updates to their calendar', async () => {
    const current: GraphCalEvent = { id: 'event', '@odata.etag': 'W/"e1"', subject: 'Planning', isOrganizer: true, isOnlineMeeting: true,
      body: { contentType: 'html', content: '<p>Agenda</p><a href="https://teams.example.com/join">Join</a>' },
      start: { dateTime: '2026-10-30T16:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-10-30T17:00:00', timeZone: 'UTC' },
      attendees: [{ emailAddress: { address: 'guest@example.com' }, type: 'required' }] };
    let canEdit = true, rejectVersion = false, guardCalled = false;
    const patches: Array<{ url: string; etag?: string; body: Record<string, unknown> }> = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (init?.method === 'PATCH') {
        expect(guardCalled).toBe(true); patches.push({ url, etag: init.headers?.['If-Match'], body: JSON.parse(init.body as string) });
      }
      const body = url.includes('/me/calendars?') ? { value: [{ id: 'team', canEdit, name: 'Team' }] } : current;
      const status = rejectVersion && init?.method === 'PATCH' ? 412 : 200;
      return { status, ok: status === 200, async json() { return body; }, async text() { return JSON.stringify(body); } };
    };
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher });
    cleanup.push(() => provider.close());
    const context = await provider.readEventForEdit!('team', 'event');
    expect(context.editable_fields).toEqual(['summary', 'start_at', 'end_at', 'location', 'marked_private', 'alert_minutes']);
    canEdit = false; expect((await provider.readEventForEdit!('team', 'event')).editable_fields).toEqual([]);
    canEdit = true; current.isOrganizer = false;
    expect((await provider.readEventForEdit!('team', 'event')).editable_fields).toEqual([]);
    current.isOrganizer = true;
    const input = { calendar_id: 'team', source_id: 'event', expected_etag: 'W/"e1"', patch: { summary: 'Review' }, before_send: () => { guardCalled = true; } };
    await provider.updateEvent(input);
    expect(patches[0]).toEqual({ url: 'https://graph.microsoft.com/v1.0/me/calendars/team/events/event', etag: 'W/"e1"', body: { subject: 'Review' } });
    rejectVersion = true;
    await expect(provider.updateEvent(input)).rejects.toMatchObject({ code: 'version_conflict' });
  });

  it('PATCHes the named calendar event and returns canonical payload', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.endsWith('/me/calendars/cal-1/events/evt-1') && init?.method === 'PATCH',
        response: {
          status: 200,
          body: {
            id: 'evt-1',
            iCalUId: 'u',
            subject: 'Renamed',
            start: { dateTime: '2026-04-23T15:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-04-23T16:00:00', timeZone: 'UTC' },
            createdDateTime: '2026-04-20T00:00:00Z',
            lastModifiedDateTime: '2026-04-23T12:00:00Z',
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const payload = await provider.updateEvent({
      calendar_id: 'cal-1',
      source_id: 'evt-1',
      patch: { summary: 'Renamed' },
    });
    expect(payload.event.summary).toBe('Renamed');
    expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy();
  });

  // D-336 (spec §46) — a cancel by status changed nothing on Outlook and reported success.
  it('refuses a status it cannot set before any call, and lets a confirmed one through', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([{
      match: (u, init) => u.endsWith('/me/calendars/cal-1/events/evt-1') && init?.method === 'PATCH',
      response: { status: 200, body: { id: 'evt-1', iCalUId: 'u', subject: 'Renamed',
        start: { dateTime: '2026-11-02T10:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-11-02T11:00:00', timeZone: 'UTC' },
        createdDateTime: '2026-11-01T00:00:00Z', lastModifiedDateTime: '2026-11-02T09:00:00Z' } },
    }]);
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher, scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    for (const status of ['cancelled', 'tentative'] as const) {
      await expect(provider.updateEvent({ calendar_id: 'cal-1', source_id: 'evt-1', patch: { status } }))
        .rejects.toMatchObject({ code: 'change_unsupported', message: expect.stringContaining('delete it') });
    }
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    await provider.updateEvent({ calendar_id: 'cal-1', source_id: 'evt-1', patch: { summary: 'Renamed', status: 'confirmed' } });
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it("rejects scope='this_and_future' with rrule_unsupported", async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([]);
    const provider = createGraphCalProvider({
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
        calendar_id: 'cal-1',
        source_id: 'evt-1',
        patch: { summary: 'x' },
        scope: 'this_and_future',
      }),
    ).rejects.toMatchObject({ code: 'rrule_unsupported' });
  });
});

describe('GraphCalProvider — deleteEvent', () => {
  it('DELETEs /me/events/{id}', async () => {
    const store = seedStore();
    const { fetcher, calls } = makeRouter([
      {
        match: (u, init) =>
          u.endsWith('/me/events/evt-1') && init?.method === 'DELETE',
        response: { status: 204, body: '' },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.deleteEvent({
      calendar_id: 'cal-1',
      source_id: 'evt-1',
    });
    expect(calls.find((c) => c.method === 'DELETE')).toBeTruthy();
  });

  it('surfaces 404 as event_not_found', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u, init) =>
          u.endsWith('/me/events/gone') && init?.method === 'DELETE',
        response: { status: 404, body: '' },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(
      provider.deleteEvent({ calendar_id: 'cal-1', source_id: 'gone' }),
    ).rejects.toMatchObject({ code: 'event_not_found' });
  });

  it('D-336 (spec §56): sends the reviewed version, and an event changed since is refused, never deleted', async () => {
    const store = seedStore();
    const sent: Array<string | undefined> = [];
    const { fetcher } = makeRouter([
      {
        match: (u, init) => {
          if (!(u.endsWith('/me/events/evt-1') && init?.method === 'DELETE')) return false;
          // The router's type names the method only; the fetcher hands it the whole request.
          sent.push((init as { headers?: Record<string, string> } | undefined)?.headers?.['If-Match']);
          return true;
        },
        // Outlook's answer to an If-Match that no longer holds.
        response: { status: 412, body: '' },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await expect(provider.deleteEvent({
      calendar_id: 'cal-1', source_id: 'evt-1', expected_etag: 'W/"v2"',
    })).rejects.toMatchObject({ code: 'version_conflict' });
    expect(sent).toEqual(['W/"v2"']);
  });

  it('D-336 (spec §58): checks the owner\'s delete at its handoff, and a refusal there sends nothing', async () => {
    const order: string[] = [];
    const { fetcher } = makeRouter([{
      match: (u, init) => u.endsWith('/me/events/evt-1') && init?.method === 'DELETE' && order.push('sent') > 0,
      response: { status: 204, body: '' },
    }]);
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    await provider.deleteEvent({ calendar_id: 'cal-1', source_id: 'evt-1', before_send: () => { order.push('checked'); } });
    expect(order).toEqual(['checked', 'sent']);
    await expect(provider.deleteEvent({ calendar_id: 'cal-1', source_id: 'evt-1',
      before_send: () => { throw new Error('This calendar connection does not allow deleting events.'); } }))
      .rejects.toThrow('does not allow deleting');
    expect(order).toEqual(['checked', 'sent']);
  });
});

describe('GraphCalProvider — rsvpEvent', () => {
  it('qualifies Outlook proposals using the live meeting and account, then submits the alternate UTC times', async () => {
    let userType: string | undefined;
    let allowNewTimeProposals = true;
    let type = 'singleInstance';
    const submissions: unknown[] = [];
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig,
      fetcher: async (url, init) => {
        const path = new URL(url).pathname;
        if (path === '/v1.0/me/calendars') return mkJson(200, { value: [{ id: 'cal-1', isDefaultCalendar: true, canEdit: true,
          owner: { address: 'me@x.com' } }] });
        if (path === '/v1.0/me') return mkJson(200, { userType });
        if (path === '/v1.0/me/calendars/cal-1/events/meeting/tentativelyAccept' && init?.method === 'POST') {
          submissions.push(JSON.parse(init.body as string));
          return mkJson(202, '');
        }
        if (path !== '/v1.0/me/calendars/cal-1/events/meeting') return mkJson(404, {});
        return mkJson(200, { id: 'meeting', '@odata.etag': 'version-1', isOrganizer: false, allowNewTimeProposals, type,
          start: { dateTime: '2026-10-28T16:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-10-28T17:00:00', timeZone: 'UTC' } });
      } });
    cleanup.push(() => provider.close());
    const read = () => provider.readEventForEdit!('cal-1', 'meeting');
    expect(await read()).toMatchObject({ notification_supported: true });
    expect(await read()).not.toHaveProperty('time_proposal_supported');
    userType = 'Member';
    type = 'occurrence';
    expect(await read()).not.toHaveProperty('time_proposal_supported');
    type = 'singleInstance';
    expect(await read()).toMatchObject({ time_proposal_supported: true });
    const request = { calendar_id: 'cal-1', source_id: 'meeting', expected_etag: 'version-1',
      proposal: { start_at: Date.parse('2026-10-29T17:30:00Z'), end_at: Date.parse('2026-10-29T18:30:00Z'), note: 'Could we move this?' },
      before_send: vi.fn(),
    };
    allowNewTimeProposals = false;
    await expect(provider.proposeEventTime!(request)).rejects.toMatchObject({ code: 'version_conflict' });
    expect(submissions).toHaveLength(0);
    allowNewTimeProposals = true;
    await provider.proposeEventTime!(request);
    expect(request.before_send).toHaveBeenCalledOnce();
    expect(submissions).toEqual([{ sendResponse: true, comment: 'Could we move this?', proposedNewTime: {
      start: { dateTime: '2026-10-29T17:30:00.000', timeZone: 'UTC' },
      end: { dateTime: '2026-10-29T18:30:00.000', timeZone: 'UTC' },
    } }]);
  });

  it('uses the connected account and its live response when qualifying an invitation', async () => {
    let organizer = false;
    let canEdit = true;
    let etag = 'version-1';
    let submissions = 0;
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig,
      fetcher: async (url, init) => {
        if (init?.method === 'POST') submissions++;
        return new URL(url).pathname === '/v1.0/me/calendars'
        ? mkJson(200, { value: [{ id: 'cal-1', isDefaultCalendar: true, canEdit, owner: { address: 'me@x.com' } }] })
        : mkJson(200, { id: 'meeting', '@odata.etag': etag, isOrganizer: organizer, organizer: { emailAddress: { address: 'host@x.com' } },
          start: { dateTime: '2026-10-28T16:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-10-28T17:00:00', timeZone: 'UTC' },
          responseStatus: { response: 'tentativelyAccepted' },
          attendees: [{ emailAddress: { address: 'me@x.com' }, status: { response: 'notResponded' } }] });
      },
      scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    const context = await provider.readInvitation!('cal-1', 'meeting');
    expect(context.notification_supported).toBe(true);
    expect(context.payload.event.attendees).toEqual([{ email: 'me@x.com', is_self: true, response_status: 'tentative' }]);
    etag = 'version-2';
    await expect(provider.rsvpEvent({ calendar_id: 'cal-1', source_id: 'meeting', response: 'accepted', expected_etag: context.payload.etag! }))
      .rejects.toMatchObject({ code: 'version_conflict' });
    expect(submissions).toBe(0);
    canEdit = false;
    expect((await provider.readInvitation!('cal-1', 'meeting')).notification_supported).toBe(false);
    canEdit = true;
    organizer = true;
    expect((await provider.readInvitation!('cal-1', 'meeting')).notification_supported).toBe(false);
  });

  it('POSTs /accept and then GETs the refreshed event', async () => {
    const store = seedStore();
    let acceptBody: unknown;
    const refreshed: GraphCalEvent = {
      id: 'evt-rsvp',
      iCalUId: 'u',
      subject: 'Sync',
      start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
      attendees: [
        {
          emailAddress: { address: 'self@x.com' },
          type: 'required',
          status: { response: 'accepted' },
        },
      ],
    };
    const fetcher: HttpFetcher = async (url, init) => {
      if (
        url.endsWith('/me/calendars/cal-1/events/evt-rsvp/accept') &&
        init?.method === 'POST'
      ) {
        acceptBody = JSON.parse((init.body as string) ?? '{}');
        return mkJson(202, '');
      }
      if (
        url.endsWith('/me/calendars/cal-1/events/evt-rsvp') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return mkJson(200, refreshed);
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const payload = await provider.rsvpEvent({
      calendar_id: 'cal-1',
      source_id: 'evt-rsvp',
      response: 'accepted',
      comment: 'Cya',
    });
    if ('removed' in payload) throw new Error('Expected a retained event.');
    expect(payload.event.attendees?.[0].response_status).toBe('accepted');
    expect((acceptBody as { comment: string }).comment).toBe('Cya');
    expect((acceptBody as { sendResponse: boolean }).sendResponse).toBe(true);
  });

  it('POSTs /decline for response=declined', async () => {
    const store = seedStore();
    let declined = false;
    const fetcher: HttpFetcher = async (url, init) => {
      if (
        url.endsWith('/me/calendars/cal-1/events/evt-rsvp/decline') &&
        init?.method === 'POST'
      ) {
        declined = true;
        return mkJson(202, '');
      }
      if (
        url.endsWith('/me/calendars/cal-1/events/evt-rsvp') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return mkJson(404, { error: { code: 'ErrorItemNotFound' } });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const result = await provider.rsvpEvent({
      calendar_id: 'cal-1',
      source_id: 'evt-rsvp',
      response: 'declined',
    });
    expect(declined).toBe(true);
    expect(result).toEqual({ removed: true, source_id: 'evt-rsvp', response_status: 'declined' });
  });

  it('declines without a reply when asked: sendResponse false, and the invitation still leaves the calendar', async () => {
    const store = seedStore();
    const bodies: unknown[] = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.endsWith('/me/calendars/cal-1/events/evt-rsvp/decline') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        return mkJson(202, '');
      }
      if (url.endsWith('/me/calendars/cal-1/events/evt-rsvp') && (init?.method ?? 'GET') === 'GET') {
        return mkJson(404, { error: { code: 'ErrorItemNotFound' } });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: store, providerConfig, fetcher, scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    const result = await provider.rsvpEvent({ calendar_id: 'cal-1', source_id: 'evt-rsvp', response: 'declined', send_reply: false });
    expect(bodies).toEqual([{ sendResponse: false }]);
    expect(result).toEqual({ removed: true, source_id: 'evt-rsvp', response_status: 'declined' });
  });

  it('POSTs /tentativelyAccept for response=tentative', async () => {
    const store = seedStore();
    let hit = false;
    const fetcher: HttpFetcher = async (url, init) => {
      if (
        url.endsWith('/me/calendars/cal-1/events/evt-rsvp/tentativelyAccept') &&
        init?.method === 'POST'
      ) {
        hit = true;
        return mkJson(202, '');
      }
      if (
        url.endsWith('/me/calendars/cal-1/events/evt-rsvp') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return mkJson(200, {
          id: 'evt-rsvp',
          iCalUId: 'u',
          subject: 's',
          start: { dateTime: '2026-04-23T10:00:00', timeZone: 'UTC' },
          end: { dateTime: '2026-04-23T11:00:00', timeZone: 'UTC' },
        });
      }
      return mkJson(404, { error: 'unmapped', url });
    };
    const provider = createGraphCalProvider({
      slug: 'work',
      config: mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await provider.rsvpEvent({
      calendar_id: 'cal-1',
      source_id: 'evt-rsvp',
      response: 'tentative',
    });
    expect(hit).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────
// Factory
// ────────────────────────────────────────────────────────────────

describe('createGraphCalAdapterFactory', () => {
  it('probe returns the full cap sheet after a successful calendars.list call', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([
      {
        match: (u) => u.includes('/me/calendars'),
        response: { status: 200, body: { value: [{ id: 'cal-1' }] } },
      },
    ]);
    const factory = createGraphCalAdapterFactory({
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
        match: (u) => u.includes('/me/calendars'),
        response: { status: 401, body: '{"error":"auth"}' },
      },
    ]);
    const factory = createGraphCalAdapterFactory({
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

  it('rejects config missing account_slug', async () => {
    const store = seedStore();
    const { fetcher } = makeRouter([]);
    const factory = createGraphCalAdapterFactory({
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
    const factory = createGraphCalAdapterFactory({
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
    expect(provider.kind).toBe('graph');
    expect(provider.slug).toBe('work');
  });
});

// ────────────────────────────────────────────────────────────────
// Local helpers
// ────────────────────────────────────────────────────────────────

function hashId(id: string): string {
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

describe('GraphCalProvider — a time is sent as the wall clock of its zone', () => {
  // ⛔ Graph reads `dateTime` as a time IN `timeZone`. The UTC clock was sent
  // under every zone, so a 10:00 Los Angeles event landed at 17:00 Los Angeles
  // — invisible while every caller sent `UTC` (found 2026-10-07).
  const START = Date.parse('2026-10-17T17:00:00Z');
  const sent = async (
    call: (p: ReturnType<typeof createGraphCalProvider>) => Promise<unknown>,
  ): Promise<Record<string, { dateTime: string; timeZone: string }>> => {
    const bodies: string[] = [];
    const { fetcher } = makeRouter([
      {
        match: (u, init) => {
          const hit = (u.endsWith('/me/calendars/cal-1/events') && init?.method === 'POST')
            || (u.endsWith('/me/calendars/cal-1/events/evt-1') && init?.method === 'PATCH');
          // The router's own type for a request names only its method.
          const body = (init as { body?: unknown } | undefined)?.body;
          if (hit && typeof body === 'string') bodies.push(body);
          return hit;
        },
        response: {
          status: 200,
          body: {
            id: 'evt-1', iCalUId: 'u', subject: 'x',
            start: { dateTime: '2026-10-17T17:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-10-17T18:00:00', timeZone: 'UTC' },
            createdDateTime: '2026-10-07T00:00:00Z', lastModifiedDateTime: '2026-10-07T00:00:00Z',
          },
        },
      },
    ]);
    const provider = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => provider.close());
    await call(provider);
    return JSON.parse(bodies[0]!) as Record<string, { dateTime: string; timeZone: string }>;
  };
  const create = (timezone: string, is_all_day = false, start_at = START) =>
    (p: ReturnType<typeof createGraphCalProvider>) => p.createEvent('cal-1', {
      calendar_id: 'cal-1', summary: 'x', start_at, end_at: start_at + 3_600_000,
      timezone, is_all_day, status: 'confirmed',
    });

  it('a timed event in a named zone', async () => {
    const body = await sent(create('America/Los_Angeles'));
    expect(body.start).toEqual({ dateTime: '2026-10-17T10:00:00', timeZone: 'America/Los_Angeles' });
    expect(body.end).toEqual({ dateTime: '2026-10-17T11:00:00', timeZone: 'America/Los_Angeles' });
  });

  it('UTC as before', async () => {
    expect((await sent(create('UTC'))).start).toEqual({ dateTime: '2026-10-17T17:00:00', timeZone: 'UTC' });
  });

  it('an all-day event keeps its date, whatever the zone', async () => {
    const midnight = Date.parse('2026-10-17T00:00:00Z');
    expect((await sent(create('America/Los_Angeles', true, midnight))).start)
      .toEqual({ dateTime: '2026-10-17T00:00:00', timeZone: 'America/Los_Angeles' });
  });

  it('a zone it cannot read is sent as the same instant in UTC', async () => {
    expect((await sent(create('Pacific Standard Time'))).start)
      .toEqual({ dateTime: '2026-10-17T17:00:00', timeZone: 'UTC' });
  });

  it('a move is sent in its zone too', async () => {
    const body = await sent((p) => p.updateEvent({
      calendar_id: 'cal-1', source_id: 'evt-1',
      patch: { start_at: START, end_at: START + 3_600_000, timezone: 'Europe/London', is_all_day: false },
    }));
    expect(body.start).toEqual({ dateTime: '2026-10-17T18:00:00', timeZone: 'Europe/London' });
  });
});

describe('GraphCalProvider — a write is read in the zone Outlook answers it in (D-336 spec §57)', () => {
  // ⛔ Every request asks for UTC, and every double above answers in UTC whatever was sent. Outlook
  // does not. Measured live 2026-11-03: a create, and an update that sends times, is answered in
  // the zone its request named, labelled with it; an update that sends no times is answered in
  // UTC. This double answers the same way. The UTC-only doubles hid an 8-hour error in every
  // create and move made in a zone west or east of UTC.
  const START = Date.parse('2026-11-07T18:00:00Z'); // 10:00 in Los Angeles
  const answer = (body: string | undefined) => {
    const sent = JSON.parse(body ?? '{}') as { start?: GraphCalDateTime; end?: GraphCalDateTime; isAllDay?: boolean };
    const echo = (t: GraphCalDateTime) => ({ dateTime: `${t.dateTime}.0000000`, timeZone: t.timeZone });
    return {
      id: 'evt-1', iCalUId: 'evt-1@x', subject: 'x', isAllDay: sent.isAllDay ?? false,
      start: sent.start ? echo(sent.start) : { dateTime: '2026-11-07T18:00:00.0000000', timeZone: 'UTC' },
      end: sent.end ? echo(sent.end) : { dateTime: '2026-11-07T18:30:00.0000000', timeZone: 'UTC' },
      originalStartTimeZone: 'America/Los_Angeles',
      createdDateTime: '2026-11-03T09:19:14Z', lastModifiedDateTime: '2026-11-03T09:19:14Z',
    };
  };
  const provider = () => {
    const fetcher: HttpFetcher = async (url, init) => {
      const write = (url.endsWith('/me/calendars/cal-1/events') && init?.method === 'POST')
        || (url.endsWith('/me/calendars/cal-1/events/evt-1') && init?.method === 'PATCH');
      const reply = write ? answer(init?.body) : { error: 'unmapped', url };
      return {
        status: write ? 200 : 404, ok: write,
        async json() { return reply; },
        async text() { return JSON.stringify(reply); },
      };
    };
    const p = createGraphCalProvider({
      slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher,
      scheduler: () => () => undefined,
    });
    cleanup.push(() => p.close());
    return p;
  };

  it('a create holds the time it was made for', async () => {
    const payload = await provider().createEvent('cal-1', {
      calendar_id: 'cal-1', summary: 'x', start_at: START, end_at: START + 1_800_000,
      timezone: 'America/Los_Angeles', is_all_day: false, status: 'confirmed',
    });
    expect(payload.event.start_at).toBe(START);
    expect(payload.event.end_at).toBe(START + 1_800_000);
  });

  it('a move holds its new time, and a rename the time it had', async () => {
    const moved = await provider().updateEvent({
      calendar_id: 'cal-1', source_id: 'evt-1',
      patch: { start_at: START + 3_600_000, end_at: START + 5_400_000, timezone: 'America/Los_Angeles', is_all_day: false },
    });
    expect(moved.event.start_at).toBe(START + 3_600_000);
    expect(moved.event.end_at).toBe(START + 5_400_000);
    const renamed = await provider().updateEvent({ calendar_id: 'cal-1', source_id: 'evt-1', patch: { summary: 'y' } });
    expect(renamed.event.start_at).toBe(START);
  });

  it('an all-day create keeps its date', async () => {
    const midnight = Date.parse('2026-11-07T00:00:00Z');
    const payload = await provider().createEvent('cal-1', {
      calendar_id: 'cal-1', summary: 'x', start_at: midnight, end_at: midnight + 86_400_000,
      timezone: 'America/Los_Angeles', is_all_day: true, status: 'confirmed',
    });
    expect(payload.event.start_at).toBe(midnight);
    expect(payload.event.end_at).toBe(midnight + 86_400_000);
  });
});

// D-407 slice 4 — an occasion's own event: private at Outlook (`sensitivity`), and its one alert as given (an empty list
// is none; absent, Outlook's default), on create and on update.
describe('D-407 slice 4 — GraphCalProvider writes the private marking and the alert as given', () => {
  const event = { id: 'occ-1', '@odata.etag': 'W/"e1"', iCalUId: 'occ-1@x', subject: 'Dr. Lee', isOrganizer: true,
    start: { dateTime: '2026-12-12T10:30:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-12T11:30:00', timeZone: 'UTC' },
    createdDateTime: '2026-11-21T00:00:00Z', lastModifiedDateTime: '2026-11-21T00:00:00Z' };
  const writer = () => {
    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    const fetcher: HttpFetcher = async (url, init) => {
      if (init?.method === 'POST' || init?.method === 'PATCH') sent.push({ method: init.method, body: JSON.parse(String(init.body ?? '{}')) });
      const body = url.includes('/me/calendars?') ? { value: [{ id: 'cal-1', canEdit: true, name: 'Personal' }] } : event;
      return { status: 200, ok: true, async json() { return body; }, async text() { return JSON.stringify(body); } };
    };
    const provider = createGraphCalProvider({ slug: 'work', config: mkConfig(), accountStore: seedStore(), providerConfig, fetcher, scheduler: () => () => undefined });
    cleanup.push(() => provider.close());
    return { provider, sent };
  };
  const base = { calendar_id: 'cal-1', summary: 'Dr. Lee', start_at: Date.parse('2026-12-12T10:30:00Z'), end_at: Date.parse('2026-12-12T11:30:00Z'),
    timezone: 'UTC', is_all_day: false, status: 'confirmed' as const };

  it('create: private with one alert; no alert; Outlook\'s default when none is given', async () => {
    const { provider, sent } = writer();
    await provider.createEvent('cal-1', { ...base, marked_private: true, reminders: [{ method: 'popup', minutes: 120 }] });
    await provider.createEvent('cal-1', { ...base, reminders: [] });
    await provider.createEvent('cal-1', base);
    expect(sent[0]!.body).toMatchObject({ sensitivity: 'private', isReminderOn: true, reminderMinutesBeforeStart: 120 });
    expect(sent[1]!.body).toMatchObject({ isReminderOn: false });
    expect(sent[1]!.body).not.toHaveProperty('sensitivity');
    expect(sent[2]!.body).not.toHaveProperty('isReminderOn');
  });

  it('update: the marking taken away or set, the alert changed or removed', async () => {
    const { provider, sent } = writer();
    await provider.updateEvent({ calendar_id: 'cal-1', source_id: 'occ-1', patch: { marked_private: false, reminders: [{ method: 'popup', minutes: 30 }] } });
    await provider.updateEvent({ calendar_id: 'cal-1', source_id: 'occ-1', patch: { marked_private: true, reminders: [] } });
    expect(sent[0]).toEqual({ method: 'PATCH', body: { sensitivity: 'normal', isReminderOn: true, reminderMinutesBeforeStart: 30 } });
    expect(sent[1]).toEqual({ method: 'PATCH', body: { sensitivity: 'private', isReminderOn: false } });
  });
});
