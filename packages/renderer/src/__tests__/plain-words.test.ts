import { describe, expect, it } from 'vitest';

import { renderChecklistBlock } from '../checklist.js';
import { displayText, fieldsIn, formatCardValue, formatValue, nameFields, plainWords, readableTime } from '../index.js';

const whole = (value: unknown): string => formatCardValue(value, undefined, undefined, undefined, true);
const RECORDS = [{ id: 'rol_1', name: 'Admin', description: 'Full access' }, { id: 'rol_2', name: 'Guest' }];

describe('a list on a card', () => {
  it.each([
    ['values', ['acme/web', 'acme/api', 3], 'acme/web, acme/api, 3'],
    ['nothing', [], 'None'],
    ['nothing that says anything', [null, '', {}], 'None'],
    ['the places where a notice went, as the settings page names them', ['in_app', 'slack'], 'In-app, Slack'],
    ['a code among other words, which is not a place then', ['in_app', 'fax'], 'in_app, fax'],
    ['sentences, each on a line of its own', ['Renews in May.', 'No discount.'], '• Renews in May.\n• No discount.'],
    ['names with a comma', ['Berg, Tom', 'Ruiz, Ana'], '• Berg, Tom\n• Ruiz, Ana'],
    ['one name with a comma', ['Berg, Tom'], 'Berg, Tom'],
    ['small records', RECORDS, '• Admin (ID: rol_1, Description: Full access)\n• Guest (ID: rol_2)'],
    ['records without a name', [{ clause: 'Term', months: 12 }], 'Clause: Term, Months: 12'],
    ['rows of values', [['Ana', 5], ['Tom', 6]], '• Ana, 5\n• Tom, 6'],
  ])('of %s', (_what, list, words) => { expect(formatCardValue(list)).toBe(words); });

  it('⛔ of large records says the names, and all of them where the page shows them nowhere else', () => {
    const models = [{ name: 'Large', a: 1, b: 2, c: 3, d: 4, e: 5 }, { name: 'Small', a: 1 }];
    expect(formatCardValue(models)).toBe('Large, Small');
    expect(whole(models)).toBe('• Large (A: 1, B: 2, C: 3, D: 4, E: 5)\n• Small (A: 1)');
  });

  it('writes each entry in the format of its field', () => {
    expect(formatCardValue([1200, 80], 'currency', 'EUR')).toBe('• €1,200.00\n• €80.00');
    expect(formatCardValue(['2027-01-01T09:30:00Z'], undefined, undefined, readableTime)).toBe(readableTime('2027-01-01T09:30:00Z'));
  });
});

describe('a record on a card', () => {
  it.each([
    ['a line for each field that says something', { status: 'open', assignee: null, note: '', labels: [], open: true }, 'Status: open\nLabels: None\nOpen: yes'],
    ['the fields of a record in it', { cluster: { nodeCount: 4, regionID: 'eu' }, status: { code: 200 } }, 'Cluster node count: 4\nCluster region ID: eu\nStatus code: 200'],
    ['no word of what only holds the fields', { result: { data: { status: 'open' } } }, 'Status: open'],
    ['nor of the one record that is all of the answer', { project: { name: 'Web', region: 'eu' } }, 'Name: Web\nRegion: eu'],
    ['a value in a wrapping', { title: { rendered: 'Hello' }, price: { value: 5 } }, 'Title: Hello\nPrice: 5'],
    ['a draft', { content: 'Hi Ana,\nthank you.' }, 'Hi Ana,\nthank you.'],
    ['a list under its field', { reasons: ['Too slow.', 'Too dear.'] }, 'Reasons:\n• Too slow.\n• Too dear.'],
    ['a time that was sent as a number', { created: 1798795807, id: 1798795807 }, 'Created: 2027-01-01T09:30:07.000Z\nID: 1798795807'],
    ['no addresses for programs', { name: 'Web', _links: { self: 'x' }, links: [{ href: 'x', rel: 'self' }] }, 'Name: Web'],
    ['nothing', {}, '—'],
  ])('has %s', (_what, record, words) => { expect(formatCardValue(record)).toBe(words); });

  it('a file is its name', () => {
    expect(formatCardValue({ backing: 'temp', path: '/x/1', mime_type: 'application/pdf', filename: 'Lease.pdf' })).toBe('Lease.pdf');
  });
});

describe('a table cell', () => {
  it.each([
    ['a list', ['web', 'api'], 'web, api'],
    ['an empty list', [], '—'],
    ['the names of records', RECORDS, 'Admin, Guest'],
    ['how many records, when they have no name', [{ clause: 'Term' }, { clause: 'Notice' }], '2 items'],
    ['a record’s name', { id: 7, first_name: 'Ana', last_name: 'Ruiz' }, 'Ana Ruiz'],
    ['the fields of one without a name', { amount: 5, currency: 'EUR' }, 'Amount: 5, Currency: EUR'],
    ['names with a comma', ['Berg, Tom', 'Ruiz, Ana'], 'Berg, Tom; Ruiz, Ana'],
    ['as many as there is room for', Array.from({ length: 30 }, (_, i) => `person-${String(i + 1)}`), 'person-1, person-2, person-3, person-4, person-5, person-6, person-7, person-8 (+22 more)'],
  ])('has %s', (_what, value, words) => { expect(formatValue(value)).toBe(words); });
});

describe('what a record is called', () => {
  const called = (record: Record<string, unknown>) => nameFields(fieldsIn(record)).map(({ name }) => name);
  it.each([
    ['its name before its title', { title: 'Head of sales', name: 'Ana' }, ['name']],
    ['a person’s two names', { lastName: 'Ruiz', firstName: 'Ana', email: 'a@example.com' }, ['firstName', 'lastName']],
    ['a name of its own kind', { cloud_name: 'eu-1', state: 'up' }, ['cloud_name']],
    ['⛔ not the name of whoever last touched it', { acknowledging_username: 'tom', event_type_name: 'CPU', status: 'open' }, []],
    ['⛔ not a name of what is in it', { owner: { name: 'Ana' }, status: 'open' }, []],
  ])('%s', (_what, record, names) => { expect(called(record)).toEqual(names); });
});

describe('small things', () => {
  it('a field is named in words', () => {
    const names = (record: Record<string, unknown>) => fieldsIn(record).map(({ label }) => label);
    expect(names({ createdAt: 1, account_id: 2, HTTPStatus: 3, _version: 4, 'First Name': 5, 'E-mail': 6, 'app.io/part-of': 7 }))
      .toEqual(['Created at', 'Account ID', 'HTTP status', 'Version', 'First Name', 'E-mail', 'App io/part of']);
  });

  it('yes and no, and a number that is no time stays', () => {
    expect([plainWords(true), plainWords(false), plainWords(1798795807), plainWords(5, 'created'), plainWords('soon', 'due')]).toEqual(['yes', 'no', '1798795807', '5', 'soon']);
  });

  it('⛔ a record that holds itself does not hang the page', () => {
    const round: Record<string, unknown> = { name: 'x' };
    round.self = round;
    expect([formatCardValue(round), whole([round])]).toEqual(['[object]', '[object]']);
  });

  it('a text stays a text, and nothing is nothing', () => {
    expect(['  a  ', 5, null, undefined].map((value) => displayText(value))).toEqual(['  a  ', '5', '', '']);
  });

  it('⛔ yes and no, and never for the text "true", which may be the value of a setting', () => {
    expect([true, false, 'true', 'false'].map((value) => displayText(value))).toEqual(['yes', 'no', 'true', 'false']);
  });

  it('a checklist says a list in words too', () => {
    const html = renderChecklistBlock({ items: [{ label: 'Reviewers', status: 'issue', detail: ['ana', '<tom>'] as unknown as string }] });
    expect(html).toContain('<div class="check-detail">ana, &lt;tom&gt;</div>');
  });
});
