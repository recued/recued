// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-part-5c-booking-terms-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import {
  BOOKING_APP_NAMES, RECUED_BOOKING_FREE_TIMES, RECUED_BOOKING_OP_DECLARATIONS, bookingFreeStarts,
  bookingFreeTimePlan, bookingFreeTimeRefusal, bookingInstant, checkCallAgainstRecord, opTermsVerdict,
  operationTermsOf, recuedRecordChecksOf, recuedVendorOpDeclaration, type BookingFreeTimeRead,
  type IngredientManifest, type OperationSpec,
} from '../index.js';

describe('D-410 part 5c — Recued\'s Make a booking, against the ops as they ship', () => {
  it('a booking moved is complete; one made outside a case settles no request, and a cancel cannot be undone, so each asks every time', () => {
    const verdict = (id: string) => opTermsVerdict(RECUED_BOOKING_OP_DECLARATIONS[id]);
    for (const id of ['recued-core/calcom.booking.reschedule', 'recued-core/acuity.appointment.reschedule']) {
      expect(verdict(id), id).toMatchObject({ term: 'make_booking', incomplete: [] });
    }
    for (const id of ['recued-core/calcom.booking.create', 'recued-core/acuity.appointment.create', 'recued-core/calendly.event.invitee.create']) {
      expect(verdict(id), id).toMatchObject({ term: 'make_booking', incomplete: [{ term: 'make_booking', missing: ['settles'] }] });
    }
    for (const id of ['recued-core/calcom.booking.cancel', 'recued-core/acuity.appointment.cancel', 'recued-core/calendly.event.cancel']) {
      expect(verdict(id), id).toMatchObject({ term: 'make_booking', incomplete: [{ term: 'make_booking', missing: ['undo'] }] });
    }
  });

  it('are the op\'s terms as the gate reads them, by its id; a pack\'s own still win', () => {
    const id = 'recued-core/calcom.booking.create';
    expect(recuedVendorOpDeclaration(id)).toBe(RECUED_BOOKING_OP_DECLARATIONS[id]);
    const manifest = (spec: Partial<OperationSpec>) => ({ operations: { 'booking.create': { operation_id: id, ...spec } } }) as unknown as IngredientManifest;
    expect(operationTermsOf(manifest({}), 'booking.create')).toBe(RECUED_BOOKING_OP_DECLARATIONS[id]);
    const own = [{ term: 'create_inside' }] as const;
    expect(operationTermsOf(manifest({ terms: own }), 'booking.create')).toBe(own);
    expect(recuedVendorOpDeclaration('recued-core/calcom.booking.search')).toBeUndefined();
  });
});

describe('D-410 part 5c — the time asked, and each vendor\'s free times', () => {
  const NOW = Date.UTC(2030, 0, 1, 12);
  const AT = Date.UTC(2030, 0, 7, 9);
  const reader = (id: string): BookingFreeTimeRead => RECUED_BOOKING_FREE_TIMES[id]!;

  it('reads a time with its zone, as each vendor writes one; one with none names no instant', () => {
    expect(bookingInstant('2030-01-07T09:00:00Z')).toBe(AT);
    expect(bookingInstant('2030-01-07T09:00:00.000Z')).toBe(AT);
    expect(bookingInstant('2030-01-07T10:00:00+01:00')).toBe(AT);
    expect(bookingInstant('2030-01-07T01:00:00-0800')).toBe(AT);
    expect(bookingInstant('2030-01-07T09:00')).toBeUndefined();
    expect(bookingInstant('2030-01-07T09:00:00')).toBeUndefined();
    expect(bookingInstant('next Tuesday')).toBeUndefined();
    expect(bookingInstant(AT)).toBeUndefined();
  });

  it('asks each vendor for the free times around it, in its own arguments', () => {
    expect(bookingFreeTimePlan({ read: reader('recued-core/calcom.booking.create'), now: NOW, automation: false,
      args: { 'body.start': '2030-01-07T09:00:00Z', 'body.eventTypeId': 7 } })).toEqual({
      at: AT, args: { 'query.eventTypeId': 7, 'query.start': '2030-01-06', 'query.end': '2030-01-08', 'query.timeZone': 'UTC' },
    });
    // A move: what is booked is the booking's, read before the call.
    expect(bookingFreeTimePlan({ read: reader('recued-core/calcom.booking.reschedule'), now: NOW, automation: false,
      args: { bookingUid: 'b1', 'body.start': '2030-01-07T09:00:00Z' }, prepared: { result: { eventTypeId: 9 } } }))
      .toMatchObject({ args: { 'query.eventTypeId': 9 } });
    // Acuity: the day as written, in its own zone; a move leaves its own appointment out of what is taken.
    expect(bookingFreeTimePlan({ read: reader('recued-core/acuity.appointment.reschedule'), now: NOW, automation: false,
      args: { appointment_id: 11, 'body.datetime': '2030-01-07T23:30:00-0800' }, prepared: { result: { appointmentTypeID: 3 } } }))
      .toEqual({ at: Date.UTC(2030, 0, 8, 7, 30), args: { 'query.appointmentTypeID': 3, 'query.date': '2030-01-07', 'query.ignoreAppointmentIDs[]': 11 } });
    // Calendly: the future only, half a day either side.
    expect(bookingFreeTimePlan({ read: reader('recued-core/calendly.event.invitee.create'), now: NOW, automation: false,
      args: { 'body.start_time': '2030-01-07T09:00:00Z', 'body.event_type': 'https://api.calendly.com/event_types/E' } })).toEqual({
      at: AT, args: { 'query.event_type': 'https://api.calendly.com/event_types/E', 'query.start_time': '2030-01-06T21:00:00.000Z', 'query.end_time': '2030-01-07T21:00:00.000Z' },
    });
    expect(bookingFreeTimePlan({ read: reader('recued-core/calendly.event.invitee.create'), now: AT - 3_600_000, automation: false,
      args: { 'body.start_time': '2030-01-07T09:00:00Z', 'body.event_type': 'E' } }))
      .toMatchObject({ args: { 'query.start_time': new Date(AT - 3_600_000 + 60_000).toISOString() } });
  });

  it('refuses before reading a time with no zone, one past, or one whose type it cannot tell', () => {
    const plan = (args: Record<string, unknown>) => bookingFreeTimePlan({ read: reader('recued-core/calcom.booking.create'), now: NOW, automation: false, args });
    expect(plan({ 'body.start': '2030-01-07T09:00:00', 'body.eventTypeId': 7 })).toMatchObject({ refusal: {
      cause: 'not_free', term: 'make_booking', record: { kind: 'booking', read_op: 'slot.search' },
      words: 'That time has no time zone, so Recued cannot check it against the free times at Cal.com.',
      fix: 'Give the time with its zone, such as 2026-12-08T09:00:00Z, then try again.',
    } });
    expect(plan({ 'body.start': '2029-12-31T09:00:00Z', 'body.eventTypeId': 7 })).toMatchObject({ refusal: { words: 'That time has passed.' } });
    expect(plan({ 'body.start': '2030-01-07T09:00:00Z' })).toMatchObject({ refusal: { words: 'Recued cannot tell what is booked at Cal.com, so it cannot read its free times.' } });
  });

  it('Acuity\'s admin books past the free times: the owner\'s own call is not checked, an AI automation\'s is refused', () => {
    const args = { 'body.datetime': '2030-01-07T09:00:00Z', 'body.appointmentTypeID': 3, 'query.admin': true };
    const read = reader('recued-core/acuity.appointment.create');
    expect(bookingFreeTimePlan({ read, args, now: NOW, automation: false })).toEqual({ skip: true });
    expect(bookingFreeTimePlan({ read, args: { ...args, 'query.admin': 'true' }, now: NOW, automation: false })).toEqual({ skip: true });
    expect(bookingFreeTimePlan({ read, args, now: NOW, automation: true })).toMatchObject({ refusal: {
      cause: 'not_free', words: 'An AI automation books only free times, and this call books past those at Acuity Scheduling.',
      fix: 'Book that time yourself in Acuity Scheduling, or let it book one of the free times.',
    } });
    expect('args' in bookingFreeTimePlan({ read, args: { ...args, 'query.admin': false }, now: NOW, automation: true })).toBe(true);
  });

  it('reads each vendor\'s free times as it returns them', () => {
    const wrapped = (result: unknown) => ({ status: 200, headers: {}, result });
    expect(bookingFreeStarts('calcom', wrapped({ '2030-01-07': [{ start: '2030-01-07T09:00:00.000+00:00' }, { start: '2030-01-07T09:30:00.000Z' }] })))
      .toEqual([AT, AT + 1_800_000]);
    expect(bookingFreeStarts('calcom', wrapped({ slots: { '2030-01-07': [{ time: '2030-01-07T09:00:00Z' }] } }))).toEqual([AT]);
    expect(bookingFreeStarts('acuity', wrapped([{ time: '2030-01-07T01:00:00-0800', slotsAvailable: 1 }, { time: '2030-01-07T01:30:00-0800', slotsAvailable: 0 }])))
      .toEqual([AT]);
    expect(bookingFreeStarts('calendly', wrapped([{ status: 'available', start_time: '2030-01-07T09:00:00.000000Z' }, { status: 'unavailable', start_time: '2030-01-07T09:30:00Z' }])))
      .toEqual([AT]);
    // What is not a list of free times.
    expect(bookingFreeStarts('calcom', wrapped([]))).toBeUndefined();
    expect(bookingFreeStarts('calcom', wrapped({ '2030-01-07': 'none' }))).toBeUndefined();
    expect(bookingFreeStarts('acuity', wrapped({ error: 'x' }))).toBeUndefined();
  });

  it('lets a free time through; refuses one not free, none listed, or free times it could not read', () => {
    const read = reader('recued-core/calcom.booking.create');
    const listed = (starts: string[]) => ({ found: true as const, record: { result: { '2030-01-07': starts.map((start) => ({ start })) } } });
    expect(bookingFreeTimeRefusal({ read, at: AT, listed: listed(['2030-01-07T09:00:00Z']) })).toBeUndefined();
    expect(bookingFreeTimeRefusal({ read, at: AT, listed: listed(['2030-01-07T09:30:00Z']) })).toEqual({
      cause: 'not_free', term: 'make_booking', record: { kind: 'booking', read_op: 'slot.search' },
      words: 'That time is not one of the free times at Cal.com.', fix: 'Choose one of its free times, then try again.',
    });
    expect(bookingFreeTimeRefusal({ read, at: AT, listed: { found: false } })).toMatchObject({ words: 'That time is not one of the free times at Cal.com.' });
    expect(bookingFreeTimeRefusal({ read, at: AT, listed: { unreadable: 'the shop is down' } })).toMatchObject({
      words: 'Recued could not read the free times at Cal.com, so it cannot check that time.', fix: 'Make Cal.com readable to Recued, then try again.',
    });
    expect(BOOKING_APP_NAMES).toEqual({ calcom: 'Cal.com', acuity: 'Acuity Scheduling', calendly: 'Calendly' });
  });
});

describe('D-410 part 5c — a booking moved or cancelled in a case is the case\'s sender\'s', () => {
  const MOVE = RECUED_BOOKING_OP_DECLARATIONS['recued-core/calcom.booking.reschedule']![0]!;
  const booking = (over: Record<string, unknown> = {}) => ({ status: 'accepted', eventTypeId: 7, attendees: [{ email: 'Ana@Shop.example' }], ...over });
  const check = (record: Record<string, unknown>, caseCounterparty?: string) => checkCallAgainstRecord({
    declaration: MOVE, args: { bookingUid: 'b1', 'body.start': '2030-01-07T09:00:00Z' },
    settled: { found: true, record: { result: record } }, prepared: { result: record },
    ...(caseCounterparty !== undefined ? { caseCounterparty } : {}),
  });

  it('refuses a booking that is someone else\'s, its person read from it; the sender\'s own goes on', () => {
    expect(check(booking(), 'ana@shop.example')).toBeUndefined();
    expect(check(booking(), 'bo@shop.example')).toMatchObject({
      cause: 'not_the_cases', term: 'make_booking', record: { kind: 'booking', id: 'b1', read_op: 'booking.read' },
      words: 'The booking is not the sender\'s.',
    });
    // Outside a case, nobody's booking is anybody else's.
    expect(check(booking())).toBeUndefined();
    expect(recuedRecordChecksOf(MOVE)).toEqual(['conditions', 'case']);
  });

  it('a person the call names itself, with nothing read to compare, is not refused for a case', () => {
    const named = { term: 'make_booking', counterparty: { kind: 'person', from: [{ arg: 'email' }] }, record: { from: [{ arg: 'id' }] },
      settles: { record: 'booking', from: { arg: 'id' }, read: { op: 'booking.read', args: { id: 'id' }, record_at: 'result' } } } as const;
    expect(checkCallAgainstRecord({ declaration: named, args: { id: 'b1', email: 'bo@shop.example' },
      settled: { found: true, record: { result: { status: 'accepted' } } }, caseCounterparty: 'ana@shop.example' })).toBeUndefined();
  });

  it('refuses one cancelled already, or turned down, whoever it is for', () => {
    expect(check(booking({ status: 'cancelled' }), 'ana@shop.example')).toMatchObject({
      cause: 'condition', words: 'The booking cannot be moved or cancelled: it is cancelled already, or was turned down.',
      fix: 'Look at the booking at Cal.com.',
    });
    expect(check(booking({ status: 'pending' }), 'ana@shop.example')).toBeUndefined();
  });
});
