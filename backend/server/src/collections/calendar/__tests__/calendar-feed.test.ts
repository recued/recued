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
