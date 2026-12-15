import type { CalendarLinkedTimeReviewRequest, CalendarTimeBlockReviewRequest } from '@recued/contracts';
import { expect, it } from 'vitest';
import { FEED_URL, changedFeed } from './feed-fixture.js';
import { APPOINTMENT_END, APPOINTMENT_START, APPOINTMENT_ZONE, newCalendarTimeBlockFixture } from './time-block-fixture.js';

const MINUTE = 60_000;

it('creates busy blocks on either side and reviews a reschedule of the same block', async () => {
  const f = newCalendarTimeBlockFixture();
  try {
    await f.start();
    await f.seed('existing', { summary: 'Team handover', start_at: APPOINTMENT_START - 40 * MINUTE, end_at: APPOINTMENT_START - 25 * MINUTE });
    const { appointment } = (await f.read()).time_blocks!;
    const before: CalendarTimeBlockReviewRequest = { appointment, side: 'before', minutes: 30 };
    const review = await f.handlers['collection.calendar.event.time_block.review'](before, f.client);
    expect(review).toMatchObject({ proposed: { start_at: APPOINTMENT_START - 30 * MINUTE, end_at: APPOINTMENT_START, timezone: APPOINTMENT_ZONE },
      conflicts: { events: [{ summary: 'Team handover' }] }, unchanged: false });
    expect(f.local().table.eventCount()).toBe(2);
    const save = f.handlers['collection.calendar.event.time_block.save'];
    const request = { ...before, review_id: review.review_id };
    const result = await save(request, f.client);
    expect(await save(request, f.client)).toEqual(result);
    expect(f.local().table.eventCount()).toBe(3);
    const saved = f.local().table.get(result.block.source_id)?.event;
    expect(saved).toMatchObject({ ...review.proposed, availability: 'busy' });
    expect(saved?.attendees).toBeUndefined();
    expect(await f.read(result.block)).toMatchObject({ time_block_appointment: { appointment, available: true } });

    const after: CalendarTimeBlockReviewRequest = { appointment, side: 'after', minutes: 15 };
    const afterReview = await f.handlers['collection.calendar.event.time_block.review'](after, f.client);
    expect(afterReview.proposed).toEqual({ start_at: APPOINTMENT_END, end_at: APPOINTMENT_END + 15 * MINUTE, timezone: APPOINTMENT_ZONE });
    const afterBlock = await save({ ...after, review_id: afterReview.review_id }, f.client);
    const moved = await f.move(120 * MINUTE);
    expect(moved.time_blocks?.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ side: 'before', needs_review: true, address: result.block }),
      expect.objectContaining({ side: 'after', needs_review: true, address: afterBlock.block }),
    ]));
    const comparison = await f.handlers['collection.calendar.event.time_block.review'](before, f.client);
    expect(comparison.saved).toEqual(review.proposed);
    expect(comparison.proposed).toEqual({ start_at: APPOINTMENT_START + 90 * MINUTE,
      end_at: APPOINTMENT_START + 120 * MINUTE, timezone: APPOINTMENT_ZONE });
    const updated = await save({ ...before, review_id: comparison.review_id }, f.client);
    expect(updated.block).toEqual(result.block);
    expect(f.local().table.eventCount()).toBe(4);
    const availability = await f.handlers['collection.calendar.event.availability']({ ...comparison.proposed, is_all_day: false }, f.client);
    expect(availability.busy).toEqual([{ start_at: comparison.proposed.start_at, end_at: comparison.proposed.end_at }]);
    expect((await f.read()).time_blocks?.blocks.find(block => block.side === 'before')?.needs_review).toBe(false);
  } finally { await f.close(); }
});

it('guards a read-only appointment against stale reviews and rolls back the local event when linking fails', async () => {
  const f = newCalendarTimeBlockFixture();
  try {
    await f.start();
    await f.handlers['collection.calendar.feed.enroll']({ slug: 'school', url: FEED_URL }, f.client);
    const school = f.stack.listLive().find(calendar => calendar.slug === 'school')!;
    const assembly = school.table.listSnapshots({ limit: 10 }).find(row => row.event.ical_uid === 'assembly')!;
    const ref = { slug: school.slug, source_id: assembly.source_id };
    const snapshot = await f.read(ref);
    expect(snapshot.editable).toBe(false);
    const { appointment } = snapshot.time_blocks!;
    const input: CalendarTimeBlockReviewRequest = { appointment, side: 'before', minutes: 30 };
    const review = () => f.handlers['collection.calendar.event.time_block.review'](input, f.client);
    const save = (review_id: string) => f.handlers['collection.calendar.event.time_block.save']({ ...input, review_id }, f.client);
    await expect(f.handlers['collection.calendar.event.time_block.review'](input, { ...f.client, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    const first = await review();
    await f.seed('new-conflict', { summary: 'A new conflict', start_at: assembly.event.start_at - 20 * MINUTE, end_at: assembly.event.start_at - 10 * MINUTE });
    await expect(save(first.review_id)).rejects.toMatchObject({ code: 'resource_changed' });
    const withConflict = await review();
    f.setFeed(changedFeed());
    await f.handlers['collection.calendar.resync']({ slug: 'school' }, f.client);
    const providerCalls = f.calls.length;
    await expect(save(withConflict.review_id)).rejects.toMatchObject({ code: 'resource_changed' });
    const moved = await review();
    f.db.exec(`CREATE TRIGGER stop_buffer_link BEFORE INSERT ON calendar_event_time_blocks
      BEGIN SELECT RAISE(ABORT, 'time block link failed'); END`);
    await expect(save(moved.review_id)).rejects.toThrow('time block link failed');
    expect(f.local().table.eventCount()).toBe(2);
    expect((await f.read(ref)).time_blocks?.blocks).toEqual([]);
    f.db.exec('DROP TRIGGER stop_buffer_link');
    expect(await save(moved.review_id)).toMatchObject({ review_id: moved.review_id, block: { slug: 'local' } });
    expect(f.local().table.eventCount()).toBe(3);
    expect(f.calls).toHaveLength(providerCalls);
  } finally { await f.close(); }
});

it('checks and moves linked time atomically as a group, with a receipt scoped to the selected blocks', async () => {
  const f = newCalendarTimeBlockFixture();
  try {
    await f.start();
    const { appointment } = (await f.read()).time_blocks!;
    const before = await f.addBlock({ appointment, side: 'before', minutes: 30 });
    const after = await f.addBlock({ appointment, side: 'after', minutes: 15 });
    const windows = () => [before, after].map(ref => f.local().table.get(ref.source_id)?.event.start_at);
    const original = windows();
    const list = f.handlers['collection.calendar.event.linked_time.list'];
    const review = f.handlers['collection.calendar.event.linked_time.review'];
    const move = f.handlers['collection.calendar.event.linked_time.move'];
    expect(await list({}, f.client)).toEqual({ appointments: [] });
    await expect(list({}, { ...f.client, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
    await f.move(75 * MINUTE);
    expect(await list({}, f.client)).toMatchObject({ appointments: [{ appointment, summary: 'Dentist appointment',
      blocks: [{ side: 'before', minutes: 30 }, { side: 'after', minutes: 15 }],
    }] });

    await f.seed('handover', { summary: 'Team handover', start_at: APPOINTMENT_START + 55 * MINUTE, end_at: APPOINTMENT_START + 60 * MINUTE });
    const selection: CalendarLinkedTimeReviewRequest = { appointment, sides: ['before', 'after'] };
    const first = await review(selection, f.client);
    expect(first.blocks[0]!.conflicts.events.map(event => event.summary)).toEqual(['Team handover']);
    const one = await review({ appointment, sides: ['before'] }, f.client);
    expect(one.blocks[0]!.conflicts.events.map(event => event.summary)).toContain('Time after Dentist appointment');

    f.bookings.push({ id: 'booking-1', title: 'Consultation', start_at: APPOINTMENT_END + 80 * MINUTE, end_at: APPOINTMENT_END + 90 * MINUTE });
    await expect(move({ ...selection, review_id: first.review_id }, f.client)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(windows()).toEqual(original);
    const latest = await review(selection, f.client);
    expect(latest.blocks[1]!.conflicts.bookings).toMatchObject({ status: 'checked', overlaps: [{ title: 'Consultation' }] });
    const request = { ...selection, review_id: latest.review_id };
    f.db.exec(`CREATE TRIGGER stop_second_block BEFORE UPDATE ON calendar_event_time_blocks WHEN OLD.side = 'after'
      BEGIN SELECT RAISE(ABORT, 'second block link failed'); END`);
    await expect(move(request, f.client)).rejects.toThrow('second block link failed');
    expect(windows()).toEqual(original);
    f.db.exec('DROP TRIGGER stop_second_block');
    const changed = await move(request, f.client);
    expect(changed.blocks).toEqual([before, after]);
    expect(windows()).toEqual(latest.blocks.map(block => block.proposed.start_at));
    expect(await move(request, f.client)).toEqual(changed);
    await expect(move({ ...request, sides: ['before'] }, f.client)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(await list({}, f.client)).toEqual({ appointments: [] });
    expect((await f.read()).event.start_at).toBe(APPOINTMENT_START + 75 * MINUTE);
  } finally { await f.close(); }
});
