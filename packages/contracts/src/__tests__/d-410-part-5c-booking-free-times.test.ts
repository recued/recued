/** D-410 part 5c, step 3a — where a booking automation books, and its turn's read of the owner's free times (§7.5, §6):
 *  the owner's setting, the host's copy of it to a turn, the tool a turn is offered, the gate's word on the read, the
 *  day a turn may ask for, each app's read of a day, and what of its answer the turn sees. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_BOOKING_APPS, AI_AUTOMATION_FREE_TIMES_DAYS_AHEAD, AI_AUTOMATION_FREE_TIMES_MAX,
  AI_AUTOMATION_FREE_TIMES_TOOL, AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY, AI_AUTOMATION_FREE_TIMES_WORDS,
  AI_AUTOMATION_ONLY_TOOL_ENTRIES, AI_AUTOMATION_TURN_TOOLS, aiAutomationFreeTimesDay, aiAutomationOnlyToolEntriesFor,
  aiAutomationTurnBookingOf, aiAutomationTurnReachOf, aiAutomationTurnSource, bookingDayFreeStarts, bookingDayFreeTimesArgs,
  bookingLocalDay, decideAiAutomationRead, parseAiAutomationBookingSetting, parseDishAiAutomation,
  type AiAutomationBookingSetting, type DishAiAutomation, type ExecutionSource,
} from '../index.js';

const CALCOM: AiAutomationBookingSetting = { app: 'calcom', event_type: '7' };
const CALENDLY_TYPE = 'https://api.calendly.com/event_types/AAAA-1111';
const BASE: DishAiAutomation = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' };
const turn = (settings: Partial<DishAiAutomation>) => aiAutomationTurnSource({
  dish_id: 'dsh_salon', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal', settings: { ...BASE, ...settings },
});

describe('D-410 part 5c, step 2b — picking per case, a booking case\'s turn books where the automation books', () => {
  /** `null`: it books nowhere. */
  const perCase = (playbook?: 'support' | 'sales' | 'booking', booking: AiAutomationBookingSetting | null = CALCOM) =>
    aiAutomationTurnSource({
      dish_id: 'dsh_salon', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
      settings: { ...BASE, playbook: 'per_case', ...(booking !== null ? { booking } : {}) }, ...(playbook !== undefined ? { playbook } : {}),
    });

  it('a booking case where it books; never a support or sales case, nor one where it books nowhere', () => {
    expect(aiAutomationTurnBookingOf(perCase('booking'))).toEqual(CALCOM);
    expect(aiAutomationOnlyToolEntriesFor(perCase('booking'))).toContain(AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY);
    for (const playbook of ['support', 'sales', undefined] as const) {
      expect(aiAutomationTurnBookingOf(perCase(playbook)), String(playbook)).toBeUndefined();
      expect(aiAutomationOnlyToolEntriesFor(perCase(playbook))).not.toContain(AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY);
    }
    expect(aiAutomationTurnBookingOf(perCase('booking', null))).toBeUndefined();
    // Set to Booking, as before, whatever the case's playbook; set to Support or Sales, a setting kept books nothing.
    expect(aiAutomationTurnBookingOf(turn({ playbook: 'booking', booking: CALCOM }))).toEqual(CALCOM);
    for (const pick of ['support', 'sales'] as const) {
      expect(aiAutomationTurnBookingOf(aiAutomationTurnSource({ dish_id: 'dsh_salon', recipe_id: 'front-desk', case_id: 'case_1',
        incident_rank: 'normal', settings: { ...BASE, playbook: pick, booking: CALCOM }, playbook: 'booking' }))).toBeUndefined();
    }
  });
});

describe('D-410 part 5c, step 3a — where its bookings go', () => {
  it('names the app and what is booked there, as the app writes it', () => {
    expect(parseAiAutomationBookingSetting({ app: 'calcom', event_type: '7' })).toEqual({ booking: CALCOM });
    // Cal.com's and Acuity's types are numbers, which the setting keeps as text.
    expect(parseAiAutomationBookingSetting({ app: 'acuity', event_type: 4410 })).toEqual({ booking: { app: 'acuity', event_type: '4410' } });
    expect(parseAiAutomationBookingSetting({ app: 'calendly', event_type: CALENDLY_TYPE }))
      .toEqual({ booking: { app: 'calendly', event_type: CALENDLY_TYPE } });
    for (const [value, error] of [
      [null, 'booking must be an object'],
      [{ app: 'calcom', event_type: '7', slot: 1 }, 'booking does not take slot'],
      [{ app: 'google', event_type: '7' }, 'booking.app must be one of calcom, acuity, calendly'],
      [{ app: 'calcom', event_type: 'seven' }, 'booking.event_type must be the Cal.com event type\'s number'],
      [{ app: 'calcom', event_type: '07' }, 'booking.event_type must be the Cal.com event type\'s number'],
      [{ app: 'acuity', event_type: '' }, 'booking.event_type must be the Acuity Scheduling appointment type\'s number'],
      [{ app: 'calendly', event_type: 'https://evil.example/event_types/1' }, 'booking.event_type must be the Calendly event type\'s URI'],
      [{ app: 'calendly', event_type: '12' }, 'booking.event_type must be the Calendly event type\'s URI'],
    ] as const) {
      expect(parseAiAutomationBookingSetting(value), JSON.stringify(value)).toEqual({ error });
    }
  });

  it('is kept on the dish, and a bad one refused there in its own words', () => {
    expect(parseDishAiAutomation({ ...BASE, playbook: 'booking', booking: { app: 'calcom', event_type: 7 } }))
      .toMatchObject({ ok: true, value: { playbook: 'booking', booking: CALCOM } });
    expect(parseDishAiAutomation({ ...BASE, booking: { app: 'calcom' } }))
      .toEqual({ ok: false, reason: 'ai_automation.booking.event_type must be the Cal.com event type\'s number' });
  });

  it('is copied to a turn only where the automation is set to Booking; checked again from the source', () => {
    expect(aiAutomationTurnBookingOf(turn({ playbook: 'booking', booking: CALCOM }))).toEqual(CALCOM);
    for (const playbook of [undefined, 'support', 'sales', 'per_case'] as const) {
      expect(aiAutomationTurnBookingOf(turn({ ...(playbook !== undefined ? { playbook } : {}), booking: CALCOM })), playbook).toBeUndefined();
    }
    expect(aiAutomationTurnBookingOf(turn({ playbook: 'booking' }))).toBeUndefined();
    // A source the host did not write as a setting reads as none.
    const forged = turn({ playbook: 'booking', booking: CALCOM }) as unknown as { ai_automation: Record<string, unknown> };
    forged.ai_automation.booking = { app: 'calcom', event_type: '7', read_op: 'x' };
    expect(aiAutomationTurnBookingOf(forged as unknown as ExecutionSource)).toBeUndefined();
    expect(aiAutomationTurnBookingOf(undefined)).toBeUndefined();
  });

  it('a booking turn is offered the free times; no other turn is', () => {
    expect(AI_AUTOMATION_TURN_TOOLS.has(AI_AUTOMATION_FREE_TIMES_TOOL)).toBe(true);
    expect(AI_AUTOMATION_ONLY_TOOL_ENTRIES).toContain(AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY);
    const names = (source: ExecutionSource) => aiAutomationOnlyToolEntriesFor(source).map((entry) => entry.name);
    // Step 3b — and its booking, beside them.
    expect(names(turn({ playbook: 'booking', booking: CALCOM }))).toEqual(['case.reply', AI_AUTOMATION_FREE_TIMES_TOOL, 'case.book']);
    expect(names(turn({ playbook: 'booking' }))).toEqual(['case.reply']);
    expect(names(turn({ playbook: 'support', booking: CALCOM }))).toEqual(['case.reply']);
    expect(AI_AUTOMATION_FREE_TIMES_TOOL_ENTRY).toMatchObject({ classification: 'read', risk_tier: 'read', arg_schema: { required: ['day'] } });
  });
});

describe('D-410 part 5c, step 3a — the gate lets that app\'s free times through, and nothing else of it', () => {
  const read = (operation_id: string, booking?: AiAutomationBookingSetting) =>
    decideAiAutomationRead({ operation_id, reach: {}, sender_passed: true, ...(booking !== undefined ? { booking } : {}) });

  it('the app it books on: its free times; another app\'s, its bookings, or none set: outside the reach', () => {
    expect(read('recued-core/calcom.slot.search', CALCOM)).toEqual({ verdict: 'free_times' });
    expect(read('recued-core/calcom.slot.search')).toEqual({ verdict: 'refused', cause: 'not_in_reach' });
    expect(read('recued-core/calcom.booking.search', CALCOM)).toEqual({ verdict: 'refused', cause: 'not_in_reach' });
    expect(read('recued-core/acuity.availability.time.search', CALCOM)).toEqual({ verdict: 'refused', cause: 'not_in_reach' });
    expect(read('recued-core/acuity.availability.time.search', { app: 'acuity', event_type: '4410' })).toEqual({ verdict: 'free_times' });
    expect(read('recued-core/calendly.event_type.available_times', { app: 'calendly', event_type: CALENDLY_TYPE }))
      .toEqual({ verdict: 'free_times' });
  });

  it('the turn\'s reach carries the setting from its source', () => {
    expect(aiAutomationTurnReachOf(turn({ playbook: 'booking', booking: CALCOM }))).toMatchObject({ reach: {}, booking: CALCOM });
    expect(aiAutomationTurnReachOf(turn({ playbook: 'sales', booking: CALCOM }))).not.toHaveProperty('booking');
  });

  it('each app\'s read is the op its pack ships, by the ids the gate and the chat know it by', () => {
    for (const app of Object.values(AI_AUTOMATION_BOOKING_APPS)) {
      const [publisher, rest] = app.free_times.operation_id.split('/');
      expect(app.free_times.raw_op_id).toBe(`${publisher!}.${rest!}`);
      expect(rest!.startsWith(`${app.catalog_slug}.`)).toBe(true);
    }
  });
});

describe('D-410 part 5c, step 3a — the day a turn reads', () => {
  // Tuesday 8 December 2026, 23:30 UTC: already Wednesday in Auckland, still Tuesday afternoon in Los Angeles.
  const NOW = Date.parse('2026-12-08T23:30:00Z');

  it('is a calendar day from today on in the owner\'s zone, and no further ahead than it reads', () => {
    expect(aiAutomationFreeTimesDay('2026-12-08', { now: NOW, zone: 'America/Los_Angeles' })).toEqual({ day: '2026-12-08' });
    expect(aiAutomationFreeTimesDay('2026-12-08', { now: NOW, zone: 'Pacific/Auckland' })).toEqual({ refusal: AI_AUTOMATION_FREE_TIMES_WORDS.past });
    expect(aiAutomationFreeTimesDay(' 2026-12-09 ', { now: NOW, zone: 'Pacific/Auckland' })).toEqual({ day: '2026-12-09' });
    const last = new Date(Date.parse('2026-12-08T00:00:00Z') + AI_AUTOMATION_FREE_TIMES_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
    const past = new Date(Date.parse(`${last}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(aiAutomationFreeTimesDay(last, { now: NOW, zone: 'America/Los_Angeles' })).toEqual({ day: last });
    expect(aiAutomationFreeTimesDay(past, { now: NOW, zone: 'America/Los_Angeles' })).toEqual({ refusal: AI_AUTOMATION_FREE_TIMES_WORDS.too_far });
    for (const value of ['2026-12-8', '2026-02-30', 'Friday', '', 20261212, undefined]) {
      expect(aiAutomationFreeTimesDay(value, { now: NOW, zone: 'UTC' }), String(value)).toEqual({ refusal: AI_AUTOMATION_FREE_TIMES_WORDS.bad_day });
    }
  });

  it('a day in a zone is the calendar day there; a zone it does not know is UTC', () => {
    expect(bookingLocalDay(NOW, 'Pacific/Auckland')).toBe('2026-12-09');
    expect(bookingLocalDay(NOW, 'America/Los_Angeles')).toBe('2026-12-08');
    expect(bookingLocalDay(NOW, 'Mars/Olympus')).toBe('2026-12-08');
  });
});

describe('D-410 part 5c, step 3a — each app\'s read of a day, and what the turn sees of it', () => {
  const NOW = Date.parse('2026-12-08T10:00:00Z');

  it('reads enough around the day for any zone, from the setting', () => {
    expect(bookingDayFreeTimesArgs({ booking: CALCOM, day: '2026-12-15', now: NOW })).toEqual({
      'query.eventTypeId': 7, 'query.start': '2026-12-14', 'query.end': '2026-12-16', 'query.timeZone': 'UTC',
    });
    expect(bookingDayFreeTimesArgs({ booking: { app: 'acuity', event_type: '4410' }, day: '2026-12-15', now: NOW }))
      .toEqual({ 'query.appointmentTypeID': 4410, 'query.date': '2026-12-15' });
    expect(bookingDayFreeTimesArgs({ booking: { app: 'calendly', event_type: CALENDLY_TYPE }, day: '2026-12-15', now: NOW })).toEqual({
      'query.event_type': CALENDLY_TYPE, 'query.start_time': '2026-12-14T10:00:00.000Z', 'query.end_time': '2026-12-16T14:00:00.000Z',
    });
    // Calendly reads only the future: today's read starts a minute from now.
    expect(bookingDayFreeTimesArgs({ booking: { app: 'calendly', event_type: CALENDLY_TYPE }, day: '2026-12-08', now: NOW }))
      .toMatchObject({ 'query.start_time': '2026-12-08T10:01:00.000Z' });
  });

  it('keeps the starts on the owner\'s day, still to come, each once, the earliest first', () => {
    const slots = { status: 200, headers: {}, result: {
      '2026-12-14': [{ start: '2026-12-14T23:30:00Z' }],
      '2026-12-15': [{ start: '2026-12-15T17:00:00Z' }, { start: '2026-12-15T09:00:00Z' }, { start: '2026-12-15T09:00:00.000Z' }],
      '2026-12-16': [{ start: '2026-12-16T07:30:00Z' }],
    } };
    const at = (iso: string) => Date.parse(iso);
    // In London, the 15th's own.
    expect(bookingDayFreeStarts({ app: 'calcom', day: '2026-12-15', zone: 'Europe/London', now: NOW, returned: slots }))
      .toEqual([at('2026-12-15T09:00:00Z'), at('2026-12-15T17:00:00Z')]);
    // In Auckland (UTC+13), the 15th runs from 11:00 UTC on the 14th: the late one before, not the 17:00.
    expect(bookingDayFreeStarts({ app: 'calcom', day: '2026-12-15', zone: 'Pacific/Auckland', now: NOW, returned: slots }))
      .toEqual([at('2026-12-14T23:30:00Z'), at('2026-12-15T09:00:00Z')]);
    // A start already gone is not free.
    expect(bookingDayFreeStarts({ app: 'calcom', day: '2026-12-15', zone: 'Europe/London', now: at('2026-12-15T12:00:00Z'), returned: slots }))
      .toEqual([at('2026-12-15T17:00:00Z')]);
    expect(bookingDayFreeStarts({ app: 'acuity', day: '2026-12-15', zone: 'America/New_York', now: NOW, returned: { result: [
      { time: '2026-12-15T09:00:00-0500', slotsAvailable: 1 }, { time: '2026-12-15T10:00:00-0500', slotsAvailable: 0 },
    ] } })).toEqual([at('2026-12-15T14:00:00Z')]);
    expect(bookingDayFreeStarts({ app: 'calendly', day: '2026-12-15', zone: 'UTC', now: NOW, returned: { result: [
      { status: 'available', start_time: '2026-12-15T09:00:00Z' }, { status: 'unavailable', start_time: '2026-12-15T10:00:00Z' },
    ] } })).toEqual([at('2026-12-15T09:00:00Z')]);
  });

  it('at most its cap; an answer that lists no free times is unreadable', () => {
    const many = { result: { '2026-12-15': Array.from({ length: 60 }, (_, i) => ({ start: new Date(Date.parse('2026-12-15T00:00:00Z') + i * 600_000).toISOString() })) } };
    expect(bookingDayFreeStarts({ app: 'calcom', day: '2026-12-15', zone: 'UTC', now: NOW, returned: many })).toHaveLength(AI_AUTOMATION_FREE_TIMES_MAX);
    expect(bookingDayFreeStarts({ app: 'calcom', day: '2026-12-15', zone: 'UTC', now: NOW, returned: { result: 'nope' } })).toBeUndefined();
    expect(bookingDayFreeStarts({ app: 'acuity', day: '2026-12-15', zone: 'UTC', now: NOW, returned: { result: {} } })).toBeUndefined();
  });
});
