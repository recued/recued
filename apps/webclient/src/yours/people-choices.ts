/** The people to choose from, out of the contacts: first those with a name, then the addresses nobody has named.
 *
 *  ⛔ WHY (2026-12-25). A contact that comes from the mail is called by the front of its address until somebody names it, so
 *  "Who is travelling?" offered "bookings" and "robin" beside Robin Reyes. Such a contact shows its whole address, after the
 *  people; it is never left out, as it may be the only entry a person has. One whose address spells a name is called by that
 *  name, and is one of the people. */
import { emailLocalPart, isMentionOnlyEmail, type ContactRecord } from '@recued/contracts';

/** How many contacts the lists of people in Yours are made from. A search finds the others (`someone-else.ts`). */
export const CONTACTS_LISTED = 200;

export interface PersonChoice { readonly id: string; readonly name: string }

export const peopleChoices = (contacts: readonly ContactRecord[]): { readonly people: readonly PersonChoice[]; readonly addresses: readonly PersonChoice[] } => {
  const people: PersonChoice[] = [], addresses: PersonChoice[] = [];
  for (const { contact_id, email, name } of contacts) {
    const id = contact_id ?? email, called = name?.trim() ?? '';
    const address = email && !isMentionOnlyEmail(email) ? email : '';
    if (called !== '' && called !== emailLocalPart(address)) people.push({ id, name: called });
    else addresses.push({ id, name: address || id });
  }
  return { people, addresses };
};

/** Whom a page of Yours names: the people of an occasion or an episode, the holder of a thing, the travellers of a trip.
 *  ⛔ 2026-12-25: with more contacts than the lists are made from, somebody past them was shown by the long code of the
 *  contact ("With 5e1c9a0b-…"), so the page looks up the ones that its own list does not hold. */
export const peopleNamed = (value: unknown, found = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) for (const one of value) peopleNamed(one, found);
  else if (value !== null && typeof value === 'object') for (const [key, one] of Object.entries(value)) {
    if (key === 'holder_contact') { if (typeof one === 'string' && one !== '') found.add(one); }
    else if ((key === 'people' || key === 'travellers') && Array.isArray(one)) for (const id of one) { if (typeof id === 'string' && id !== '') found.add(id); }
    else peopleNamed(one, found);
  }
  return found;
};
