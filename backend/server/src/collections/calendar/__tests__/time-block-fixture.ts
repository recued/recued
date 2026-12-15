import type { CanonicalEvent, CalendarBookingOverlap, CalendarTimeBlockReviewRequest } from '@recued/contracts';
import { newCalendarFeedFixture } from './feed-fixture.js';

export const APPOINTMENT_START = Date.parse('2026-12-02T23:00:00Z');
export const APPOINTMENT_END = APPOINTMENT_START + 3_600_000;
export const APPOINTMENT_ZONE = 'America/Los_Angeles';
export const appointmentRef = { slug: 'local', source_id: 'appointment-1' };

export const newCalendarTimeBlockFixture = () => {
  const bookings: CalendarBookingOverlap[] = [];
  const f = newCalendarFeedFixture(undefined, { timeBlocks: true,
    readBookingsForCalendar: (start, end, limit) => bookings.filter(item => item.start_at < end && item.end_at > start).slice(0, limit),
  });
  const local = () => f.stack.listLive().find(calendar => calendar.slug === 'local')!;
  const seed = async (source_id: string, patch: Pick<CanonicalEvent, 'summary' | 'start_at' | 'end_at'> & Partial<CanonicalEvent>) => {
    await local().applyVerifiedUpsert({
      event: { source_id, ical_uid: source_id + '@fixture', calendar_id: 'local',
        timezone: APPOINTMENT_ZONE, is_all_day: false, status: 'confirmed',
        created_at: APPOINTMENT_START - 7_200_000, updated_at: APPOINTMENT_START - 7_200_000, ...patch },
      description_bytes: 0,
    });
  };
  const read = (ref = appointmentRef) => f.handlers['collection.calendar.event.get'](ref, f.client);
  const addBlock = async (input: CalendarTimeBlockReviewRequest) => {
    const review = await f.handlers['collection.calendar.event.time_block.review'](input, f.client);
    const { block } = await f.handlers['collection.calendar.event.time_block.save']({ ...input, review_id: review.review_id }, f.client);
    return block;
  };
  const move = async (by: number) => {
    const saved = await read();
    const { start_at, end_at } = saved.event;
    return f.handlers['collection.calendar.event.update']({
      ...appointmentRef, expected_incarnation: saved.incarnation!, expected_version: saved.resource_version,
      patch: { start_at: start_at + by, end_at: end_at + by },
    }, f.client);
  };
  return { ...f, local, seed, read, addBlock, move, bookings,
    async start() {
      await f.startLocalCalendar();
      await seed(appointmentRef.source_id, { summary: 'Dentist appointment', start_at: APPOINTMENT_START, end_at: APPOINTMENT_END });
    },
  };
};
