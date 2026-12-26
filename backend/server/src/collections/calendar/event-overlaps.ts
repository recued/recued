/** Bounded checks against saved calendar data for the owner. */
import {
  CALENDAR_BOOKING_CONFLICT_DAYS, DAY_MS, RpcError, collectionSourceFreshnessOf, eventSpanIn,
  type CalendarAvailabilityResult, type CalendarBookingConflictsRequest, type CalendarBookingConflictsResult, type CalendarOverlapRequest,
  type CalendarOverlapResult, type CalendarOverlapSource, type CalendarRecordHotFields,
} from '@recued/contracts';
import type { WorkEntityStore } from '../../storage/work-entity-store.js';
import type { CalendarDispatcherDeps } from './calendar-dispatcher.js';
import { CALENDAR_MAX_LIST_LIMIT, type CalendarCollectionTable, type CalendarListQuery, type CalendarListRow } from './calendar-table.js';

const ROW_LIMIT = 200;
const PREVIEW_LIMIT = 12;
const BOOKING_LIMIT = 200;
const invalid = (): never => { throw new RpcError('invalid_args', 'Choose a valid time range of up to one year and a time zone to check other events.', 400); };
const fingerprint = (event: Pick<CalendarRecordHotFields, 'ical_uid' | 'start_at' | 'end_at' | 'is_all_day'>): string | null => event.ical_uid?.trim()
  ? JSON.stringify([event.ical_uid, event.start_at, event.end_at, event.is_all_day]) : null;

type CalendarWindow = { start: number; end: number };

const readCalendarWindow = <Row extends CalendarListRow>(
  deps: CalendarDispatcherDeps, window: CalendarWindow, timezone: string, now: number,
  list: (table: CalendarCollectionTable, query: CalendarListQuery) => Row[],
) => {
  const sources: CalendarOverlapSource[] = [];
  const events: Array<{ row: Row; source: CalendarOverlapSource; span: CalendarWindow }> = [];
  let truncated = false;
  for (const instance of deps.instances.list('calendar')) {
    const local = instance.adapter_type === 'local';
    const source: CalendarOverlapSource = { slug: instance.slug, name: local ? 'On this server' : instance.slug,
      status: 'unavailable', last_synced_at: instance.last_synced_at };
    sources.push(source);
    try {
      const collection = deps.getCollection(instance.slug);
      if (!collection) continue;
      const fresh = collectionSourceFreshnessOf(() => collection.health(), now);
      const candidates = [false, true].flatMap(is_all_day => {
        // All-day rows are stored as UTC dates and compared on the owner's clock.
        const padding = is_all_day ? 2 * DAY_MS : 0;
        const rows = list(collection.table, { end_after: window.start - padding, start_until: window.end + padding,
          is_all_day, order_by: 'start_at', direction: 'asc', limit: ROW_LIMIT + 1 });
        if (rows.length > ROW_LIMIT) truncated = true;
        return rows.slice(0, ROW_LIMIT);
      }).flatMap(row => {
        if (row.status === 'cancelled') return [];
        const span = eventSpanIn(row, timezone);
        return span.start < window.end && span.end > window.start
          ? [{ row, source, span }] : [];
      });
      source.status = local ? 'local' : fresh.stale || instance.auth_state !== 'healthy' || !instance.backfill_complete ? 'stale' : 'synced';
      source.last_synced_at = local ? null : fresh.last_success_at ?? instance.last_synced_at;
      events.push(...candidates);
    } catch { source.status = 'unavailable'; }
  }
  return { sources, events, truncated };
};

const readEventWindow = <Row extends CalendarListRow>(
  deps: CalendarDispatcherDeps, input: CalendarOverlapRequest,
  list: (table: CalendarCollectionTable, query: CalendarListQuery) => Row[],
) => {
  if (!input || typeof input.is_all_day !== 'boolean' || typeof input.timezone !== 'string'
    || !input.timezone || input.timezone.length > 256
    || (input.include_bookings !== undefined && typeof input.include_bookings !== 'boolean')
    || ![input.start_at, input.end_at].every(value => Number.isSafeInteger(value) && Math.abs(value) < 8.64e15 - 2 * DAY_MS)
    || input.end_at <= input.start_at || input.end_at - input.start_at > 366 * DAY_MS
    || input.is_all_day && (input.start_at % DAY_MS !== 0 || input.end_at % DAY_MS !== 0)) invalid();
  try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }); } catch { invalid(); }
  const window = eventSpanIn(input, input.timezone);
  if (!Number.isFinite(window.start) || !Number.isFinite(window.end) || window.end <= window.start) invalid();
  const now = (deps.now ?? Date.now)();
  let self: string | null = null;
  if (input.exclude !== undefined) {
    const ref = input.exclude;
    if (!ref || typeof ref.slug !== 'string' || !ref.slug || ref.slug.length > 256
      || typeof ref.source_id !== 'string' || !ref.source_id || ref.source_id.length > 4096
      || typeof ref.expected_incarnation !== 'string' || !ref.expected_incarnation || ref.expected_incarnation.length > 256) invalid();
    const row = deps.getCollection(ref.slug)?.table.get(ref.source_id);
    if (!row || deps.instances.getIncarnation?.('calendar', ref.slug) !== ref.expected_incarnation) {
      throw new RpcError('resource_changed', 'This event or calendar changed. Reload its details to check other events.', 409);
    }
    self = fingerprint(row.event);
  }
  const saved = readCalendarWindow(deps, window, input.timezone, now, list);
  const events = saved.events.filter(({ row, source }) => {
    if (source.slug === input.exclude?.slug && row.source_id === input.exclude.source_id) return false;
    return self === null || fingerprint(row) !== self;
  });
  const coverage = { start_at: input.start_at, end_at: input.end_at, is_all_day: input.is_all_day, timezone: input.timezone,
    checked_at: now, sources: saved.sources, truncated: saved.truncated };
  return { window, coverage, events };
};

const readBookingWindow = (
  readBookings: WorkEntityStore['listConfirmedBookingOverlaps'] | undefined, window: CalendarWindow, limit: number,
): NonNullable<CalendarOverlapResult['bookings']> => {
  if (readBookings) {
    try {
      const bookings = readBookings(window.start, window.end, limit + 1);
      return { status: 'checked', overlaps: bookings.slice(0, limit), truncated: bookings.length > limit };
    } catch { /* The calendar sources remain readable when Bookings is unavailable. */ }
  }
  return { status: 'unavailable' };
};

export const readCalendarOverlaps = (
  deps: CalendarDispatcherDeps, input: CalendarOverlapRequest,
  readBookings?: WorkEntityStore['listConfirmedBookingOverlaps'],
  omit?: (slug: string, sourceId: string) => boolean,
): CalendarOverlapResult => {
  const { window, coverage, events: saved } = readEventWindow(deps, input, (table, query) => table.list(query));
  const groups = new Map<string, CalendarOverlapResult['events'][number]>();
  for (const { row: event, source } of saved) {
    if (omit?.(source.slug, event.source_id)) continue;
    const uid = fingerprint(event);
    const key = uid ?? JSON.stringify([source.slug, event.source_id]);
    const prior = groups.get(key);
    if (prior) { if (!prior.calendars.includes(source.name)) prior.calendars.push(source.name); continue; }
    groups.set(key, { summary: event.summary.trim().slice(0, 1024) || 'Untitled event', start_at: event.start_at,
      end_at: event.end_at, is_all_day: event.is_all_day, calendars: [source.name.slice(0, 1024)] });
  }
  const events = [...groups.values()].sort((a, b) => eventSpanIn(a, input.timezone).start - eventSpanIn(b, input.timezone).start || a.summary.localeCompare(b.summary));
  return { ...coverage, events: events.slice(0, PREVIEW_LIMIT), truncated: coverage.truncated || events.length > PREVIEW_LIMIT,
    ...(input.include_bookings ? { bookings: readBookingWindow(readBookings, window, PREVIEW_LIMIT) } : {}) };
};

const mergeBusyIntervals = (window: CalendarWindow, spans: CalendarWindow[]): CalendarAvailabilityResult['busy'] => {
  const sorted = spans.map(({ start, end }) => ({ start_at: Math.max(start, window.start), end_at: Math.min(end, window.end) }))
    .filter(span => span.start_at < span.end_at)
    .sort((a, b) => a.start_at - b.start_at || a.end_at - b.end_at);
  const merged: CalendarAvailabilityResult['busy'] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last && span.start_at <= last.end_at) last.end_at = Math.max(last.end_at, span.end_at);
    else merged.push(span);
  }
  return merged;
};

export const readCalendarAvailability = (
  deps: CalendarDispatcherDeps, input: CalendarOverlapRequest,
  readBookings?: WorkEntityStore['listConfirmedBookingOverlaps'],
): CalendarAvailabilityResult => {
  const { window, coverage, events } = readEventWindow(deps, input, (table, query) => table.listBusy(query));
  const bookings = input.include_bookings ? readBookingWindow(readBookings, window, BOOKING_LIMIT) : undefined;
  const booked = bookings?.status === 'checked' ? bookings.overlaps.map(row => ({ start: row.start_at, end: row.end_at })) : [];
  const incomplete = coverage.truncated || bookings?.status === 'unavailable' || bookings?.truncated === true;
  return {
    ...coverage,
    busy: incomplete ? [] : mergeBusyIntervals(window, [...events.map(event => event.span), ...booked]),
    ...(bookings ? { bookings: bookings.status === 'checked' ? { status: 'checked', truncated: bookings.truncated } : bookings } : {}),
  };
};

/** 2026-12-23 — one thing already at the time of an event about to be added or moved: a saved event, or a confirmed booking
 *  (no `slug`), and which of that event's `dates` it is on. */
export interface CalendarClash {
  readonly slug?: string;
  readonly source_id?: string;
  readonly summary: string;
  readonly marked_private?: true;
  readonly start_at: number;
  readonly end_at: number;
  /** Places in the request's `dates`. */
  readonly on: readonly number[];
}
export interface CalendarClashRequest {
  /** The times it would take: one, or each date of a repeat. */
  readonly dates: ReadonlyArray<{ readonly start_at: number; readonly end_at: number }>;
  /** The event being moved, which is no clash with itself, nor are its copies on other calendars. */
  readonly exclude?: { readonly slug: string; readonly source_id: string };
}

/** What holds those times already, on every calendar, soonest first. An all-day event, one marked free, one called off and an
 *  invitation the owner declined hold none. A calendar that cannot be read says nothing: this is told, and never a gate. */
export const readCalendarClashes = (
  deps: CalendarDispatcherDeps, { dates, exclude }: CalendarClashRequest,
  readBookings?: WorkEntityStore['listConfirmedBookingOverlaps'],
): CalendarClash[] => {
  if (dates.length === 0) return [];
  const window = { start: Math.min(...dates.map(date => date.start_at)), end: Math.max(...dates.map(date => date.end_at)) };
  const heldOn = (row: { start_at: number; end_at: number }): number[] => row.end_at <= row.start_at ? []
    : dates.flatMap((date, index) => row.start_at < date.end_at && row.end_at > date.start_at ? [index] : []);
  const moved = exclude ? deps.getCollection(exclude.slug)?.table.get(exclude.source_id)?.event : undefined;
  // The moved event's own copies, and the second copy of any other, share a UID and a time.
  const known = new Set([moved ? fingerprint(moved) : null]);
  const clashes: CalendarClash[] = [];
  for (const { slug } of deps.instances.list('calendar')) {
    try {
      const table = deps.getCollection(slug)?.table;
      for (let offset = 0; table; offset += CALENDAR_MAX_LIST_LIMIT) {
        const rows = table.listBusy({ end_after: window.start, start_until: window.end, is_all_day: false, limit: CALENDAR_MAX_LIST_LIMIT, offset });
        for (const row of rows) {
          const on = heldOn(row), copy = fingerprint(row);
          if (on.length === 0 || copy !== null && known.has(copy) || slug === exclude?.slug && row.source_id === exclude.source_id) continue;
          const event = table.get(row.source_id)?.event;
          if (!event || event.attendees?.some(guest => guest.is_self === true && guest.response_status === 'declined')) continue;
          if (copy !== null) known.add(copy);
          clashes.push({ slug, source_id: row.source_id, summary: row.summary.trim().slice(0, 1024) || 'Untitled event',
            ...(event.marked_private ? { marked_private: true as const } : {}), start_at: row.start_at, end_at: row.end_at, on });
        }
        if (rows.length < CALENDAR_MAX_LIST_LIMIT) break;
      }
    } catch { /* The other calendars still answer. */ }
  }
  try {
    for (const { title, start_at, end_at } of readBookings?.(window.start, window.end, BOOKING_LIMIT) ?? []) {
      const on = heldOn({ start_at, end_at });
      if (on.length > 0) clashes.push({ summary: title.trim().slice(0, 1024) || 'A booking', start_at, end_at, on });
    }
  } catch { /* The calendars' answer stands without Bookings. */ }
  return clashes.sort((a, b) => a.start_at - b.start_at || a.summary.localeCompare(b.summary));
};

const CONFLICT_LIMIT = 100;

export const readBookingCalendarConflicts = (
  deps: CalendarDispatcherDeps, input: CalendarBookingConflictsRequest,
  readBookings: WorkEntityStore['listConfirmedBookingOverlaps'] | undefined,
): CalendarBookingConflictsResult => {
  const timezone = input?.timezone;
  if (typeof timezone !== 'string' || !timezone || timezone.length > 256) {
    throw new RpcError('invalid_args', 'Choose a valid time zone to check booking conflicts.', 400);
  }
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch {
    throw new RpcError('invalid_args', 'Choose a valid time zone to check booking conflicts.', 400);
  }
  if (!readBookings) throw new RpcError('not_configured', 'Booking conflict checks are unavailable on this server.', 503);
  const now = (deps.now ?? Date.now)();
  const window = { start: now, end: now + CALENDAR_BOOKING_CONFLICT_DAYS * DAY_MS };
  const bookings = readBookings(window.start, window.end, BOOKING_LIMIT + 1);
  const saved = readCalendarWindow(deps, window, timezone, now, (table, query) => table.listBusy(query));
  const result: CalendarBookingConflictsResult = {
    checked_at: now, timezone, bookings_checked: Math.min(BOOKING_LIMIT, bookings.length),
    conflicts: [], sources: saved.sources, truncated: saved.truncated || bookings.length > BOOKING_LIMIT,
  };

  // Copies of the same occurrence share a UID and span. Prefer a current copy
  // so the result leads to a calendar the owner can trust for this check.
  const distinct = new Map<string, (typeof saved.events)[number]>();
  for (const item of saved.events) {
    if (item.span.end <= item.span.start) continue;
    const key = fingerprint(item.row) ?? JSON.stringify([item.source.slug, item.row.record_id]);
    const prior = distinct.get(key);
    if (!prior || (prior.source.status === 'stale' && item.source.status !== 'stale')) distinct.set(key, item);
  }
  const events = [...distinct.values()].sort((a, b) => a.span.start - b.span.start || a.row.summary.localeCompare(b.row.summary));
  let remaining = CONFLICT_LIMIT;
  for (const booking of bookings.slice(0, BOOKING_LIMIT).sort((a, b) => a.start_at - b.start_at)) {
    const matches = events
      .filter(event => event.span.start < booking.end_at && event.span.end > booking.start_at)
      .slice(0, remaining + 1);
    const shown = matches.slice(0, remaining).map(({ source, row }) => ({
      slug: source.slug, record_id: row.record_id, summary: row.summary.trim().slice(0, 1024) || 'Untitled event',
      start_at: row.start_at, end_at: row.end_at, is_all_day: row.is_all_day,
    }));
    if (shown.length) result.conflicts.push({ booking, events: shown });
    if (matches.length > remaining) { result.truncated = true; break; }
    remaining -= shown.length;
  }
  return result;
};
