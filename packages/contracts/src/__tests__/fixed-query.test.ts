import { describe, expect, it } from 'vitest';

import { fixedQuery, listedArgumentNames } from '../fixed-query.js';

const listed = new Set(['query.limit', 'query.fields', 'query.sort']);
const sent = (static_query: Record<string, string>, args: Record<string, unknown>, merge_query?: string[]) =>
  fixedQuery({ static_query, ...(merge_query ? { merge_query } : {}) }, listed, args);

describe('what is sent for a value the pack fixes in the query', () => {
  it.each([
    ['more than the pack asks for', 80, 80],
    ['more, as text', '80', '80'],
    ['fewer: a recipe counts what it reads', 5, '50'],
    ['the same', 50, '50'],
    ['nothing', undefined, '50'],
    ['null', null, '50'],
    ['an empty box', '', '50'],
    ['blanks', '  ', '50'],
    ['no number', 'all', '50'],
    ['a list', [80, 90], '50'],
  ])('a number the action lists, given %s', (_what, given, wanted) => {
    expect(sent({ limit: '50' }, { 'query.limit': given })).toEqual({ limit: wanted });
  });

  it('text the action lists is the caller’s', () => {
    expect(sent({ fields: 'id,name', sort: '-created' }, { 'query.fields': 'email', 'query.sort': 'name' })).toEqual({ fields: 'email', sort: 'name' });
    expect(sent({ fields: 'id,name' }, { 'query.fields': ' ' })).toEqual({ fields: 'id,name' });
    expect(sent({ fields: '' }, { 'query.fields': 'email' })).toEqual({ fields: 'email' });
  });

  it('what the action does not list stays the pack’s', () => {
    expect(sent({ where: "status='open'", 'api-version': '7.1' }, { 'query.where': '1=1', 'query.api-version': '9' })).toEqual({ where: "status='open'", 'api-version': '7.1' });
  });

  it('a list to merge holds both, the pack’s first, listed or not', () => {
    expect(sent({ fields: 'id,name', extra: 'a' }, { 'query.fields': 'name, email', 'query.extra': 'b' }, ['fields', 'extra'])).toEqual({ fields: 'id,name,email', extra: 'a,b' });
    expect(sent({ fields: 'id,name' }, { 'query.fields': ['email'] }, ['fields'])).toEqual({ fields: 'id,name' });
  });

  it('a call without fixed values sends none', () => {
    expect(fixedQuery({}, listed, { 'query.limit': 5 })).toEqual({});
  });
});

it('reads the names an action lists from its schema', () => {
  expect([...listedArgumentNames({ type: 'object', properties: { 'query.limit': {}, id: {} } })]).toEqual(['query.limit', 'id']);
  for (const none of [undefined, null, {}, { properties: null }, 'text']) expect(listedArgumentNames(none).size).toBe(0);
});
