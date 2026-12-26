/** Yours → the people to choose from: "Who is travelling?" offered "bookings" and "robin", the fronts of two addresses. */
import type { ContactRecord } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { peopleChoices, peopleNamed } from '../yours/people-choices.js';

const contact = (fields: Partial<ContactRecord>): ContactRecord => fields as ContactRecord;

describe('Yours: the people to choose from', () => {
  it('offers people by name, and an address nobody named as the whole address', () => {
    expect(peopleChoices([
      contact({ contact_id: 'c1', email: 'bookings@casalimon.example', name: 'bookings' }),
      contact({ contact_id: 'c2', email: 'robin@home.example', name: 'robin' }),
      contact({ contact_id: 'c3', email: '', name: 'Robin Reyes' }),
      contact({ contact_id: 'c4', email: 'ana.ruiz@client.example', name: ' Ana Ruiz ' }),
      contact({ email: 'mira@work.example' }),
      // Somebody wrote this one: a sender's own "Sam", or a name typed in.
      contact({ contact_id: 'c5', email: 'sam@work.example', name: 'Sam' }),
    ])).toEqual({
      people: [{ id: 'c3', name: 'Robin Reyes' }, { id: 'c4', name: 'Ana Ruiz' }, { id: 'c5', name: 'Sam' }],
      addresses: [{ id: 'c1', name: 'bookings@casalimon.example' }, { id: 'c2', name: 'robin@home.example' }, { id: 'mira@work.example', name: 'mira@work.example' }],
    });
  });

  it('leaves nobody out', () => {
    expect(peopleChoices([contact({ contact_id: 'c1', email: '' })])).toEqual({ people: [], addresses: [{ id: 'c1', name: 'c1' }] });
    expect(peopleChoices([])).toEqual({ people: [], addresses: [] });
  });
});

/** With more than 200 contacts, one past them was shown by the code of the contact: "With 5e1c9a0b-…". */
describe('Yours: the people a page names', () => {
  it('are those of its occasions and episodes, the holder of a thing and the travellers of a trip', () => {
    expect([...peopleNamed({
      occasions: [{ id: 'o1', people: ['c1', 'c2'] }], episodes: [{ id: 'e1', people: ['c3'], title: 'Lunch' }],
      assets: [{ id: 'a1', holder_contact: 'c4', name: 'Passport' }, { id: 'a2', holder_contact: null }, { id: 'a3', holder_contact: '' }],
      proposals: [{ id: 'p1', payload: { trip: { travellers: ['c5', 'c1'] } } }, { id: 'p2', payload: { asset: { holder_contact: 'c6' } } }],
      total: 3, note: 'people',
    })]).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    expect(peopleNamed(undefined).size + peopleNamed({ people: 'c1', travellers: { id: 'c2' } }).size).toBe(0);
  });
});
