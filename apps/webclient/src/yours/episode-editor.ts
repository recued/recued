import type { ContactRecord, EpisodeInput, ProactiveProposal, YoursCommand, YoursCommandResult, YoursEpisodeChanges, YoursEpisodeContext, YoursSnapshot } from '@recued/contracts';
import { RefPicker } from '@recued/ui-shared';
import { contactRefOption, readContactReference, searchContactReferences } from '../data/contact-reference-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { ensureYoursPickerStyles } from './asset-picker.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { episodeDateWords } from './yours-dates.js';
import { yoursFieldError } from './yours-field-errors.js';
import { yoursChoice, yoursInput, yoursNode as node } from './yours-view.js';

export type EpisodeEditor = { type: 'episode'; episode?: EpisodeInput; correction?: ProactiveProposal;
  context?: YoursEpisodeContext; notesOnly?: boolean; draftNote?: string };

const localDateTime = (at: number) => {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const instant = (input: HTMLInputElement, original?: number) => {
  // The control displays minutes. Keep seconds, milliseconds and the original
  // side of a daylight saving transition until this particular value changes.
  if (original !== undefined && input.value === localDateTime(original)) return original;
  const at = Date.parse(input.value);
  if (!Number.isFinite(at) || localDateTime(at) !== input.value) yoursFieldError(input, 'Enter a valid local date and time.');
  return at;
};

export function episodePeople(ids: string[], contacts: ContactRecord[], options: YoursRouteOptions) {
  const names = new Map<string, RefPicker.RefPickerOption>();
  for (const contact of contacts) {
    if (contact.merged_into) continue;
    const label = contactRefOption(contact);
    names.set(contact.contact_id ?? contact.email, label);
    names.set(contact.email, label);
  }
  const label = (id: string) => {
    const contact = names.get(id);
    if (!contact) return `Unavailable contact · ${id.includes('@') ? id : id.slice(-8)}`;
    const same = ids.some(other => id !== other && names.get(other)?.label === contact.label);
    return same ? `${contact.label} · ${contact.sublabel ?? id.slice(-8)}` : contact.label;
  };
  const resolve = (host: HTMLElement, update: () => void) => {
    for (const id of new Set(ids)) {
      if (names.has(id) || !options.getContact) continue;
      void readContactReference(options.getContact, id, () => host.isConnected).then(({ contact }) => {
        if (contact && host.isConnected) { names.set(id, contactRefOption(contact)); update(); }
      }).catch(() => { /* An unavailable reference stays on the record. */ });
    }
  };
  return { names, label, resolve };
}

export const episodeImpact = (parent: HTMLElement, own: EpisodeInput, context: YoursEpisodeContext | undefined, result: YoursSnapshot,
  label: (id: string) => string, editing = false) => {
  const people = own.people.filter(id => result.suppressions.some(row => row.kind === 'person' && row.value === id));
  if (context?.excluded || people.length) {
    const message = people.length ? `${people.map(label).join(', ')} ${people.length === 1 ? 'is' : 'are'} excluded from memory suggestions.` : 'Excluded from memory suggestions.';
    node(parent, 'p', 'yours-episode-excluded', message);
  }
  if (context?.open_offers) {
    const count = context.open_offers;
    node(parent, 'p', 'yours-episode-impact', editing
      ? `Saving withdraws ${count === 1 ? 'the open Last time offer' : `${count} open Last time offers`}. Accepted tasks stay as they are.`
      : `${count} open Last time offer${count === 1 ? '' : 's'}.`);
  }
};

export function mountEpisodeEditor(form: HTMLFormElement, value: EpisodeEditor, result: YoursSnapshot, contacts: ContactRecord[],
  options: YoursRouteOptions, pickers: RefPicker.RefPickerHandle[], changed: () => void, reopen: (next: EpisodeEditor) => void) {
  const own = value.episode;
  const context = value.context ?? (own?.id ? result.episode_context?.[own.id] : undefined);
  const people = [...own?.people ?? []];
  const { label, names, resolve } = episodePeople(people, contacts, options);
  form.dataset.yoursEpisodeEditor = value.notesOnly ? 'note' : own ? 'correction' : 'new';
  form.noValidate = true;
  const main = node(form, 'div', 'yours-episode-compose');
  if (value.notesOnly && own) node(main, 'h3', '', own.title);
  const title = value.notesOnly ? undefined : yoursInput(main, 'What happened', 'title', own?.title ?? '', changed);
  if (title) title.maxLength = 500;
  const note = node(node(main, 'label', '', 'Notes'), 'textarea', '');
  note.name = 'notes'; note.dataset.yoursFocus = 'notes'; note.setAttribute('aria-label', 'Notes');
  note.rows = value.notesOnly ? 6 : 3; note.value = own?.notes ?? '';
  const initialNote = note.value;
  if (value.draftNote !== undefined) { note.value = value.draftNote; changed(); }
  note.addEventListener('input', changed);
  const review = node(main, 'div', 'yours-episode-review');
  const impact = node(review, 'div', 'yours-episode-group');
  if (own) {
    if (value.notesOnly) node(review, 'p', 'yours-muted', 'Only the note will change.');
    if (!('updated_at' in own)) node(review, 'p', 'yours-muted', 'Saving keeps this assembled episode in your history.');
    if (value.correction) node(review, 'p', 'yours-episode-impact', 'Saving also dismisses this proposal as incorrect.');
  }
  const conflict = node(main, 'div', 'yours-episode-conflict');
  conflict.hidden = true;
  const details = node(form, 'div', 'yours-episode-facts');
  if (own && value.notesOnly) {
    node(details, 'h3', '', 'Episode details');
    node(details, 'p', '', episodeDateWords(own.when));
    if (own.where) node(details, 'p', '', own.where.name);
  }
  const participants = node(details, 'div', 'yours-episode-participants');
  node(participants, 'h3', '', 'People');
  const list = node(participants, 'ul', '');
  list.dataset.yoursParticipants = '';
  const effects = node(participants, 'p', 'yours-episode-impact');
  effects.setAttribute('role', 'status');
  const draw = () => {
    if (own) {
      impact.replaceChildren();
      episodeImpact(impact, own, value.correction ? undefined : context, result, label, true);
    }
    list.replaceChildren();
    if (!people.length) node(list, 'li', 'yours-muted', 'No people linked');
    people.forEach((id, index) => {
      const item = node(list, 'li', ''); item.dataset.yoursParticipant = id;
      node(item, 'span', '', label(id));
      if (value.notesOnly) return;
      const remove = node(item, 'button', 'yours-quiet', 'Remove'); remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${label(id)}`);
      remove.addEventListener('click', () => {
        people.splice(index, 1); changed(); draw();
        (list.querySelectorAll('button')[index] ?? list.querySelector('button') ?? search)?.focus();
      });
    });
    const removed = own?.people.filter(id => !people.includes(id)) ?? [];
    effects.textContent = removed.length ? `Saving removes this episode from the history of ${removed.map(label).join(', ')}.${context?.excluded ? ' It may become eligible for suggestions.' : ''}` : '';
  };
  let picker: RefPicker.RefPickerHandle | undefined;
  let search: HTMLInputElement | undefined;
  if (!value.notesOnly) {
    ensureYoursPickerStyles(form.ownerDocument);
    const config = { pickerId: 'episode-person', ariaLabel: 'Add a person', placeholder: 'Search contacts…', emptyText: 'No other contacts found.' };
    const caption = node(participants, 'label', '', config.ariaLabel);
    const host = node(participants, 'div', '');
    host.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(null), config);
    search = host.querySelector<HTMLInputElement>('[data-ref-picker-input]')!;
    search.id = caption.htmlFor = 'episode-person-input'; search.name = 'person'; search.dataset.yoursFocus = 'person';
    // What was typed stays when the person goes on to "Save", so that the check below can refuse it.
    picker = RefPicker.wireRefPicker(host, { config, initialValue: null, explicitChoice: true,
      search: async query => {
        const page = await searchContactReferences(options.searchContacts, query, contact => ({ ...contactRefOption(contact), id: contact.contact_id ?? contact.email }));
        return { ...page, options: page.options.filter(row => !people.includes(row.id)) };
      },
      onChange: person => {
        if (!person || people.includes(person.id)) return;
        names.set(person.id, person); people.push(person.id); changed(); draw(); picker?.setValue(null);
      },
    });
    pickers.push(picker);
  }
  draw(); resolve(form, draw);
  const when = value.notesOnly ? undefined : node(details, 'div', 'yours-episode-times');
  const from = when && yoursInput(when, 'From', 'from', own ? localDateTime(own.when.from) : '', changed, 'datetime-local');
  const to = when && yoursInput(when, 'To', 'to', own ? localDateTime(own.when.to) : '', changed, 'datetime-local');
  const place = !value.notesOnly && yoursInput(details, 'Place', 'place', own?.where?.name ?? '', changed);
  if (place) place.maxLength = 500;
  const sphere = !value.notesOnly && yoursChoice(details, 'Sphere', 'episode-sphere',
    [['', 'Unsorted'], ['personal', 'Personal'], ['professional', 'Work']], own?.sphere ?? '', changed);

  const changes = () => {
    const patch: YoursEpisodeChanges = {};
    if (note.value !== initialNote) patch.notes = note.value;
    if (title && from && to && place && sphere) {
      if (!title.value.trim()) yoursFieldError(title, 'Enter what happened.');
      if (picker?.getQuery().trim() && search) yoursFieldError(search, 'Choose a contact or clear the search.');
      const start = instant(from, own?.when.from), end = instant(to, own?.when.to);
      if (end < start) yoursFieldError(to, 'End time must be on or after the start.');
      if (end > Date.now()) yoursFieldError(to, 'Choose an end time in the past.');
      if (title.value !== own?.title) patch.title = title.value.trim();
      if (start !== own?.when.from) patch.from = start;
      if (end !== own?.when.to) patch.to = end;
      if (place.value !== (own?.where?.name ?? '')) patch.place = place.value.trim() || null;
      if (sphere.value !== (own?.sphere ?? '')) patch.sphere = sphere.value as 'personal' | 'professional' || null;
      if (JSON.stringify(people) !== JSON.stringify(own?.people ?? [])) patch.people = [...people];
    }
    return patch;
  };

  const reviewConflict = async (patch: YoursEpisodeChanges) => {
    if (!own?.id) return;
    conflict.hidden = false; conflict.replaceChildren(); conflict.tabIndex = -1;
    node(conflict, 'h3', '', 'Your draft is still here');
    try {
      const latest = await options.read({ episode_id: own.id, include_derived: true, mark_shown: false });
      const row = [...latest.episodes, ...(latest.derived_episodes ?? [])].find(record => record.id === own.id);
      if (!row) {
        node(conflict, 'p', '', 'The original episode is no longer available. Copy your note before closing this draft.');
      } else {
        node(conflict, 'p', '', ['Current record', row.title, episodeDateWords(row.when), row.where?.name, row.notes].filter(Boolean).join(' · '));
        const canKeep = !value.correction && patch.notes !== undefined && own.notes === row.notes && Object.keys(patch).length === 1;
        if (canKeep) {
          const use = node(conflict, 'button', '', 'Review note with latest details'); use.type = 'button';
          use.addEventListener('click', () => {
            try {
              if (Object.keys(changes()).some(field => field !== 'notes')) {
                use.replaceWith('Your details have changed too. Copy your edits before closing this draft.');
                return;
              }
            } catch { return; } // Validation already points to the field.
            reopen({ type: 'episode', episode: row, context: latest.episode_context?.[own.id!], notesOnly: true, draftNote: note.value });
          });
        } else node(conflict, 'p', '', 'Copy your edits before closing this draft. Reopen the record to review it.');
      }
    } catch { node(conflict, 'p', '', 'The latest record could not be read. Try again when connected.'); }
    conflict.focus();
  };
  let pending: { requestId: string; fields: string } | undefined;
  const verify = async (requestId: string) => {
    try {
      const result = await options.read({ episode_request_id: requestId, limit: 1, mark_shown: false });
      if (result.episode_receipt) return { id: result.episode_receipt.id, message: 'Episode saved. The server confirmed your changes.' };
    } catch { /* Keep the same request identity across a failed read as well. */ }
    return undefined;
  };
  // Validate while inputs are still enabled, so the error can focus its field.
  return () => {
    if (!result.episode_context || (own && (!own.id || !context))) throw new Error('Update your Recued server to save episodes safely.');
    const patch = changes();
    if (own && !Object.keys(patch).length) throw new Error('Make a change before saving, or cancel to return.');
    const fields = JSON.stringify(patch);
    const request_id = pending?.requestId ?? globalThis.crypto.randomUUID();
    const command: YoursCommand = own
      ? { action: 'episode.edit', id: own.id!, expected_revision: context!.revision, changes: patch, request_id,
        ...(value.correction ? { proposal_id: value.correction.id } : {}) }
      : { action: 'episode.save', request_id, episode: { title: patch.title!, when: { from: patch.from!, to: patch.to! },
        people: patch.people ?? [], subjects: [], evidence: [], sensitive: [], basis: 'declared', storage_reason: 'owner_record',
        ...(patch.place ? { where: { key: `label:${patch.place}`, name: patch.place } } : {}),
        ...(patch.sphere ? { sphere: patch.sphere } : {}), ...(patch.notes ? { notes: patch.notes } : {}) } };
    return async (): Promise<YoursCommandResult | undefined> => {
      if (pending && fields !== pending.fields) {
        const done = await verify(request_id);
        if (done) throw new Error('The previous version was saved. Copy your new changes before you reopen that episode.');
        // Retain the key even when the owner edited a failed draft. If the
        // first request arrives late the server only commits one version.
      }
      try { return await options.change(command); }
      catch (error) {
        const { code, kind } = classifyRpcError(error);
        if (code === 'resource_changed') {
          if (!own) throw new Error('A previous version was already saved. Copy your edits before reopening the episode.');
          await reviewConflict(patch);
          throw new Error('Review the latest record. Your draft has not been applied.');
        }
        if (kind === 'error' && code) throw error;
        const earlierVersion = pending && pending.fields !== fields;
        pending = { requestId: request_id, fields };
        const done = await verify(request_id);
        if (done && !earlierVersion) return done;
        if (done) return options.change(command); // Confirm which version won using the server's digest.
        throw new Error('Save not confirmed. Retry this draft to check and save it once.');
      }
    };
  };
}
