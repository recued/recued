import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CalendarImportRow, CanonicalEvent } from '@recued/contracts';
import type { CalendarCollection } from '../calendar-collection.js';
import { changeLocalWeeklySeries } from '../local-weekly-series.js';
import { calendarFeed, feedEvent, FEED_NOW, newCalendarFeedFixture } from './feed-fixture.js';

/** 2026-12-23: a repeating class or meeting in a calendar file, kept as Recued's own series. Today is Tuesday 1 December 2026. */
const MADRID = 'Europe/Madrid';
const DAY = 86_400_000;
const local = (at: number, zone = MADRID) => new Date(at).toLocaleString('sv-SE', { timeZone: zone }).slice(0, 16);
const madrid = (wall: string) => [`${wall}:00+01:00`, `${wall}:00+02:00`].map(Date.parse).find(at => local(at) === wall.replace('T', ' '))!;
const event = (uid: string, start: string, end: string, ...rest: string[]) =>
  [`UID:${uid}`, 'SUMMARY:Maths', `DTSTART;TZID=${MADRID}:${start}`, `DTEND;TZID=${MADRID}:${end}`, ...rest];

let f: ReturnType<typeof newCalendarFeedFixture>;
let calendar: CalendarCollection;
beforeEach(async () => {
  f = newCalendarFeedFixture();
  await f.startLocalCalendar();
  calendar = f.stack.listLive().find(({ slug }) => slug === 'local')!;
});
afterEach(() => f.close());

const review = (text: string, time_zone = MADRID) => f.handlers['collection.calendar.event.import.review']({ text, time_zone }, f.client);
const save = async (text: string, time_zone = MADRID) => {
  const { rows, revision } = await review(text, time_zone);
  const index = (wanted: (row: CalendarImportRow) => unknown) => rows.filter(wanted).map(row => row.index);
  return f.handlers['collection.calendar.event.import.apply']({ text, time_zone, revision,
    selected: index(row => row.status === 'ready'), selected_updates: index(row => row.update) }, f.client);
};
const saved = () => calendar.table.listSnapshots({ order_by: 'start_at', direction: 'asc', limit: 1_000 });
const live = () => saved().filter(row => row.event.status !== 'cancelled');
const days = () => live().map(row => local(row.event.start_at).slice(5));
const on = (day: string) => saved().find(row => local(row.event.start_at).startsWith(day))!;
const edit = (day: string, patch: Partial<CanonicalEvent>) => {
  const row = on(day);
  return calendar.applyVerifiedUpsert({ event: { ...row.event, ...patch }, description_bytes: row.size_bytes });
};

const RULE = 'RRULE:FREQ=WEEKLY;UNTIL=20270409T215959Z;BYDAY=MO,WE;WKST=MO';
const HOLIDAY = `EXDATE;TZID=${MADRID}:20270120T090000`;
const MATHS = event('maths', '20270111T090000', '20270111T100000', 'LOCATION:Room 2', 'STATUS:CONFIRMED', RULE, HOLIDAY);
const MOVED = event('maths', '20270125T160000', '20270125T170000', `RECURRENCE-ID;TZID=${MADRID}:20270125T090000`, 'LOCATION:Room 5',
  'STATUS:TENTATIVE', 'CLASS:PRIVATE');
const TERM = calendarFeed(MATHS, MOVED);

it('adds a class with its holiday and its moved date, and one weekday can then be ended alone', async () => {
  const { rows } = await review(TERM);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({ index: 0, summary: 'Maths', location: 'Room 2', status: 'ready',
    timing: { start_at: madrid('2027-01-11T09:00'), end_at: madrid('2027-01-11T10:00'), timezone: MADRID, is_all_day: false },
    repeat: { on: 'Every Mon, Wed', count: 25,
      usual: { start_at: madrid('2027-01-11T09:00'), end_at: madrid('2027-01-11T10:00'), timezone: MADRID, is_all_day: false },
      last: { start_at: madrid('2027-04-07T09:00'), end_at: madrid('2027-04-07T10:00'), timezone: MADRID, is_all_day: false } } });
  expect(await save(TERM)).toMatchObject({ added: 1, updated: 0, first: { start_at: madrid('2027-01-11T09:00') } });
  expect(days()).toEqual(['01-11 09:00', '01-13 09:00', '01-18 09:00', '01-25 16:00', '01-27 09:00', '02-01 09:00', '02-03 09:00', '02-08 09:00',
    '02-10 09:00', '02-15 09:00', '02-17 09:00', '02-22 09:00', '02-24 09:00', '03-01 09:00', '03-03 09:00', '03-08 09:00', '03-10 09:00', '03-15 09:00',
    // The clocks change on 28 March.
    '03-17 09:00', '03-22 09:00', '03-24 09:00', '03-29 09:00', '03-31 09:00', '04-05 09:00', '04-07 09:00']);
  expect(on('2027-01-25').event).toMatchObject({ location: 'Room 5', timezone: MADRID, status: 'tentative', marked_private: true });
  expect(on('2027-02-01').event).toMatchObject({ location: 'Room 2', status: 'confirmed', summary: 'Maths' });
  expect(on('2027-02-01').event.marked_private).toBeUndefined();

  const { source_id } = on('2027-03-01');
  const view = await f.handlers['collection.calendar.event.get']({ slug: 'local', source_id }, f.client);
  expect(view.local_weekly_series).toMatchObject({ remaining_count: 6 });
  await changeLocalWeeklySeries({ instances: f.stack.instances, getCollection: () => calendar, now: () => FEED_NOW }, { action: 'end', slug: 'local', source_id,
    series_id: view.local_weekly_series!.series_id, expected_series_revision: view.local_weekly_series!.revision,
    expected_version: view.resource_version!, expected_incarnation: view.incarnation! });
  expect(days().filter(day => day >= '03')).toEqual(['03-03 09:00', '03-10 09:00', '03-17 09:00', '03-24 09:00', '03-31 09:00', '04-07 09:00']);
});

it('knows an unchanged file, and a revised one changes only the dates that differ', async () => {
  await save(TERM);
  expect((await review(TERM)).rows[0]!.status).toBe('duplicate');
  f.advance(86 * DAY); // 25 February
  expect((await review(TERM)).rows[0]!.status).toBe('duplicate');
  const reminders = [{ method: 'popup' as const, minutes: 15 }];
  await edit('2027-03-01', { reminders });
  await edit('2027-03-03', { reminders });
  // A class that has been is the owner's to change, not the file's.
  await edit('2027-02-01', { description: 'Got to chapter 3' });
  const before = saved();

  const revised = calendarFeed(event('maths', '20270111T090000', '20270111T100000', 'LOCATION:Room 2', RULE.replace('0409', '0416'), HOLIDAY,
    `EXDATE;TZID=${MADRID}:20270308T090000`), MOVED,
  event('maths', '20270302T120000', '20270302T130000', `RECURRENCE-ID;TZID=${MADRID}:20270301T090000`, 'LOCATION:Room 7', 'DESCRIPTION:Mock exam'));
  const [row] = (await review(revised)).rows;
  // Its next date is the moved one, and its usual time is still 9:00.
  expect(row).toMatchObject({ status: 'changed', timing: { start_at: madrid('2027-03-02T12:00') },
    repeat: { on: 'Every Mon, Wed', count: 13, usual: { start_at: madrid('2027-03-03T09:00') } },
    existing: { summary: 'Maths', timing: { start_at: madrid('2027-03-01T09:00') }, repeat: { on: 'Mon, Wed', count: 12 } } });
  expect(row!.update!.dates!.map(({ before, after }) => [before, after].map(date => date && local(date.start_at)))).toEqual([
    ['2027-03-01 09:00', '2027-03-02 12:00'], ['2027-03-08 09:00', undefined], [undefined, '2027-04-12 09:00'], [undefined, '2027-04-14 09:00']]);
  expect(row!.update!.details).toEqual([{ field: 'location', before: 'Room 2', after: 'Room 7' }, { field: 'description', before: '', after: 'Mock exam' }]);
  expect(row!.update!.more_dates).toBeUndefined();

  expect(await save(revised)).toMatchObject({ added: 0, updated: 1, first: { start_at: madrid('2027-03-02T12:00') } });
  expect(days().filter(day => day >= '03')).toEqual(['03-02 12:00', '03-03 09:00', '03-10 09:00', '03-15 09:00', '03-17 09:00', '03-22 09:00',
    '03-24 09:00', '03-29 09:00', '03-31 09:00', '04-05 09:00', '04-07 09:00', '04-12 09:00', '04-14 09:00']);
  // The moved date is the same event, with its reminder. Every other one is as it was.
  const moved = before.find(({ event }) => local(event.start_at).startsWith('2027-03-01'))!;
  expect(on('2027-03-02')).toMatchObject({ record_id: moved.record_id, body_inline: 'Mock exam', event: { reminders, location: 'Room 7' } });
  const cancelled = before.find(({ event }) => local(event.start_at).startsWith('2027-03-08'))!;
  const after = new Map(saved().map(({ record_id, resource_version }) => [record_id, resource_version]));
  expect(before.filter(date => after.get(date.record_id) !== date.resource_version).map(date => date.record_id)).toEqual([moved.record_id, cancelled.record_id]);
  expect((await review(revised)).rows[0]!.status).toBe('duplicate');
});

it('offers the file’s own time for a date the owner moved, and adds an ended class again from today', async () => {
  // As many exports are, without a status.
  const text = TERM.replace('STATUS:CONFIRMED\r\n', '');
  expect(text).not.toBe(TERM);
  await save(text);
  const ids = saved().map(row => row.source_id);
  // To before the first one, and so into another week.
  await edit('2027-02-01', { start_at: madrid('2027-01-07T18:00'), end_at: madrid('2027-01-07T19:00') });
  const { rows } = await review(text);
  expect(rows[0]!.update!.dates!.map(({ before, after }) => [local(before!.start_at), local(after!.start_at)])).toEqual([['2027-01-07 18:00', '2027-02-01 09:00']]);
  await save(text);
  expect(days().slice(0, 6)).toEqual(['01-11 09:00', '01-13 09:00', '01-18 09:00', '01-25 16:00', '01-27 09:00', '02-01 09:00']);

  for (const row of live()) await calendar.applyVerifiedUpsert({ event: { ...row.event, status: 'cancelled' }, description_bytes: row.size_bytes });
  f.advance(80 * DAY); // 19 February
  expect((await review(text)).rows[0]).toMatchObject({ status: 'ready', timing: { start_at: madrid('2027-02-22T09:00') }, repeat: { count: 14 } });
  expect(await save(text)).toMatchObject({ added: 1, first: { start_at: madrid('2027-02-22T09:00') } });
  expect(days()[0]).toBe('02-22 09:00');
  expect(saved().map(row => row.source_id).sort()).toEqual([...ids].sort());
});

it('gives a class with no last day a year of dates, and the next ones from the same file later', async () => {
  const text = calendarFeed(event('choir', '20240903T180000', '20240903T190000', 'RRULE:FREQ=WEEKLY;BYDAY=TU'));
  // Today's starts in four hours.
  expect((await review(text)).rows[0]).toMatchObject({ status: 'ready', timing: { start_at: madrid('2026-12-01T18:00') },
    repeat: { on: 'Every Tue', count: 53, continues: true, last: { start_at: madrid('2027-11-30T18:00') } } });
  await save(text);
  for (const later of [1 / 6, 1, 160]) {
    f.advance(later * DAY);
    expect((await review(text)).rows[0]!.status, `${later} days on`).toBe('duplicate');
  }
  f.advance(50 * DAY); // 30 June
  const { update } = (await review(text)).rows[0]!;
  expect(update!.dates![0]).toEqual({ after: expect.objectContaining({ start_at: madrid('2027-12-07T18:00') }) });
  expect(update!.dates!.length + update!.more_dates!).toBe(30);
  await save(text);
  expect(days()).toHaveLength(83);
  expect(new Set(days().map((day, index) => `${index} ${day}`)).size).toBe(83);
  expect(new Set(saved().map(row => row.event.recurring_event_id)).size).toBe(1);
});

it('adds the past dates of a class under way, and opens the calendar at its next one', async () => {
  const text = calendarFeed(event('lab', '20260908T170000', '20260908T180000', 'RRULE:FREQ=WEEKLY;COUNT=40'));
  expect((await review(text)).rows[0]).toMatchObject({ timing: { start_at: madrid('2026-09-08T17:00') }, repeat: { count: 40 } });
  expect(await save(text)).toMatchObject({ added: 1, first: { start_at: madrid('2026-12-01T17:00') } });
  expect(live()).toHaveLength(40);
});

it('knows an unchanged all-day duty on its eve', async () => {
  const text = calendarFeed(['UID:duty', 'SUMMARY:Duty', 'DTSTART;VALUE=DATE:20260902', 'DTEND;VALUE=DATE:20260903', 'RRULE:FREQ=WEEKLY']);
  await save(text, 'America/Los_Angeles');
  f.advance(16 * 3_600_000); // Tuesday 8 pm there, and Wednesday already in UTC, which all-day events are kept in.
  expect((await review(text, 'America/Los_Angeles')).rows[0]!.status).toBe('duplicate');
});

it('keeps a class that now starts earlier as one series a weekday', async () => {
  const text = calendarFeed(event('lab', '20270201T140000', '20270201T160000', 'RRULE:FREQ=WEEKLY;COUNT=5'));
  await save(text);
  await save(calendarFeed(event('lab', '20270118T140000', '20270118T160000', 'RRULE:FREQ=WEEKLY;COUNT=5')));
  expect(days()).toEqual(['01-18 14:00', '01-25 14:00', '02-01 14:00', '02-08 14:00', '02-15 14:00']);
  // One the owner can still end or move from any of its dates.
  const view = await f.handlers['collection.calendar.event.get']({ slug: 'local', source_id: on('2027-01-18').source_id }, f.client);
  expect(view.local_weekly_series).toMatchObject({ remaining_count: 5 });
  await save(text);
  expect(days()).toEqual(['02-01 14:00', '02-08 14:00', '02-15 14:00', '02-22 14:00', '03-01 14:00']);
});

describe('an event every month', () => {
  const view = (day: string) => f.handlers['collection.calendar.event.get']({ slug: 'local', source_id: on(day).source_id }, f.client);
  const change = async (day: string, action: 'end' | 'reschedule') => {
    const { event: { source_id, start_at, end_at }, local_weekly_series: series, resource_version, incarnation } = await view(day);
    const request = { slug: 'local', source_id, series_id: series!.series_id, expected_series_revision: series!.revision,
      expected_version: resource_version!, expected_incarnation: incarnation! };
    return changeLocalWeeklySeries({ instances: f.stack.instances, getCollection: () => calendar, now: () => FEED_NOW },
      action === 'end' ? { ...request, action } : { ...request, action, dates: [{ source_id, start_at: start_at + DAY, end_at: end_at + DAY }] });
  };

  it('on the first Monday is a series on Mondays, which a revised file changes in place', async () => {
    const text = calendarFeed(event('board', '20270104T090000', '20270104T100000', 'RRULE:FREQ=MONTHLY;COUNT=6;BYDAY=1MO'));
    expect((await review(text)).rows[0]).toMatchObject({ status: 'ready', timing: { start_at: madrid('2027-01-04T09:00') },
      repeat: { on: 'Every month on the first Monday', count: 6, last: { start_at: madrid('2027-06-07T09:00') } } });
    await save(text);
    expect(days()).toEqual(['01-04 09:00', '02-01 09:00', '03-01 09:00', '04-05 09:00', '05-03 09:00', '06-07 09:00']);
    // The weeks between are kept, so the later dates can be moved together.
    const { local_weekly_series: series } = await view('2027-02-01');
    expect(series!.remaining_count).toBe(5);
    expect(series!.reschedule!.occurrences.map(date => date.week_offset)).toEqual([0, 4, 9, 13, 18]);

    const reminders = [{ method: 'popup' as const, minutes: 15 }];
    await edit('2027-03-01', { reminders });
    const { record_id } = on('2027-03-01');
    const later = calendarFeed(event('board', '20270104T103000', '20270104T113000', 'RRULE:FREQ=MONTHLY;COUNT=5;BYDAY=1MO'));
    const [row] = (await review(later)).rows;
    expect(row).toMatchObject({ status: 'changed', repeat: { on: 'Every month on the first Monday', count: 5 }, existing: { repeat: { on: 'Mon', count: 6 } } });
    expect(row!.update!.dates!.at(-1)).toEqual({ before: expect.objectContaining({ start_at: madrid('2027-06-07T09:00') }) });
    await save(later);
    expect(days()).toEqual(['01-04 10:30', '02-01 10:30', '03-01 10:30', '04-05 10:30', '05-03 10:30']);
    expect(on('2027-03-01')).toMatchObject({ record_id, event: { reminders } });

    await change('2027-04-05', 'end');
    expect(days()).toEqual(['01-04 10:30', '02-01 10:30', '03-01 10:30']);
  });

  it('on a date is one series that can be ended, and not moved onto one weekday', async () => {
    const text = calendarFeed(event('pay', '20270115T090000', '20270115T093000', 'RRULE:FREQ=MONTHLY;COUNT=6;BYMONTHDAY=15,-1'));
    expect((await review(text)).rows[0]).toMatchObject({ status: 'ready', repeat: { on: 'Every month on the 15th and the last day', count: 6 } });
    await save(text);
    expect(days()).toEqual(['01-15 09:00', '01-31 09:00', '02-15 09:00', '02-28 09:00', '03-15 09:00', '03-31 09:00']);
    expect((await view('2027-02-15')).local_weekly_series).toMatchObject({ remaining_count: 4 });
    expect((await view('2027-02-15')).local_weekly_series!.reschedule).toBeUndefined();
    await expect(change('2027-02-15', 'reschedule')).rejects.toMatchObject({ code: 'invalid_args' });

    // A day later each time: the same events.
    const ids = live().map(row => row.record_id);
    const moved = text.replace('20270115T090000', '20270116T090000').replace('20270115T093000', '20270116T093000').replace('=15,-1', '=16,-1');
    const [row] = (await review(moved)).rows;
    expect(row!.existing!.repeat).toMatchObject({ count: 6 });
    expect(row!.existing!.repeat!.on).toBeUndefined();
    await save(moved);
    expect(days()).toEqual(['01-16 09:00', '01-31 09:00', '02-16 09:00', '02-28 09:00', '03-16 09:00', '03-31 09:00']);
    expect(live().map(date => date.record_id)).toEqual(ids);

    await change('2027-02-28', 'end');
    expect(days()).toEqual(['01-16 09:00', '01-31 09:00', '02-16 09:00']);
  });

  // One on a weekday can have its later dates moved together, and one by date only ended.
  it.each([
    ['FREQ=MONTHLY;BYDAY=1MO,3MO', 'weekly', 1], ['FREQ=MONTHLY;BYDAY=1MO,3WE', 'weekly', 2], ['FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2', 'weekly', 1],
    ['FREQ=YEARLY;BYMONTH=5;BYDAY=-1MO', 'weekly', 1], ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'dates', 1],
    ['FREQ=MONTHLY', 'dates', 1], ['FREQ=MONTHLY;BYMONTHDAY=1,15', 'dates', 1], ['FREQ=YEARLY', 'dates', 1],
  ])('%s is kept as %s series: %i', async (rule, kind, series) => {
    await save(calendarFeed(event('kept', '20270104T090000', '20270104T100000', `RRULE:${rule};UNTIL=20281201T000000Z`)));
    const ids = [...new Set(live().map(row => row.event.recurring_event_id!))];
    expect([ids.length, new Set(ids.map(id => id.split('-')[1]))]).toEqual([series, new Set([kind])]);
    expect(live().length).toBeGreaterThan(1);
    const { local_weekly_series } = await f.handlers['collection.calendar.event.get']({ slug: 'local', source_id: live()[0]!.source_id }, f.client);
    expect(Boolean(local_weekly_series!.reschedule)).toBe(kind === 'weekly');
  });

  it('that moves from a weekday to a date, and back, leaves only the file’s own dates', async () => {
    const [start, end] = ['20270104T090000', '20270104T100000'];
    const monday = calendarFeed(event('sync', start, end, 'RRULE:FREQ=MONTHLY;COUNT=3;BYDAY=1MO'));
    const fifteenth = calendarFeed(event('sync', '20270115T090000', '20270115T100000', 'RRULE:FREQ=MONTHLY;COUNT=3;BYMONTHDAY=15'));
    await save(monday);
    const ids = live().map(row => row.record_id);
    expect((await review(fifteenth)).rows[0]).toMatchObject({ status: 'changed', existing: { repeat: { on: 'Mon', count: 3 } } });
    await save(fifteenth);
    expect(days()).toEqual(['01-15 09:00', '02-15 09:00', '03-15 09:00']);
    expect((await review(fifteenth)).rows[0]!.status).toBe('duplicate');
    await save(monday);
    expect(days()).toEqual(['01-04 09:00', '02-01 09:00', '03-01 09:00']);
    expect(live().map(row => row.record_id)).toEqual(ids);
  });

  // "Every month" would not be true of these.
  it.each([
    ['only in autumn', '20270901', 'FREQ=MONTHLY;BYMONTH=9,10,11;COUNT=4', 4],
    ['on Friday the 13th', '20270813', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=2', 2],
    ['on the 15th or the last working day before it', '20270115', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYMONTHDAY=13,14,15;BYSETPOS=-1;COUNT=3', 3],
    ['on every Monday, named by the month', '20270104', 'FREQ=MONTHLY;BYDAY=MO;COUNT=4', 4],
    ['twice a year', '20270115', 'FREQ=YEARLY;BYMONTH=1,7;COUNT=3', 3],
    ['on the first weekend day', '20270102', 'FREQ=MONTHLY;BYDAY=SA,SU;BYSETPOS=1;COUNT=3', 3],
    ['on every day in January', '20270101', 'FREQ=DAILY;BYMONTH=1;UNTIL=20280131T230000Z', 62],
  ])('or less regularly %s is described by its dates alone', async (_, day, rule, count) => {
    const text = calendarFeed(event('odd', `${day}T090000`, `${day}T100000`, `RRULE:${rule}`));
    const { repeat, status } = (await review(text)).rows[0]!;
    expect([status, repeat!.on, repeat!.count]).toEqual(['ready', undefined, count]);
    await save(text);
    expect(days()).toHaveLength(count);
    expect((await review(text)).rows[0]!.status).toBe('duplicate');
  });

  it.each([
    ['a birthday', '19850820', '19850821', 'FREQ=YEARLY', ['08-21']],
    ['a dinner, to one soon and one next year', '19850820', '20261225', 'FREQ=YEARLY', ['12-25', '12-25']],
    ['the rent', '20260815', '20260820', 'FREQ=MONTHLY', ['12-20', '01-20', '02-20', '03-20', '04-20', '05-20', '06-20', '07-20', '08-20', '09-20', '10-20', '11-20']],
  ])('or year with no last day keeps every date when the file moves it: %s', async (_, was, is, rule, moved) => {
    const file = (day: string) => calendarFeed(['UID:late', 'SUMMARY:Late', `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${Number(day) + 1}`, `RRULE:${rule}`]);
    await save(file(was));
    await save(file(is));
    expect(days().map(day => day.slice(0, 5))).toEqual(moved);
    expect((await review(file(is))).rows[0]!.status).toBe('duplicate');
  });

  it('with no last day is given a year of dates, and the next ones later', async () => {
    const text = calendarFeed(event('rent', '20240105T090000', '20240105T093000', 'RRULE:FREQ=MONTHLY'));
    expect((await review(text)).rows[0]).toMatchObject({ repeat: { count: 12, continues: true, last: { start_at: madrid('2027-11-05T09:00') } } });
    await save(text);
    f.advance(150 * DAY); // 30 April
    expect((await review(text)).rows[0]!.status).toBe('duplicate');
    f.advance(30 * DAY); // 30 May
    await save(text);
    expect(days().slice(-2)).toEqual(['04-05 09:00', '05-05 09:00']);
    expect(days()).toHaveLength(18);
    expect(new Set(saved().map(row => row.event.recurring_event_id)).size).toBe(1);
  });

  it('takes over from every week in the same series', async () => {
    const [start, end] = ['20270104T090000', '20270104T100000'];
    await save(calendarFeed(event('sync', start, end, 'RRULE:FREQ=WEEKLY;COUNT=10')));
    const ids = ['2027-01-04', '2027-02-01', '2027-03-01'].map(day => on(day).record_id);
    await save(calendarFeed(event('sync', start, end, 'RRULE:FREQ=MONTHLY;COUNT=3;BYDAY=1MO')));
    expect(days()).toEqual(['01-04 09:00', '02-01 09:00', '03-01 09:00']);
    expect(live().map(row => row.record_id)).toEqual(ids);
  });
});

it.each<[string, string[][], Partial<CalendarImportRow>]>([
  ['every other week', [event('a', '20270113T090000', '20270113T100000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=MO,WE')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every 2 weeks on Mon, Wed', count: 4 }) }],
  ['a five-day course', [event('a', '20270111T090000', '20270111T100000', 'RRULE:FREQ=DAILY;COUNT=5')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every Mon–Fri', count: 5 }) }],
  ['an all-day week', [['UID:a', 'SUMMARY:Duty', 'DTSTART;VALUE=DATE:20270111', 'DTEND;VALUE=DATE:20270112', 'RRULE:FREQ=WEEKLY;COUNT=3']],
    { status: 'ready', timing: { start_at: Date.UTC(2027, 0, 11), end_at: Date.UTC(2027, 0, 12), timezone: MADRID, is_all_day: true } }],
  // A year from its start.
  ['more weeks than a series keeps', [event('a', '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;COUNT=105')],
    { status: 'ready', repeat: expect.objectContaining({ continues: true, count: 53 }) }],
  // From winter time to summer time, so its 105th date comes an hour less than 104 weeks on.
  ['105 weeks across the clock changes', [event('a', '20261026T090000', '20261026T100000', 'RRULE:FREQ=WEEKLY;COUNT=105')],
    { status: 'ready', repeat: expect.objectContaining({ continues: true, count: 52 }) }],
  ['a class of many years that ends in June', [event('a', '20210907T170000', '20210907T180000', 'RRULE:FREQ=WEEKLY;UNTIL=20270615T215959Z')],
    { status: 'ready', timing: expect.objectContaining({ start_at: madrid('2026-12-01T17:00') }),
      repeat: expect.not.objectContaining({ continues: true }) }],
  ['as many weeks as a series keeps', [event('a', '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;COUNT=104')],
    { status: 'ready', repeat: expect.not.objectContaining({ continues: true }) }],
  ['the first and third Monday', [event('a', '20270104T090000', '20270104T100000', 'RRULE:FREQ=MONTHLY;BYDAY=1MO,3MO;COUNT=5')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every month on the first Monday and the third Monday', count: 5 }) }],
  ['the second to last Friday', [event('a', '20270122T090000', '20270122T100000', 'RRULE:FREQ=MONTHLY;BYDAY=-2FR;COUNT=3')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every month on the second to last Friday', last: expect.objectContaining({ start_at: madrid('2027-03-19T09:00') }) }) }],
  ['a quarterly Tuesday, as Exchange writes it', [event('a', '20270112T090000', '20270112T100000', 'RRULE:FREQ=MONTHLY;INTERVAL=3;BYDAY=TU;BYSETPOS=2;COUNT=3')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every 3 months on the second Tuesday', last: expect.objectContaining({ start_at: madrid('2027-07-13T09:00') }) }) }],
  ['the last working day', [event('a', '20270129T090000', '20270129T100000', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=4')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every month on the last weekday', last: expect.objectContaining({ start_at: madrid('2027-04-30T09:00') }) }) }],
  ['the last day, as Outlook can write it', [event('a', '20270131T090000', '20270131T100000', 'RRULE:FREQ=MONTHLY;BYDAY=SU,MO,TU,WE,TH,FR,SA;BYSETPOS=-1;COUNT=3')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every month on the last day', last: expect.objectContaining({ start_at: madrid('2027-03-31T09:00') }) }) }],
  ['every other year', [event('a', '20270122T090000', '20270122T100000', 'RRULE:FREQ=YEARLY;INTERVAL=2;COUNT=1')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every 2 years', count: 1 }) }],
  ['the date it starts on', [event('a', '20270122T090000', '20270122T100000', 'RRULE:FREQ=MONTHLY;COUNT=24')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every month on the 22nd', count: 24 }) }],
  ['a birthday', [['UID:a', 'SUMMARY:Ana', 'DTSTART;VALUE=DATE:19850412', 'DTEND;VALUE=DATE:19850413', 'RRULE:FREQ=YEARLY']],
    { status: 'ready', timing: expect.objectContaining({ start_at: Date.UTC(2027, 3, 12) }), repeat: expect.objectContaining({ on: 'Every year', count: 1, continues: true }) }],
  ['the last Monday in May', [event('a', '20260525T090000', '20260525T100000', 'RRULE:FREQ=YEARLY;BYMONTH=5;BYDAY=-1MO;COUNT=2')],
    { status: 'ready', repeat: expect.objectContaining({ on: 'Every year', last: expect.objectContaining({ start_at: madrid('2027-05-31T09:00') }) }) }],
  ['the first two days of every month', [event('a', '20270101T090000', '20270101T100000', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1,2;COUNT=4')],
    { status: 'unavailable', reason: 'It repeats by date and has two dates in one week, which the Recued calendar cannot keep' }],
  ['every other day', [event('a', '20270111T090000', '20270111T100000', 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=5')],
    { status: 'unavailable', reason: 'It repeats every few days, which the Recued calendar cannot keep' }],
  ['extra dates beside its rule', [event('a', '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;COUNT=3', `RDATE;TZID=${MADRID}:20270315T090000`)],
    { status: 'unavailable', reason: 'Recued cannot read how this event repeats' }],
  ['two rules under one ID', [MATHS, event('maths', '20270111T120000', '20270111T130000', RULE)],
    { status: 'unavailable', reason: 'Recued cannot read how this event repeats' }],
  // Its class moved from 9:00 to 10:00, and the file still has the date changed before that.
  ['a changed date its rule does not reach', [event('maths', '20270111T100000', '20270111T110000', RULE), MOVED],
    { status: 'unavailable', reason: 'Recued cannot read how this event repeats' }],
  ['a changed date with long notes', [MATHS, [...MOVED, `DESCRIPTION:${'Read this. '.repeat(400)}`]],
    { status: 'unavailable', reason: 'The event notes exceed the import limit' }],
  ['every date left out', [event('a', '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;COUNT=1', `EXDATE;TZID=${MADRID}:20270111T090000`)],
    { status: 'unavailable', reason: 'It has no dates to add' }],
  ['a changed date with no series', [MOVED], { status: 'unavailable', reason: 'Part of a recurring series' }],
])('reviews %s', async (_, events, row) => {
  const { rows } = await review(calendarFeed(...events));
  expect(rows[0]).toMatchObject(row);
  if (row.status === 'ready') {
    await save(calendarFeed(...events));
    expect(live()).toHaveLength(rows[0]!.repeat!.count);
    expect((await review(calendarFeed(...events))).rows[0]!.status).toBe('duplicate');
  }
});

describe('a zone Outlook names in its own way', () => {
  const observance = (name: string, start: string, from: string, to: string, month: number) =>
    [`BEGIN:${name}`, `DTSTART:16010101T${start}`, `TZOFFSETFROM:${from}`, `TZOFFSETTO:${to}`, `RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=${month}`, `END:${name}`];
  const ROMANCE = ['BEGIN:VTIMEZONE', 'TZID:Romance Standard Time', ...observance('STANDARD', '030000', '+0200', '+0100', 10),
    ...observance('DAYLIGHT', '020000', '+0100', '+0200', 3), 'END:VTIMEZONE', ''].join('\r\n');
  const text = TERM.replaceAll(MADRID, 'Romance Standard Time').replace('BEGIN:VEVENT', `${ROMANCE}BEGIN:VEVENT`);

  it.each([[MADRID, MADRID, undefined], ['America/New_York', 'UTC', 'Romance Standard Time']])('on a calendar in %s', async (zone, timezone, source_zone) => {
    const { rows } = await review(text, zone);
    expect(rows[0]).toMatchObject({ status: 'ready', timing: { timezone, start_at: madrid('2027-01-11T09:00') }, repeat: { on: 'Every Mon, Wed', count: 25 } });
    expect(rows[0]!.source_zone).toBe(source_zone);
    await save(text, zone);
    expect(days()).toEqual(expect.arrayContaining(['01-11 09:00', '01-25 16:00', '03-29 09:00']));
    expect(new Set(live().map(row => row.event.timezone))).toEqual(new Set([timezone]));
  });
});

it('never keeps one event as both a single and a weekly one', async () => {
  const single = calendarFeed(event('maths', '20270111T090000', '20270111T100000'));
  await save(TERM);
  expect((await review(single)).rows[0]).toMatchObject({ status: 'changed', reason: 'It repeats on your calendar' });
  for (const row of live()) calendar.applyVerifiedDelete(row.source_id);
  await save(single);
  expect((await review(TERM)).rows[0]).toMatchObject({ status: 'changed', reason: 'It is a single event on your calendar' });
  await expect(save(TERM)).rejects.toMatchObject({ code: 'invalid_args' });
  expect(live()).toHaveLength(1);
});

it('writes a whole timetable or nothing', async () => {
  const one = await review(TERM);
  const args = { text: TERM, time_zone: MADRID, revision: one.revision, selected: [0] };
  await calendar.applyVerifiedUpsert({ event: { ...(await firstDate()), summary: 'Added meanwhile' }, description_bytes: 0 });
  await expect(f.handlers['collection.calendar.event.import.apply'](args, f.client)).rejects.toMatchObject({ code: 'resource_changed' });
  expect(saved()).toHaveLength(1);

  // Fifty classes on five days for two years.
  const many = calendarFeed(...Array.from({ length: 50 }, (_, index) =>
    event(`class-${index}`, '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;COUNT=515;BYDAY=MO,TU,WE,TH,FR')));
  await expect(save(many)).rejects.toMatchObject({ code: 'invalid_args', message: expect.stringContaining('more than 5,000 dates') });
  expect(saved()).toHaveLength(1);
});
/** The first date of the class as another import would have saved it. */
const firstDate = async (): Promise<CanonicalEvent> => {
  const other = newCalendarFeedFixture();
  try {
    await other.startLocalCalendar();
    const { revision } = await other.handlers['collection.calendar.event.import.review']({ text: TERM, time_zone: MADRID }, other.client);
    await other.handlers['collection.calendar.event.import.apply']({ text: TERM, time_zone: MADRID, revision, selected: [0] }, other.client);
    return other.stack.listLive().find(({ slug }) => slug === 'local')!.table.listSnapshots({ order_by: 'start_at', direction: 'asc', limit: 1 })[0]!.event;
  } finally { await other.close(); }
};

it('reads a school year with an event for each lesson', async () => {
  const lessons = calendarFeed(...Array.from({ length: 900 }, (_, index) => {
    const day = new Date(Date.UTC(2027, 0, 11 + Math.floor(index / 6))).toISOString().slice(0, 10).replaceAll('-', '');
    return feedEvent(`lesson-${index}`, 'Lesson', `${day}T0${index % 6 + 1}0000Z`, `${day}T0${index % 6 + 1}5000Z`);
  }));
  const { rows, omitted } = await review(lessons);
  expect([rows.length, omitted, rows.filter(row => row.status === 'ready').length]).toEqual([900, 0, 900]);
  expect(await save(lessons)).toMatchObject({ added: 900 });
  expect(calendar.table.eventCount()).toBe(900);
});
