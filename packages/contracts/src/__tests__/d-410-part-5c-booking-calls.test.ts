/** D-410 part 5c, step 3b — Make a booking through the grid (§7.5; the owner's ruling, 2026-12-08: "Through the
 *  grid"): each app's call as Recued writes it from the case, the terms its case completes, what each app's answer
 *  keeps, the floor a same-day change raises, and how a booking case keeps its booking. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_BOOK_TOOL, AI_AUTOMATION_BOOK_TOOL_ENTRY, AI_AUTOMATION_BOOK_WORDS, AI_AUTOMATION_TURN_TOOLS,
  aiAutomationBookingCall, aiAutomationBookingMadeOf, aiAutomationBookingSameDay, aiAutomationBookingTerms,
  aiAutomationOf, aiAutomationOnlyToolEntriesFor, aiAutomationSourceRaisedTo, aiAutomationTurnSource, bookingIsoInZone,
  bookingTimeWords, missingPieces, newBookingCaseLife, opTermsVerdict, parseAiAutomationCaseLife, stepAiAutomationCase,
  type AiAutomationBookingKept, type BookingCaseLife, type DishAiAutomation,
} from '../index.js';

const SENDER = { address: 'ana@shop.example', name: 'Ana María Ortiz' };
const AT = Date.parse('2026-12-15T14:00:00Z');
const LATER = Date.parse('2026-12-16T15:30:00Z');
const ZONE = 'America/New_York';
const CAL = { app: 'calcom', event_type: '7' } as const;
const ACUITY = { app: 'acuity', event_type: '4410' } as const;
const CALENDLY = { app: 'calendly', event_type: 'https://api.calendly.com/event_types/AAAA-1111' } as const;
const keptAt = (app: AiAutomationBookingKept['app'], id: string, start = AT): AiAutomationBookingKept => ({ app, id, start });

describe('D-410 part 5c, step 3b — each app\'s call, from the case', () => {
  it('Cal.com: made for the case\'s sender at the time, in the owner\'s zone; moved and cancelled by the booking it keeps', () => {
    expect(aiAutomationBookingCall({ setting: CAL, action: 'book', start: AT, sender: SENDER, zone: ZONE })).toEqual({
      operation_id: 'recued-core/calcom.booking.create', raw_op_id: 'recued-core.calcom.booking.create', catalog_slug: 'calcom',
      args: { 'body.start': '2026-12-15T14:00:00.000Z', 'body.eventTypeId': 7, 'body.attendee.name': 'Ana María Ortiz',
        'body.attendee.email': 'ana@shop.example', 'body.attendee.timeZone': ZONE },
    });
    const kept = keptAt('calcom', 'uid-1');
    expect(aiAutomationBookingCall({ setting: CAL, action: 'move', start: LATER, sender: SENDER, zone: ZONE, kept })).toMatchObject({
      operation_id: 'recued-core/calcom.booking.reschedule', args: { bookingUid: 'uid-1', 'body.start': '2026-12-16T15:30:00.000Z' },
    });
    expect(aiAutomationBookingCall({ setting: CAL, action: 'cancel', sender: SENDER, zone: ZONE, kept }))
      .toEqual({ operation_id: 'recued-core/calcom.booking.cancel', raw_op_id: 'recued-core.calcom.booking.cancel', catalog_slug: 'calcom', args: { bookingUid: 'uid-1' } });
  });

  it('Acuity: its time in the owner\'s zone with its offset, the name in two parts; a one-word name is both', () => {
    expect(aiAutomationBookingCall({ setting: ACUITY, action: 'book', start: AT, sender: SENDER, zone: ZONE })).toMatchObject({
      operation_id: 'recued-core/acuity.appointment.create',
      args: { 'body.datetime': '2026-12-15T09:00:00-05:00', 'body.appointmentTypeID': 4410, 'body.firstName': 'Ana',
        'body.lastName': 'María Ortiz', 'body.email': 'ana@shop.example', 'body.timezone': ZONE },
    });
    // No name at all: the address's own part, twice.
    expect(aiAutomationBookingCall({ setting: ACUITY, action: 'book', start: AT, sender: { address: 'bo@x.example' }, zone: ZONE }))
      .toMatchObject({ args: { 'body.firstName': 'bo', 'body.lastName': 'bo' } });
    const kept = keptAt('acuity', '9001');
    expect(aiAutomationBookingCall({ setting: ACUITY, action: 'move', start: LATER, sender: SENDER, zone: ZONE, kept }))
      .toMatchObject({ args: { appointment_id: 9001, 'body.datetime': '2026-12-16T10:30:00-05:00', 'body.timezone': ZONE } });
    expect(aiAutomationBookingCall({ setting: ACUITY, action: 'cancel', sender: SENDER, zone: ZONE, kept })).toMatchObject({ args: { appointment_id: 9001 } });
  });

  it('Calendly: made at the time; cancelled by its event; it cannot move one', () => {
    expect(aiAutomationBookingCall({ setting: CALENDLY, action: 'book', start: AT, sender: SENDER, zone: ZONE })).toMatchObject({
      operation_id: 'recued-core/calendly.event.invitee.create',
      args: { 'body.event_type': CALENDLY.event_type, 'body.start_time': '2026-12-15T14:00:00.000Z', 'body.invitee.email': 'ana@shop.example' },
    });
    const kept = keptAt('calendly', 'EV-1');
    expect(aiAutomationBookingCall({ setting: CALENDLY, action: 'cancel', sender: SENDER, zone: ZONE, kept })).toMatchObject({ args: { uuid: 'EV-1' } });
    expect(aiAutomationBookingCall({ setting: CALENDLY, action: 'move', start: LATER, sender: SENDER, zone: ZONE, kept }))
      .toEqual({ refusal: AI_AUTOMATION_BOOK_WORDS.calendly_move });
  });

  it('refuses what the case cannot do: a second booking, a change with none kept or kept at another app, a time missing', () => {
    const kept = keptAt('calcom', 'uid-1');
    expect(aiAutomationBookingCall({ setting: CAL, action: 'book', start: AT, sender: SENDER, zone: ZONE, kept }))
      .toEqual({ refusal: AI_AUTOMATION_BOOK_WORDS.has_booking });
    for (const action of ['move', 'cancel'] as const) {
      expect(aiAutomationBookingCall({ setting: CAL, action, start: LATER, sender: SENDER, zone: ZONE }))
        .toEqual({ refusal: AI_AUTOMATION_BOOK_WORDS.no_booking });
      expect(aiAutomationBookingCall({ setting: ACUITY, action, start: LATER, sender: SENDER, zone: ZONE, kept }))
        .toEqual({ refusal: AI_AUTOMATION_BOOK_WORDS.other_app });
    }
    expect(aiAutomationBookingCall({ setting: CAL, action: 'book', sender: SENDER, zone: ZONE })).toEqual({ refusal: AI_AUTOMATION_BOOK_WORDS.no_start });
    expect(aiAutomationBookingCall({ setting: CAL, action: 'move', sender: SENDER, zone: ZONE, kept })).toEqual({ refusal: AI_AUTOMATION_BOOK_WORDS.no_start });
  });
});

describe('D-410 part 5c, step 3b — the terms its case completes', () => {
  it('a booking made in a case settles its sender\'s request, so its terms are whole; read where its arguments sit', () => {
    const terms = aiAutomationBookingTerms('recued-core/calcom.booking.create', 'call.args.', 'request');
    expect(terms).toEqual([{
      term: 'make_booking',
      counterparty: { kind: 'person', from: [{ arg: 'call.args.body.attendee.email' }] },
      record: { from: [{ arg: 'call.args.body.start' }] },
      undo: { op: 'booking.cancel' },
      settles: { record: 'request', from: { arg: 'request' } },
    }]);
    expect(opTermsVerdict(terms)).toMatchObject({ term: 'make_booking', rank: 4, incomplete: [] });
    // Outside a case it settles nothing, and asks every time.
    expect(opTermsVerdict(aiAutomationBookingTerms('recued-core/calcom.booking.create', '', undefined))?.incomplete)
      .toEqual([{ term: 'make_booking', missing: ['settles'] }]);
  });

  it('a move keeps the booking it settles, read from the app; a cancel has no undo, so it asks every time', () => {
    const move = aiAutomationBookingTerms('recued-core/calcom.booking.reschedule', 'call.args.', undefined);
    expect(move[0]).toMatchObject({
      record: { from: [{ arg: 'call.args.bookingUid' }] },
      settles: { record: 'booking', from: { arg: 'call.args.bookingUid' } },
      prepared_elsewhere: { op: 'booking.read', args: { bookingUid: 'call.args.bookingUid' } },
      counterparty: { kind: 'person', from: [{ read: 'result.attendees.0.email' }] },
    });
    expect(missingPieces(move[0]!)).toEqual([]);
    const cancel = aiAutomationBookingTerms('recued-core/calcom.booking.cancel', 'call.args.', undefined);
    expect(missingPieces(cancel[0]!)).toEqual(['undo']);
    expect(aiAutomationBookingTerms('someone/else.op', '', 'request')).toEqual([]);
  });
});

describe('D-410 part 5c, step 3b — what each app\'s answer keeps', () => {
  const answer = (result: unknown) => ({ status: 200, headers: {}, result });

  it('the booking\'s id and start as the app keeps them; Cal.com\'s move names a new booking; a cancel keeps none', () => {
    expect(aiAutomationBookingMadeOf({ app: 'calcom', action: 'book', returned: answer({ uid: 'uid-1', start: '2026-12-15T14:00:00.000Z' }) }))
      .toEqual({ id: 'uid-1', start: AT });
    expect(aiAutomationBookingMadeOf({ app: 'calcom', action: 'move', returned: answer({ uid: 'uid-2', start: '2026-12-16T15:30:00Z' }) }))
      .toEqual({ id: 'uid-2', start: LATER });
    expect(aiAutomationBookingMadeOf({ app: 'acuity', action: 'book', returned: answer({ id: 9001, datetime: '2026-12-15T09:00:00-0500' }) }))
      .toEqual({ id: '9001', start: AT });
    expect(aiAutomationBookingMadeOf({ app: 'calendly', action: 'book', asked: AT,
      returned: answer({ resource: { event: 'https://api.calendly.com/scheduled_events/EV-1', uri: 'x' } }) })).toEqual({ id: 'EV-1', start: AT });
    expect(aiAutomationBookingMadeOf({ app: 'calcom', action: 'cancel', returned: answer({ uid: 'uid-1', start: '2026-12-15T14:00:00Z' }) })).toBeUndefined();
  });

  it('an answer that does not name the booking keeps nothing', () => {
    for (const result of [{}, { uid: '' }, { uid: 'u', start: '2026-12-15T14:00:00' }, 'ok', null]) {
      expect(aiAutomationBookingMadeOf({ app: 'calcom', action: 'book', returned: answer(result) }), JSON.stringify(result)).toBeUndefined();
    }
    expect(aiAutomationBookingMadeOf({ app: 'calendly', action: 'book', returned: answer({ resource: { event: 'https://evil.example/x' } }), asked: AT }))
      .toBeUndefined();
    expect(aiAutomationBookingMadeOf({ app: 'calendly', action: 'book', returned: answer({ resource: { event: 'https://api.calendly.com/scheduled_events/EV-1' } }) }))
      .toBeUndefined();
  });
});

describe('D-410 part 5c, step 3b — times, the turn\'s tools, and the same-day floor', () => {
  it('writes a time in a zone with its offset, Z for UTC, and as the owner reads it', () => {
    expect(bookingIsoInZone(AT, ZONE)).toBe('2026-12-15T09:00:00-05:00');
    expect(bookingIsoInZone(AT, 'Asia/Kolkata')).toBe('2026-12-15T19:30:00+05:30');
    expect(bookingIsoInZone(AT, 'UTC')).toBe('2026-12-15T14:00:00Z');
    expect(bookingIsoInZone(AT, 'Mars/Olympus')).toBe('2026-12-15T14:00:00Z');
    const words = bookingTimeWords(AT, ZONE);
    expect(words).toContain('15 Dec 2026');
    expect(words).toContain('09:00');
  });

  it('step 3c — its words as measured: a refusal says nothing was booked and offers no change of the sender\'s own booking; a reply waits for its answer', () => {
    // Measured live (internal design notes, 2026-12-08): "move or cancel it instead" had a turn move the
    // sender's own booking to the time of the second one, and a reply written beside the call told the sender it booked.
    expect(AI_AUTOMATION_BOOK_WORDS.has_booking).toMatch(/^Nothing was booked/u);
    expect(AI_AUTOMATION_BOOK_WORDS.has_booking).not.toMatch(/move|cancel/u);
    expect(AI_AUTOMATION_BOOK_TOOL_ENTRY.description).toContain('write your reply to the sender only once it has answered');
    expect(AI_AUTOMATION_BOOK_TOOL_ENTRY.description).toContain('never tell the sender it was');
  });

  it('a booking turn is offered its booking beside its free times', () => {
    const turn = aiAutomationTurnSource({ dish_id: 'd', recipe_id: 'r', case_id: 'c', incident_rank: 'normal',
      settings: { switched_over: true, grid: { preset: 'balanced' }, playbook: 'booking', booking: CAL } as DishAiAutomation });
    expect(aiAutomationOnlyToolEntriesFor(turn).map((entry) => entry.name)).toEqual(['case.reply', 'case.free_times', AI_AUTOMATION_BOOK_TOOL]);
    expect(AI_AUTOMATION_TURN_TOOLS.has(AI_AUTOMATION_BOOK_TOOL)).toBe(true);
    expect(AI_AUTOMATION_BOOK_TOOL_ENTRY).toMatchObject({ classification: 'write', arg_schema: { required: ['action'] } });
  });

  it('raises a source\'s rank to a floor, never lowers it; a booking for today is the same day in the owner\'s zone', () => {
    const turn = aiAutomationTurnSource({ dish_id: 'd', recipe_id: 'r', case_id: 'c', incident_rank: 'normal',
      settings: { switched_over: true, grid: { preset: 'balanced' } } });
    expect(aiAutomationOf(aiAutomationSourceRaisedTo(turn, 'important'))?.incident_rank).toBe('important');
    const critical = aiAutomationSourceRaisedTo(turn, 'critical');
    expect(aiAutomationSourceRaisedTo(critical, 'important')).toBe(critical);
    expect(aiAutomationOf(turn)?.incident_rank).toBe('normal');
    // 14:00 UTC on the 15th: in New York the 15th, in Auckland already the 16th.
    const now = Date.parse('2026-12-15T12:00:00Z');
    expect(aiAutomationBookingSameDay(keptAt('calcom', 'u'), { now, zone: ZONE })).toBe(true);
    expect(aiAutomationBookingSameDay(keptAt('calcom', 'u', LATER), { now, zone: ZONE })).toBe(false);
    expect(aiAutomationBookingSameDay(keptAt('calcom', 'u'), { now: Date.parse('2026-12-14T12:00:00Z'), zone: 'Pacific/Auckland' })).toBe(false);
    // 22:00 in New York on the 15th is 03:00 UTC on the 16th: the same day there at 18:00, another day in UTC.
    const late = keptAt('calcom', 'u', Date.parse('2026-12-16T03:00:00Z'));
    expect(aiAutomationBookingSameDay(late, { now: Date.parse('2026-12-15T23:00:00Z'), zone: ZONE })).toBe(true);
    expect(aiAutomationBookingSameDay(late, { now: Date.parse('2026-12-15T23:00:00Z'), zone: 'UTC' })).toBe(false);
  });
});

describe('D-410 part 5c, step 3b — a booking case keeps its booking', () => {
  const T0 = Date.parse('2026-12-08T10:00:00Z');
  const step = (life: BookingCaseLife, event: Parameters<typeof stepAiAutomationCase>[1]) => stepAiAutomationCase(life, event).life as BookingCaseLife;
  const asking: BookingCaseLife = { ...newBookingCaseLife(), quiet_since: T0 };

  it('booked, then moved, then cancelled, by what the app answered', () => {
    const booked = step(asking, { kind: 'booking_made', at: T0, action: 'book', booking: keptAt('calcom', 'uid-1') });
    expect(booked).toMatchObject({ state: 'booked', booking: keptAt('calcom', 'uid-1') });
    const moved = step(booked, { kind: 'booking_made', at: T0, action: 'move', booking: keptAt('calcom', 'uid-2', LATER) });
    expect(moved).toMatchObject({ state: 'moved', booking: keptAt('calcom', 'uid-2', LATER) });
    const cancelled = step(moved, { kind: 'booking_made', at: T0, action: 'cancel' });
    expect(cancelled.state).toBe('cancelled');
    expect(cancelled).not.toHaveProperty('booking');
    // A booking made whose answer named none keeps nothing.
    expect(step(asking, { kind: 'booking_made', at: T0, action: 'book' })).toEqual(asking);
  });

  it('a call held at its app\'s gate is kept by its run; that run\'s answer moves it, another\'s does not; one ended lets it go', () => {
    const run = { run_id: 'run-1', action: 'book' as const, app: 'calcom' as const, start: AT };
    const held = step(asking, { kind: 'booking_held', at: T0, run });
    expect(held.booking_run).toEqual(run);
    expect(step(held, { kind: 'booking_made', at: T0, action: 'book', run_id: 'run-0', booking: keptAt('calcom', 'x') })).toEqual(held);
    const made = step(held, { kind: 'booking_made', at: T0, action: 'book', run_id: 'run-1', booking: keptAt('calcom', 'uid-1') });
    expect(made).toMatchObject({ state: 'booked', booking: keptAt('calcom', 'uid-1') });
    expect(made).not.toHaveProperty('booking_run');
    expect(step(held, { kind: 'booking_ended', at: T0, run_id: 'run-0' })).toEqual(held);
    expect(step(held, { kind: 'booking_ended', at: T0, run_id: 'run-1' })).toEqual(asking);
  });

  it('handed back, a case keeping a booking is booked again; one that closes past its booking is done', () => {
    const booked = step(asking, { kind: 'booking_made', at: T0, action: 'book', booking: keptAt('calcom', 'uid-1') });
    const escalated = step(booked, { kind: 'no', at: T0, cause: 'denied' });
    expect(escalated.state).toBe('escalated');
    expect(step(escalated, { kind: 'hand_back', at: T0 }).state).toBe('booked');
    const closed = step(booked, { kind: 'timer', at: T0 + 30 * 86_400_000 });
    expect(closed).toMatchObject({ closed: true, state: 'done' });
    // One still asking for a time closes asking.
    expect(step(asking, { kind: 'timer', at: T0 + 30 * 86_400_000 })).toMatchObject({ closed: true, state: 'requested' });
  });

  it('other playbooks keep no booking; a kept booking and its run are read back as kept, a malformed one as none', () => {
    const support = { playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 0 } as const;
    expect(stepAiAutomationCase(support, { kind: 'booking_made', at: T0, action: 'book', booking: keptAt('calcom', 'u') }).life).toEqual(support);
    const kept: BookingCaseLife = { ...asking, state: 'booked', booking: keptAt('acuity', '9001'),
      booking_run: { run_id: 'run-2', action: 'move', app: 'acuity', start: LATER } };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(parseAiAutomationCaseLife({ ...kept, booking: { app: 'zoom', id: 'x', start: AT }, booking_run: { run_id: 'r', action: 'rebook', app: 'acuity' } }))
      .toEqual({ ...asking, state: 'booked' });
  });
});
