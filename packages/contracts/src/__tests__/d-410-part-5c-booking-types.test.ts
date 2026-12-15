/** D-410 part 5c, step 4a — what each booking app can book, read for the owner's choice of where an automation books
 *  (§7.5): each app's read, and what of its answer the owner chooses among. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_BOOKING_TYPE_READS, AI_AUTOMATION_BOOKING_TYPES_MAX, AI_AUTOMATION_BOOKING_TYPES_WORDS, aiAutomationBookingTypesOf,
} from '../index.js';

const answer = (result: unknown) => ({ status: 200, headers: {}, result });

describe('D-410 part 5c, step 4a — what a booking app can book', () => {
  it('each app\'s own read; Calendly names its user first', () => {
    expect(AI_AUTOMATION_BOOKING_TYPE_READS).toEqual({
      calcom: { op: 'event_type.search' },
      acuity: { op: 'appointment_type.search' },
      calendly: { op: 'event_type.list', first: { op: 'user.me', takes: 'query.user', from: 'result.resource.uri' } },
    });
  });

  it('keeps each one still offered, by the id the setting keeps and the name the owner reads', () => {
    expect(aiAutomationBookingTypesOf('calcom', answer([
      { id: 7, title: 'Cut and colour', slug: 'cut-colour' }, { id: 8, slug: 'trim' }, { id: 9, title: 'Old', hidden: true },
    ]))).toEqual([{ id: '7', name: 'Cut and colour' }, { id: '8', name: 'trim' }]);
    expect(aiAutomationBookingTypesOf('acuity', answer([
      { id: 4410, name: 'Trim', active: true }, { id: 4411, name: 'Gone', active: false }, { id: 'x', name: 'Not a number' },
    ]))).toEqual([{ id: '4410', name: 'Trim' }]);
    expect(aiAutomationBookingTypesOf('calendly', answer([
      { uri: 'https://api.calendly.com/event_types/AAA-1', name: '30 minutes', active: true },
      { uri: 'https://evil.example/event_types/BBB', name: 'Elsewhere' },
    ]))).toEqual([{ id: 'https://api.calendly.com/event_types/AAA-1', name: '30 minutes' }]);
    // Calendly's list as its collection, when it comes unextracted.
    expect(aiAutomationBookingTypesOf('calendly', answer({ collection: [{ uri: 'https://api.calendly.com/event_types/C', name: 'C' }] })))
      .toEqual([{ id: 'https://api.calendly.com/event_types/C', name: 'C' }]);
  });

  it('at most its cap; an answer that is no list of them is unreadable', () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ id: i + 1, title: `Type ${String(i + 1)}` }));
    expect(aiAutomationBookingTypesOf('calcom', answer(many))).toHaveLength(AI_AUTOMATION_BOOKING_TYPES_MAX);
    expect(aiAutomationBookingTypesOf('calcom', answer({ eventTypeGroups: [] }))).toBeUndefined();
    expect(aiAutomationBookingTypesOf('acuity', answer('no'))).toBeUndefined();
    expect(AI_AUTOMATION_BOOKING_TYPES_WORDS.no_account('Cal.com')).toContain('Connect it in Connections');
  });
});
