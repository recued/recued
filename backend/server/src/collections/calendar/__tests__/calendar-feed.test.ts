import { describe, expect, it, vi } from 'vitest';
import { calendarFeed, changedFeed, feedEvent, initialFeed, newCalendarFeedFixture, FEED_NOW, FEED_URL } from './feed-fixture.js';

describe('published calendar feeds', () => {
  it('previews before enrolling, keeps the private URL out of source settings, and automatically reconciles moves and removals', async () => {
    const f = newCalendarFeedFixture(30);
    try {
      const preview = f.handlers['collection.calendar.feed.preview'];
      const enroll = f.handlers['collection.calendar.feed.enroll'];
      await expect(preview({ url: FEED_URL }, { ...f.client, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
      await expect(preview({ url: 'http://calendar.example.test/feed.ics' }, f.client)).rejects.toMatchObject({ code: 'bad_request' });
      expect(f.calls).toHaveLength(0);
      expect((await preview({ url: FEED_URL }, f.client)).events.map(event => event.summary)).toEqual(['School assembly', 'Team practice']);
      expect(f.stack.instances.list('calendar')).toHaveLength(0);

      const args = { slug: 'school', url: FEED_URL };
      const subscribed = await enroll(args, f.client);
      expect(subscribed.caps).toMatchObject({ create_event: 'no', update_event: 'no', delete_event: 'no', rsvp: 'no' });
      expect(await enroll(args, f.client)).toEqual(subscribed);
      await expect(enroll({ ...args, url: FEED_URL + '-different' }, f.client)).rejects.toMatchObject({ code: 'conflict' });
      expect(f.secrets.get('ics_feed.school.url')).toBe(FEED_URL);
      expect(JSON.stringify(f.stack.instances.get('calendar', 'school'))).not.toContain(FEED_URL);
      const rows = () => f.stack.listLive()[0]!.table.listSnapshots({ limit: 10 });
      const initial = rows().find(row => row.event.ical_uid === 'assembly')!;
      expect(rows()).toHaveLength(2);
      expect((await f.handlers['collection.calendar.event.get']({ slug: 'school', source_id: initial.event.source_id }, f.client)).editable).toBe(false);
      expect((await f.handlers['collection.calendar.event.destinations'](undefined, f.client)).destinations).toEqual([]);

      f.setFeed(changedFeed()); f.advance(60_000);
      await vi.waitFor(() => {
        expect(rows()).toHaveLength(1);
        expect(rows()[0]).toMatchObject({ record_id: initial.record_id, event: {
          summary: 'School assembly moved', start_at: Date.parse('2026-12-02T18:00:00Z'),
        } });
        expect(f.stack.instances.get('calendar', 'school')?.last_synced_at).toBe(FEED_NOW + 60_000);
      });

      f.fail(); f.advance(60_000);
      await vi.waitFor(() => expect(f.stack.instances.get('calendar', 'school')).toMatchObject({
        auth_state: 'degraded', last_synced_at: FEED_NOW + 60_000,
      }));
      expect(rows()[0]?.record_id).toBe(initial.record_id);
      expect(rows()[0]?.event.summary).toBe('School assembly moved');
      await f.handlers['collection.calendar.delete']({ slug: 'school' }, f.client);
      expect(f.secrets.size).toBe(0);
      expect(f.stack.listLive()).toHaveLength(0);
    } finally { await f.close(); }
  });

  it('reconciles a moved and cancelled recurrence by its original slot and refuses incomplete feeds without replacing rows', async () => {
    const f = newCalendarFeedFixture();
    try {
      const base = [...feedEvent('daily', 'Daily check-in', '20261202T140000Z', '20261202T150000Z'), 'RRULE:FREQ=DAILY;COUNT=3'];
      const args = { slug: 'schedule', url: FEED_URL };
      f.setFeed(calendarFeed(base));
      await f.handlers['collection.calendar.feed.enroll'](args, f.client);
      const rows = () => f.stack.listLive()[0]!.table.listSnapshots({ order_by: 'start_at', direction: 'asc', limit: 10 });
      const before = rows();
      f.setFeed(calendarFeed(base,
        [...feedEvent('daily', 'Moved check-in', '20261203T180000Z', '20261203T190000Z'), 'RECURRENCE-ID:20261203T140000Z'],
        ['UID:daily', 'RECURRENCE-ID:20261204T140000Z', 'STATUS:CANCELLED'],
      ));
      f.advance(60_000);
      const refresh = () => f.handlers['collection.calendar.resync']({ slug: 'schedule' }, f.client);
      expect(await refresh()).toMatchObject({ auth_state: 'healthy' });
      expect(rows().map(row => row.record_id)).toEqual(before.slice(0, 2).map(row => row.record_id));
      expect(rows()[1]?.event.summary).toBe('Moved check-in');

      f.setFeed(initialFeed().replace('END:VCALENDAR', ''));
      f.advance(60_000);
      expect(await refresh()).toMatchObject({ auth_state: 'degraded' });
      expect(rows()[1]?.event.summary).toBe('Moved check-in');
      expect(f.stack.instances.get('calendar', 'schedule')?.last_synced_at).toBe(FEED_NOW + 60_000);

      // An explicitly empty, valid calendar is an authoritative deletion.
      f.setFeed(calendarFeed());
      expect(await refresh()).toMatchObject({ auth_state: 'healthy' });
      expect(rows()).toHaveLength(0);
    } finally { await f.close(); }
  });

  // Before 2026-12-23 one such class refused the whole link. Google writes WKST with some rules, Outlook with every one.
  it('reads the repeats Google and Outlook write for a timetable, holidays and a moved class included', async () => {
    const fixture = newCalendarFeedFixture();
    try {
      const weekly = (uid: string, start: string, end: string, ...rest: string[]) =>
        [`UID:${uid}`, `SUMMARY:${uid}`, `DTSTART;TZID=Europe/Madrid:${start}`, `DTEND;TZID=Europe/Madrid:${end}`, ...rest];
      fixture.setFeed(calendarFeed(
        weekly('maths', '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;UNTIL=20270131T225959Z;INTERVAL=1;BYDAY=MO,WE,FR;WKST=MO',
          'EXDATE;TZID=Europe/Madrid:20270120T090000'),
        weekly('maths', '20270125T160000', '20270125T170000', 'RECURRENCE-ID;TZID=Europe/Madrid:20270125T090000'),
        // Every other week from a Wednesday: the first Monday is in the second week on.
        weekly('lab', '20270113T140000', '20270113T160000', 'RRULE:FREQ=WEEKLY;WKST=MO;INTERVAL=2;COUNT=4;BYDAY=MO,WE'),
      ));
      const { events } = await fixture.read('https://calendar.example.test/term.ics', 'Term');
      const at = (uid: string) => events.filter(({ event }) => event.ical_uid === uid)
        .map(({ event }) => new Date(event.start_at).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(5, 16));
      expect(at('maths')).toEqual(['01-11 09:00', '01-13 09:00', '01-15 09:00', '01-18 09:00', '01-22 09:00', '01-25 16:00', '01-27 09:00', '01-29 09:00']);
      expect(at('lab')).toEqual(['01-13 14:00', '01-25 14:00', '01-27 14:00', '02-08 14:00']);
      fixture.setFeed(calendarFeed(weekly('maths', '20270111T090000', '20270111T100000', 'RRULE:FREQ=WEEKLY;WKST=XX;BYDAY=MO')));
      await expect(fixture.read('https://calendar.example.test/term.ics', 'Term')).rejects.toMatchObject({ code: 'invalid_calendar_feed' });
    } finally { await fixture.close(); }
  });

  // One of these refused the whole link until 2026-12-23.
  it('reads the monthly and yearly repeats Google, Outlook and Apple write', async () => {
    const fixture = newCalendarFeedFixture();
    try {
      const meeting = (uid: string, day: string, rule: string) => [`UID:${uid}`, `SUMMARY:${uid}`,
        `DTSTART;TZID=Europe/Madrid:${day}T090000`, `DTEND;TZID=Europe/Madrid:${day}T100000`, `RRULE:${rule}`];
      fixture.setFeed(calendarFeed(
        meeting('first Monday', '20261207', 'FREQ=MONTHLY;WKST=SU;UNTIL=20270405T215959Z;BYDAY=1MO'),
        meeting('first Monday, Exchange', '20261207', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1;COUNT=4'),
        // Outlook's "day 31 of every month".
        meeting('last day', '20261231', 'FREQ=MONTHLY;COUNT=3;BYMONTHDAY=-1'),
        meeting('last weekday', '20261231', 'FREQ=MONTHLY;INTERVAL=2;COUNT=3;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'),
        meeting('the 31st', '20261231', 'FREQ=MONTHLY;COUNT=3'),
        meeting('last Monday in May', '20260525', 'FREQ=YEARLY;BYMONTH=5;BYDAY=-1MO'),
      ));
      const { events } = await fixture.read('https://calendar.example.test/office.ics', 'Office');
      const at = (uid: string) => events.filter(({ event }) => event.ical_uid === uid)
        .map(({ event }) => new Date(event.start_at).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(2, 16));
      expect(at('first Monday')).toEqual(['26-12-07 09:00', '27-01-04 09:00', '27-02-01 09:00', '27-03-01 09:00', '27-04-05 09:00']);
      expect(at('first Monday, Exchange')).toEqual(['26-12-07 09:00', '27-01-04 09:00', '27-02-01 09:00', '27-03-01 09:00']);
      expect(at('last day')).toEqual(['26-12-31 09:00', '27-01-31 09:00', '27-02-28 09:00']);
      expect(at('last weekday')).toEqual(['26-12-31 09:00', '27-02-26 09:00', '27-04-30 09:00']);
      expect(at('the 31st')).toEqual(['26-12-31 09:00', '27-01-31 09:00', '27-03-31 09:00']);
      expect(at('last Monday in May')).toEqual(['27-05-31 09:00']);
      for (const rule of ['FREQ=YEARLY;BYWEEKNO=20', 'FREQ=MONTHLY;BYDAY=6MO', 'FREQ=MONTHLY;BYMONTHDAY=32', 'FREQ=MONTHLY;BYMONTHDAY=1,', 'FREQ=YEARLY;BYMONTH=13',
        'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=WEEKLY;BYMONTHDAY=3', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=0']) {
        fixture.setFeed(calendarFeed(meeting('unreadable', '20261207', rule)));
        await expect(fixture.read('https://calendar.example.test/office.ics', 'Office'), rule).rejects.toMatchObject({ code: 'invalid_calendar_feed' });
      }
    } finally { await fixture.close(); }
  });

  it('keeps the previous snapshot if a row fails to persist during refresh', async () => {
    const f = newCalendarFeedFixture();
    try {
      const slug = 'school';
      await f.handlers['collection.calendar.feed.enroll']({ slug, url: FEED_URL }, f.client);
      const rows = () => f.stack.listLive()[0]!.table.listSnapshots({ limit: 10 });
      const before = rows();
      const tables = f.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[];
      const table = tables.find(({ name }) => /^collection_calendar_[a-f0-9]+$/.test(name))!;
      f.db.exec(`CREATE TRIGGER fail_feed_write BEFORE INSERT ON "${table.name}"
        WHEN NEW.summary = 'Cannot persist' BEGIN SELECT RAISE(ABORT, 'Test storage failure'); END;`);
      f.setFeed(calendarFeed(
        feedEvent('assembly', 'Assembly moved', '20261202T150000Z', '20261202T160000Z'),
        feedEvent('new', 'Cannot persist', '20261202T180000Z', '20261202T190000Z'),
      ));
      f.advance(60_000);
      expect(await f.handlers['collection.calendar.resync']({ slug }, f.client)).toMatchObject({ auth_state: 'degraded' });
      expect(rows()).toEqual(before);
      expect(f.stack.instances.get('calendar', slug)?.last_synced_at).toBe(FEED_NOW);
    } finally { await f.close(); }
  });
});
