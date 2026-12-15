import {
  CONTACT_INTERACTION_SUMMARY_LIMIT,
  RpcError,
  isContactInteractionKind,
  type ContactInteractionChange,
} from '@recued/contracts';
import type Database from 'better-sqlite3';
import type { ContactStore } from '../storage/contact-store.js';
import type { ContactInteractionPage, createProactiveHistoryStore } from '../storage/proactive-history-store.js';

export const createContactInteractions = (
  db: Database.Database,
  history: ReturnType<typeof createProactiveHistoryStore>,
  contacts: ContactStore,
  now: () => number,
) => {
  const change: (input: ContactInteractionChange) => { id: string; message: string } = db.transaction((input: ContactInteractionChange) => {
    if (typeof input.episode_id !== 'string' || !/^episode-contact-[0-9a-f-]{36}$/u.test(input.episode_id)
      || typeof input.contact_id !== 'string' || !input.contact_id || input.contact_id.length > 2000) {
      throw new RpcError('bad_request', 'Choose a contact and an interaction.', 400);
    }
    const contact = contacts.getByContactId(input.contact_id);
    if (!contact || contact.merged_into !== undefined) {
      throw new RpcError('conflict', 'This contact changed. Reopen the contact before saving.', 409);
    }
    const id = input.episode_id;
    const previous = history.episode(id);
    if (previous && (!previous.contact_interaction
      || !contacts.resolvedContactIds(input.contact_id).some(person => previous.people.includes(person)))) {
      throw new RpcError('not_found', 'This interaction is unavailable for this contact.', 404);
    }
    const conflict = () => new RpcError('conflict', 'This interaction changed. Refresh activity and reopen it.', 409);
    const at = now();
    if (input.action === 'contact_interaction.remove') {
      if (previous) {
        if (previous.updated_at !== input.expected_updated_at) throw conflict();
        history.deleteEpisode(id, at, false);
      }
      return { id, message: 'Interaction removed.' };
    }

    const { kind, occurred_at, summary: raw } = input.interaction ?? {};
    const summary = typeof raw === 'string' ? raw.trim() : '';
    if (!isContactInteractionKind(kind) || !summary || summary.length > CONTACT_INTERACTION_SUMMARY_LIMIT
      || !Number.isSafeInteger(occurred_at) || Math.abs(occurred_at) > 8.64e15 || occurred_at > at) {
      throw new RpcError('bad_request', 'Choose an interaction type, a time that has passed, and a short summary.', 400);
    }
    // An interrupted reply can be retried with the same ID and fields.
    if (previous?.contact_interaction === kind && previous.when.from === occurred_at && previous.title === summary) {
      return { id, message: 'Interaction saved.' };
    }
    if (previous?.updated_at !== input.expected_updated_at) throw conflict();
    // A retry of a create must stay removed if another session deleted it in the meantime.
    if (!previous && !history.reserveContactInteractionId(id, at)) throw conflict();
    history.saveEpisode({
      subjects: [], evidence: [], sensitive: [], people: [input.contact_id],
      ...previous, id, title: summary,
      when: previous?.when.from === occurred_at ? previous.when : { from: occurred_at, to: occurred_at },
      basis: 'declared', storage_reason: previous ? 'owner_correction' : 'owner_record', contact_interaction: kind,
    }, previous ? Math.max(at, previous.updated_at + 1) : at);
    return { id, message: 'Interaction saved.' };
  });

  return {
    change,
    read(id: string, page: ContactInteractionPage) {
      const contact = contacts.getByAnyEmail(id) ?? contacts.getByContactId(id);
      if (!contact?.contact_id || contact.merged_into !== undefined) return undefined;
      return history.contactInteractions(contacts.resolvedContactIds(contact.contact_id), page);
    },
  };
};
