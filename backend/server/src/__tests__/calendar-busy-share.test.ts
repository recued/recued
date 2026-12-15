import { randomUUID } from 'node:crypto';
import { DAY_MS, type CalendarBusyShareCreate } from '@recued/contracts';
import { expect, it } from 'vitest';
import { componentsNamed, firstProp, parseIcsDoc } from '../collections/calendar/caldav-ics.js';
import { makeReceptionHandlers } from '../reception-rpc-handler.js';
import { startCalendarBusyShareFixture } from './helpers/calendar-busy-share-fixture.js';

const reading = (body: string) => {
  const calendar = parseIcsDoc(body, true);
  return componentsNamed(calendar, 'VEVENT').map(event => ['DTSTART', 'DTEND', 'SUMMARY', 'TRANSP']
    .map(field => firstProp(calendar, event, field)?.value));
};

it('serves a merged live calendar of busy blocks from exactly the reviewed sources', async () => {
  const f = await startCalendarBusyShareFixture();
  try {
    const { handlers } = makeReceptionHandlers(f.rpcDeps)!;
    const { client } = f;
    await expect(handlers['reception.calendar_busy.state'](undefined, { ...client, instance_id: '' }))
      .rejects.toMatchObject({ code: 'permission_denied' });
    f.add('local', 'clinic', '2026-10-31T21:00:00Z', '2026-10-31T22:00:00Z', { marked_private: true });
    f.add('outlook', 'review', '2026-10-31T21:30:00Z', '2026-10-31T22:30:00Z');
    f.add('local', 'all-day', '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', { is_all_day: true });
    f.add('local', 'free', '2026-11-03T18:00:00Z', '2026-11-03T19:00:00Z', { availability: 'free' });
    f.add('outlook', 'cancelled', '2026-11-03T18:00:00Z', '2026-11-03T19:00:00Z', { status: 'cancelled' });
    f.add('outlook', 'another-calendar', '2026-11-04T18:00:00Z', '2026-11-04T19:00:00Z', { calendar_id: 'unselected' });
    f.add('local', 'outside-window', '2026-11-30T18:00:00Z', '2026-11-30T19:00:00Z');
    const { sources } = await handlers['reception.calendar_busy.state'](undefined, client);
    const selection = { timezone: 'America/Los_Angeles', sources: sources.map(item => item.source) };
    const preview = await handlers['reception.calendar_busy.preview'](selection, client);
    expect(preview.window).toEqual({ start_at: Date.parse('2026-10-31T07:00:00Z'), end_at: Date.parse('2026-11-28T08:00:00Z') });
    expect(preview.intervals).toEqual([
      { start_at: Date.parse('2026-10-31T21:00:00Z'), end_at: Date.parse('2026-10-31T22:30:00Z') },
      { start_at: Date.parse('2026-11-01T07:00:00Z'), end_at: Date.parse('2026-11-02T08:00:00Z') },
    ]);
    const input: CalendarBusyShareCreate = { ...selection, revision: preview.revision, lifetime: 'week', request_id: randomUUID() };
    const issued = await handlers['reception.calendar_busy.create'](input, client);
    const url = issued.share_url;
    expect(await handlers['reception.calendar_busy.create'](input, client)).toEqual(issued);
    await expect(handlers['reception.calendar_busy.create']({ ...input, lifetime: 'month' }, client))
      .rejects.toMatchObject({ code: 'resource_changed' });
    expect((await handlers['reception.calendar_busy.state'](undefined, client)).links).toEqual([issued.link]);
    expect(await handlers['reception.calendar_busy.link']({ link_id: issued.link.link_id }, client)).toEqual(issued);
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/calendar');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const body = await response.text();
    expect(reading(body)).toEqual([
      ['20261031T210000Z', '20261031T223000Z', 'Busy', 'OPAQUE'],
      ['20261101T070000Z', '20261102T080000Z', 'Busy', 'OPAQUE'],
    ]);
    for (const secret of ['clinic', 'Room 97', 'example.test', 'People Ops', 'Private', 'people-private']) {
      expect(body).not.toContain(secret);
    }
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200);
    expect((await fetch(url, { method: 'POST' })).status).toBe(405);
    const token = new URL(url).searchParams.get('t')!;
    expect((await fetch(url.slice(0, -token.length) + 'x'.repeat(43))).status).toBe(404);
    expect((await fetch(url + '&t=' + token)).status).toBe(404);
    expect(JSON.stringify(f.db.prepare('SELECT url_path_redacted FROM public_endpoint_access_log').all())).not.toContain(token);
    expect(JSON.stringify(f.db.prepare('SELECT * FROM reception_calendar_busy_link').all())).not.toContain(token);

    f.add('local', 'clinic', '2026-11-02T21:00:00Z', '2026-11-02T22:00:00Z');
    expect(reading(await (await fetch(url)).text())).toEqual([
      ['20261031T213000Z', '20261031T223000Z', 'Busy', 'OPAQUE'],
      ['20261101T070000Z', '20261102T080000Z', 'Busy', 'OPAQUE'],
      ['20261102T210000Z', '20261102T220000Z', 'Busy', 'OPAQUE'],
    ]);
    f.pause(true);
    expect((await fetch(url)).status).toBe(503);
    f.pause(false);
    await handlers['reception.calendar_busy.revoke']({ link_id: issued.link.link_id }, client);
    expect((await fetch(url)).status).toBe(404);
    expect((await handlers['reception.calendar_busy.state'](undefined, client)).links).toEqual([]);
    expect((await f.auditLog.listActivities(20)).map(row => row.action)).toContain('endpoint.revoked');
  } finally { await f.close(); }
});

it('refuses stale previews and incomplete sources, and ends expired and emergency-revoked links', async () => {
  const f = await startCalendarBusyShareFixture();
  try {
    const { handlers } = makeReceptionHandlers(f.rpcDeps)!;
    const { client } = f;
    const { sources } = await handlers['reception.calendar_busy.state'](undefined, client);
    const selection = { timezone: 'UTC', sources: sources.map(item => item.source) };
    const draft = async (sources = selection.sources): Promise<CalendarBusyShareCreate> => ({
      ...selection, sources, revision: (await handlers['reception.calendar_busy.preview']({ ...selection, sources }, client)).revision,
      request_id: randomUUID(), lifetime: 'day',
    });
    const stale = await draft();
    f.add('local', 'call', '2026-11-02T21:00:00Z', '2026-11-02T22:00:00Z');
    await expect(handlers['reception.calendar_busy.create'](stale, client)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(f.shares.state().links).toHaveLength(0);
    const live = await handlers['reception.calendar_busy.create'](await draft(), client);
    f.coverThrough(f.now() + 10 * DAY_MS);
    const unavailable = await fetch(live.share_url);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain('People Ops');
    await expect(handlers['reception.calendar_busy.preview'](selection, client)).rejects.toMatchObject({ code: 'service_unavailable' });
    f.coverThrough(f.now() + 40 * DAY_MS);
    expect((await fetch(live.share_url)).status).toBe(200);
    f.replaceOutlook();
    expect((await fetch(live.share_url)).status).toBe(503);

    const local = selection.sources.filter(source => source.kind === 'local');
    const shortLink = await handlers['reception.calendar_busy.create'](await draft(local), client);
    f.add('local', 'call', '2026-11-02T21:00:00Z', '2026-11-02T22:00:00Z', { status: 'cancelled' });
    const empty = await fetch(shortLink.share_url);
    expect(empty.status).toBe(200);
    expect(reading(await empty.text())).toEqual([]);
    f.advance(DAY_MS);
    expect((await fetch(shortLink.share_url)).status).toBe(404);
    const other = await handlers['reception.calendar_busy.create'](await draft(local), client);
    expect((await handlers['reception.emergency_disable_all'](undefined, client)).disabled_count).toBe(1);
    expect((await fetch(other.share_url)).status).toBe(404);
  } finally { await f.close(); }
});
