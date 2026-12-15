/** D-410 part 5c, step 4b — the owner's notice period (§7.5): a booking moved or cancelled less than it before the
 *  booking surfaces the case. 24 hours to start with (*recommended*); 12, 24, 48 or 72. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_BOOKING_NOTICE_HOURS, aiAutomationBookingNoticeMs, newBookingCaseLife, parseAiAutomationBookingSetting,
  stepAiAutomationCase, type AiAutomationCaseEvent, type BookingCaseLife,
} from '../index.js';

const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-08T10:00:00Z');
const kept = (hoursAhead: number): BookingCaseLife => ({
  ...newBookingCaseLife(), state: 'booked', quiet_since: T0, booking: { app: 'calcom', id: 'uid-1', start: T0 + hoursAhead * HOUR },
});
const made = (action: 'book' | 'move' | 'cancel'): AiAutomationCaseEvent => ({
  kind: 'booking_made', at: T0, action, ...(action !== 'cancel' ? { booking: { app: 'calcom', id: 'uid-2', start: T0 + 100 * HOUR } } : {}),
});

describe('D-410 part 5c, step 4b — the notice period', () => {
  it('is one of four, 24 to start with; anything else is refused', () => {
    expect(AI_AUTOMATION_BOOKING_NOTICE_HOURS).toEqual([12, 24, 48, 72]);
    expect(parseAiAutomationBookingSetting({ app: 'calcom', event_type: '7', notice_hours: 48 }))
      .toEqual({ booking: { app: 'calcom', event_type: '7', notice_hours: 48 } });
    for (const notice_hours of [0, 36, '24', -12]) {
      expect(parseAiAutomationBookingSetting({ app: 'calcom', event_type: '7', notice_hours }), String(notice_hours))
        .toEqual({ error: 'booking.notice_hours must be one of 12, 24, 48, 72' });
    }
    expect(aiAutomationBookingNoticeMs(undefined)).toBe(24 * HOUR);
    expect(aiAutomationBookingNoticeMs({ notice_hours: 72 })).toBe(72 * HOUR);
  });

  it('a move or cancel less than it before the booking surfaces the case; one before it, or a booking made, does not', () => {
    const step = (life: BookingCaseLife, event: AiAutomationCaseEvent, booking_notice_ms?: number) =>
      stepAiAutomationCase(life, event, booking_notice_ms !== undefined ? { booking_notice_ms } : {});
    expect(step(kept(5), made('cancel'))).toMatchObject({ effects: ['surface'], because: 'its booking was cancelled inside your notice period' });
    expect(step(kept(23), made('move'))).toMatchObject({ effects: ['surface'], because: 'it moved the booking inside your notice period' });
    expect(step(kept(25), made('move'))).toMatchObject({ effects: [], because: 'it moved the booking' });
    expect(step(kept(30), made('cancel'))).toMatchObject({ effects: [], because: 'its booking was cancelled' });
    // The owner's own: 48 hours.
    expect(step(kept(30), made('cancel'), 48 * HOUR)).toMatchObject({ effects: ['surface'] });
    // A booking already past is not inside it; a booking made is no change.
    expect(step(kept(-1), made('cancel'))).toMatchObject({ effects: [] });
    expect(step({ ...newBookingCaseLife(), quiet_since: T0 }, made('book'))).toMatchObject({ effects: [], because: 'it booked the time' });
    // Even beside a booking kept for within the period: a booking made is no change to one.
    expect(step(kept(5), made('book'))).toMatchObject({ effects: [], because: 'it booked the time' });
  });
});
