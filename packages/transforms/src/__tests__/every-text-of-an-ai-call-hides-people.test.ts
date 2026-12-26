/** `hideInCall`: whoever the server knows is hidden in every text a workflow's AI step is given, by one stand-in each.
 *
 *  Until 2026-12-25 only the fields a recipe or the check named were hidden. A workflow asking "What does Ada Lindqvist
 *  want from me?" over emails was then answered "nothing": her name stood in the question and `pii.Person1` in the data. */

import { describe, expect, it } from 'vitest';

import {
  PiiKnownValuesUnavailableError, aliasFields, buildKnownValueIndex, createLedger, createPiiLedgerStore, hideInCall,
  restoreArgsAndKeysWithAuthority, type Ledger, type PiiKnownValueSource,
} from '../index.js';

const ADA = 'Ada Lindqvist';
const ADDRESS = 'a.lindqvist@nordwerk.example';
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu;

/** The contacts of one server: a person, one whose first name is an everyday word, a company, and services that write. */
const contacts = (more: Partial<PiiKnownValueSource> = {}): PiiKnownValueSource => ({
  nameOrgIndex: { index: buildKnownValueIndex([
    { value: ADA, kind: 'name' }, { value: 'Grace Miller', kind: 'name' }, { value: 'Nordwerk GmbH', kind: 'org' },
    { value: 'Google', kind: 'name' }, { value: 'GitHub', kind: 'name' }, { value: 'max', kind: 'name' },
  ]) },
  resolveIdentifiers: (text) => [...text.matchAll(EMAIL)].map(([value]) => ({ kind: 'email' as const, value })),
  isDegraded: () => false,
  ownerOfEmail: (email) => (email.toLowerCase() === ADDRESS ? ADA : undefined),
  ...more,
});

const fresh = (): Ledger => ({ ...createLedger('test'), keeps_spelling: true });
type More = Partial<Parameters<typeof hideInCall>[2]> & { ledger?: Ledger };
const hide = (texts: Record<string, unknown>, { ledger = fresh(), ...more }: More = {}) => {
  const { texts: hidden, authority, shows } = hideInCall(ledger, texts, {
    everywhere: true, knownValues: () => contacts(), ...more,
  });
  return { hidden: hidden as Record<string, never>, shows, answer: <T>(said: T): T => restoreArgsAndKeysWithAuthority(authority, said) };
};

describe('one stand-in per person, in every text of the call', () => {
  it('the question names the same person as the data, and the answer has the name again', () => {
    const { hidden, answer, shows } = hide({
      prompt: `What does ${ADA} want from me?`,
      data: [{ from: ADDRESS, sender_name: ADA, body: `Send the offer to ${ADA}, ${ADDRESS}` }],
    });
    expect(hidden).toEqual({
      prompt: 'What does pii.Person1 want from me?',
      data: [{ from: 'pii.Person1@d1.invalid', sender_name: 'pii.Person1', body: 'Send the offer to pii.Person1, pii.Person1@d1.invalid' }],
    });
    expect(shows).toBe(true);
    expect(answer('pii.Person1 (pii.Person1@d1.invalid) wants the offer.')).toBe(`${ADA} (${ADDRESS}) wants the offer.`);
  });

  it('a person comes back in the spelling each text had', () => {
    const { hidden, answer } = hide({ a: 'ADA LINDQVIST called', b: `${ADA} wrote` });
    expect(JSON.stringify(hidden)).not.toMatch(/lindqvist/iu);
    expect(answer(hidden)).toEqual({ a: 'ADA LINDQVIST called', b: `${ADA} wrote` });
  });

  it('an address and a link are hidden with no contacts at all', () => {
    const { hidden, answer } = hide({ data: 'Write to kim@studio.example or see https://studio.example/kim' }, { knownValues: undefined });
    expect(JSON.stringify(hidden)).not.toMatch(/kim|studio/u);
    expect(answer(hidden)).toEqual({ data: 'Write to kim@studio.example or see https://studio.example/kim' });
  });

  it('so is what only the contacts tell for one: a phone number', () => {
    const known = { ...contacts(), resolveIdentifiers: (text: string) => (text.includes('+49 30 1234567') ? [{ kind: 'phone' as const, value: '+49 30 1234567' }] : []) };
    const { hidden, answer } = hide({ prompt: 'Whose is +49 30 1234567?', data: { body: 'Call +49 30 1234567, order 1234567' } }, { knownValues: () => known });
    expect(hidden).toEqual({ prompt: 'Whose is pii.Phone1.de?', data: { body: 'Call pii.Phone1.de, order 1234567' } });
    expect(answer('pii.Phone1.de')).toBe('+49 30 1234567');
  });

  it('nothing to hide leaves every text as it was', () => {
    const texts = { prompt: 'What is due today?', data: [{ title: 'Paint the shed', due: null, n: 3, done: false }] };
    const { hidden, shows, answer } = hide(texts);
    expect(hidden).toEqual(texts);
    expect(shows).toBe(false);
    expect(answer('pii.Person1')).toBe('pii.Person1');
  });

  it('what cannot be read whole is not sent', () => {
    expect(() => hide({ data: ADA }, { knownValues: () => contacts({ isDegraded: () => true }) })).toThrow(PiiKnownValuesUnavailableError);
  });

  it('a value that is no plain list or object is handed on, and a key may be called anything', () => {
    const when = new Date(0);
    const row = JSON.parse(`{"__proto__":"${ADA}","at":1}`) as object;
    const { hidden } = hide({ data: { when, row } });
    expect((hidden.data as { when: Date }).when).toBe(when);
    expect(JSON.stringify((hidden.data as { row: object }).row)).toBe('{"__proto__":"pii.Person1","at":1}');
  });
});

describe('a person the workflow calls by a part of the name', () => {
  const data = [{ from: ADDRESS, sender_name: ADA }, { sender_name: 'Grace Miller' }];
  const said = (own: string) => (hide({ prompt: own, data }, { own: { step: { prompt: own } } }).hidden.data as Array<{ sender_name: string }>)
    .map(({ sender_name }) => sender_name);

  it.each([
    ['What does Ada want?', ['pii.Person1.ada', 'pii.Person2']],
    ['Only what Ms Lindqvist wrote', ['pii.Person1.lindqvist', 'pii.Person2']],
    // An everyday word is a name where it is written as one.
    ['did Grace write to me?', ['pii.Person1', 'pii.Person2.grace']],
    ['What grace period do they offer?', ['pii.Person1', 'pii.Person2']],
    ['Grace periods: list them.', ['pii.Person1', 'pii.Person2']],
    // Named whole, the name is hidden and there is nothing left to say.
    [`What does ${ADA} want?`, ['pii.Person1', 'pii.Person2']],
  ])('%s', (own, names) => { expect(said(own)).toEqual(names); });

  it('the stand-in that says the first name comes back as the whole name', () => {
    const { answer } = hide({ prompt: 'What does Ada want?', data }, { own: { step: 'What does Ada want?' } });
    expect(answer('pii.Person1.ada wants the offer.')).toBe(`${ADA} wants the offer.`);
  });

  it('a first name the data says by itself is given to whose it is', () => {
    // "Hi Marcus" over a request that named only `pii.Person2` read as a mistake (a real AI, 2026-12-25).
    const { hidden, answer } = hide({ data: [{ sender_name: ADA, body: 'Ada will come' }, { sender_name: 'Grace Miller', body: 'Thanks, Grace' }] },
      { own: { step: 'Sum these up.' } });
    expect(hidden.data).toEqual([{ sender_name: 'pii.Person1.ada', body: 'Ada will come' }, { sender_name: 'pii.Person2.grace', body: 'Thanks, Grace' }]);
    expect(answer('pii.Person1.ada and Ada')).toBe(`${ADA} and Ada`);
  });

  it('no surname is, nor a word that only looks like the name', () => {
    const { hidden } = hide({ data: [{ sender_name: ADA, body: 'Lindqvist & Co. An ada compiler.' }, { sender_name: 'Grace Miller', body: 'Grace period: 5 days' }] },
      { own: { step: 'Sum these up.' } });
    expect((hidden.data as { sender_name: string }[]).map((row) => row.sender_name)).toEqual(['pii.Person1', 'pii.Person2']);
  });

  it('a setting reached the step by way of another: its names count where a text of the call has them', () => {
    const settings = { goal: ' Ask Ms Lindqvist for the plans ', other: 'Never tell Miller' };
    const { hidden } = hide({ prompt: 'Ask Ms Lindqvist for the plans', data }, { own: { step: '', settings } });
    expect(hidden.data).toEqual([{ from: 'pii.Person1.lindqvist@d1.invalid', sender_name: 'pii.Person1.lindqvist' }, { sender_name: 'pii.Person2' }]);
  });
});

/** A contact made from `max@…` is called "max". */
describe('the first name alone, for a greeting', () => {
  const greets = (name: string, known: readonly { value: string; kind: 'name' | 'org' }[] = [{ value: name, kind: 'name' }]): string => {
    const { answer } = hide({ data: { customer_name: name } }, {
      tagged: { key: 'data', fields: [{ path: 'customer_name', kind: 'name' }], batch: false },
      knownValues: () => contacts({ nameOrgIndex: { index: buildKnownValueIndex([...known]) } }),
    });
    return answer('Hi pii.Person1.firstname,');
  };

  it('is what a person among the contacts is greeted by', () => {
    expect(greets(ADA)).toBe('Hi Ada,');
    expect(greets('Dr. Ada Lindqvist')).toBe('Hi Ada,');
    expect(greets('Lindqvist, Ada')).toBe('Hi Ada,');
    expect(greets('Jean-Luc Bernard')).toBe('Hi Jean-Luc,');
    expect(greets('Mark Baker')).toBe('Hi Mark,');
  });

  it('a contact made from an address is one, however the record writes the name', () => {
    expect(greets('ada.lindqvist')).toBe('Hi Ada,');
    expect(greets(ADA, [{ value: 'ada.lindqvist', kind: 'name' }])).toBe('Hi Ada,');
    expect(greets('max')).toBe('Hi Max,');
  });

  it('a customer who may be a company is named whole', () => {
    expect(greets('Weiss Dental', [])).toBe('Hi Weiss Dental,');
    expect(greets('Weiss Dental', [{ value: 'Weiss Dental', kind: 'name' }, { value: 'Weiss Dental', kind: 'org' }])).toBe('Hi Weiss Dental,');
    expect(greets('Nordwerk GmbH')).toBe('Hi Nordwerk GmbH,');
    expect(greets('Harbor Services')).toBe('Hi Harbor Services,');
  });

  it('so is one whose first name cannot be told', () => {
    expect(greets('A. Lindqvist')).toBe('Hi A. Lindqvist,');
    expect(greets('Dr.')).toBe('Hi Dr.,');
  });

  it('comes back in the other forms an AI writes', () => {
    const { hidden, answer } = hide({ prompt: `Write to ${ADA}`, data: 'ADA LINDQVIST called' });
    expect(hidden).toEqual({ prompt: 'Write to pii.Person1', data: 'cap_pii.Person1 called' });
    expect(answer('Hi pii.Person1.ada.firstname, PII.person1.FIRSTNAME, cap_pii.Person1.firstname')).toBe('Hi Ada, Ada, ADA');
    expect(hide({ data: ADA }).answer('Hi Person1.firstname')).toBe('Hi Ada');
    expect(hide({ data: 'ADA LINDQVIST called' }).answer('Hi pii.Person1.firstname')).toBe('Hi ADA');
  });

  it('is put back by a `pii-restore` too, of whom the same handle hid', () => {
    const store = createPiiLedgerStore();
    const { ledger } = store.create();
    aliasFields(ledger, { name: ADA }, [{ path: 'name', kind: 'name' }], undefined, () => contacts());
    expect(restoreArgsAndKeysWithAuthority({ ledger }, 'Hi pii.Person1.firstname, from pii.Person1')).toBe(`Hi Ada, from ${ADA}`);
    expect(store.restoreAll('Hi pii.Person1.firstname')).toBe(`Hi ${ADA}`);
  });
});

describe('somebody called by one word', () => {
  it.each([
    ['is hidden where a text writes it as a name', 'Max and Google wrote', '', /^(cap_)?pii\.Person\d and pii\.Person\d wrote$/u],
    ['is a word like any other where it is written as one', 'max 2 sentences, source: google', '', /^max 2 sentences, source: google$/u],
    ['stays where the workflow says it itself', 'Max 2 sentences about Google', 'Max 2 sentences about Google', /^Max 2 sentences about Google$/u],
  ])('%s', (_what, text, step, reads) => { expect(hide({ text }, { own: { step } }).hidden.text).toMatch(reads); });

  it('a field called so keeps its name', () => {
    const { hidden } = hide({ data: { max: 3, by: 'Max' } });
    expect(hidden).toEqual({ data: { max: 3, by: 'cap_pii.Person1' } });
  });

  it('a whole name is hidden however it is written, and where the workflow says it', () => {
    const { hidden } = hide({ text: 'ada lindqvist, ADA LINDQVIST', question: `Is it ${ADA}?` }, { own: { step: `Is it ${ADA}?` } });
    expect(JSON.stringify(hidden)).not.toMatch(/ada lindqvist/iu);
  });

  it('named by the workflow, the stand-in of a declared field says the word', () => {
    const { hidden, answer } = hide({ prompt: 'What did Max write?', data: { sender: 'Max', body: 'Max here' } },
      { own: { step: 'What did Max write?' }, tagged: { key: 'data', fields: [{ path: 'sender', kind: 'name' }], batch: false } });
    expect(hidden).toEqual({ prompt: 'What did Max write?', data: { sender: 'pii.Person1.max', body: 'Max here' } });
    expect(answer('pii.Person1.max says hello')).toBe('Max says hello');
  });

  it('an everyday word in an answer to choose from is nobody, whoever wrote', () => {
    const { hidden } = hide({ categories: ['Mark as paid', 'Mark'], data: { sender: 'Mark' } },
      { tagged: { key: 'data', fields: [{ path: 'sender', kind: 'name' }], batch: false } });
    expect(hidden).toEqual({ categories: ['Mark as paid', 'Mark'], data: { sender: 'pii.Person1' } });
  });
});

describe('names of fields, and answers to choose from', () => {
  it('a person in one is hidden and comes back, as a key too', () => {
    const { hidden, answer } = hide({ categories: [`from ${ADA}`, 'Ada Lindqvist', 'other'], data: { [`Notes on ${ADA}`]: 1 } });
    expect(hidden).toEqual({ categories: ['from pii.Person1', 'pii.Person1', 'other'], data: { 'Notes on pii.Person1': 1 } });
    expect(answer({ category: 'from pii.Person1', 'Notes on pii.Person1': 2 })).toEqual({ category: `from ${ADA}`, [`Notes on ${ADA}`]: 2 });
  });

  it('a word of a program stays, though a sender is called the same', () => {
    const data = { Google_Ads_Spend: 12, github: 'GitHub and Google wrote', 'google.reviews': 3, GitHub: 1 };
    const { hidden } = hide({ categories: ['github', 'Google_Ads', 'GitHub issue'], fields: ['Google_Rating'], data });
    expect(hidden.fields).toEqual(['Google_Rating']);
    expect((hidden.categories as string[]).slice(0, 2)).toEqual(['github', 'Google_Ads']);
    expect((hidden.categories as string[])[2]).toMatch(/^pii\.Person\d issue$/u);
    expect(Object.keys(hidden.data).slice(0, 3)).toEqual(['Google_Ads_Spend', 'github', 'google.reviews']);
    expect(Object.keys(hidden.data)[3]).toMatch(/^pii\.Person\d$/u);
  });

  it('the field a list is told apart by keeps its name', () => {
    const rows = [{ GitHub: 7, 'Ada Lindqvist': 1 }];
    const [row] = hide({ data: rows }, { idField: 'GitHub' }).hidden.data as Array<Record<string, unknown>>;
    expect(row).toEqual({ GitHub: 7, 'pii.Person1': 1 });
  });

  it('a schema goes on listing the properties it has', () => {
    const { hidden } = hide({ schema: { properties: { Google: { description: `of ${ADA}` }, Google_Ads: {} }, required: ['Google', 'Google_Ads'] }, prompt: 'Google wrote' });
    const { properties, required } = hidden.schema as { properties: object; required: string[] };
    expect(required).toEqual(Object.keys(properties));
    expect(required).toEqual([expect.stringMatching(/^pii\.Person\d$/u), 'Google_Ads']);
  });
});

describe('stand-ins that stood in a text before', () => {
  it('a step of the same run hid the person: the question gets that stand-in, and the call does not put it back', () => {
    const store = createPiiLedgerStore();
    const { handle, ledger } = store.create();
    const data = aliasFields(ledger, { sender: 'Jonas Weber', other: ADA } as never, [{ path: 'sender', kind: 'name' }, { path: 'other', kind: 'name' }]);
    expect(data).toEqual({ sender: 'pii.Person1', other: 'pii.Person2' });

    const { hidden, answer, shows } = hide({ prompt: `Did ${ADA} or Jonas Weber write, or Grace Miller?`, data }, { ledger: store.fork() });
    expect(hidden).toEqual({ prompt: 'Did pii.Person2 or pii.Person1 write, or pii.Person3?', data });
    expect(shows).toBe(true);
    // Whoever gave the first two puts them back: `pii-restore`, or nobody, in a workflow that publishes without names.
    expect(answer('pii.Person1, pii.Person2 and pii.Person3')).toBe('pii.Person1, pii.Person2 and Grace Miller');
    // Nothing of the call is kept with the run.
    expect(JSON.stringify(store.serialize())).not.toContain('Grace Miller');
    expect(store.get(handle)).toBe(ledger);
  });

  it('a text that only looks like one comes back as it was written', () => {
    const texts = { data: `Our test address is m1@d1.invalid, and pii.Person1 is what the manual calls a customer. ${ADA}` };
    const { hidden, answer } = hide(texts);
    expect(JSON.stringify(hidden)).not.toContain('Lindqvist');
    expect(answer(hidden)).toEqual(texts);
  });

  it('a short word of the answer is no stand-in: the price per m2 stays', () => {
    const { answer } = hide({ data: 'kim@studio.example and lee@studio.example' });
    expect(answer('m1@d1.invalid and m2@d1.invalid pay 12 € per m2')).toBe('kim@studio.example and lee@studio.example pay 12 € per m2');
  });
});

describe('the fields a step declares', () => {
  const tagged = { key: 'data', fields: [{ path: 'sender', kind: 'name' as const }], batch: false };
  const texts = { prompt: 'What did Jonas Weber write?', data: { sender: 'Jonas Weber', body: `For ${ADA}` } };

  it('somebody nobody knows is hidden in the question once the record says it is a person', () => {
    const { hidden } = hide(texts, { tagged });
    expect(hidden).toEqual({ prompt: 'What did pii.Person1 write?', data: { sender: 'pii.Person1', body: 'For pii.Person2' } });
  });

  it('are all that is hidden where a call hides on its own', () => {
    const { hidden } = hide(texts, { tagged, everywhere: false });
    expect(hidden).toEqual({ prompt: 'What did Jonas Weber write?', data: { sender: 'pii.Person1', body: `For ${ADA}` } });
  });

  it('a list of rows shares one stand-in per person', () => {
    const { hidden } = hide({ data: [{ id: 1, sender: 'Jonas Weber' }, { id: 2, sender: 'Jonas Weber', body: 'Jonas Weber' }] }, { tagged: { ...tagged, batch: true } });
    expect(hidden.data).toEqual([{ id: 1, sender: 'pii.Person1' }, { id: 2, sender: 'pii.Person1', body: 'pii.Person1' }]);
  });
});
