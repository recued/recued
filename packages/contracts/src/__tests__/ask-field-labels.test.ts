/** How an approval names a field: in words, with the letters people write as
 *  letters. The card's rows, its "Not set" and "Empty" lists and the terms of
 *  "Allow this session" all name fields this one way. */

import { describe, expect, it } from 'vitest';

import { approvalFieldLabel, askDetailLabel, humanizeAskField, sharedRecordName } from '../ask-detail-label.js';

describe('a field name, as words', () => {
  it('writes an abbreviation as people write it', () => {
    expect(humanizeAskField('reconciliation_id')).toBe('Reconciliation ID');
    expect(humanizeAskField('bcc')).toBe('BCC');
    expect(humanizeAskField('cc')).toBe('CC');
    expect(humanizeAskField('url')).toBe('URL');
    expect(humanizeAskField('contact_ids')).toBe('Contact IDs');
    expect(humanizeAskField('oauth_client_id')).toBe('OAuth client ID');
    expect(humanizeAskField('event.calendar_id')).toBe('Event calendar ID');
  });

  it('leaves every other word as written, a plain word too', () => {
    expect(humanizeAskField('in_reply_to')).toBe('In reply to');
    expect(humanizeAskField('tax_rate')).toBe('Tax rate');
    expect(humanizeAskField('zip')).toBe('Zip');
    // Only a whole word: "idea" and "accent" are not abbreviations.
    expect(humanizeAskField('idea_notes')).toBe('Idea notes');
    expect(humanizeAskField('accent_color')).toBe('Accent color');
  });

  it('drops the metadata prefix, as before', () => {
    expect(humanizeAskField('metadata.source_url')).toBe('Source URL');
  });

  it('an approval names a known input by the owner\'s name for it', () => {
    expect(approvalFieldLabel('sender_mail_instance')).toBe('From');
    expect(approvalFieldLabel('file_id')).toBe('File');
    expect(approvalFieldLabel('bcc')).toBe('BCC');
    // 2026-12-25 — "Derivation", "Expiry policy" and "Linked mail thread ID" stood in the questions about commitments and tasks.
    expect(['derivation', 'expiry_policy', 'linked_mail_thread_id', 'derived_from_meeting_id', 'counterparty_contact_id', 'container_names'].map(approvalFieldLabel))
      .toEqual(['Source', 'After the due day', 'Email conversation', 'Meeting', 'Contact', 'Where it goes']);
    // A declared label stands as written.
    expect(askDetailLabel('E-mail address')).toBe('E-mail address');
  });
});

describe('a record a workflow keeps in the shared store, by a name', () => {
  it('says what keeps it and what it is, and not where it stands', () => {
    expect(sharedRecordName('data.shared.recipe.recued-core_rental-book.state.currency')).toBe('Rental book, currency');
    expect(sharedRecordName('data.shared.recipe.acme_expected-quotation-email.active.sender-ada_example_com.current'))
      .toBe('Expected quotation email, active, sender ada example com, current');
    // The owner's own key, a short-lived one, and a name that stands alone.
    expect(sharedRecordName('data.shared.shopping_list.milk')).toBe('Shopping list, milk');
    expect(sharedRecordName('shared.last-seen')).toBe('Last seen');
    expect(sharedRecordName('data.shared.recipe.recued-core_daily-brief.state')).toBe('Daily brief, state');
  });

  it('cuts a part nobody can read to its start, so two records still read apart; a day or a short number stays', () => {
    const of = (id: string): string | undefined => sharedRecordName(`data.shared.recipe.recued-core_trello-card-closure.active.${id}`);
    expect(of('64f0c1d2e3a4b5c6d7e8f901')).toBe('Trello card closure, active, 64f0c1d2…');
    expect(of('82e274b9-09b4-497b-b528-5d960084ba24')).toBe('Trello card closure, active, 82e274b9…');
    expect(of('2026-12-25')).toBe('Trello card closure, active, 2026-12-25');
    expect(of('INV-41')).toBe('Trello card closure, active, INV-41');
  });

  it('has none for a key of another shape', () => {
    for (const key of ['', 'data.shared.', 'data.contact.ada@example.com', 'currency']) expect(sharedRecordName(key), key).toBeUndefined();
  });
});
