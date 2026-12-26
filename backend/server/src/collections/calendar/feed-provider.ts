import { createHash } from 'node:crypto';
import { CalendarAdapterError, RpcError } from '@recued/contracts';
import { icsClock, readIcsDateTime, readIcsDuration, type IcsClock } from '@recued/transforms';
import { publicFetch, PublicFetchError } from '../../http-toolkit/public-fetch.js';
import type { CalendarAdapterFactory } from './adapter-registry.js';
import { componentProps, firstProp, parseIcsDoc, propParam, type IcsDoc, type IcsDocComponent } from './caldav-ics.js';
import { canonicalOf, expandCalDavObject, readVEvent, type CalDavVEvent } from './caldav-provider.js';
import type { CalendarProvider, CalendarFeedSnapshot, CalendarSyncOutcome, ProbedCalendarCaps } from './provider.js';

const DAY_MS = 86_400_000;
const POLL_MS = 30 * 60_000;
const CALENDAR_ID = 'feed';
const MAX_EVENTS = 5_000;
const MAX_BYTES = 2 * 1024 * 1024;

export const CALENDAR_FEED_CAPS: ProbedCalendarCaps = {
  read: 'yes', list_calendars: 'no', create_event: 'no', update_event: 'no',
  delete_event: 'no', rsvp: 'no', search: 'local', watch: 'poll', auth: 'none', recurrence: 'client',
};

export const calendarFeedUrl = (value: unknown): string => {
  if (typeof value === 'string' && value.length <= 4_096) {
    try {
      const url = new URL(value.trim());
      if (url.protocol === 'https:' && url.hostname && !url.username && !url.password && !url.hash) return url.href;
    } catch { /* Keep the supplied URL out of the error. */ }
  }
  throw new RpcError('bad_request', 'Enter an HTTPS link to a calendar feed.', 400);
};

const invalidFeed = () => new RpcError('invalid_calendar_feed', 'This link did not return a complete iCalendar feed.', 422);
const unsupportedRecurrence = () => new RpcError('invalid_calendar_feed',
  'This calendar feed uses a recurrence rule Recued cannot read.', 422);

const checkEventTimes = (doc: IcsDoc, component: IcsDocComponent, event: CalDavVEvent): void => {
  const end = firstProp(doc, component, 'DTEND'), duration = firstProp(doc, component, 'DURATION');
  if (end) {
    const value = readIcsDateTime(end.value, propParam(end, 'VALUE'));
    if (!value || duration || value.dateOnly !== event.isAllDay || event.dtend <= event.dtstart) throw invalidFeed();
  }
  if (duration) {
    const value = readIcsDuration(duration.value);
    if (!value || event.isAllDay && value.ms !== 0 || event.dtend <= event.dtstart) throw invalidFeed();
  }
  const excluded = componentProps(doc, component, 'EXDATE').flatMap(({ prop }) => prop.value.split(','));
  if (excluded.length !== event.exdates.length) throw invalidFeed();
};

/** What each value of a rule's lists can be. */
const RULE_LISTS: Readonly<Record<string, RegExp>> = {
  BYDAY: /^([+-]?0?[1-5])?(MO|TU|WE|TH|FR|SA|SU)$/,
  BYMONTHDAY: /^[+-]?(0?[1-9]|[12]\d|3[01])$/,
  BYMONTH: /^(0?[1-9]|1[0-2])$/,
  BYSETPOS: /^[+-]?(0?[1-9]|[12]\d|3[01])$/,
};

/** The shared calendar expander has a deliberately bounded recurrence subset.
 * A full feed must be authoritative before it can remove missing rows. */
const checkRecurrence = (doc: IcsDoc, component: IcsDocComponent, event: CalDavVEvent): void => {
  const recurrence = firstProp(doc, component, 'RECURRENCE-ID');
  if (firstProp(doc, component, 'RDATE') || firstProp(doc, component, 'EXRULE')
    || recurrence && propParam(recurrence, 'RANGE')
    || componentProps(doc, component, 'RRULE').length > 1) throw unsupportedRecurrence();
  if (!event.rrule) return;
  const parts = event.rrule.toUpperCase().split(';');
  const rule = new Map(parts.map(part => {
    const [key, value, ...rest] = part.split('=');
    if (!value || rest.length > 0) throw unsupportedRecurrence();
    return [key!, value];
  }));
  const freq = rule.get('FREQ');
  if (event.recurrenceId !== undefined || !freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)
    || parts.length !== rule.size || [...rule.keys()].some(key => !(key in RULE_LISTS) && !['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST'].includes(key))) {
    throw unsupportedRecurrence();
  }
  for (const key of ['INTERVAL', 'COUNT']) {
    const value = rule.get(key);
    if (value !== undefined && (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 10_000)) throw unsupportedRecurrence();
  }
  const until = rule.get('UNTIL');
  if (until && (rule.has('COUNT') || readIcsDateTime(until) === null)) throw unsupportedRecurrence();
  for (const [key, valid] of Object.entries(RULE_LISTS)) {
    if (rule.get(key)?.split(',').some(value => !valid.test(value))) throw unsupportedRecurrence();
  }
  // A week has no 15th, and only a month or a year has a first Monday.
  if (freq === 'WEEKLY' && rule.has('BYMONTHDAY') || ['DAILY', 'WEEKLY'].includes(freq) && /\d/.test(rule.get('BYDAY') ?? ''))
    throw unsupportedRecurrence();
  const weekStart = rule.get('WKST');
  if (weekStart && !/^(MO|TU|WE|TH|FR|SA|SU)$/.test(weekStart)) throw unsupportedRecurrence();
};

/** The events of a file that share one ID: a single event, or a series with its changed and cancelled dates. */
export interface IcsSeries {
  master: CalDavVEvent | null;
  cancelled: boolean;
  overrides: CalDavVEvent[];
  recurrenceIds: Set<number>;
}

/** Throws for a series the expander would show wrongly, or whose dates cannot be read. */
export const readIcsSeries = (doc: IcsDoc, clock: IcsClock, components: readonly IcsDocComponent[]): IcsSeries => {
  const group: IcsSeries = { master: null, cancelled: false, overrides: [], recurrenceIds: new Set() };
  for (const component of components) {
    const recurrence = firstProp(doc, component, 'RECURRENCE-ID');
    const cancelled = firstProp(doc, component, 'STATUS')?.value.trim().toUpperCase() === 'CANCELLED';
    if (!recurrence && (group.master || group.cancelled)) throw invalidFeed();
    if (cancelled && !recurrence) { group.cancelled = true; continue; }
    const event = readVEvent(doc, component, clock, () => { throw invalidFeed(); }, cancelled ? recurrence : undefined);
    if (!event || recurrence && event.recurrenceId === undefined) throw invalidFeed();
    if (!cancelled) checkEventTimes(doc, component, event);
    checkRecurrence(doc, component, event);
    if (event.recurrenceId !== undefined) {
      if (group.recurrenceIds.has(event.recurrenceId)) throw invalidFeed();
      group.recurrenceIds.add(event.recurrenceId);
      group.overrides.push(event);
    }
    else group.master = event;
  }
  return group;
};

const parseFeed = (raw: string, name: string, timeZone: string, now: number): CalendarFeedSnapshot => {
  let doc: IcsDoc;
  try { doc = parseIcsDoc(raw, true); } catch { throw invalidFeed(); }
  const calendar = doc.roots[0];
  if (doc.roots.length !== 1 || calendar?.name !== 'VCALENDAR' || firstProp(doc, calendar, 'VERSION')?.value.trim() !== '2.0') {
    throw invalidFeed();
  }
  const method = firstProp(doc, calendar, 'METHOD')?.value.toUpperCase().trim();
  if (method && method !== 'PUBLISH') throw invalidFeed();
  const declaredZone = firstProp(doc, calendar, 'X-WR-TIMEZONE')?.value.trim();
  const clock = icsClock(raw, { timeZone: declaredZone || timeZone });
  const byId = new Map<string, IcsDocComponent[]>();
  const components = calendar.children.filter(component => component.name === 'VEVENT');
  if (components.length > MAX_EVENTS) throw new RpcError('calendar_feed_too_large', 'This calendar feed has too many events.', 422);
  for (const component of components) {
    const uid = firstProp(doc, component, 'UID')?.value.trim();
    if (!uid || uid.length > 1024) throw invalidFeed();
    const same = byId.get(uid);
    if (same) same.push(component); else byId.set(uid, [component]);
  }
  const series = [...byId].map(([uid, parts]) => [uid, readIcsSeries(doc, clock, parts)] as const);

  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const window = { windowStart: today - 30 * DAY_MS, windowEnd: today + 366 * DAY_MS - 1 };
  const events: CalendarFeedSnapshot['events'][number][] = [];
  for (const [uid, group] of series) {
    if (group.cancelled) continue;
    const object = { doc, clock, uid, master: group.master, overrides: group.overrides };
    const { occurrences, partial } = expandCalDavObject(object, window);
    if (partial) throw unsupportedRecurrence();
    const seriesId = createHash('sha256').update(uid).digest('hex');
    const seen = new Set<number>();
    for (const occurrence of occurrences) {
      if (seen.has(occurrence.key)) throw invalidFeed();
      seen.add(occurrence.key);
      if (occurrence.event.status === 'cancelled') continue;
      const { recurring_event_id, ...event } = canonicalOf(object, occurrence, CALENDAR_ID, name);
      const recurring = !!group.master?.rrule || occurrence.event.recurrenceId !== undefined;
      event.source_id = recurring ? `${seriesId}-${occurrence.key}` : seriesId;
      if (events.length >= MAX_EVENTS) throw new RpcError('calendar_feed_too_large', 'This calendar feed has too many upcoming events.', 422);
      events.push({
        event: { ...event, ...(recurring ? { recurring_event_id: seriesId } : {}) },
        description_bytes: Buffer.byteLength(event.description ?? ''),
      });
    }
  }
  events.sort((a, b) => a.event.start_at - b.event.start_at || a.event.source_id.localeCompare(b.event.source_id));
  return { calendar_id: CALENDAR_ID, events };
};

export type CalendarFeedReader = (url: string, name: string, signal?: AbortSignal) => Promise<CalendarFeedSnapshot>;

export const createCalendarFeedReader = (opts: {
  timeZone?: () => string;
  now?: () => number;
  assertMayFetch?: () => void;
  fetch?: typeof publicFetch;
} = {}): CalendarFeedReader => async (url, name, signal) => {
  opts.assertMayFetch?.();
  let answer: Awaited<ReturnType<typeof publicFetch>>;
  try {
    answer = await (opts.fetch ?? publicFetch)(calendarFeedUrl(url), {
      httpsOnly: true, maxBytes: MAX_BYTES, overflow: 'fail', timeoutMs: 10_000,
      accept: 'text/calendar, application/ics, text/plain;q=0.8',
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof RpcError) throw error;
    if (error instanceof PublicFetchError && error.code === 'not_public')
      throw new RpcError('bad_request', 'Use a calendar feed reachable at a public HTTPS address.', 400);
    if (error instanceof PublicFetchError && error.code === 'too_large')
      throw new RpcError('calendar_feed_too_large', 'This calendar feed is too large.', 422);
    throw new RpcError('calendar_feed_unavailable', 'The calendar feed could not be reached. Check the link and try again.', 502);
  }
  opts.assertMayFetch?.();
  if (answer.status !== 200 || answer.truncated)
    throw new RpcError('calendar_feed_unavailable', 'The calendar feed could not be read. Check the link and try again.', 502);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(answer.body); } catch { throw invalidFeed(); }
  return parseFeed(text, name, opts.timeZone?.() ?? 'UTC', opts.now?.() ?? Date.now());
};

/** Full snapshots have no service-side cursor. One refresh owns the read and
 * its application until both finish. Closing a collection fences its writes. */
export const createCalendarFeedAdapterFactory = (
  read: CalendarFeedReader, now = Date.now, pollMs = POLL_MS,
): CalendarAdapterFactory => ({
  kind: 'ics_feed',
  async probeCaps() { return CALENDAR_FEED_CAPS; },
  create(ctx): CalendarProvider {
    let timer: ReturnType<typeof setInterval> | undefined;
    let running: Promise<void> | undefined;
    let activeRead: AbortController | undefined;
    let lastSuccessful = 0;
    let errors: number[] = [];
    const subscribers = new Set<(outcome: CalendarSyncOutcome) => void>();
    const report = (ok: boolean) => {
      const at = now();
      errors = errors.filter(error => at - error < DAY_MS);
      if (ok) lastSuccessful = at;
      else errors.push(at);
      for (const listener of subscribers) listener(ok ? { ok, at } : { ok, at, failure: 'transient' });
    };
    const refresh = async (apply: (snapshot: CalendarFeedSnapshot) => Promise<void>) => {
      const controller = new AbortController();
      activeRead = controller;
      try {
        const url = await ctx.getAccountValue('url');
        if (!url) throw new CalendarAdapterError('io_error', 'The calendar feed link is unavailable.');
        controller.signal.throwIfAborted();
        const snapshot = await read(url, ctx.slug, controller.signal);
        controller.signal.throwIfAborted();
        await apply(snapshot);
        if (!controller.signal.aborted) report(true);
      } catch (error) {
        if (!controller.signal.aborted) report(false);
        throw error;
      } finally {
        if (activeRead === controller) activeRead = undefined;
      }
    };
    const stopPolling = async () => {
      clearInterval(timer);
      timer = undefined;
      activeRead?.abort();
      await running;
    };
    const readOnly = async (): Promise<never> => {
      throw new CalendarAdapterError('permission_denied', 'Calendar feeds are read-only.');
    };
    return {
      kind: 'ics_feed',
      slug: ctx.slug,
      async connect() {},
      async initialScan({ onFeedSnapshot }) {
        if (!onFeedSnapshot) throw new Error('Calendar feed snapshots are unavailable.');
        await refresh(onFeedSnapshot);
      },
      async startSync(onEvent) {
        timer = setInterval(() => {
          if (running) return;
          running = refresh(snapshot => onEvent({ kind: 'feed_snapshot', source_id: CALENDAR_ID, feed_snapshot: snapshot }))
            .catch(() => undefined).finally(() => { running = undefined; });
        }, pollMs);
        timer.unref();
        return stopPolling;
      },
      close: stopPolling,
      health: () => ({
        last_successful_sync_at: lastSuccessful, error_count_24h: errors.filter(at => now() - at < DAY_MS).length,
        pending_queue_size: running ? 1 : 0, pending_series_expansions: 0,
      }),
      onSyncOutcome(listener) { subscribers.add(listener); return () => { subscribers.delete(listener); }; },
      createEvent: readOnly, updateEvent: readOnly, deleteEvent: readOnly, rsvpEvent: readOnly,
    };
  },
});
