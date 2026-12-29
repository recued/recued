/** D-432 §5 — what a step's line says of another automation, in the owner's words: things and fields as an approval names
 *  them, never an op or an id. It says what happens and, where the recipes do not show it, only that it can.
 *
 *  Spec: D-432 §5. */
import { humanizeAskField } from '@recued/contracts';

import type { AutomationTouches, Conflict } from './compare.js';

/** What the owner calls a thing whose name in a recipe is not it. */
const THING: Readonly<Record<string, string>> = {
  'core.mail': 'email', 'core.mail.draft': 'email draft', 'core.data.calendar': 'calendar event', 'core.contact': 'contact',
  'core.data.form-response': 'form answer', 'core.data.enrichment': 'saved fact', 'core.storage.file': 'file', 'core.reminder': 'reminder',
};
/** Words that only wrap a field, in the calls of many apps. */
const WRAPPER = /^(?:attributes|args|body|content|data|fields|input|patch|properties|query|relationships|value)$/u;
const FIELD: Readonly<Record<string, string>> = {
  assigned_contact_id: 'person it is assigned to', clear_due_at: 'due date', due_at: 'due date', end_at: 'end', flagged: 'flag',
  promised_for_at: 'promised date', read: 'read mark', slot_end_at: 'end', slot_start_at: 'start', start_at: 'start',
};

const spaced = (name: string): string => name.replace(/([a-z\d])([A-Z])/gu, '$1 $2').replace(/[._-]+/gu, ' ').trim().toLowerCase();
const an = (noun: string): string => `${/^(?:[aeio]|u(?!ni|s))/iu.test(noun) ? 'an' : 'a'} ${noun}`;
const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;
const quoted = (name: string): string => `“${name}”`;

/** `core.work-entity.task` → "task", `recued-core/hubspot-catalog.deal` → "deal", `shopify.order.note` → "order note". */
export const thingInWords = (thing: string): string => THING[thing]
  ?? (spaced(thing.slice(thing.lastIndexOf('/') + 1).replace(/^core\.[\w-]+\./u, '').replace(/^[^.]*\./u, '')) || 'record');

/** @param label what its app calls it. */
export const fieldInWords = (field: string, label?: string): string => {
  const inSentence = (words: string): string => /^[A-Z][A-Z]/u.test(words) ? words : `${words.charAt(0).toLowerCase()}${words.slice(1)}`;
  if (label !== undefined) return inSentence(label);
  const parts = field.split('.');
  const name = parts.filter((part) => !WRAPPER.test(part)).at(-1);
  if (name === undefined) return 'content';
  if (Object.hasOwn(FIELD, name)) return FIELD[name]!;
  // "URL" stays; "Deal stage" reads "deal stage" inside a sentence; what names a person or a record is that, not its ID.
  return inSentence(humanizeAskField(name.replace(/([a-z\d])([A-Z])/gu, '$1 $2').toLowerCase()).replace(/(?<=.) IDs?$/u, ''));
};

/** "the status", "the title and the due date", "the title, the due date and 3 more fields". */
const fieldsInWords = ({ fields, labels }: Conflict): string => {
  const names = [...new Set(fields.map((field) => fieldInWords(field, labels?.[field])))].map((name) => `the ${name}`);
  return names.length <= 3 ? listed(names) : listed([...names.slice(0, 2), `${names.length - 2} more fields`]);
};

/** What an event is of, by its pattern: "email" of `data.mail.**.created`. Undefined: said as "event". */
const EVENT: ReadonlyArray<readonly [RegExp, string | undefined]> = [
  [/^data\.mail\./u, 'email'], [/^data\.file\./u, 'file'], [/^data\.calendar\./u, 'calendar event'],
  [/^data\.form_response\./u, 'form answer'], [/^data\.connection\.api\.[^.*]+\.([^.*]+)\./u, undefined],
  [/^data\.work\.([^.*]+)\./u, undefined], [/^data\.mail_fact\.(?:custom_)?([^.*]+)\./u, undefined],
];
const eventInWords = (starts: AutomationTouches['events']): string => {
  const words = new Set(starts.map(({ pattern }) => {
    const [test, noun] = EVENT.find(([each]) => each.test(pattern)) ?? [];
    return test === undefined ? 'event' : noun ?? spaced(test.exec(pattern)![1]!);
  }));
  return words.size === 1 ? [...words][0]! : 'event';
};
const whoStarted = (event: string): string => event === 'email' ? 'the person who wrote this email'
  : event === 'form answer' ? 'the person who filled in this form' : 'the same person';

/** @param starts what starts the automation the line stands on; @param addressOf a mailbox's address. */
export const conflictInWords = (
  conflict: Conflict, others: readonly string[], starts: AutomationTouches['events'], addressOf: (mailbox: string) => string,
): string => {
  const several = others.length > 1;
  const name = others.length <= 4 ? listed(others.map(quoted)) : listed([...others.slice(0, 3).map(quoted), `${others.length - 3} more`]);
  const what = thingInWords(conflict.thing);
  const mailboxes = (conflict.mailboxes ?? []).filter((one) => one !== '*').map(addressOf);
  const emails = conflict.mailboxes?.includes('*') !== false || mailboxes.length === 0 ? 'new emails'
    : `new emails to ${mailboxes.length <= 2 ? listed(mailboxes) : listed([...mailboxes.slice(0, 2), `${mailboxes.length - 2} more mailboxes`])}`;
  switch (conflict.kind) {
    case 'same_field':
      return conflict.same
        ? `${name} also sets ${fieldsInWords(conflict)} of the same ${what}. ${conflict.together
          ? 'Both start at the same time, and the last one to finish decides.' : 'The last one to run decides.'}`
        : `${name} can set ${fieldsInWords(conflict)} of the same ${what} too. The last one to run decides.`;
    case 'same_value':
      return conflict.copies
        ? `${name} is a copy of this automation and keeps its notes in the same place. What one of them has handled, the other can pass over.`
        : `${name} keeps a value under the same name. The last one to run decides what it says.`;
    case 'same_person':
      if (conflict.together) return `${name} also writes to ${whoStarted(eventInWords(starts))}. They can get two messages.`;
      return conflict.step_id === undefined
        ? `${name} looks for ${emails} by itself and answers them too. Whoever wrote can get two answers.`
        : `${name} answers ${emails} too. Whoever wrote can get two answers.`;
    case 'made_twice':
      return `${name} also makes ${an(what)} from the same ${eventInWords(starts)}, with ${fieldsInWords(conflict).replace(/^the /u, 'the same ')}. You can end up with two.`;
    case 'takes_away':
      return `${name} works on the same ${what}, which this step ${conflict.thing === 'core.storage.file' ? 'moves or deletes' : 'deletes'}. If this goes first, ${name} does not find it.`;
    case 'taken_away':
      return `${name} ${conflict.thing === 'core.storage.file' ? 'moves or deletes' : 'deletes'} the same ${what}. If it goes first, this step does not find it.`;
    case 'gives_way':
      return `${name} takes ${emails} first. One it takes does not start this automation. One it leaves, like an email sent automatically, still does.`;
    case 'goes_first':
      return `${name} ${several ? 'start' : 'starts'} on ${emails} too. One this automation takes does not start ${several ? 'them' : 'it'}.`;
    default: { const never: never = conflict.kind; return never; }
  }
};
