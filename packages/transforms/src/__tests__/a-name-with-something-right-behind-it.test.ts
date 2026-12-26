/** A known name with something written right behind it, or before it, and what stands behind its stand-in in an answer. */

import { describe, expect, it } from 'vitest';

import {
  aliasIdentifierField, aliasKnownValuesInContent, buildKnownValueIndex, createLedger, derivePiiRestoreAuthority, restoreInString, restoreInStringWithAuthority,
} from '../pii-alias.js';

const KNOWN = buildKnownValueIndex([
  ...['Ada Lindqvist', 'Anna Schmidt', 'Lena Schmidt', '王芳', '김민수', 'สมชาย'].map((value) => ({ value, kind: 'name' as const })),
  ...['Datadog', 'Nordwerk GmbH'].map((value) => ({ value, kind: 'org' as const })),
  { value: '12 Harbour Street', kind: 'address' },
]);
/** The text as an AI reads it, from a ledger that knows nobody yet but an address and a phone number. */
const hide = (text: string) => {
  const ledger = createLedger('one');
  aliasIdentifierField(ledger, 'email', 'office@acme.com');
  aliasIdentifierField(ledger, 'phone', '+14155550199');
  const read = aliasKnownValuesInContent(ledger, text, KNOWN).text;
  const authority = derivePiiRestoreAuthority(ledger, JSON.stringify(read));
  return { read, back: (answer: string) => restoreInStringWithAuthority(authority, answer), ledger };
};

describe('a full name is hidden, and comes back', () => {
  it.each([
    ['Ada Lindqvists Termin am Montag', 'pii.Person1s Termin am Montag'],
    ['ADA LINDQVISTS TERMIN', 'cap_pii.Person1S TERMIN'],
    ['see CV_Ada Lindqvist.pdf', 'see CV_pii.Person1.pdf'],
    ['Ada Lindqvist_2026.v2.pdf', 'pii.Person1_2026.v2.pdf'],
    ['Ada Lindqvist-CV.pdf', 'pii.Person1-CV.pdf'],
    ['the Ada Lindqvist-led team', 'the pii.Person1-led team'],
    ['Nordwerk GmbHs Angebot', 'pii.Org1s Angebot'],
    ['@Ada Lindqvist can you look?', '@pii.Person1 can you look?'],
    ['-Ada Lindqvist\n-Anna Schmidt', '-pii.Person1\n-pii.Person2'],
    ['Dr.Ada Lindqvist', 'Dr.pii.Person1'],
    // One right behind another, with a dot between them or nothing.
    ['with Ada Lindqvist.Anna Schmidt agreed', 'with pii.Person1.pii.Person2 agreed'],
    ['Nordwerk GmbH-Ada Lindqvist.pdf', 'pii.Org1-pii.Person1.pdf'],
    ['CV-Ada Lindqvist.pdf, 2026-Ada Lindqvist-PDF', 'CV-pii.Person1.pdf, 2026-pii.Person1-PDF'],
    ['Rechnung-Nordwerk GmbH-Februar.pdf', 'Rechnung-pii.Org1-Februar.pdf'],
    // A street line is one too: a landlord's papers are called by it.
    ['Lease_12 Harbour Street_2026.pdf', 'Lease_pii.Address1_2026.pdf'],
    ['see 12 Harbour Street.docx', 'see pii.Address1.docx'],
    // What would read as the stand-in's own ending is part of what it stands for.
    ['Ada Lindqvist.ada', 'cap_pii.Person1'],
    // An ending like the slot of a person's second address, which nobody showed.
    ['Ada Lindqvist.m4', 'cap_pii.Person1'], ['Ada Lindqvist.m4a', 'pii.Person1.m4a'],
  ])('%s', (text, wanted) => {
    const { read, back } = hide(text);
    expect(read).toBe(wanted);
    expect(back(read)).toBe(text);
  });
});

describe('a name, an address and a number in a text without spaces', () => {
  it.each([
    ['王芳说好', 'pii.Person1说好'], ['请王芳明天来', '请pii.Person1明天来'], ['김민수가 말했다', 'pii.Person1가 말했다'], ['คุณสมชายครับ', 'คุณpii.Person1ครับ'],
    ['Ada Lindqvistさんから', 'pii.Person1さんから'], ['用Datadog付款', '用pii.Org1付款'],
    ['王芳王芳！', 'pii.Person1pii.Person1！'],
    ['发给office@acme.com吧', '发给m1@d1.invalid吧'], ['打开acme.com的网站', '打开d1.invalid的网站'], ['电话+14155550199吧', '电话pii.Phone1.us吧'],
  ])('%s', (text, wanted) => {
    const { read, back } = hide(text);
    expect(read).toBe(wanted);
    expect(back(read)).toBe(text);
  });

  it('a domain goes on behind a dot in any script', () => {
    expect(hide('打开acme.com.中国').read).toBe('打开acme.com.中国');
  });
});

describe('a phone number keeps what stands beside it', () => {
  it.each([
    ['call me (+14155550199).', 'call me (pii.Phone1.us).'], ['Tel+14155550199', 'Tel+cap_pii.Phone1.us'], ['+14155550199-CV.pdf', 'pii.Phone1.us-CV.pdf'],
    ['+14155550199.Then', 'pii.Phone1.us.Then'], ['+14155550199/+14155550199', 'pii.Phone1.us/pii.Phone1.us'],
  ])('%s', (text, wanted) => {
    const { read, back } = hide(text);
    expect(read).toBe(wanted);
    expect(back(read)).toBe(text);
  });

  it.each([['call me (415 555 0199).', 'call me (+14155550199).'], ['call (415) 555-0199.', 'call +14155550199.'], ['((415) 555-0199)', '(+14155550199)']])('%s, as the contact has it', (text, wanted) => {
    const { read, back } = hide(text);
    expect(read).not.toContain('555');
    expect(back(read)).toBe(wanted);
  });
});

it.each([
  'Ada Lindqvist2', 'Ada Lindqvistson called', '212 Harbour Street', '12 Harbour Street2', 'Anna Schmidt-Weber', 'ANNA SCHMIDT-WEBER', 'Anna-Lena Schmidt', '\\nAnna-Lena Schmidt', 'ANNA-LENA SCHMIDT', 'Nordwerk GmbH2', 'two Datadogs', 'datadog_id', 'Datadog.js',
])('another name, or a longer word, stays: %s', (text) => {
  expect(hide(text).read).toBe(text);
});

it('one that stays is no one of the text: the next name is the first', () => {
  expect(hide('Anna-Lena Schmidt met Ada Lindqvist').read).toBe('Anna-Lena Schmidt met pii.Person1');
});

describe('what stands behind a stand-in in an answer', () => {
  it.each([
    // Its own ending is dropped: the name says it.
    ['Hello pii.Person1.ada, dear PII.PERSON1.ADA', 'Hello Ada Lindqvist, dear Ada Lindqvist'],
    ['pii.Person1.ada.lindqvist and pii.Person1.ada-lindqvist', 'Ada Lindqvist and Ada Lindqvist'],
    ['Dear Ms pii.Person1.lastname', 'Dear Ms Ada Lindqvist'],
    ['pii.Person1.adas Termin', 'Ada Lindqvists Termin'],
    // Everything else is the text's.
    ['pii.Person1.pdf', 'Ada Lindqvist.pdf'],
    ['pii.Person1.ada.v2.pdf', 'Ada Lindqvist.v2.pdf'],
    ['pii.Person1.ada-Vertrag.docx', 'Ada Lindqvist-Vertrag.docx'],
    ['I wrote to pii.Person1.Then I called.', 'I wrote to Ada Lindqvist.Then I called.'],
    ['I called pii.Person1.Email follows.', 'I called Ada Lindqvist.Email follows.'],
    ['pii.Org1.nordwerk.xlsx', 'Nordwerk GmbH.xlsx'],
    // An ending that says where a number is, and an address, are Recued's whole.
    ['pii.Phone1.us, pii.Phone1.gb, pii.Phone1', '+14155550199, +14155550199, +14155550199'],
    ['pii.Phone1.pdf, pii.Phone1.us.Then', '+14155550199.pdf, +14155550199.Then'],
    ['m1.office@d1.invalid, d1.invalid', 'office@acme.com, acme.com'],
  ])('%s', (answer, wanted) => {
    expect(hide('Ada Lindqvist, Nordwerk GmbH, office@acme.com, +14155550199').back(answer)).toBe(wanted);
  });

  it('of a street is where it is, and then the text\'s', () => {
    const ledger = createLedger('one'), street = 'Lindenstraße 5, 10969 Berlin, Germany';
    const { text } = aliasKnownValuesInContent(ledger, `Lease ${street}.pdf`, buildKnownValueIndex([{ value: street, kind: 'address' }]));
    expect(text).toBe('Lease pii.Address1.10969-berlin.de.pdf');
    expect(restoreInString(ledger, text)).toBe(`Lease ${street}.pdf`);
  });

  it('is kept of one the AI wrote without its prefix, as it read it', () => {
    const { back } = hide('Ada Lindqvist.pdf');
    expect(back('See Person1.pdf by Person1')).toBe('See Ada Lindqvist.pdf by Ada Lindqvist');
    expect(back('Person1.docx')).toBe('Person1.docx');
  });

  it('stays of one nobody gave', () => {
    expect(restoreInString(hide('Ada Lindqvist').ledger, 'pii.Person7.pdf')).toBe('pii.Person7.pdf');
  });
});

it('whatever is hidden comes back: 4,000 texts of names, signs, scripts and file endings', () => {
  let seed = 20261225;
  const next = (): number => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
  const values = ['Ada Lindqvist', 'Anna Schmidt', 'Lena Schmidt', '王芳', '김민수', 'สมชาย', 'Datadog', 'Nordwerk GmbH', '12 Harbour Street', 'office@acme.com', 'acme.com', 'https://acme.com/a?b=1', '+14155550199'];
  const signs = [' ', ' ', '\n', '\t', '.', ',', '-', '_', '@', '/', ':', '(', ')', '"', '’', 's', 's ', 'S ', '1', '说', '가', 'さん', 'ー', '.pdf', '-CV', '-Weber', 'x', 'é', '\\n', '|', '..', '.v2', '.Then ', '.ada', 'CV_', '', '=', '\u00a0', '🙂'];
  const words = ['Termin', 'Vertrag', 'Lindqvist', 'Anna', 'GmbH', 'firstname', '2026-12-25', 'https://nordwerk.example'];
  const lost: string[] = [];
  let hidden = 0;
  for (let i = 0; i < 4000; i += 1) {
    const text = Array.from({ length: 2 + Math.floor(next() * 9) }, () => pick([values, values, signs, signs, signs, words].map(pick)) + (next() < 0.5 ? pick(signs) : '')).join('');
    // As it stands, and as a packet carries it.
    for (const written of [text, JSON.stringify({ text })]) {
      const { read, back, ledger } = hide(written);
      if (read !== written) hidden += 1;
      // An address comes back in lower case, as it is kept.
      if (back(read).toLowerCase() !== written.toLowerCase() || restoreInString(ledger, read).toLowerCase() !== written.toLowerCase()) lost.push(`${written} ⇒ ${read}`);
    }
  }
  expect(lost).toEqual([]);
  expect(hidden).toBeGreaterThan(5000);
});
