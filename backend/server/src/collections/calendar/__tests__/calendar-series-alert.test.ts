/** 2026-12-24 — the alert of a repeating event of Recued's own calendar: on one date, or on it and every later one on each of its
 *  weekdays, from the event's own page and from Chat. Through the calendars and their page methods as the server composes them.
 *  Today is Tuesday 1 December 2026. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { CalendarEventAlertSetting, CalendarLocalSeriesChangeRequest, CanonicalEvent } from '@recued/contracts';
import { createCalendarEventCreationStore } from '../../../storage/calendar-event-creations.js';
import type { CalendarCollection } from '../calendar-collection.js';
import { newCalendarFeedFixture } from './feed-fixture.js';

const at = (wall: string): number => Date.parse(`2026-12-${wall.replace(' ', 'T')}:00Z`);
let f: ReturnType<typeof newCalendarFeedFixture>, calendar: CalendarCollection, usual: number | null;

/** A class on Mondays and Wednesdays from the 2nd to the 16th: five dates. */
const add = (summary: string, alert_minutes?: number | null) => f.stack.repeatingEvents(createCalendarEventCreationStore(f.db)).create({
  slug: 'local', summary, description: '', location: '', start_at: at('02 09:00'), end_at: at('02 10:00'), timezone: 'UTC', is_all_day: false,
  repeat: { frequency: 'weekly', days: ['mon', 'wed'], until_date: '2026-12-16' }, ...(alert_minutes !== undefined ? { alert_minutes } : {}) });
const dates = (summary: string) => calendar.table.listSnapshots({ order_by: 'start_at', direction: 'asc', limit: 100 }).filter(row => row.event.summary === summary);
const on = (summary: string, day: string) => dates(summary).find(row => row.event.start_at === at(`${day} 09:00`))!;
/** Each date's alerts: "02 - 07 60" is nothing set on the 2nd and an hour before on the 7th. */
const alerts = (summary: string) => dates(summary).map(({ event }) =>
  `${new Date(event.start_at).toISOString().slice(8, 10)} ${event.reminders === undefined ? '-' : event.reminders.map(({ minutes }) => minutes).join('+') || 'none'}`).join(', ');
const view = (summary: string, day: string) => f.handlers['collection.calendar.event.get']({ slug: 'local', source_id: on(summary, day).source_id }, f.client);
const request = async (summary: string, day: string, alert_minutes: CalendarEventAlertSetting, following?: true): Promise<CalendarLocalSeriesChangeRequest> => {
  const { event, resource_version, incarnation, local_weekly_series } = await view(summary, day);
  return { action: 'alert', slug: 'local', source_id: event.source_id, series_id: local_weekly_series!.series_id, expected_version: resource_version,
    expected_incarnation: incarnation!, alert_minutes, ...(following ? { following } : {}) };
};
const change = (input: CalendarLocalSeriesChangeRequest) => f.handlers['collection.calendar.event.series.change'](input, f.client);
const edit = (summary: string, day: string, patch: Partial<CanonicalEvent>) => {
  const row = on(summary, day);
  return calendar.applyVerifiedUpsert({ event: { ...row.event, ...patch }, description_bytes: row.size_bytes });
};

beforeEach(async () => {
  usual = 15;
  f = newCalendarFeedFixture(undefined, { usualCalendarAlertMinutes: () => usual });
  await f.startLocalCalendar();
  calendar = f.stack.listLive().find(({ slug }) => slug === 'local')!;
  // Two events saved at one moment, on the same days: they are still two.
  await add('Maths'); await add('Physics');
});
afterEach(() => f.close());

it('goes on one date, or on it and every later one on each of its weekdays, and on no other event', async () => {
  expect((await view('Maths', '07')).local_weekly_series!.alert).toEqual({ count: 4, days: ['mon', 'wed'] });
  const one = await change(await request('Maths', '07', 60));
  expect(one).toMatchObject({ cancelled_record_ids: [], alerted_record_ids: [on('Maths', '07').record_id], snapshot: { event: { alerts: [60] } } });
  expect(alerts('Maths')).toBe('02 -, 07 60, 09 -, 14 -, 16 -');

  const before = dates('Maths');
  const later = await change(await request('Maths', '09', 30, true));
  expect(later.alerted_record_ids).toEqual(['09', '14', '16'].map(day => on('Maths', day).record_id));
  expect(alerts('Maths')).toBe('02 -, 07 60, 09 30, 14 30, 16 30');
  expect(alerts('Physics')).toBe('02 -, 07 -, 09 -, 14 -, 16 -');
  // Nothing else of those dates changed.
  for (const [index, { event }] of dates('Maths').entries()) {
    const { reminders: _now, updated_at: _at, ...rest } = event, { reminders: _was, updated_at: _then, ...was } = before[index]!.event;
    expect(rest).toEqual(was);
  }
  await change(await request('Maths', '02', null, true));
  expect(alerts('Maths')).toBe('02 none, 07 none, 09 none, 14 none, 16 none');
});

it('goes back to the usual one, on one date or on the later ones too', async () => {
  await change(await request('Maths', '02', 30, true));
  await change(await request('Maths', '14', null));
  await change(await request('Maths', '07', 'usual'));
  expect(alerts('Maths')).toBe('02 30, 07 -, 09 30, 14 none, 16 30');
  const { alerted_record_ids, snapshot } = await change(await request('Maths', '09', 'usual', true));
  expect(alerts('Maths')).toBe('02 30, 07 -, 09 -, 14 -, 16 -');
  expect(alerted_record_ids).toHaveLength(3); expect(snapshot.event).not.toHaveProperty('alerts');
  await expect(change({ ...await request('Maths', '09', 5), alert_minutes: 'soon' } as never)).rejects.toMatchObject({ code: 'invalid_args' });
});

it('said again changes nothing more, and a date that changed since it was opened is looked at again first', async () => {
  const input = await request('Maths', '09', 30, true);
  const { alerted_record_ids } = await change(input);
  const versions = dates('Maths').map(row => row.resource_version);
  // The answer was lost, and the same request comes again.
  expect((await change(input)).alerted_record_ids).toEqual(alerted_record_ids);
  expect(dates('Maths').map(row => row.resource_version)).toEqual(versions);

  const stale = await request('Physics', '07', 30, true);
  await edit('Physics', '07', { location: 'Lab 2' });
  await expect(change(stale)).rejects.toMatchObject({ code: 'resource_changed' });
  await expect(change({ ...await request('Physics', '07', 30), expected_incarnation: 'another calendar' })).rejects.toMatchObject({ code: 'resource_changed' });
  // A later date's own change is kept, and does not stop the rest.
  const fresh = await request('Physics', '07', 30, true);
  await edit('Physics', '14', { location: 'Lab 3' });
  await change(fresh);
  expect(alerts('Physics')).toBe('02 -, 07 30, 09 30, 14 30, 16 30');
  expect(on('Physics', '14').event.location).toBe('Lab 3');
});

it('leaves a cancelled date as it is, and refuses one that is over, or minutes no alert can have', async () => {
  const input = await request('Maths', '09', 30, true);
  await edit('Maths', '14', { status: 'cancelled' });
  await change(input);
  expect(alerts('Maths')).toBe('02 -, 07 -, 09 30, 14 -, 16 30');
  expect((await view('Maths', '14')).local_weekly_series).toBeUndefined();
  for (const alert_minutes of [-1, 1.5, 40_321]) {
    await expect(change({ ...input, alert_minutes } as CalendarLocalSeriesChangeRequest), String(alert_minutes)).rejects.toMatchObject({ code: 'invalid_args' });
  }
  await expect(change({ ...input, following: false } as never)).rejects.toMatchObject({ code: 'invalid_args' });
  const past = await request('Maths', '02', 30);
  f.advance(36 * 3_600_000);
  await expect(change(past)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(alerts('Maths')).toBe('02 -, 07 -, 09 30, 14 -, 16 30');
});

it('can be given with a new repeating event, and a date moved to another week goes with the later ones', async () => {
  await add('Art', 45);
  expect(alerts('Art')).toBe('02 45, 07 45, 09 45, 14 45, 16 45');
  await add('Music', null);
  expect(alerts('Music')).toBe('02 none, 07 none, 09 none, 14 none, 16 none');
  await edit('Art', '07', { start_at: at('18 09:00'), end_at: at('18 10:00') });
  await change(await request('Art', '16', 5, true));
  expect(alerts('Art')).toBe('02 45, 09 45, 14 45, 16 5, 18 5');
});

it('Chat reads the dates and their alerts first, and sets them without having opened the event', async () => {
  const ref = { slug: 'local', source_id: on('Maths', '09').source_id };
  await change(await request('Maths', '14', 60));
  expect(f.stack.seriesAlerts.dates(ref)).toEqual({ count: 3, days: ['mon', 'wed'], source_ids: expect.arrayContaining([ref.source_id]), alerts: [undefined, [60], undefined] });
  expect(await f.stack.seriesAlerts.set(ref, 30)).toBe(3);
  expect(alerts('Maths')).toBe('02 -, 07 -, 09 30, 14 30, 16 30');
  f.advance(12 * 86_400_000);
  expect(() => f.stack.seriesAlerts.dates(ref)).toThrow(/Use its next date/u);
  await expect(f.stack.seriesAlerts.set(ref, 45)).rejects.toMatchObject({ code: 'invalid_args' });
  await expect(f.stack.seriesAlerts.set({ slug: 'elsewhere', source_id: ref.source_id }, 45)).rejects.toMatchObject({ code: 'invalid_args' });
});

it('an event says its own alerts, the usual one and who sends them, and so does the list of calendars', async () => {
  expect(await view('Maths', '07')).toMatchObject({ alert: { usual: 15, sent_by: 'recued' } });
  expect((await view('Maths', '07')).event).not.toHaveProperty('alerts');
  await edit('Maths', '07', { reminders: [{ method: 'popup', minutes: 60 }, { method: 'email', minutes: 1440 }] });
  await edit('Maths', '09', { reminders: [] });
  expect((await view('Maths', '07')).event.alerts).toEqual([1440, 60]);
  expect((await view('Maths', '09')).event.alerts).toEqual([]);
  expect(await f.handlers['collection.calendar.event.destinations'](undefined, f.client)).toMatchObject({ usual_alert_minutes: 15 });
  usual = null;
  expect((await view('Maths', '07')).alert).toEqual({ usual: null, sent_by: 'recued' });
  expect(await f.handlers['collection.calendar.event.destinations'](undefined, f.client)).toMatchObject({ usual_alert_minutes: null });
});
