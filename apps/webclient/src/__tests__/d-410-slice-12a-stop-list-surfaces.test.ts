/** D-410 slice 12a, step 1 — the stop list where the owner meets it (Purpose, §3.2): a message it held back names the
 *  person and links to their contact, and the contact's page shows each address's place on the list, why, and the
 *  owner's way on and off it. */
import { describe, expect, it } from 'vitest';
import { STOP_LIST_READ, STOP_LIST_WORDS, opTermRefusalOf, stopListSays } from '@recued/contracts';

import { CONTACT_STOP_LIST_WORDS, contactStopListNote, renderContactValueActions } from '../data/contact-quick-actions.js';
import { serializeShellRoute } from '../shell/route.js';
import { recordNeedStep } from '../shell/run-needs-offer.js';

const ANA = 'ana@example.test';
const value = { key: 'email', kind: 'email' as const, value: 'Ana@Example.test' };
const ACTION = 'data-recued-data-action';

describe('D-410 slice 12a — a message the stop list held back', () => {
  it('says who and why, and links to their contact, where only the owner takes them off', () => {
    const refusal = opTermRefusalOf('stop_list', 'send', { kind: 'contact', id: ANA, read_op: STOP_LIST_READ },
      { says: stopListSays(ANA, { added_by: 'automation' }), fix: STOP_LIST_WORDS.fix });
    expect(recordNeedStep({ refusal })).toEqual({
      lead: `${stopListSays(ANA, { added_by: 'automation' })} ${STOP_LIST_WORDS.fix}`,
      link: { text: 'Open the contact', href: serializeShellRoute('data', 'contact', ANA) },
    });
    // A list that could not be read names nobody: the words, and no contact to open.
    const unread = opTermRefusalOf('stop_list', 'send', { kind: 'contact', read_op: STOP_LIST_READ }, STOP_LIST_WORDS.unreadable_list);
    expect(recordNeedStep({ refusal: unread }).link).toBeNull();
  });
});

describe('D-410 slice 12a — each address on a contact\'s page, and its place on the stop list', () => {
  it('on the list: why, in the message that asked, and the owner\'s way off it', () => {
    const html = renderContactValueActions(value, { stopList: { addresses: [{ email: ANA, revision: 1,
      entry: { added_at: 1, added_by: 'automation', dish_id: 'dsh_1', message: { record_id: 'mail-9', subject: 'Re: your quote' } } }] } }, ACTION);
    expect(html).toContain(`${ACTION}="change-contact-stop-list"`);
    expect(html).toContain(`aria-label="${CONTACT_STOP_LIST_WORDS.take_off_label(value.value)}"`);
    expect(html).toContain(`>${CONTACT_STOP_LIST_WORDS.take_off}</button>`);
    expect(html).toContain('On your stop list: they asked not to get messages nobody asked for, in “Re: your quote”.');
  });

  it('put there by the owner, it says so; off the list, the owner can put it there; saving, it waits', () => {
    expect(contactStopListNote({ added_at: 1, added_by: 'owner' })).toBe('On your stop list: no message nobody asked for goes to them.');
    expect(contactStopListNote({ added_at: 1, added_by: 'automation', dish_id: 'dsh_1' }))
      .toBe('On your stop list: they asked not to get messages nobody asked for.');
    const off = renderContactValueActions(value, { stopList: { addresses: [{ email: ANA, revision: 2 }] } }, ACTION);
    expect(off).toContain(`aria-label="${CONTACT_STOP_LIST_WORDS.add_label(value.value)}"`);
    expect(off).toContain(`>${CONTACT_STOP_LIST_WORDS.add}</button>`);
    expect(off).not.toContain('On your stop list');
    const saving = renderContactValueActions(value, { stopList: { addresses: [{ email: ANA, revision: 2 }], pending: ANA } }, ACTION);
    expect(saving).toContain('aria-busy="true"');
    expect(saving).toContain('>Saving…</button>');
    const refused = renderContactValueActions(value, { stopList: { addresses: [{ email: ANA, revision: 2 }],
      feedback: { email: ANA, text: 'The stop list changed for this address.' } } }, ACTION);
    expect(refused).toContain('role="alert">The stop list changed for this address.</span>');
  });

  it('an address the server sent no place for, or a phone number, has no stop-list control', () => {
    expect(renderContactValueActions(value, { stopList: { addresses: [] } }, ACTION)).not.toContain('change-contact-stop-list');
    expect(renderContactValueActions({ key: 'phone', kind: 'phone', value: '+15550100' },
      { stopList: { addresses: [{ email: ANA, revision: 0 }] } }, ACTION)).not.toContain('change-contact-stop-list');
  });
});
