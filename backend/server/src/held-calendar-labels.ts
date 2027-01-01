/** D-336 (spec §52) — how the owner knows the event a held calendar change acts on: its title
 *  and when it is, and, on a Google event with guests, that Google emails them. A change asks
 *  Google to (spec §48), as the owner's own edit does; Outlook and a CalDAV server tell guests
 *  themselves. Chat's held `calendar.update` said so (`calendarAskLabels`); a recipe's held
 *  `calendar-update` or `calendar-delete` step, the same change, did not. */

import type { CollectionRegistry } from './collections/registry.js';
import type { Collection } from './collections/types.js';
import type { CalendarCollection } from './collections/calendar/calendar-collection.js';
import { changesOnlyAlert } from './collections/calendar/mutation-patch.js';
import { approvalDayWords, approvalEventTime, calendarWallClockValue } from '@recued/contracts';
import { utcOffsetLabel } from './chat-clock.js';

const isCalendarCollection = (c: Collection): c is CalendarCollection =>
  'table' in c && (c as Partial<CalendarCollection>).table !== undefined;

const calendarOf = (registry: Pick<CollectionRegistry, 'list'> | undefined, slug: string): CalendarCollection | undefined =>
  registry?.list().filter(isCalendarCollection).find((collection) => collection.slug === slug);

/** D-336 (spec §56) — an event named by the `record_id` calendar.search shows first (`cal:<hash>`), where the chat's
 *  `calendar.update` takes its `source_id`: that id names one event on one calendar, so it is taken as that event, on its own
 *  calendar. Live, the model passed it as `source_id` in each of two runs (§54, §56), refused each time as not found, and once
 *  told the user the event was still waiting for approval. Undefined for any other id.
 *  ⛔ Whatever reads that call's event asks this first. The look at the event before the owner is asked (`resource-review.ts`)
 *  did not, so every change named so ended in an error that gave no reason (9 of 9, live, until 2026-12-28). */
export const calendarEventOfRecordId = (
  registry: () => Pick<CollectionRegistry, 'list'> | undefined, id: string,
): { slug: string; source_id: string } | undefined => {
  if (!id.startsWith('cal:')) return undefined;
  for (const calendar of registry()?.list().filter(isCalendarCollection) ?? []) {
    const row = calendar.table.getByRecordId(id);
    if (row !== null) return { slug: calendar.slug, source_id: row.source_id };
  }
  return undefined;
};

/** An event as Recued has it now, for what an update of it would replace (`changed-since-written.ts`). */
export const calendarEventNow = (registry: Pick<CollectionRegistry, 'list'> | undefined, slug: string, source_id: string) =>
  calendarOf(registry, slug)?.table.get(source_id)?.event;

/** The event's label on an approval, or undefined where the calendar or the event is not
 *  known, or the event has no title: the id then reads as passed. `zone` is the clock its
 *  time is said on. 2026-12-23 — "Chemistry lab, Thu 14 Jan 2027, 14:00–16:00", as a new event's time reads (it was
 *  "2027-01-14 14:00–16:00 (UTC+01:00)"). With no such clock (an AI app's call), on the event's own: it was the title alone, so
 *  each cancelled class read "History". Which clock it is, is said unless the event is kept on the reader's. `patch` is the
 *  change: one of the event's alert alone is the owner's own, and no guest hears of it. */
export const calendarEventApprovalLabel = (
  registry: Pick<CollectionRegistry, 'list'> | undefined,
  slug: string,
  source_id: string,
  zone: string | undefined,
  patch?: unknown,
): string | undefined => {
  const calendar = calendarOf(registry, slug);
  const event = calendar?.table.get(source_id)?.event;
  const summary = typeof event?.summary === 'string' ? event.summary.trim() : '';
  if (event === undefined || summary.length === 0) return undefined;
  const clock = zone ?? event.timezone;
  const at = approvalEventTime(event, clock);
  const when = at === undefined || event.is_all_day || event.timezone === zone ? at : `${at} (${utcOffsetLabel(event.start_at, clock)})`;
  const label = when === undefined ? summary : `${summary}, ${when}`;
  const guests = calendar?.provider?.kind === 'gcal' && !(patch !== null && typeof patch === 'object' && changesOnlyAlert(patch))
    ? (event.attendees ?? []).filter((attendee) => attendee.is_self !== true).length
    : 0;
  return guests === 0 ? label
    : `${label} (Google emails ${guests === 1 ? 'its guest' : `its ${guests} guests`})`;
};

/** 2026-12-23 — one thing at the time an event to be added or moved would take, by the name it may be called, and which of that
 *  event's dates it is on. `waiting`: a new event that still waits for the owner's yes itself. */
export interface SameTimeEvent {
  readonly name: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly on: readonly number[];
  readonly waiting?: true;
}
/** The most of them an approval, or an answer to the AI, names. */
const SAME_TIME_SHOWN = 3;

/** Those things in words, one line for each name: "Dentist, Tue 19 Jan 2027, 11:00–12:00", "History, 11:30–12:45, on all 12 dates",
 *  "on 11 of 12 dates, the first on Tue 19 Jan 2027". `of` is how many dates the event has, `undefined` for one with no end. */
export const sameTimeLines = (events: readonly SameTimeEvent[], of: number | undefined, zone: string, waitingWords: string): string[] => {
  const byName = new Map<string, SameTimeEvent[]>();
  for (const event of events) {
    const key = JSON.stringify([event.waiting === true, event.name]);
    byName.set(key, [...byName.get(key) ?? [], event]);
  }
  const clock = (at: number): string => calendarWallClockValue(at, zone);
  const lines = [...byName.values()].map((group) => {
    const first = group[0]!;
    const times = [...new Set(group.map((event) => `${clock(event.start_at).slice(11)}–${clock(event.end_at).slice(11)}`))];
    // At different times on different dates, no one time is said.
    const time = times.length === 1 ? `, ${times[0]!}` : '';
    const day = approvalDayWords(clock(first.start_at).slice(0, 10));
    const count = new Set(group.flatMap((event) => event.on)).size;
    const said = count === 1 ? `${first.name}, ${day}${time}`
      : count === of ? `${first.name}${time}, on all ${String(count)} dates`
        : `${first.name}${time}, on ${String(count)}${of === undefined ? '' : ` of ${String(of)}`} dates, the first on ${day}`;
    return first.waiting === true ? `${said}, ${waitingWords}` : said;
  });
  return lines.length > SAME_TIME_SHOWN ? [...lines.slice(0, SAME_TIME_SHOWN), `and ${String(lines.length - SAME_TIME_SHOWN)} more`] : lines;
};

/** The recipe steps that change one calendar event, by their built-in ingredient. */
const CALENDAR_EVENT_CHANGES: ReadonlySet<string> = new Set(['calendar-update', 'calendar-delete']);

/** A held recipe step's labels for the event it changes, read off its input (`slug`,
 *  `source_id`), for an approval's `value_labels`. Undefined for any other step. */
export const heldCalendarValueLabels = (
  ingredient_slug: string | undefined,
  input: unknown,
  describe: ((slug: string, source_id: string, patch: unknown) => string | undefined) | undefined,
): Record<string, Record<string, string>> | undefined => {
  if (describe === undefined || ingredient_slug === undefined) return undefined;
  if (!CALENDAR_EVENT_CHANGES.has(ingredient_slug.replace(/^recued\//, ''))) return undefined;
  if (input === null || typeof input !== 'object') return undefined;
  const { slug, source_id, patch } = input as { slug?: unknown; source_id?: unknown; patch?: unknown };
  if (typeof slug !== 'string' || typeof source_id !== 'string' || source_id === '') return undefined;
  let label: string | undefined;
  try {
    label = describe(slug, source_id, patch);
  } catch {
    // A calendar that cannot answer costs the label, never the hold.
    return undefined;
  }
  return label === undefined ? undefined : { source_id: { [source_id]: label } };
};
