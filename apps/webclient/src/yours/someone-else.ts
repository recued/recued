/** A search beside a form's own list of people, for everybody the list does not hold.
 *
 *  ⛔ WHY (2026-12-25). The lists of Yours are made from the first `CONTACTS_LISTED` contacts. Somebody past them could not
 *  be chosen as a traveller, as the holder of a thing or as the person of an occasion, and nothing said so. */
import type { ContactRecord } from '@recued/contracts';
import { RefPicker } from '@recued/ui-shared';
import { contactRefOption, searchContactReferences } from '../data/contact-reference-picker.js';
import type { DataContactListCaller } from '../data/bootstrap-data-route.js';
import { ensureYoursPickerStyles, keepInlinePickerActionsInPlace } from './asset-picker.js';
import { peopleChoices, type PersonChoice } from './people-choices.js';
import { yoursFieldError } from './yours-field-errors.js';

export const mountSomeoneElse = (parent: HTMLElement, form: HTMLFormElement, options: {
  readonly id: string; readonly label: string; readonly search: DataContactListCaller;
  chosen(person: PersonChoice): void; failed(error: unknown): void;
}): { readonly picker: RefPicker.RefPickerHandle; release(): void } => {
  const doc = parent.ownerDocument;
  ensureYoursPickerStyles(doc);
  const config = { pickerId: options.id, ariaLabel: options.label, placeholder: 'Search contacts by name or email…',
    emptyText: 'No matching contacts.', truncatedText: 'More contacts match. Enter a more specific name or email.' };
  const caption = doc.createElement('label'); caption.textContent = options.label; caption.htmlFor = `${options.id}-input`;
  const host = doc.createElement('div'); parent.append(caption, host);
  host.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(null), config);
  const input = host.querySelector<HTMLInputElement>('[data-ref-picker-input]')!;
  input.id = caption.htmlFor; input.dataset.yoursFocus = options.id;
  const found = new Map<string, PersonChoice>();
  // What was typed stays when the person goes on to "Save", which then refuses it (`unchosen`). Without this it was dropped there.
  const picker = RefPicker.wireRefPicker(host, { config, initialValue: null, explicitChoice: true,
    search: query => searchContactReferences(options.search, query, (contact: ContactRecord) => {
      // Called as the list beside it calls people: one without a name by the whole address.
      const { people, addresses } = peopleChoices([contact]); const person = (people[0] ?? addresses[0])!;
      found.set(person.id, person);
      const { sublabel } = contactRefOption(contact);
      return { id: person.id, label: person.name, ...(sublabel === undefined || sublabel === person.name ? {} : { sublabel }) };
    }),
    onChange: selection => {
      if (selection === null) return;
      picker.setValue(null);
      // Whatever the form had to say about the name before is settled.
      form.dispatchEvent(new Event('input'));
      options.chosen(found.get(selection.id) ?? { id: selection.id, name: selection.label });
    },
  });
  // A name typed and not chosen is nobody yet: saving would leave that person out without a word.
  const unchosen = (event: Event) => {
    if (picker.getQuery().trim() === '') return;
    event.preventDefault(); event.stopImmediatePropagation();
    try { yoursFieldError(input, 'Choose a contact or clear the search.'); } catch (error) { options.failed(error); }
  };
  form.addEventListener('submit', unchosen, true);
  const actions = keepInlinePickerActionsInPlace(form, host);
  return { picker, release: () => { form.removeEventListener('submit', unchosen, true); actions(); } };
};
