import { createHmac } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AuditLogStore } from '@recued/storage';
import {
  CALENDAR_BUSY_SHARE_DAYS, CALENDAR_BUSY_SHARE_LIFETIMES, CALENDAR_BUSY_SHARE_MAX_SOURCES,
  DAY_MS, RECEPTION_CALENDAR_BUSY_PATH, RpcError, calendarBusySourceKey, eventSpanIn,
  isOutlookBookingCalendarRef, localDayAsDateOnly, type CalendarBusyShareCreate, type CalendarBusyShareInterval,
  type CalendarBusyShareIssued, type CalendarBusyShareLink, type CalendarBusySharePreview,
  type CalendarBusyShareSelection, type CalendarBusyShareState, type CalendarBusySource,
} from '@recued/contracts';
import type { CalendarBusyShareReader } from './collections/calendar/busy-share-reader.js';
import { icsDateTimeValue } from './collections/calendar/caldav-ics.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { generateEndpointId, verifyBearerSecret } from './ports/reception/token-primitives.js';
import { resourceReviewHash } from './resource-review.js';

const LINK_ID = /^[A-Za-z0-9_-]{22}$/u;
const BEARER = /^[A-Za-z0-9_-]{43}$/u;
const REVISION = /^[a-f0-9]{64}$/u;
const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const MAX_ACTIVE_LINKS = 20;
const MAX_INTERVALS = 2_000;

type LinkRow = {
  link_id: string;
  input_hash: string;
  sources_json: string;
  timezone: string;
  bearer_hmac: Buffer;
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
};

const validatedSelection = (input: CalendarBusyShareSelection | undefined): CalendarBusyShareSelection => {
  if (!input || typeof input.timezone !== 'string' || input.timezone.length > 128
    || !Array.isArray(input.sources) || !input.sources.length || input.sources.length > CALENDAR_BUSY_SHARE_MAX_SOURCES) {
    throw new RpcError('bad_request', 'Choose calendars to share.', 400);
  }
  let timezone: string;
  try { timezone = new Intl.DateTimeFormat('en', { timeZone: input.timezone }).resolvedOptions().timeZone; }
  catch { throw new RpcError('bad_request', 'Choose a valid calendar time zone.', 400); }
  const sources = new Map<string, CalendarBusySource>();
  for (const source of input.sources) {
    if (!source || typeof source !== 'object') throw new RpcError('bad_request', 'Choose supported calendars to share.', 400);
    if (source.kind === 'local') {
      sources.set('local', { kind: 'local' });
    } else if (source.kind === 'outlook') {
      const { slug, incarnation, calendar_id } = source;
      const ref = { slug, incarnation, calendar_id };
      if (!isOutlookBookingCalendarRef(ref)) throw new RpcError('bad_request', 'Choose a valid Outlook calendar.', 400);
      sources.set(calendarBusySourceKey(source), { kind: 'outlook', ...ref });
    } else {
      throw new RpcError('bad_request', 'Choose supported calendars to share.', 400);
    }
  }
  const ordered = [...sources.keys()].sort().map(key => sources.get(key)!);
  return { timezone, sources: ordered };
};

const bearerFor = (id: string, pepper: Buffer): string =>
  createHmac('sha256', pepper).update('reception:calendar-busy:v1\0').update(id).digest('base64url');

const mergeIntervals = (intervals: CalendarBusyShareInterval[]): CalendarBusyShareInterval[] => {
  intervals.sort((a, b) => a.start_at - b.start_at || a.end_at - b.end_at);
  const merged: CalendarBusyShareInterval[] = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last && last.end_at >= interval.start_at) last.end_at = Math.max(last.end_at, interval.end_at);
    else merged.push(interval);
  }
  return merged;
};

const calendarStamp = (at: number): string => icsDateTimeValue(at) + 'Z';

// The subscriber's calendar is built from intervals only. The formatter never receives a source row.
const calendarText = (bearer: string, { window, intervals }: CalendarBusySharePreview, stamp: number): string => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Recued//Busy times//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Busy times'];
  const uid = (interval: CalendarBusyShareInterval): string =>
    createHmac('sha256', bearer).update(JSON.stringify(interval)).digest('base64url') + '@recued';
  for (const interval of intervals) {
    lines.push('BEGIN:VEVENT', 'UID:' + uid(interval), 'DTSTAMP:' + calendarStamp(stamp),
      'DTSTART:' + calendarStamp(interval.start_at), 'DTEND:' + calendarStamp(interval.end_at),
      'SUMMARY:Busy', 'TRANSP:OPAQUE', 'END:VEVENT');
  }
  if (!intervals.length) {
    lines.push('BEGIN:VFREEBUSY', 'UID:' + uid(window), 'DTSTAMP:' + calendarStamp(stamp),
      'DTSTART:' + calendarStamp(window.start_at), 'DTEND:' + calendarStamp(window.end_at), 'END:VFREEBUSY');
  }
  return lines.concat('END:VCALENDAR', '').join('\r\n');
};

export const createCalendarBusyShares = (deps: {
  db: Database.Database;
  calendars: CalendarBusyShareReader;
  getPepper(): Buffer;
  getShareBaseUrl(): string;
  now(): number;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
}) => {
  const { db, calendars, getPepper, now } = deps;
  const byId = db.prepare<[string], LinkRow>('SELECT * FROM reception_calendar_busy_link WHERE link_id=?');
  const byRequest = db.prepare<[string], LinkRow>('SELECT * FROM reception_calendar_busy_link WHERE request_id=?');
  const active = db.prepare<[number], LinkRow>(`SELECT * FROM reception_calendar_busy_link
    WHERE expires_at>? AND revoked_at IS NULL ORDER BY created_at DESC, link_id`);
  const insert = db.prepare(`INSERT INTO reception_calendar_busy_link
    (link_id, request_id, input_hash, sources_json, timezone, bearer_hmac, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const revoke = db.prepare(`UPDATE reception_calendar_busy_link SET revoked_at=? WHERE link_id=? AND revoked_at IS NULL`);
  const revokeAll = db.prepare(`UPDATE reception_calendar_busy_link SET revoked_at=? WHERE expires_at>? AND revoked_at IS NULL`);

  const isActive = (row: LinkRow | undefined, at: number): row is LinkRow =>
    row !== undefined && row.revoked_at === null && row.expires_at > at;
  const selectionOf = (row: LinkRow): CalendarBusyShareSelection =>
    ({ sources: JSON.parse(row.sources_json) as CalendarBusySource[], timezone: row.timezone });
  const sourceLabels = (options = calendars.options()) =>
    new Map(options.map(({ source, label }) => [calendarBusySourceKey(source), label]));
  const linkSummary = (row: LinkRow, labels = sourceLabels()): CalendarBusyShareLink => ({
    link_id: row.link_id,
    created_at: row.created_at,
    expires_at: row.expires_at,
    source_labels: selectionOf(row).sources.map(source => labels.get(calendarBusySourceKey(source)) ?? 'Unavailable calendar'),
  });

  const makePreview = (selection: CalendarBusyShareSelection, at: number): CalendarBusySharePreview => {
    const day = localDayAsDateOnly(at, selection.timezone);
    const { start, end } = eventSpanIn({
      start_at: day, end_at: day + CALENDAR_BUSY_SHARE_DAYS * DAY_MS, is_all_day: true,
    }, selection.timezone);
    const window = { start_at: start, end_at: end };
    const clipped: CalendarBusyShareInterval[] = [];
    for (const source of selection.sources) {
      const coverage = calendars.read(source, window, selection.timezone);
      if (!coverage) {
        const label = sourceLabels().get(calendarBusySourceKey(source)) ?? 'A selected calendar';
        throw new RpcError('service_unavailable', label + ' cannot provide a complete four-week view right now.', 503);
      }
      for (const interval of coverage) {
        const start_at = Math.max(start, Math.floor(interval.start_at / 1000) * 1000);
        const end_at = Math.min(end, Math.ceil(interval.end_at / 1000) * 1000);
        if (start_at < end_at) clipped.push({ start_at, end_at });
      }
    }
    const intervals = mergeIntervals(clipped);
    if (intervals.length > MAX_INTERVALS) throw new RpcError('bad_request', 'There are too many busy blocks. Choose fewer calendars.', 400);
    return { window, intervals, revision: resourceReviewHash([selection, window, intervals]) };
  };

  const issued = (row: LinkRow, pepper: Buffer): CalendarBusyShareIssued => {
    const bearer = bearerFor(row.link_id, pepper);
    if (!verifyBearerSecret({ submitted_secret: bearer, stored_hmac: row.bearer_hmac, pepper })) {
      throw new RpcError('resource_changed', 'This link is unavailable. Create a new link.', 409);
    }
    const base = deps.getShareBaseUrl().replace(/\/+$/u, '');
    return { link: linkSummary(row), share_url: base + RECEPTION_CALENDAR_BUSY_PATH + '/' + row.link_id + '.ics?t=' + bearer };
  };

  const write = db.transaction((selection: CalendarBusyShareSelection, input: CalendarBusyShareCreate, pepper: Buffer) => {
    const at = now();
    const hash = resourceReviewHash([selection, input.revision, input.lifetime]);
    const existing = byRequest.get(input.request_id);
    if (existing) {
      if (existing.input_hash !== hash || !isActive(existing, at)) {
        throw new RpcError('resource_changed', 'This sharing request changed or ended. Review a new link.', 409);
      }
      return issued(existing, pepper);
    }
    if (makePreview(selection, at).revision !== input.revision) {
      throw new RpcError('resource_changed', 'The busy times changed. Preview them again before sharing.', 409);
    }
    if (active.all(at).length >= MAX_ACTIVE_LINKS)
      throw new RpcError('conflict', 'Revoke an active busy times link before creating another.', 409);
    const link_id = generateEndpointId();
    const row: LinkRow = {
      link_id, input_hash: hash, sources_json: JSON.stringify(selection.sources), timezone: selection.timezone,
      bearer_hmac: computeBearerHmac(bearerFor(link_id, pepper), pepper), created_at: at,
      expires_at: at + CALENDAR_BUSY_SHARE_LIFETIMES[input.lifetime] * DAY_MS, revoked_at: null,
    };
    const result = issued(row, pepper);
    insert.run(row.link_id, input.request_id, row.input_hash, row.sources_json, row.timezone,
      row.bearer_hmac, row.created_at, row.expires_at);
    return result;
  }).immediate;

  const audit = (action: 'endpoint.created' | 'endpoint.revoked', id: string, at: number) => deps.auditLog.logActivity({
    activity_id: action + '-calendar-busy-' + id, timestamp: at, action, target: id,
    detail: 'Calendar busy times link', reserve: true,
  });

  return {
    state(): CalendarBusyShareState {
      const sources = calendars.options();
      const labels = sourceLabels(sources);
      return { sources, links: active.all(now()).map(row => linkSummary(row, labels)) };
    },
    preview(input: CalendarBusyShareSelection): CalendarBusySharePreview {
      return makePreview(validatedSelection(input), now());
    },
    async create(input: CalendarBusyShareCreate): Promise<CalendarBusyShareIssued> {
      const selection = validatedSelection(input);
      if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)
        || typeof input.revision !== 'string' || !REVISION.test(input.revision)
        || typeof input.lifetime !== 'string' || !Object.hasOwn(CALENDAR_BUSY_SHARE_LIFETIMES, input.lifetime)) {
        throw new RpcError('bad_request', 'Preview your busy times and choose an expiry before sharing.', 400);
      }
      const result = write(selection, input, getPepper());
      await audit('endpoint.created', result.link.link_id, result.link.created_at);
      return result;
    },
    link(id: unknown): CalendarBusyShareIssued {
      const row = typeof id === 'string' && LINK_ID.test(id) ? byId.get(id) : undefined;
      if (!isActive(row, now())) throw new RpcError('not_found', 'This busy times link has ended.', 404);
      return issued(row, getPepper());
    },
    async revoke(id: unknown): Promise<{ revoked: true }> {
      if (typeof id !== 'string' || !LINK_ID.test(id)) throw new RpcError('bad_request', 'Choose a busy times link.', 400);
      const at = now();
      if (revoke.run(at, id).changes) await audit('endpoint.revoked', id, at);
      return { revoked: true };
    },
    revokeAll(): number {
      const at = now();
      return revokeAll.run(at, at).changes;
    },
    authorize(id: string, bearer: string): (() => string) | undefined {
      if (!LINK_ID.test(id) || !BEARER.test(bearer)) return undefined;
      const row = byId.get(id);
      if (!isActive(row, now()) || !verifyBearerSecret({
        submitted_secret: bearer, stored_hmac: row.bearer_hmac, pepper: getPepper(),
      })) return undefined;
      return () => {
        const at = now();
        return calendarText(bearer, makePreview(selectionOf(row), at), at);
      };
    },
  };
};

export type CalendarBusyShares = ReturnType<typeof createCalendarBusyShares>;
