import { describe, expect, it } from 'vitest';
import { acceptsVisitorRequest, isVisitorRequestNote, visitorRequestTimeZone } from '../index.js';

const BOOKING = 'recued-core/reception-scheduling.scheduling.materialize';
const FORM = 'recued-core/reception-intake.intake.materialize';
const DROP = 'recued-core/reception-drop.drop.materialize';
const APPROVAL = 'recued-core/reception-approval.approval.materialize';

/** 2026-12-26 — what someone sent through one of the owner's links, as the owner reads it before a yes. */
describe('a request sent through one of the owner’s links', () => {
  it('is known by the call that accepts it, and no other call is', () => {
    expect([BOOKING, FORM, DROP, APPROVAL].map(acceptsVisitorRequest)).toEqual([true, true, true, true]);
    expect(['core.work-entity.booking.create', 'reception-scheduling.scheduling.materialize', 'toString', ''].map(acceptsVisitorRequest))
      .toEqual([false, false, false, false]);
  });

  it('folds Recued’s own notes on it, each by its name', () => {
    for (const key of ['id', 'booking_request_id', 'booking_binding', 'reject_if_slot_past', 'top_tier_kind']) expect(isVisitorRequestNote(BOOKING, key), key).toBe(true);
    expect(isVisitorRequestNote(FORM, 'metadata.reception_form_submission_id')).toBe(true);
    expect(isVisitorRequestNote(DROP, 'metadata.reception_drop_blob_id')).toBe(true);
    expect(isVisitorRequestNote(APPROVAL, 'metadata.reception_approval_intent_id')).toBe(true);
  });

  it('⛔ keeps in the open what the visitor asked for, answered or is called', () => {
    for (const key of ['title', 'body', 'start_at', 'duration_minutes', 'timezone', 'notify_visitor']) expect(isVisitorRequestNote(BOOKING, key), key).toBe(false);
    // A form's own question may be called what one of ours is, without our name before it.
    for (const key of ['metadata.id', 'metadata.company', 'metadata.endpoint_id', 'contact_name', 'top_tier_kind', 'start_at']) expect(isVisitorRequestNote(FORM, key), key).toBe(false);
    for (const key of ['file_id', 'metadata.reception_visitor_name', 'metadata.reception_mime_type', 'metadata.reception_size_bytes']) expect(isVisitorRequestNote(DROP, key), key).toBe(false);
    // The same names in any other call are that call's own.
    expect(isVisitorRequestNote('recued-core.hubspot.deal.update', 'id')).toBe(false);
  });

  it('names its time in the zone the visitor picked it in', () => {
    expect(visitorRequestTimeZone(BOOKING, { timezone: 'Europe/Paris' })).toBe('Europe/Paris');
    expect(visitorRequestTimeZone(FORM, { timezone: 'America/New_York' })).toBe('America/New_York');
  });

  it('names none where it has none, where that is no zone, and for any other call', () => {
    expect(visitorRequestTimeZone(BOOKING, {})).toBeUndefined();
    expect(visitorRequestTimeZone(BOOKING, { timezone: 'Central Europe' })).toBeUndefined();
    expect(visitorRequestTimeZone(BOOKING, { timezone: 60 })).toBeUndefined();
    expect(visitorRequestTimeZone('core.collection.calendar.write', { timezone: 'Europe/Paris' })).toBeUndefined();
  });
});
