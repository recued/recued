/** D-410 slice 12a, step 1 — THE STOP LIST HOLDS (Purpose, §3.2; §15.6).
 *
 *  A message an op declares outreach, one nobody asked for, never goes to anyone on the owner's stop list, whoever sends
 *  it, the owner's own runs included. The gate refuses it before any cell, ask, standing permission or learning, as it
 *  refuses a call that contradicts its record (§3.4, 11), and the fix is where the entry is: the person's contact page,
 *  where only the owner takes one off (§3.4, 12). An AI automation adds a person on its own, when its case reads them
 *  asking to stop. An answer and a notice are not outreach, so the list does not hold them back; the Contacts pause,
 *  which stops every unattended email to an address, is the owner's stronger setting.
 *
 *  ⛔ IT FAILS CLOSED. A gate with no stop list to read, or a call whose recipients cannot be read as addresses, is
 *  refused: a list that could not be read must not pass for an empty one.
 *
 *  ⚠ A message to a list (a campaign's audience) names no person, so the stop list cannot hold it back; the vendor's
 *  own unsubscribes do. Only a person counterparty is checked.
 *
 *  Spec: D-410 §3.2 (Purpose), §15.6, §12 (slice 12a). */

import { canonicalizeEmail, parseAddressListEmails, type ContactStopListEntry } from './contact.js';
import { argAtPath, opTermRefusalOf, valueAtPath, type OpTermRefusal } from './op-term-checks.js';
import type { OpTermDeclaration } from './op-terms.js';

/** The read a stop-list refusal names, as a record's refusal names its pack's read. */
export const STOP_LIST_READ = 'recued/contact.stop_list';

/** The owner's words for a stop-list refusal, each its sentence and its fix. */
export const STOP_LIST_WORDS = {
  unreadable_list: {
    says: 'Recued could not read your stop list, so this message nobody asked for was not sent.',
    fix: 'Try again; it goes once your stop list can be read.',
  },
  unreadable_recipient: {
    says: 'Recued could not read whom this message nobody asked for goes to, so it could not check your stop list.',
    fix: 'Name each person by their email address, then try again.',
  },
  fix: 'Only you can take them off your stop list, on their contact page; then it can go.',
} as const;

/** What a listed person's refusal says: whose word put them on the list. */
export const stopListSays = (email: string, entry: Pick<ContactStopListEntry, 'added_by'>): string =>
  entry.added_by === 'automation'
    ? `${email} asked to stop getting messages they did not ask for, so this one was not sent.`
    : `${email} is on your stop list, so this message nobody asked for was not sent.`;

/** Every address a person counterparty names, each once, in order: from the call's arguments, or from the Prepared
 *  elsewhere read the gate made for it. `undefined` when any of them names someone Recued cannot read as an address,
 *  a read value it was not given included. */
export const outreachRecipientsOf = (declaration: OpTermDeclaration, args: unknown, prepared?: unknown): string[] | undefined => {
  const found: string[] = [];
  let unreadable = false;
  const take = (value: unknown): void => {
    if (value === undefined || value === null || value === '') return;
    if (typeof value === 'string') {
      const emails = parseAddressListEmails(value).map(canonicalizeEmail).filter((email) => email !== '');
      if (emails.length === 0) unreadable = true;
      found.push(...emails);
    } else if (Array.isArray(value)) {
      value.forEach(take);
    } else if (typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const address = record.email ?? record.address;
      if (typeof address === 'string') take(address);
      else unreadable = true;
    } else {
      unreadable = true;
    }
  };
  for (const source of declaration.counterparty?.from ?? []) {
    if ('arg' in source) take(argAtPath(args, source.arg));
    else if (prepared === undefined) unreadable = true;
    else take(valueAtPath(prepared, source.read));
  }
  return unreadable ? undefined : [...new Set(found)];
};

/** The refusal the stop list gives a call, or undefined when it holds nothing back: no term of the op declares
 *  outreach to a person, or none of the people it reaches is on the list. `stopListed` reads one address's entry;
 *  absent, the list cannot be read and outreach is refused. `prepared` is the Prepared elsewhere read the gate made
 *  for a term, when it made one. */
export const stopListRefusalOf = (
  terms: readonly OpTermDeclaration[] | undefined,
  args: unknown,
  stopListed: ((email: string) => ContactStopListEntry | undefined) | undefined,
  prepared?: (declaration: OpTermDeclaration) => unknown,
): OpTermRefusal | undefined => {
  for (const declaration of terms ?? []) {
    if (declaration.purpose?.is !== 'outreach' || declaration.counterparty?.kind !== 'person') continue;
    const contact = (id?: string): OpTermRefusal['record'] =>
      ({ kind: 'contact', ...(id !== undefined ? { id } : {}), read_op: STOP_LIST_READ });
    if (stopListed === undefined) {
      return opTermRefusalOf('stop_list', declaration.term, contact(), STOP_LIST_WORDS.unreadable_list);
    }
    const recipients = outreachRecipientsOf(declaration, args, prepared?.(declaration));
    if (recipients === undefined) {
      return opTermRefusalOf('stop_list', declaration.term, contact(), STOP_LIST_WORDS.unreadable_recipient);
    }
    for (const email of recipients) {
      let entry: ContactStopListEntry | undefined;
      try {
        entry = stopListed(email);
      } catch {
        return opTermRefusalOf('stop_list', declaration.term, contact(email), STOP_LIST_WORDS.unreadable_list);
      }
      if (entry !== undefined) {
        return opTermRefusalOf('stop_list', declaration.term, contact(email),
          { says: stopListSays(email, entry), fix: STOP_LIST_WORDS.fix });
      }
    }
  }
  return undefined;
};
