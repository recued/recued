/** D-428 §5.3.6 — compare the actual replacements, allocations and ordering
 * with every expression enabled. No runtime switch for disabling the index. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  aliasArgs, aliasFieldsBatch, aliasIdentifierField, cloneLedger, commitLedger, createCounters, createLedger,
  createPiiLedgerStore, getOrAllocate, hideInCall, scanContent, type Ledger,
} from '../pii-alias.js';
import * as aho from '../aho-corasick.js';
import * as scan from '../pii-scan.js';

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(123456789); });
afterEach(() => { vi.restoreAllMocks(); });

const results = (ledger: Ledger, texts: string[], keys: string[] = []) => {
  const counters = createCounters();
  const content = texts.map(text => scanContent(ledger, text, counters));
  const args = aliasArgs(ledger, keys.map(key => ({ [key]: key })), counters);
  // Map equality ignores order. Aliases of equal length depend on insertion order.
  const ordered = Object.entries(ledger).map(([k, v]) => [k, v instanceof Map || v instanceof Set ? [...v] : v]);
  return { content, args, counters, ordered };
};

const compare = (ledger: Ledger, texts: string[], keys?: string[]) => {
  const copy = cloneLedger(ledger);
  if (ledger.keeps_spelling !== undefined) copy.keeps_spelling = ledger.keeps_spelling;
  const quick = results(ledger, texts, keys);
  const off = vi.spyOn(scan, 'scanIndex').mockReturnValue(undefined);
  try {
    expect(quick).toEqual(results(copy, texts, keys));
  } finally {
    off.mockRestore();
  }
  return quick;
};

it('reports all overlapping hits at the memory limit, and no partial result beyond it', () => {
  const matcher = aho.buildAhoCorasick(['Mia', 'Mia West', 'West']);
  const text = 'Mia West';
  expect(aho.findBoundedMatches(matcher, text, 3)).toEqual(aho.findAhoCorasickMatches(matcher, text));
  expect(aho.findBoundedMatches(matcher, text, 2)).toBeUndefined();
});

it('preserves pass order, including a later match made by a replacement, and embedded keys', () => {
  const l = createLedger('one');
  l.keeps_spelling = true;
  getOrAllocate(l, 'name', 'Alexandra Longname');
  getOrAllocate(l, 'external_id', 'pii.Person1');
  getOrAllocate(l, 'external_id', 'crm:maya@client.test:42');
  getOrAllocate(l, 'org', 'Alexandra Longname');
  getOrAllocate(l, 'org', 'Alexandra');
  getOrAllocate(l, 'domain', 'site.42');
  getOrAllocate(l, 'domain', 'client.test');
  getOrAllocate(l, 'name', 'm2');
  getOrAllocate(l, 'name', 'Person1');
  const { content } = compare(l, [
    'Alexandra Longname', 'Alexandra '.repeat(100) + 'Alexandra Longname',
    'crm:maya@client.test:42', 'MAYA@SITE.42 maya@client.test m2@d1.invalid',
    'pii.Person1 Person1 m2', 'https://new.test/a HELLO@NEW.TEST', 'Alexandra LONGNAME Alexandra',
  ], ['from_Alexandra Longname', 'from_Alexandra', 'from_client.test', 'a_CRM:maya@client.test:42_status']);
  expect(content[0]).toEqual({ text: 'pii.Id1', replacements: 2 });
});

it('never revisits earlier rows, or treats an email local as a literal', () => {
  const l = createLedger('earlier');
  getOrAllocate(l, 'external_id', 'pii.Person1');
  getOrAllocate(l, 'name', 'Bea Kerr');
  getOrAllocate(l, 'org', 'Co');
  aliasIdentifierField(l, 'email', 'bea@client.test');
  const { content } = compare(l, ['Bea Kerr', 'BEA@CLIENT.TEST']);
  expect(content.map(c => c.text)).toEqual(['pii.Person1', 'm1@d1.invalid']);
  const key = createLedger('key');
  getOrAllocate(key, 'name', 'pii.Person1');
  compare(key, [], ['from_PII.PERSON1']);
});

it('carries the ledger across batch content and the next workflow call, including its keys', () => {
  const l = createLedger('recipe');
  const fields = [{ path: 'name', kind: 'name' }, { path: 'note', kind: 'content' }] as const;
  const batch = aliasFieldsBatch(l, ['Ali Donovan', { name: 'Ali Donovan', note: 'ALI DONOVAN' }], fields);
  expect(batch).toEqual(['pii.Person1', { name: 'pii.Person1', note: 'cap_pii.Person1' }]);
  l.byKindRealValue.get('name::Ali Donovan')!.real_value = 'Alix Duval';
  const { texts } = hideInCall(l, { prompt: { 'For Alix Duval': 'ALI DONOVAN' } }, { everywhere: true });
  expect(texts).toEqual({ prompt: { 'For pii.Person1': 'cap_pii.Person1' } });
});

it('matches reformatted numbers with the original full, national, trunk and ambiguity rules', () => {
  const l = createLedger('phones');
  l.keeps_spelling = true;
  for (const n of ['+442079460958', '+14155550199', '+441234567890', '+11234567890', '+11234567']) {
    aliasIdentifierField(l, 'phone', n);
  }
  const { content } = compare(l, [
    'Tel+44 (20) 7946-0958', '020 7946 0958', '2079460958', '(415) 555-0199',
    '1.415.555.0199', '1+415-555.(0199)', '123 456 7890', '123-4567', '74155550199', '4155550199',
  ]);
  expect(content[1]?.replacements).toBe(1);
  expect(content[4]?.replacements).toBe(1);
  expect(content[6]?.replacements).toBe(0);
  expect(content[7]?.replacements).toBe(1);
  aliasIdentifierField(l, 'phone', '+441234567');
  expect(compare(l, ['123.4567']).content[0]?.replacements).toBe(0);

  // At the seven-digit floor, another contact's full number still
  // disqualifies an otherwise unique national number.
  const short = createLedger('short');
  aliasIdentifierField(short, 'phone', '+11234567');
  const whole = aliasIdentifierField(short, 'phone', '+1234567');
  expect(compare(short, ['123.4567']).content[0]?.text).toBe(whole);
});

it('sees a spelling created mid-walk on the next field, even with another chat inside the owner lookup', () => {
  const outer = createLedger('outer');
  const inner = createLedger('inner');
  getOrAllocate(outer, 'domain', 'contacts.test');
  getOrAllocate(inner, 'name', 'Bea Hughes');
  const nested: string[] = [];
  outer.ownerOfEmail = () => {
    nested.push(scanContent(inner, 'Bea Hughes').text);
    return 'Ali Donovan';
  };
  const packet = ['mail@contacts.test Ali Donovan', 'ALI DONOVAN', 'Ali Donovan', 'Bea Hughes'];
  const fast = aliasArgs(outer, packet);
  expect(nested).toEqual(['pii.Person1']);
  expect(fast).toEqual(['pii.Person1@d1.invalid Ali Donovan', 'cap_pii.Person1', 'pii.Person1', 'Bea Hughes']);
  expect([...outer.byKindRealValue.keys()]).toEqual(['domain::contacts.test', 'name::Ali Donovan',
    'email_local::mail@contacts.test', 'name::ALI DONOVAN']);
});

it('discards deleted rows, direct edits and replacements of the same size', () => {
  const l = createLedger('edited');
  const one = getOrAllocate(l, 'name', 'Aurelia Luna');
  getOrAllocate(l, 'org', 'New Town');
  compare(l, ['Aurelia Luna']);
  one.real_value = 'Alice Garcia';
  compare(l, ['Aurelia Luna', 'Alice Garcia']);
  getOrAllocate(l, 'external_id', '');
  compare(l, [], ['from_Alice Garcia', '']);
  l.byKindRealValue.delete('org::New Town');
  compare(l, ['New Town']);
  l.byKindRealValue.set('name::Aurelia Luna', { ...one, real_value: 'Bea Hughes' });
  compare(l, ['Bea Hughes']);
  l.byKindRealValue = new Map(l.byKindRealValue);
  compare(l, ['Bea Hughes']);
});

it('keeps chat indexes independent and notices a same-size refill, new spellings and a restored namespace', () => {
  const store = createPiiLedgerStore();
  const { ledger, handle } = store.create();
  const peer = store.create().ledger;
  const other = createLedger(ledger.scope_id);
  getOrAllocate(ledger, 'name', 'Alice Garcia');
  getOrAllocate(other, 'name', 'Betty Miller');
  compare(ledger, ['Alice Garcia']);
  compare(other, ['Alice Garcia', 'Betty Miller']);
  commitLedger(ledger, other);
  expect([...peer.byKindRealValue.keys()]).toEqual(['name::Betty Miller']);
  compare(peer, ['Betty Miller', 'BETTY MILLER']);
  const restored = createPiiLedgerStore(store.serialize()).get(handle)!;
  compare(restored, ['Betty Miller', 'BETTY MILLER', 'betty miller']);
  getOrAllocate(peer, 'org', 'New Firm');
  compare(ledger, ['New Firm']);
  store.dispose();
  expect(ledger.byKindRealValue.size).toBe(0);
  compare(ledger, ['Betty Miller', 'New Firm']);
});

const contacts = (size: number) => {
  const l = createLedger('batch');
  const rows = Array.from({ length: size }, (_, i) => ({
    name: `Person Nr${10000 + i}`, email: `p${10000 + i}@firm${10000 + i}.com`, phone: `+1 555 00${10000 + i}`,
  }));
  for (const { name, email, phone } of rows) {
    aliasIdentifierField(l, 'name', name);
    aliasIdentifierField(l, 'email', email);
    aliasIdentifierField(l, 'phone', phone);
  }
  return { l, rows };
};

it.each(['original', 'staged copy'])('checks only hits across 300 contacts and their keys on the %s', source => {
  const { l: original, rows } = contacts(300);
  // Chat stages a copy for each AI call. Losing the index there changes no output.
  const l = source === 'original' ? original : cloneLedger(original);
  const counters = createCounters();
  // Rebuilding the matcher on every key would reintroduce the same scaling
  // problem even if the expression count stayed low.
  let builds = 0;
  const build = aho.buildAhoCorasick;
  vi.spyOn(aho, 'buildAhoCorasick').mockImplementation(patterns => {
    if (++builds > 20) throw new Error('Too many matcher builds for one packet');
    return build(patterns);
  });
  let expressions = 0;
  const counted = new Proxy(RegExp, {
    construct(target, args) {
      if (++expressions > 4 * rows.length) throw new Error('Too many expressions for one packet');
      return Reflect.construct(target, args);
    },
  });
  vi.stubGlobal('RegExp', counted);
  try {
    const result = aliasArgs(l, rows, counters);
    expect(result.at(-1)).toEqual({ name: 'pii.Person300', email: 'm300@d300.invalid', phone: 'pii.Phone300.us' });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(counters.content_text_replacements).toBe(900);
  // Spelling changes append a row for each name. They must be picked up
  // immediately, without rebuilding an entire contact list on every change.
  for (const { name } of rows.slice(0, 64)) {
    expect(scanContent(l, name.toUpperCase()).replacements).toBe(1);
  }
});

it('still masks a name after 8,192 unusable hits exhaust the search budget', () => {
  const ledger = createLedger('dense');
  getOrAllocate(ledger, 'external_id', '0');
  getOrAllocate(ledger, 'name', 'Aurelia');
  const digits = '0'.repeat(8192);
  expect(scanContent(ledger, digits + ' Aurelia')).toEqual({ text: digits + ' pii.Person1', replacements: 1 });
});

it('finds an ID created by a second replacement after the first shortened the text', () => {
  const ledger = createLedger('shift');
  const name = 'Alexandra Longname West';
  getOrAllocate(ledger, 'name', name);
  getOrAllocate(ledger, 'external_id', 'contact of pii.Person1');
  // The first replacement shifts the second window left by 12 characters.
  // Without that shift the search starts one letter into "contact".
  expect(scanContent(ledger, `${name} sent the invitation to the contact of ${name}`)).toEqual({
    text: 'pii.Person1 sent the invitation to the pii.Id1', replacements: 3,
  });
});

it('searches long letters and contact exports once per pass, then only near changes', () => {
  const { l, rows } = contacts(500);
  // Two far-apart occurrences per name. Searching everything between
  // replacements is just as costly here as searching the entire letter.
  const half = rows.slice(0, 50).map(({ name }) => name + ': ' + 'text '.repeat(200)).join('\n');
  const letter = half + '\n' + half;
  const csv = rows.map(({ name, email, phone }) => [name, email, phone].join(';')).join('\n');
  let units = 0, probes = 0;
  const find = aho.findBoundedMatches;
  vi.spyOn(aho, 'findBoundedMatches').mockImplementation((matcher, text, ...args) => {
    units += text.length;
    return find(matcher, text, ...args);
  });
  // A sticky check can only start at one position. A global check is
  // allowed to search the rest of the input even if the value is absent.
  // Use a subclass so the copy made by matchAll also counts its work.
  vi.stubGlobal('RegExp', class extends RegExp {
    override exec(text: string) {
      probes += this.sticky ? 1 : text.length - this.lastIndex;
      return super.exec(text);
    }
  });
  try {
    for (const [text, count] of [[letter, 100], [csv, 1500]] as const) {
      units = probes = 0;
      expect(scanContent(l, text).replacements).toBe(count);
      expect(units).toBeLessThan(4 * text.length + 80 * count);
      expect(probes).toBeLessThan(4 * count);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it('finds later values across both edges of a changed span and shifts surviving hits', () => {
  const l = createLedger('edits');
  getOrAllocate(l, 'name', 'Alexandra Longname');
  getOrAllocate(l, 'external_id', 'x pii.Person1');
  getOrAllocate(l, 'external_id', 'pii.Person1 y');
  getOrAllocate(l, 'org', 'Delta');
  const { content } = compare(l, [
    'x Alexandra Longname Delta Alexandra Longname y Delta',
    'Alexandra Longname.m4 Delta ALEXANDRA LONGNAME Delta',
    'Delta ' + 'Alexandra Longname '.repeat(8200) + 'Delta',
  ]);
  expect(content[0]?.text).toBe('pii.Id1 pii.Org1 pii.Id2 pii.Org1');
});

it('consumes rejected overlaps and uses domain insertion order for a newly formed address', () => {
  const l = createLedger('overlap');
  getOrAllocate(l, 'name', 'Ann Ann');
  getOrAllocate(l, 'domain', 'west.test');
  getOrAllocate(l, 'domain', 'd1.invalid');
  const { content } = compare(l, ['Mary-Ann Ann Ann', 'Ann Anne', 'x@west.test y@d1.invalid']);
  expect(content.map(x => x.text)).toEqual(['Mary-Ann Ann Ann', 'Ann Anne', 'm2@d2.invalid m3@d2.invalid']);
});

it('checks every possible email and phone prefix with the surrounding text still in view', () => {
  const l = createLedger('prefixes');
  getOrAllocate(l, 'domain', 'west.test');
  getOrAllocate(l, 'domain', 'east.test');
  aliasIdentifierField(l, 'phone', '+442079460958');
  aliasIdentifierField(l, 'phone', '+14155550199');
  const { content } = compare(l, [
    '发给Jose\u0301+one@west.test \\nZoë@east.test +valid@west.test foo@east.test.рф',
    '((020) 7946 0958), 1' + '-'.repeat(100) + '415.555.0199, 020 7946 0958',
  ]);
  expect(content.map(x => x.replacements)).toEqual([3, 3]);
});

const names = [
  'İpek', 'ısa', 'Straße', 'STRASSE', 'ΟΣ', 'Ος', 'Kelly', 'Kelly', 'José', 'Jose\u0301',
  "Éva O'Neil", 'A & B (US)', 'Li-Ming', 'A. Smith', '王芳', 'Maya@West', 'Anna', 'Anna Weiss', 'm2', 'Person1',
];

it('agrees with an exhaustive scan on seeded mixtures of spellings, boundaries and nested names', () => {
  let state = 428;
  const pick = (list: string[]) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return list[Math.floor(state / 2 ** 32 * list.length)]!;
  };
  const l = createLedger('mixed');
  for (const name of names) getOrAllocate(l, 'name', name);
  getOrAllocate(l, 'address', '12 Harbour Street');
  getOrAllocate(l, 'external_id', 'ΔΟΣ');
  const edges = ['', ' ', '[', ']', 'A', '5', '说', '\\n', '\\u00e9', '_', '-', '.'];
  const sample = () => {
    const value = pick([...names, '12 Harbour Street', 'maya@client.test', 'pii.Person1', 'm2@d1.invalid']);
    return pick(edges) + pick([value, value.toUpperCase(), value.toLowerCase()]) + pick(edges);
  };
  const texts = Array.from({ length: 100 }, () => sample() + ' ' + sample());
  compare(l, ['ΔΟς', '12 HARBOUR STREET', ...texts], names.map(n => 'from_' + n));
});
