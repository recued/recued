import { describe, expect, it } from 'vitest';
import { argsByListedNames } from '../request-field-names.js';

const listing = (...names: string[]) => ({ type: 'object', additionalProperties: false, properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])) });

describe('a call\'s fields, by the names its action lists', () => {
  const map = listing('body.url', 'body.search', 'body.limit');

  it('takes them as one object for their place, and without it, as two AIs wrote them for Firecrawl\'s url.map', () => {
    const named = { 'body.url': 'https://a.example', 'body.search': 'contact' };
    expect(argsByListedNames(map, { body: { url: 'https://a.example', search: 'contact' } })).toEqual(named);
    expect(argsByListedNames(map, { url: 'https://a.example', search: 'contact' })).toEqual(named);
    expect(argsByListedNames(map, { url: 'https://a.example', body: { search: 'contact' } })).toEqual(named);
    expect(argsByListedNames(map, named)).toEqual(named);
  });

  it('finds a field at any depth, and takes an object the action lists as it is', () => {
    const deal = listing('body.properties.dealname', 'body.properties.amount', 'body.associations');
    expect(argsByListedNames(deal, { body: { properties: { dealname: 'Roof', amount: '900' }, associations: { to: '7' } } }))
      .toEqual({ 'body.properties.dealname': 'Roof', 'body.properties.amount': '900', 'body.associations': { to: '7' } });
    // "query" is a place, and here the name of a field in the body.
    expect(argsByListedNames(listing('body.query', 'body.size'), { query: 'roof', size: '5' })).toEqual({ 'body.query': 'roof', 'body.size': '5' });
    expect(argsByListedNames(listing('body.query', 'body.size'), { query: { match: 'roof' } })).toEqual({ 'body.query': { match: 'roof' } });
  });

  it.each([
    ['a name listed in two places', listing('query.index', 'body.index'), { index: 'a' }],
    ['a name listed as it is, too', listing('id', 'body.id'), { id: '7' }],
    ['a name nobody lists', map, { link: 'https://a.example' }],
    ['an object with one field nobody lists', map, { body: { url: 'https://a.example', depth: 2 } }],
    ['an empty object, a list and a text for a place', map, { body: {}, query: ['a'], header: 'b' }],
    ['a field given twice', map, { url: 'https://a.example', body: { url: 'https://b.example' } }],
    ['a field given twice, once by its listed name', map, { url: 'https://a.example', 'body.url': 'https://b.example' }],
    ['an action that lists nothing', undefined, { url: 'https://a.example', body: { search: 'contact' } }],
  ])('⛔ leaves %s as it was written', (_name, schema, args) => {
    expect(argsByListedNames(schema, args)).toEqual(args);
  });

  it('⛔ an id that belongs in the address stays there, whatever the body lists', () => {
    expect(argsByListedNames(listing('body.id', 'body.name'), { id: '7', name: 'Roof' }, ['id'])).toEqual({ id: '7', 'body.name': 'Roof' });
  });

  it('⛔ a name cannot reach the object\'s own machinery', () => {
    const args = JSON.parse('{"__proto__":{"polluted":true},"url":"https://a.example"}') as Record<string, unknown>;
    const named = argsByListedNames(map, args);
    expect(Object.keys(named)).toEqual(['__proto__', 'body.url']);
    expect((named as { polluted?: unknown }).polluted).toBeUndefined();
  });
});
