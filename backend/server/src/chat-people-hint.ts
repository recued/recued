/** Said once beside people a model is given by their contact id: in a `work.read` or `work.search` result that names
 *  a person (`peopleFor`, `work-entity-read-tools.ts`), and in the chat's situation lookup when a row names one of the
 *  owner's contacts (`who.contacts`, `situations/prefetch.ts`). Never otherwise.
 *
 *  ⛔ WHY. Given a picked task's assignee or a note's related contact by id and name, and asked "What is their email
 *  address?", the model read the contact by that id only 7 of 16 times (2026-11-27): it chose `contact.search` by
 *  the name "to retrieve their email address", since `contact.read`'s description names no email, and beside a
 *  second contact of that name it listed both or asked which. The catalog is too tight to say more in the
 *  description (2026-11-20), so the words ride the result that names the person, where they cost nothing else. The
 *  lookup named the person by name alone until 2026-11-27, and the one miss left with these words searched that name. */
export const PEOPLE_HINT = 'To look up a person named here (their email, phone or address), call contact.read with the contact id '
  + 'beside their name as its target_id. A contact.search by the name can find someone else of that name.';
