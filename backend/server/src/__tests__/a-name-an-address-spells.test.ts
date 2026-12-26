/** A contact made from an email is called by the name its address spells until somebody names them: "Jonas Weber" of
 *  `jonas.weber@…`, else the address's first part. That name is hidden in what a tool of Chat answers, and in every text of
 *  a workflow's AI step. The name the email itself gives is not taken: its sender can write any there. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import type { IngredientManifest } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import { createLedger, hideInCall, restoreArgsAndKeysWithAuthority } from '@recued/transforms';

import { CANONICAL_PII_ENTITY_PRIVACY_TAGS } from '../canonical-pii-schemas.js';
import { createPiiEgressPlanForSession, wrapExecuteAiCallForPii } from '../chat-pii-egress.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import { createMetaFieldPrivacyResolver } from '../meta-field-privacy-resolver.js';
import { createContactStore } from '../storage/contact-store.js';
import type { CrmRecordMirrorStore } from '../storage/crm-record-mirror-store.js';
import { deriveContactsFromMail } from '../warehouse/contact-derive.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

/** The contacts Recued makes of an email, as the mail stack does. A mailbox's reader hands over the address and, beside it,
 *  the name the email gives. */
const storeOf = (from: string, from_name?: string) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const store = createContactStore(db);
  const email = { from, ...(from_name ? { from_name } : {}), to: [], cc: [], received_at: 1 };
  store.observeBatch(deriveContactsFromMail(email as unknown as Parameters<typeof deriveContactsFromMail>[0]));
  return { db, store };
};
const contactsOf = (from: string, from_name?: string) => {
  const { store } = storeOf(from, from_name);
  return createContactKnownValueIndexBuilder(() => store);
};
const hide = (known: ReturnType<typeof contactsOf>, texts: Record<string, unknown>) =>
  hideInCall(createLedger('call'), texts, { everywhere: true, knownValues: known });

describe('what a contact made from an email is called', () => {
  it('goes by the name its address spells, and a search finds them by it', () => {
    const { store } = storeOf('jonas.weber@weber-bau.example');
    expect(store.get('jonas.weber@weber-bau.example')?.name).toBe('Jonas Weber');
    expect(store.list({ search: 'Jonas Weber' }).map(({ email }) => email)).toEqual(['jonas.weber@weber-bau.example']);
  });

  it('⛔ never by the name the email gives', () => {
    expect(storeOf('x7@else.example', 'Ada Lindqvist').store.get('x7@else.example')?.name).toBe('x7');
  });

  it('⛔ and it is no sign that two of them are one person', () => {
    const { db, store } = storeOf('jonas.weber@weber-bau.example');
    const keyOf = (email: string) => (db.prepare('SELECT name_key FROM contacts WHERE email = ?').get(email) as { name_key: string | null }).name_key;
    expect(keyOf('jonas.weber@weber-bau.example')).toBeNull();
    store.upsertManual({ email: 'jonas.weber@weber-bau.example', name: 'Jonas Weber' });
    expect(keyOf('jonas.weber@weber-bau.example')).toBe('jonas weber');
  });

  it('one stored before is renamed at the next start, and one the owner named stays', () => {
    const { db, store } = storeOf('jonas.weber@weber-bau.example');
    store.upsertManual({ email: 'ada.lindqvist@else.example', name: 'ada.lindqvist' });
    store.observeBatch([{ email: 'j.weber@else.example', source: 'email_from', event_at: 1 }]);
    // As it was kept until 2026-12-25.
    db.prepare(`UPDATE contact_attribute SET value = '"jonas.weber"' WHERE kind = 'name' AND value = '"Jonas Weber"'`).run();
    db.prepare(`UPDATE contacts SET name = 'jonas.weber', updated_at = 7 WHERE name = 'Jonas Weber'`).run();
    const heard: unknown[] = [];
    const again = createContactStore(db, { bus: { emit: (event: unknown) => { heard.push(event); } } as never });
    expect(['jonas.weber@weber-bau.example', 'ada.lindqvist@else.example', 'j.weber@else.example'].map((email) => again.get(email)?.name))
      .toEqual(['Jonas Weber', 'ada.lindqvist', 'j.weber']);
    expect(again.get('jonas.weber@weber-bau.example')?.updated_at).toBe(7);
    expect(heard).toEqual([]);
  });
});

describe('a name an address spells', () => {
  it.each([
    ['jonas.weber@weber-bau.example', 'Jonas Weber asked for the tiles', 'pii.Person1 asked for the tiles'],
    ['jonas_weber@weber-bau.example', 'Best,\nJonas Weber', 'Best,\npii.Person1'],
    ['weber-jonas@amt.example', 'Jonas Weber asked for the tiles', 'pii.Person1 asked for the tiles'],
    ['anna.maria.lopez@else.example', 'ask Anna Maria Lopez', 'ask pii.Person1'],
    ['zoë.åberg@else.example', 'ask Zoë Åberg', 'ask pii.Person1'],
  ])('%s: hidden in a workflow\'s AI step, and back in its answer', (address, text, hidden) => {
    const { texts, authority } = hide(contactsOf(address), { text });
    expect(texts.text).toBe(hidden);
    expect(restoreArgsAndKeysWithAuthority(authority, texts.text)).toBe(text);
  });

  it('is the person of that address: a question that names them finds what they wrote', () => {
    const { texts } = hide(contactsOf('jonas.weber@weber-bau.example'), {
      question: 'What does Jonas Weber want?', data: [{ from: 'jonas.weber@weber-bau.example', body: 'The tiles by Friday.' }],
    });
    expect(texts).toEqual({ question: 'What does pii.Person1 want?', data: [{ from: 'pii.Person1@d1.invalid', body: 'The tiles by Friday.' }] });
  });

  it.each([
    ['j.weber@weber-bau.example', 'Weber and J Weber'],
    ['good.morning@shop.example', 'Good Morning, all'],
    ['order.update@shop.example', 'Your Order Update'],
    ['a1.team7@shop.example', 'A1 Team7'],
    ['karl.anton.fritz.otto.hansen@else.example', 'Karl Anton Fritz Otto Hansen'],
  ])('%s spells nobody', (address, text) => {
    expect(hide(contactsOf(address), { text }).texts.text).toBe(text);
  });

  it('⛔ the name a sender gives themselves is not taken', () => {
    expect(hide(contactsOf('x7@else.example', 'Ada Lindqvist'), { text: 'Ada Lindqvist called' }).texts.text).toBe('Ada Lindqvist called');
  });

  it('a CRM contact without a name is known by its address as well', () => {
    const mirror = { listMetaRows: (scope: string) => (scope === 'connection.api.hubspot.contact' ? [{ name: 'jonas.weber', email: 'jonas.weber@weber-bau.example' }] : []) };
    const known = createContactKnownValueIndexBuilder(() => undefined, () => mirror as unknown as CrmRecordMirrorStore);
    expect(hide(known, { text: 'Jonas Weber called' }).texts.text).toBe('pii.Person1 called');
  });

  it('is hidden in what a tool of Chat answers, and back in the reply', async () => {
    const plan = createPiiEgressPlanForSession({
      ledgerStore: piiEgress.createSessionLedgerStore(),
      resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
      getContactKnownValueIndex: contactsOf('jonas.weber@weber-bau.example'),
    }, 'a-session', 'chat');
    let sent = '';
    const out = await wrapExecuteAiCallForPii(async (_manifest, input) => {
      sent = String(input['llm.prompt']);
      return { body: { response: 'It is from pii.Person1.', events: [], tool_calls: [] } };
    }, plan)({} as IngredientManifest, { 'llm.prompt': JSON.stringify({
      user_message: 'Who asked about the tiles?',
      prior_tool_calls: [{ tool_name: 'mail.search', tier: 1, args: {}, status: 'ok',
        result: { matches: [{ __entity: 'mail', from: 'jonas.weber@weber-bau.example', to: ['me@home.example'], subject: 'Tiles', snippet: 'Which tiles? Jonas Weber' }] } }],
    }) });
    expect(sent).not.toMatch(/Weber/u);
    expect(out.body).toMatchObject({ response: 'It is from Jonas Weber.' });
  });
});
