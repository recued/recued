/** 2026-12-25 — in a meeting everybody is called by the first name, and the minutes went to the AI with every one of them in
 *  clear, though the step hides "Marcus Reyes". A person a `pii-protect` step shows is hidden by one name too. */
import { beforeEach, describe, expect, it } from 'vitest';

import { _resetPiiLedgerState, buildKnownValueIndex, createPiiLedgerStore, type PiiKnownValueSource } from '../pii-alias.js';
import { piiProtect, piiRestore } from '../pii-transforms.js';

beforeEach(() => _resetPiiLedgerState());

const FIELDS = [{ path: 'people', kind: 'name' }, { path: 'text', kind: 'content' }];
const known = (...names: string[]): PiiKnownValueSource => ({
  nameOrgIndex: { index: buildKnownValueIndex(names.map((value) => ({ value, kind: 'name' as const }))) }, resolveIdentifiers: () => [], isDegraded: () => false,
});
/** What the AI reads, and what comes back when it says the same. */
const read = (people: string[], text: unknown, more: Record<string, unknown> = {}, source?: PiiKnownValueSource) => {
  const ctx = { config: {}, step: {}, context: {}, meta: {}, piiLedgerStore: createPiiLedgerStore(), ...(source ? { piiKnownValues: () => source } : {}) } as never;
  const { aliased, ledger_handle } = piiProtect({ data: { people, text }, fields: FIELDS, ...more } as never, ctx) as { aliased: { text: unknown }; ledger_handle: string };
  const back = (data: unknown) => (piiRestore({ data, ledger_handle } as never, ctx) as { restored: unknown }).restored;
  expect(back(aliased.text)).toEqual(text);
  return { text: aliased.text, back };
};
const MARCUS = ['Marcus Reyes', 'Dana Whitfield'];

describe('a person called by one name in a text of a pii-protect step', () => {
  it.each([
    ['Marcus: I will send it by Friday.', 'pii.Person1.firstname: I will send it by Friday.'],
    ['Marcus Reyes: yes. Thanks, Marcus.', 'pii.Person1: yes. Thanks, pii.Person1.firstname.'],
    ['Reyes will confirm, Mr. Reyes said.', 'pii.Person1.lastname will confirm, Mr. pii.Person1.lastname said.'],
    ['@Marcus and Dana/Marcus to decide', '@pii.Person1.firstname and pii.Person2.firstname/pii.Person1.firstname to decide'],
    ["Marcus's draft, Marcus’ notes, Danas Bericht", "pii.Person1.firstname's draft, pii.Person1.firstname’ notes, pii.Person2.firstnames Bericht"],
    ['Marcus A. Reyes joined\nMarcus\nSounds good', 'pii.Person1.firstname A. pii.Person1.lastname joined\npii.Person1.firstname\nSounds good'],
    ['Marcus Can you? Marcus Friday then.', 'pii.Person1.firstname Can you? pii.Person1.firstname Friday then.'],
  ])('%s', (text, shown) => {
    expect(read(MARCUS, text).text).toBe(shown);
  });

  it('every text in a list or a record, and a text that is JSON', () => {
    expect(read(MARCUS, [{ who: 'Marcus', said: 'Dana will do it' }]).text).toEqual([{ who: 'pii.Person1.firstname', said: 'pii.Person2.firstname will do it' }]);
    expect(read(MARCUS, '{"notes":"Agenda\\nMarcus: done"}').text).toBe('{"notes":"Agenda\\npii.Person1.firstname: done"}');
  });

  it('in capitals it is another spelling, and comes back as one', () => {
    const { text, back } = read(MARCUS, 'MARCUS: I agree. Marcus agrees.');
    expect(text).toBe('cap_pii.Person1.firstname: I agree. pii.Person1.firstname agrees.');
    expect(back('Hi pii.Person1.firstname, cap_pii.Person1.firstname')).toBe('Hi Marcus, MARCUS');
  });

  it('comes back however the AI writes the stand-in', () => {
    const { back } = read(MARCUS, 'Marcus: yes');
    expect(back('Person1.firstname, PII.PERSON1.FIRSTNAME, pii.Person1.firstnames, pii.Person1')).toBe('Marcus, Marcus, Marcuss, Marcus Reyes');
  });

  it.each([
    ['somebody else who is called so', 'Marcus Bell from Acme, Marcus van Dyke, Marcus O’Neil and Karen Reyes'],
    ['a longer word, and a file', 'Marcusplatz, Marcus-Lena, notes.Marcus, Marcus.pdf, Marcus_final'],
    ['small letters', 'marcus or dana'],
  ])('leaves %s', (_what, text) => {
    expect(read(MARCUS, text).text).toBe(text);
  });

  it('leaves an everyday word and a month, not the name beside it', () => {
    expect(read(['Will Harper', 'Jan Novak'], 'Will you ask Harper? By Jan 5, or 3. Jan at the latest. Jan agrees.').text)
      .toBe('Will you ask pii.Person1.lastname? By Jan 5, or 3. Jan at the latest. pii.Person2.firstname agrees.');
  });

  it('a name two of them share gets a stand-in of its own, tied to neither', () => {
    const { text, back } = read(['Anna Weber', 'Anna Schmidt'], 'Anna will send it. Weber agrees. ANNA!');
    expect(text).toBe('pii.Person3 will send it. pii.Person1.lastname agrees. cap_pii.Person3!');
    expect(back('pii.Person3 owes it')).toBe('Anna owes it');
  });

  it('a name as a calendar writes it: turned round, with a company or a title behind it', () => {
    expect(read(['Reyes, Marcus', 'Dana Whitfield (Acme)', 'Dr. Ada Lindqvist, PhD'], 'Marcus asked Whitfield and Dana Whitfield. Ada agreed.').text)
      .toBe('pii.Person1.firstname asked pii.Person2.lastname and pii.Person2.firstname pii.Person2.lastname. pii.Person3.firstname agreed.');
  });

  it('somebody the texts themselves name whole, and somebody the step was only told of', () => {
    expect(read([], 'Priya Shah joined. Priya agrees.', {}, known('Priya Shah')).text).toBe('pii.Person1 joined. pii.Person1.firstname agrees.');
    expect(read([], 'Priya agrees.', { known: { data: { from: 'Priya Shah' }, fields: [{ path: 'from', kind: 'name' }] } }).text).toBe('pii.Person1.firstname agrees.');
    // ⛔ Never by the contacts alone: thousands of them hold a Paris and a Jordan.
    expect(read([], 'Priya agrees.', {}, known('Priya Shah')).text).toBe('Priya agrees.');
  });

  it('a company tagged as a name is called by no first name', () => {
    expect(read(['Harbor Services', 'Nordwerk GmbH'], 'Harbor and Nordwerk agree.').text).toBe('Harbor and Nordwerk agree.');
  });

  it('a second step of the run reads the same stand-in, and a run that waited goes on with it', () => {
    const store = createPiiLedgerStore();
    const step = (data: unknown, from = store) => piiProtect({ data, fields: FIELDS } as never, { config: {}, step: {}, context: {}, meta: {}, piiLedgerStore: from } as never) as { aliased: { text: string }; ledger_handle: string };
    const first = step({ people: MARCUS, text: 'Marcus: yes' });
    expect(step({ people: MARCUS, text: 'Marcus promised it' }).aliased.text).toBe('pii.Person1.firstname promised it');
    const later = createPiiLedgerStore(structuredClone(store.serialize()));
    expect((piiRestore({ data: 'Person1.firstname', ledger_handle: first.ledger_handle } as never, { piiLedgerStore: later } as never) as { restored: string }).restored).toBe('Marcus');
    expect(later.restoreAll({ said: 'pii.Person1.firstname' })).toEqual({ said: 'Marcus' });
  });
});
