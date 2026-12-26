/** D-117 follow-up (2026-12-24) — the alerts before calendar events, sent on the minute.
 *
 *  Two kinds. The usual one comes before every event with a time, on every calendar (D-269's `calendar` kind: Settings, What you are
 *  notified about). An event of Recued's own calendar can have its own in its place (`calendarEventAlerts`), "none" included: no
 *  calendar app shows that event, so Recued sends it. A connected calendar sends the alerts of its own events, and the usual one
 *  comes for those as well.
 *
 *  ⛔ The usual one was a part of the reminder sweep (`work-entity-reminder-sweep.ts`), which housekeeping ran while the server was
 *  idle, 15 minutes apart by default. An alert meant for 15 minutes before came late, or once the event had started and so never.
 *
 *  Quiet hours hold every alert, as they hold every reminder (D-269 REV 15): one whose event starts before they end is not sent. */
import type Database from 'better-sqlite3';
import {
  allDayEventDays, CALENDAR_EVENT_ALERT_MINUTES_MAX, calendarAlertAt, calendarEventAlerts, DAY_MS, eventSpanIn, formatReminderAt,
  formatReminderDay, type CanonicalEvent,
} from '@recued/contracts';
import { reminderMarkKey, type ReminderLedger } from '../../work-entity-reminder-sweep.js';
import { createInstanceStore } from '../instance-store.js';
import { createCalendarTable, type CalendarCollectionTable } from './calendar-table.js';

const MINUTE_MS = 60_000;
/** An alert for the start itself has no time before the event: it is still sent this long after it. */
const AT_START_MS = 5 * MINUTE_MS;

/** The usual alert as the event form and Chat say it: its minutes, `null` when it is off, and for an event that gets none
 *  (`usualFor`, as the sender asks it). */
export const usualAlertMinutes = (
  usual: CalendarAlertDeps['usual'], usualFor?: (slug: string, source_id: string) => boolean | undefined,
) => (event?: { readonly slug: string; readonly source_id: string }): number | null => {
  const { enabled, offset_ms } = usual();
  return enabled && !(event && usualFor?.(event.slug, event.source_id) === false) ? Math.round(offset_ms / MINUTE_MS) : null;
};

/** An event as the sender reads it, and the alerts of its own that Recued sends. */
export interface AlertingEvent {
  readonly slug: string;
  readonly event: Pick<CanonicalEvent, 'source_id' | 'ical_uid' | 'summary' | 'start_at' | 'end_at' | 'is_all_day' | 'marked_private'>;
  readonly own?: readonly number[];
}
/** The events that start in `[from, until)`: those the usual alert is for, and those with alerts of their own. */
export interface CalendarAlertReader {
  usual(from: number, until: number): AlertingEvent[];
  own(from: number, until: number): AlertingEvent[];
}
export interface CalendarAlertDeps {
  readonly read: CalendarAlertReader;
  /** The usual alert (`NotificationKindPolicy` of `calendar`). */
  readonly usual: () => { readonly enabled: boolean; readonly offset_ms: number };
  readonly timeZone: () => string;
  readonly isQuiet?: (at: number) => boolean;
  /** An event an occasion holds is as private as that occasion is, whatever its calendar marks it. */
  readonly isPrivate?: (slug: string, source_id: string) => boolean;
  readonly ledger: ReminderLedger;
  readonly notify: (message: { title: string; text: string }) => void;
  readonly now?: () => number;
}

/** Send what is due now, once each. Returns how many messages went out. */
export const sendCalendarAlerts = (deps: CalendarAlertDeps): number => {
  const now = (deps.now ?? Date.now)(), zone = deps.timeZone(), usual = deps.usual(), usualMinutes = usual.offset_ms / MINUTE_MS;
  const due = [
    ...(usual.enabled ? deps.read.usual(now - AT_START_MS, now + usual.offset_ms + 1) : []),
    // An all-day event is stored at the UTC midnight of its day, up to a day from the owner's.
    ...deps.read.own(now - DAY_MS, now + CALENDAR_EVENT_ALERT_MINUTES_MAX * MINUTE_MS + DAY_MS),
  ].flatMap(({ slug, event, own }) => {
    const start = eventSpanIn(event, zone).start;
    // As the sweep marked it, so an update sends none a second time.
    const usualMark = reminderMarkKey({ kind: 'calendar', id: `${slug}:${event.ical_uid || event.summary}:${event.start_at}`, anchor_at: event.start_at });
    const marks = (own ?? [usualMinutes]).flatMap(minutes => {
      if (now < calendarAlertAt(event, minutes, zone) || now >= start + (minutes === 0 ? AT_START_MS : 0)) return [];
      const mark = own ? `${usualMark}:${minutes}` : usualMark;
      // An alert set to what the usual one was, once that has been sent, is the one already sent.
      return deps.ledger.has(mark) || minutes === usualMinutes && deps.ledger.has(usualMark) ? [] : [mark];
    });
    return marks.length > 0 ? [{ slug, event, start, marks }] : [];
  });
  // ⛔ Held, not marked: the next minute after quiet hours sends what is still ahead.
  if (due.length === 0 || deps.isQuiet?.(now) === true) return 0;
  for (const { slug, event, start, marks } of due) {
    const left = start - now;
    // One message for an event, however many of its alerts have come due since the last look.
    deps.notify({
      title: event.is_all_day ? left > 0 ? 'Coming up' : 'Today' : left < MINUTE_MS ? 'Starting now' : left <= 60 * MINUTE_MS ? 'Starting soon' : 'Coming up',
      // A private event is named in no message, as the owner's messages about their days name it.
      text: `${event.marked_private === true || deps.isPrivate?.(slug, event.source_id) === true ? 'Reminder in Yours' : event.summary.trim() || 'Untitled event'} — ${
        event.is_all_day ? formatReminderDay(Date.parse(`${allDayEventDays(event).first}T00:00:00Z`), zone, now) : formatReminderAt(start, zone, now)}`,
    });
    // Cleared away with the marks of the work reminders (`sendWorkReminders`), three days after the start at the soonest.
    for (const mark of marks) deps.ledger.set(mark, event.start_at);
  }
  return due.length;
};

/** The owner's calendars as saved here. The enrolled ones are read each time, so one added later needs no restart, and one that
 *  cannot be read keeps none of the others waiting. */
export const calendarAlertReader = (db: Database.Database, opts: {
  /** Whether the usual alert comes for an event an occasion wrote: not while the occasion is muted. Undefined for any other event. */
  readonly usualFor?: (slug: string, source_id: string) => boolean | undefined;
} = {}): CalendarAlertReader => {
  const instances = createInstanceStore({ db });
  const tables = new Map<string, CalendarCollectionTable>(), failed = new Set<string>();
  const each = (kind: keyof CalendarAlertReader, read: (table: CalendarCollectionTable, slug: string, local: boolean) => AlertingEvent[]): AlertingEvent[] =>
    instances.list('calendar').flatMap(({ slug, adapter_type }) => {
      const local = adapter_type === 'local', key = `${kind}:${slug}`;
      if (kind === 'own' && !local) return [];
      try {
        const table = tables.get(slug) ?? createCalendarTable({ db, slug });
        tables.set(slug, table);
        const events = read(table, slug, local);
        failed.delete(key);
        return events;
      } catch (error) {
        if (!failed.has(key)) console.warn(`[calendar-alerts] '${slug}' could not be read; its events send no alert`, error);
        failed.add(key);
        return [];
      }
    });
  return {
    usual: (from, until) => each('usual', (table, slug, local) => table.listSnapshots({
      start_since: from, start_until: until, is_all_day: false, order_by: 'start_at', limit: 200,
    }).flatMap(({ event }) => {
      const comes = event.status !== 'cancelled' && !(local && calendarEventAlerts(event)) && opts.usualFor?.(slug, event.source_id) !== false;
      return comes ? [{ slug, event }] : [];
    })),
    own: (from, until) => each('own', (table, slug) =>
      table.listWithAlerts(from, until).map(({ event }) => ({ slug, event, own: calendarEventAlerts(event) ?? [] }))),
  };
};
